/**
 * Rough frequency scan for the simplified one-WAV-per-guitar protocol
 * (see RECORDING.md): string-by-string (6 → 1), open × reps then frets
 * 1..fretMax × reps, long silence between strings.
 *
 * Deliberately "rough": median of quality pitch frames per note — no
 * relaxation fit. Enough to sanity-check a recording session and get a
 * first intonation picture before the full `analyze` pipeline.
 */

import { segmentNotes, type NoteSegment } from "../dsp/segmentation";
import { estimatePitchTrajectory } from "../dsp/pitch-estimator";

export interface ScanProtocol {
  /** String numbers in recording order, e.g. [6,5,4,3,2,1]. */
  readonly stringOrder: readonly number[];
  /** Highest fret recorded per string (default 12). */
  readonly fretMax: number;
  /** Plucks per note, soft→hard (default 3). */
  readonly reps: number;
  /** Silence ≥ this (s) marks a string-block boundary (default 1.0). */
  readonly gapThresholdSec: number;
}

export const DEFAULT_SCAN_PROTOCOL: ScanProtocol = {
  stringOrder: [6, 5, 4, 3, 2, 1],
  fretMax: 12,
  reps: 3,
  gapThresholdSec: 1.0,
};

export interface ScanLabel {
  /** String number, or -1 when the segment could not be labeled. */
  readonly string: number;
  /** 0 = open, 1..fretMax, -1 = unexpected extra note. */
  readonly fret: number;
  /** 1-based pluck index within the note (soft=1), -1 if unlabeled. */
  readonly rep: number;
}

export interface ScanNote extends ScanLabel {
  readonly segmentIndex: number;
  readonly onsetSec: number;
  readonly offsetSec: number;
  readonly peakAmplitude: number;
  /** Rough f0, Hz (NaN when estimation failed). */
  readonly f0Hz: number;
  /** ET target from the string's open reference, Hz (NaN if unknown). */
  readonly targetHz: number;
  /** f0 vs target in cents (NaN if unknown). */
  readonly cents: number;
}

/**
 * How string-block boundaries are found:
 * - `silence`: gaps ≥ protocol.gapThresholdSec (original behaviour);
 * - `pitch-reset`: a pitch drop > 2 semitones marks a new string;
 * - `auto` (default): silence first, fall back to pitch-reset when the
 *   block count does not match the protocol (fast takes without pauses).
 */
export type ScanBlockMode = "auto" | "silence" | "pitch-reset";

export interface ScanResult {
  readonly protocol: ScanProtocol;
  readonly notes: readonly ScanNote[];
  /** String → median open-string reference, Hz (successful plucks only). */
  readonly openReferencesHz: ReadonlyMap<number, number>;
  readonly warnings: readonly string[];
  readonly segmentsFound: number;
  readonly segmentsExpected: number;
  /** Structure mode actually used for labeling. */
  readonly blockModeUsed: "silence" | "pitch-reset";
}

export interface RoughF0Options {
  /** Analysis window after skip (s), default 0.5. */
  readonly analysisSec?: number;
  /** Silence skipped after onset (s), default 0.04. */
  readonly skipSec?: number;
  /** Frame hop (s), default 0.01. */
  readonly hopSec?: number;
  /** Drop frames with aperiodicity above this, default 0.3. */
  readonly maxAperiodicity?: number;
  /** Drop frames with harmonic support below this, default 0.4. */
  readonly minHarmonicSupport?: number;
  /** Minimum good frames required, default 3. */
  readonly minFrames?: number;
}

export interface ScanOptions {
  readonly protocol?: ScanProtocol;
  readonly rough?: RoughF0Options;
  /** Search window for open-string plucks, Hz (default 70–1000). */
  readonly openMinHz?: number;
  readonly openMaxHz?: number;
  /** Fretted search window around the target, cents (default 200). */
  readonly searchWindowCents?: number;
  /** String-boundary detection (default `auto`, see ScanBlockMode). */
  readonly blockMode?: ScanBlockMode;
  /** Wide f0 ceiling for pitch-reset structure, Hz (default 1400). */
  readonly structureMaxHz?: number;
}

function weightedMedian(
  values: readonly number[],
  weights: readonly number[]
): number {
  if (values.length === 0) return NaN;
  const idx = Array.from({ length: values.length }, (_, i) => i).sort(
    (a, b) => values[a]! - values[b]!
  );
  let totalW = 0;
  for (let i = 0; i < idx.length; i++) totalW += weights[i]!;
  if (totalW <= 0) return values[idx[Math.floor(idx.length / 2)]!]!;
  const half = 0.5 * totalW;
  let cum = 0;
  for (const i of idx) {
    cum += weights[i]!;
    if (cum >= half) return values[i]!;
  }
  return values[idx[idx.length - 1]!]!;
}

/**
 * Splits segments into string blocks (gap ≥ gapThresholdSec) and maps each
 * block's notes in order: reps opens, then fret 1 × reps, … fretMax × reps.
 * Count mismatches are reported as warnings; mapping stays order-based.
 */
export function labelSegments(
  segments: readonly Pick<NoteSegment, "onsetSec" | "offsetSec">[],
  protocol: ScanProtocol
): { labels: ScanLabel[]; warnings: string[]; blocksFound: number } {
  const { stringOrder, fretMax, reps, gapThresholdSec } = protocol;
  const warnings: string[] = [];

  const blocks: number[][] = [];
  let current: number[] = [];
  for (let i = 0; i < segments.length; i++) {
    if (i > 0) {
      const gap = segments[i]!.onsetSec - segments[i - 1]!.offsetSec;
      if (gap >= gapThresholdSec) {
        blocks.push(current);
        current = [];
      }
    }
    current.push(i);
  }
  if (current.length > 0) blocks.push(current);

  if (blocks.length !== stringOrder.length) {
    warnings.push(
      `found ${blocks.length} string block(s) (silence ≥ ${gapThresholdSec}s), ` +
        `expected ${stringOrder.length}`
    );
  }

  const expectedPerString = reps * (1 + fretMax);
  const labels: ScanLabel[] = segments.map(() => ({ string: -1, fret: -1, rep: -1 }));

  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b]!;
    const str = b < stringOrder.length ? stringOrder[b]! : -1;
    if (str === -1) {
      warnings.push(`block ${b + 1}: beyond string order — left unlabeled`);
    } else if (block.length !== expectedPerString) {
      warnings.push(
        `string ${str}: ${block.length} notes detected, expected ` +
          `${expectedPerString} — mapping by order`
      );
    }
    for (let k = 0; k < block.length; k++) {
      if (str === -1) continue;
      const segIdx = block[k]!;
      let fret: number;
      let rep: number;
      if (k < reps) {
        fret = 0;
        rep = k + 1;
      } else {
        const idx = k - reps;
        fret = Math.floor(idx / reps) + 1;
        rep = (idx % reps) + 1;
        if (fret > fretMax) {
          fret = -1;
          rep = -1;
          warnings.push(`string ${str}: extra note at position ${k + 1} (past fret ${fretMax})`);
        }
      }
      labels[segIdx] = { string: str, fret, rep };
    }
  }

  return { labels, warnings, blocksFound: blocks.length };
}

export interface PitchStructure {
  readonly labels: ScanLabel[];
  readonly openReferencesHz: ReadonlyMap<number, number>;
  readonly warnings: string[];
}

/**
 * Labels notes from wide-window f0 values alone (no silence needed):
 * a pitch drop > 2 semitones starts a new string group, and each note is
 * snapped to the chromatic ladder from that string's open reference
 * (first note of the group, refined by the median of notes snapping to
 * fret 0). Merged plucks therefore lose intermediate frets (reported as
 * missing) instead of being mislabeled by position.
 */
export function structureFromPitch(
  f0Hz: readonly number[],
  protocol: ScanProtocol
): PitchStructure {
  const { stringOrder, fretMax, reps } = protocol;
  const warnings: string[] = [];
  const labels: ScanLabel[] = f0Hz.map(() => ({ string: -1, fret: -1, rep: -1 }));
  const openReferencesHz = new Map<number, number>();

  const groups: number[][] = [];
  let current: number[] = [];
  let lastFinite = NaN;
  const dropFactor = Math.pow(2, -2 / 12);
  for (let i = 0; i < f0Hz.length; i++) {
    const f = f0Hz[i]!;
    if (Number.isFinite(f)) {
      if (Number.isFinite(lastFinite) && f < lastFinite * dropFactor) {
        groups.push(current);
        current = [];
      }
      lastFinite = f;
    }
    current.push(i);
  }
  if (current.length > 0) groups.push(current);

  if (groups.length !== stringOrder.length) {
    warnings.push(
      `found ${groups.length} pitch group(s) (pitch drops > 2 semitones), ` +
        `expected ${stringOrder.length}`
    );
  }

  for (let g = 0; g < groups.length; g++) {
    const group = groups[g]!;
    const str = g < stringOrder.length ? stringOrder[g]! : -1;
    if (str === -1) {
      warnings.push(`group ${g + 1}: beyond string order — left unlabeled`);
      continue;
    }

    let ref = NaN;
    for (const i of group) {
      if (Number.isFinite(f0Hz[i]!)) {
        ref = f0Hz[i]!;
        break;
      }
    }
    if (!Number.isFinite(ref)) {
      warnings.push(`string ${str}: no usable pitch — left unlabeled`);
      continue;
    }
    const snapOf = (f: number): number => Math.round(12 * Math.log2(f / ref));
    const openPitches = group.filter(
      (i) => Number.isFinite(f0Hz[i]!) && snapOf(f0Hz[i]!) === 0
    );
    if (openPitches.length > 0) ref = median(openPitches.map((i) => f0Hz[i]!));
    openReferencesHz.set(str, ref);

    const fretCount = new Map<number, number>();
    const pastFrets: number[] = [];
    let belowOpen = 0;
    let noPitch = 0;
    for (const i of group) {
      const f = f0Hz[i]!;
      if (!Number.isFinite(f)) {
        noPitch++;
        labels[i] = { string: str, fret: -1, rep: -1 };
        continue;
      }
      const snap = Math.round(12 * Math.log2(f / ref));
      if (snap < 0) {
        belowOpen++;
        labels[i] = { string: str, fret: -1, rep: -1 };
        continue;
      }
      if (snap > fretMax) {
        pastFrets.push(snap);
        labels[i] = { string: str, fret: -1, rep: -1 };
        continue;
      }
      const rep = (fretCount.get(snap) ?? 0) + 1;
      fretCount.set(snap, rep);
      if (rep > reps) {
        warnings.push(`string ${str}: fret ${snap}: ${rep} plucks (expected ${reps})`);
      }
      labels[i] = { string: str, fret: snap, rep };
    }

    if (noPitch > 0) {
      warnings.push(`string ${str}: ${noPitch} segment(s) have no pitch — left unlabeled`);
    }
    if (belowOpen > 0) {
      warnings.push(`string ${str}: ${belowOpen} note(s) below open reference`);
    }
    if (pastFrets.length > 0) {
      warnings.push(
        `string ${str}: ${pastFrets.length} note(s) past fret ${fretMax} ` +
          `(frets ${Math.min(...pastFrets)}–${Math.max(...pastFrets)}) — left unlabeled`
      );
    }

    const missing: number[] = [];
    for (let fr = 0; fr <= fretMax; fr++) {
      if (!fretCount.has(fr)) missing.push(fr);
    }
    if (missing.length > 0) {
      warnings.push(
        `string ${str}: no note for fret ${missing.join(", ")} (merged or skipped?)`
      );
    }
  }

  return { labels, openReferencesHz, warnings };
}

function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/** Median f0 over quality frames of one note slice (NaN if not enough). */
export function roughF0Hz(
  samples: Float64Array,
  sampleRate: number,
  minHz: number,
  maxHz: number,
  options: RoughF0Options = {}
): number {
  const {
    analysisSec = 0.5,
    skipSec = 0.04,
    hopSec = 0.01,
    maxAperiodicity = 0.3,
    minHarmonicSupport = 0.4,
    minFrames = 3,
  } = options;

  const start = Math.round(skipSec * sampleRate);
  const end = Math.min(samples.length, start + Math.round(analysisSec * sampleRate));
  const frameLen = Math.round(0.032 * sampleRate);
  if (end - start < frameLen) return NaN;

  let frames;
  try {
    frames = estimatePitchTrajectory(samples.subarray(start, end), {
      sampleRate,
      minFreqHz: minHz,
      maxFreqHz: maxHz,
      hopDurationSec: hopSec,
    });
  } catch {
    return NaN;
  }

  const good = frames.filter(
    (f) => f.aperiodicity < maxAperiodicity && f.harmonicSupport >= minHarmonicSupport
  );
  if (good.length < minFrames) return NaN;
  let maxRms = 0;
  for (const f of good) {
    if (f.rmsAmplitude > maxRms) maxRms = f.rmsAmplitude;
  }
  const active = good.filter((f) => f.rmsAmplitude >= 0.1 * maxRms);
  const chosen = active.length >= minFrames ? active : good;
  return weightedMedian(
    chosen.map((f) => f.f0Hz),
    chosen.map((f) => Math.max(0.05, 1 - f.aperiodicity) * Math.sqrt(Math.max(1e-6, f.rmsAmplitude)))
  );
}

/**
 * Segments a full-guitar recording, labels every note per the protocol,
 * and estimates a rough f0 + ET cents error for each.
 *
 * String blocks come from silence gaps (silence mode) or from pitch
 * resets (pitch-reset mode); `auto` tries silence first and falls back
 * when the block count does not match the protocol.
 */
export function scanGuitar(
  audio: { readonly samples: Float64Array; readonly sampleRate: number },
  options: ScanOptions = {}
): ScanResult {
  const protocol = options.protocol ?? DEFAULT_SCAN_PROTOCOL;
  const warnings: string[] = [];

  const segments = segmentNotes(audio.samples, {
    sampleRate: audio.sampleRate,
    noiseWindowSec: 0.3,
    minNoteDurSec: 0.15,
  });
  const segmentsExpected =
    protocol.stringOrder.length * protocol.reps * (1 + protocol.fretMax);
  if (segments.length === 0) {
    return {
      protocol,
      notes: [],
      openReferencesHz: new Map(),
      warnings: ["no note segments detected"],
      segmentsFound: 0,
      segmentsExpected,
      blockModeUsed: options.blockMode === "pitch-reset" ? "pitch-reset" : "silence",
    };
  }

  const rough = options.rough ?? {};
  const openMinHz = options.openMinHz ?? 70;
  const openMaxHz = options.openMaxHz ?? 1000;
  const blockMode = options.blockMode ?? "auto";
  const structureMaxHz = options.structureMaxHz ?? 1400;

  const pass1F0 = new Map<number, number>();
  const estimateAt = (segIdx: number, minHz: number, maxHz: number): number => {
    const seg = segments[segIdx]!;
    const f0 = roughF0Hz(
      audio.samples.subarray(seg.startIndex, seg.endIndex),
      audio.sampleRate,
      minHz,
      maxHz,
      rough
    );
    pass1F0.set(segIdx, f0);
    return f0;
  };

  let mode: "silence" | "pitch-reset" = "silence";
  let labels: ScanLabel[] = [];
  let openReferencesHz = new Map<number, number>();
  let wideF0: number[] | null = null;

  if (blockMode === "pitch-reset") {
    mode = "pitch-reset";
  } else {
    const res = labelSegments(segments, protocol);
    if (blockMode === "silence" || res.blocksFound === protocol.stringOrder.length) {
      labels = res.labels;
      warnings.push(...res.warnings);
    } else {
      mode = "pitch-reset";
      warnings.push(
        `silence gaps found ${res.blocksFound}/${protocol.stringOrder.length} string ` +
          `blocks — falling back to pitch-reset structure`
      );
    }
  }

  if (mode === "pitch-reset") {
    // One wide f0 pass per note feeds both structure and the final f0 —
    // a narrow re-estimation would fight the merged plucks.
    wideF0 = segments.map((seg) =>
      roughF0Hz(
        audio.samples.subarray(seg.startIndex, seg.endIndex),
        audio.sampleRate,
        openMinHz,
        structureMaxHz,
        { ...rough, hopSec: rough.hopSec ?? 0.02 }
      )
    );
    const structure = structureFromPitch(wideF0, protocol);
    labels = structure.labels;
    openReferencesHz = new Map(structure.openReferencesHz);
    warnings.push(...structure.warnings);
  } else {
    // Pass 1: rough f0 for every segment with a known search window.
    // Opens search wide (tuning unknown); fretted search around ET-from-open
    // once the string reference is known — so opens first, then fretted.
    const openLists = new Map<number, number[]>();
    for (let i = 0; i < segments.length; i++) {
      const lab = labels[i]!;
      if (lab.string < 0 || lab.fret !== 0) continue;
      const f0 = estimateAt(i, openMinHz, openMaxHz);
      if (Number.isFinite(f0)) {
        const list = openLists.get(lab.string) ?? [];
        list.push(f0);
        openLists.set(lab.string, list);
      } else {
        warnings.push(`string ${lab.string} open rep ${lab.rep}: f0 estimation failed`);
      }
    }
    for (const [str, list] of openLists) {
      if (list.length > 0) openReferencesHz.set(str, median(list));
    }
    for (const str of protocol.stringOrder) {
      if (!openReferencesHz.has(str)) {
        warnings.push(`string ${str}: no usable open-string reference`);
      }
    }
  }

  // Assemble rows; silence mode re-estimates fretted notes in a narrow
  // window around the target, pitch-reset mode reuses the wide pass.
  const windowCents = options.searchWindowCents ?? 200;
  const half = Math.pow(2, windowCents / 1200);
  let failed = 0;

  const notes: ScanNote[] = segments.map((seg, i) => {
    const lab = labels[i]!;
    const ref = openReferencesHz.get(lab.string);
    const target =
      lab.string >= 0 && lab.fret >= 0 && ref !== undefined
        ? ref * Math.pow(2, lab.fret / 12)
        : NaN;

    let f0: number;
    if (wideF0 !== null) {
      f0 = wideF0[i]!;
    } else if (lab.fret === 0 && Number.isFinite(pass1F0.get(i) ?? NaN)) {
      f0 = pass1F0.get(i)!;
    } else if (Number.isFinite(target)) {
      f0 = estimateAt(i, target / half, target * half);
    } else {
      f0 = NaN;
    }
    if (!Number.isFinite(f0)) failed++;

    const cents =
      Number.isFinite(f0) && Number.isFinite(target) && target > 0
        ? 1200 * Math.log2(f0 / target)
        : NaN;

    return {
      ...lab,
      segmentIndex: i,
      onsetSec: seg.onsetSec,
      offsetSec: seg.offsetSec,
      peakAmplitude: seg.peakAmplitude,
      f0Hz: f0,
      targetHz: target,
      cents,
    };
  });

  if (failed > 0) {
    warnings.push(`${failed}/${segments.length} notes failed pitch estimation`);
  }
  if (mode === "silence" && segments.length !== segmentsExpected) {
    warnings.push(
      `detected ${segments.length} segments, protocol expects ${segmentsExpected}`
    );
  }

  return {
    protocol,
    notes,
    openReferencesHz,
    warnings,
    segmentsFound: segments.length,
    segmentsExpected,
    blockModeUsed: mode,
  };
}
