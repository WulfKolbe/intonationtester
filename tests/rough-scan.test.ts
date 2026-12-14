/**
 * Tests for the rough one-WAV-per-guitar scan (RECORDING.md protocol).
 */

import { describe, expect, test } from "bun:test";
import {
  labelSegments,
  roughF0Hz,
  scanGuitar,
  structureFromPitch,
  type ScanProtocol,
} from "../src/analysis/rough-scan";

const SR = 22050;

function pluck(f0: number, durSec: number, amp: number): Float64Array {
  const n = Math.round(durSec * SR);
  const out = new Float64Array(n);
  const decay = 0.35;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = Math.min(t / 0.004, 1) * Math.exp(-t / decay);
    out[i] = amp * env * Math.sin(2 * Math.PI * f0 * t);
  }
  const fade = Math.min(n, Math.round(0.01 * SR));
  for (let i = 0; i < fade; i++) out[n - 1 - i]! *= i / fade;
  return out;
}

function silence(sec: number): Float64Array {
  return new Float64Array(Math.round(sec * SR));
}

function concat(parts: Float64Array[]): Float64Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Float64Array(n);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

const PROTOCOL: ScanProtocol = {
  stringOrder: [1, 2],
  fretMax: 2,
  reps: 2,
  gapThresholdSec: 0.6,
};

const REFS = new Map([
  [1, 220],
  [2, 330],
]);

/** Equal-temperament target for ref at fret, Hz. */
function et(ref: number, fret: number): number {
  return ref * Math.pow(2, fret / 12);
}

/** lead silence + 2 strings × (3 notes × 2 reps) + tail silence. */
function synthesizeScanAudio(): Float64Array {
  const parts: Float64Array[] = [silence(0.5)];
  let ampStep = 0;
  for (const str of PROTOCOL.stringOrder) {
    const ref = REFS.get(str)!;
    for (let fret = 0; fret <= PROTOCOL.fretMax; fret++) {
      for (let rep = 1; rep <= PROTOCOL.reps; rep++) {
        const amp = 0.15 + 0.05 * (ampStep % 3);
        ampStep++;
        parts.push(pluck(ref * Math.pow(2, fret / 12), 0.55, amp));
        parts.push(silence(0.3));
      }
    }
    parts.push(silence(0.9)); // total gap after last note ≈ 1.2 s ≥ 0.6
  }
  parts.push(silence(0.5));
  return concat(parts);
}

/** Fast take: every gap < 0.6 s, so silence finds a single block. */
function synthesizeFastScanAudio(): Float64Array {
  // Descending refs so each string's end pitch is above the next open.
  const refs = [330, 220];
  const parts: Float64Array[] = [silence(0.4)];
  for (const ref of refs) {
    for (let fret = 0; fret <= 2; fret++) {
      for (let rep = 0; rep < 2; rep++) {
        parts.push(pluck(et(ref, fret), 0.55, 0.2));
        parts.push(silence(0.3));
      }
    }
    parts.push(silence(0.2)); // total inter-string gap 0.5 s < 0.6
  }
  parts.push(silence(0.4));
  return concat(parts);
}

describe("labelSegments", () => {
  test("maps string-by-string blocks in protocol order", () => {
    // 2 strings × (2 opens + 2 frets × 2 reps) = 12 notes
    const list: { onsetSec: number; offsetSec: number }[] = [];
    let t = 0;
    for (let i = 0; i < 12; i++) {
      list.push({ onsetSec: t, offsetSec: t + 0.4 });
      t += 0.4 + (i === 5 ? 1.2 : 0.3);
    }
    const { labels, warnings } = labelSegments(list, PROTOCOL);
    expect(warnings).toHaveLength(0);
    expect(labels[0]).toEqual({ string: 1, fret: 0, rep: 1 });
    expect(labels[1]).toEqual({ string: 1, fret: 0, rep: 2 });
    expect(labels[2]).toEqual({ string: 1, fret: 1, rep: 1 });
    expect(labels[5]).toEqual({ string: 1, fret: 2, rep: 2 });
    expect(labels[6]).toEqual({ string: 2, fret: 0, rep: 1 });
    expect(labels[11]).toEqual({ string: 2, fret: 2, rep: 2 });
  });

  test("warns on block-count and per-string count mismatches", () => {
    const list = [
      { onsetSec: 0, offsetSec: 0.4 },
      { onsetSec: 0.7, offsetSec: 1.1 },
      { onsetSec: 2.5, offsetSec: 2.9 },
    ];
    const { labels, warnings } = labelSegments(list, PROTOCOL);
    // gaps: 0.3 s (same block) then 1.4 s → two blocks of 2 and 1 notes
    expect(warnings.some((w) => w.includes("2 notes detected"))).toBe(true);
    expect(labels[0]!.string).toBe(1);
    expect(labels[2]!.string).toBe(2);
  });

  test("flags notes past fretMax as extras", () => {
    const list: { onsetSec: number; offsetSec: number }[] = [];
    let t = 0;
    for (let i = 0; i < 7; i++) {
      list.push({ onsetSec: t, offsetSec: t + 0.4 });
      t += 0.7;
    }
    const { labels, warnings } = labelSegments(list, PROTOCOL);
    expect(labels[6]).toEqual({ string: 1, fret: -1, rep: -1 });
    expect(warnings.some((w) => w.includes("extra note"))).toBe(true);
  });
});

describe("roughF0Hz", () => {
  test("estimates a clean sine within a cent", () => {
    const n = Math.round(0.6 * SR);
    const sig = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      sig[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / SR);
    }
    const f0 = roughF0Hz(sig, SR, 300, 600);
    expect(Number.isFinite(f0)).toBe(true);
    expect(Math.abs(1200 * Math.log2(f0 / 440))).toBeLessThan(1);
  });

  test("returns NaN for too-short input", () => {
    expect(Number.isNaN(roughF0Hz(new Float64Array(100), SR, 100, 1000))).toBe(true);
  });
});

describe("structureFromPitch", () => {
  // Descending string order (like 6 → 1): each string ends above the next
  // string's open, so a pitch drop marks every boundary.
  const HIGH_FIRST: ScanProtocol = {
    stringOrder: [1, 2],
    fretMax: 2,
    reps: 2,
    gapThresholdSec: 0.6,
  };

  test("splits groups on pitch resets and snaps to the ladder", () => {
    const f0 = [
      330, 330, et(330, 1), et(330, 1), et(330, 2), et(330, 2),
      220, 220, et(220, 1), et(220, 1), et(220, 2), et(220, 2),
    ];
    const { labels, openReferencesHz, warnings } = structureFromPitch(f0, HIGH_FIRST);
    expect(warnings).toHaveLength(0);
    expect(labels[0]).toEqual({ string: 1, fret: 0, rep: 1 });
    expect(labels[1]).toEqual({ string: 1, fret: 0, rep: 2 });
    expect(labels[2]).toEqual({ string: 1, fret: 1, rep: 1 });
    expect(labels[5]).toEqual({ string: 1, fret: 2, rep: 2 });
    expect(labels[6]).toEqual({ string: 2, fret: 0, rep: 1 });
    expect(labels[11]).toEqual({ string: 2, fret: 2, rep: 2 });
    expect(Math.abs(1200 * Math.log2(openReferencesHz.get(1)! / 330))).toBeLessThan(0.5);
    expect(Math.abs(1200 * Math.log2(openReferencesHz.get(2)! / 220))).toBeLessThan(0.5);
  });

  test("warns about frets lost to merged plucks", () => {
    const single: ScanProtocol = {
      stringOrder: [1],
      fretMax: 6,
      reps: 1,
      gapThresholdSec: 0.6,
    };
    // Three plucks whose dominant pitches jump 0 → 3 → 5 (frets 1,2,4 merged away)
    const { labels, warnings } = structureFromPitch(
      [220, et(220, 3), et(220, 5)],
      single
    );
    expect(labels[0]).toEqual({ string: 1, fret: 0, rep: 1 });
    expect(labels[1]).toEqual({ string: 1, fret: 3, rep: 1 });
    expect(labels[2]).toEqual({ string: 1, fret: 5, rep: 1 });
    expect(warnings.some((w) => w.includes("no note for fret 1, 2"))).toBe(true);
  });

  test("warns on group-count mismatch and labels extra groups out", () => {
    const { labels, openReferencesHz, warnings } = structureFromPitch(
      [220, et(220, 1), et(220, 2)],
      HIGH_FIRST
    );
    expect(warnings.some((w) => w.includes("1 pitch group"))).toBe(true);
    expect(labels.every((l) => l.string === 1)).toBe(true);
    expect(openReferencesHz.has(2)).toBe(false);
  });

  test("flags extra plucks, past-fretMax and below-open notes", () => {
    const prot: ScanProtocol = {
      stringOrder: [1],
      fretMax: 4,
      reps: 2,
      gapThresholdSec: 0.6,
    };
    // 213 Hz sits ~0.57 semitones below 220 (snaps to -1) without a
    // >2-semitone group split; et(220,5) is past fretMax 4.
    const { labels, warnings } = structureFromPitch(
      [220, 220, 213, 220, et(220, 5)],
      prot
    );
    expect(labels[2]).toEqual({ string: 1, fret: -1, rep: -1 });
    expect(warnings.some((w) => w.includes("below open reference"))).toBe(true);
    expect(labels[3]).toEqual({ string: 1, fret: 0, rep: 3 });
    expect(warnings.some((w) => w.includes("fret 0: 3 plucks (expected 2)"))).toBe(true);
    expect(labels[4]).toEqual({ string: 1, fret: -1, rep: -1 });
    expect(warnings.some((w) => w.includes("past fret 4"))).toBe(true);
  });
});

describe("scanGuitar", () => {
  test("labels and estimates the full synthetic protocol", () => {
    const samples = synthesizeScanAudio();
    const result = scanGuitar(
      { samples, sampleRate: SR },
      { protocol: PROTOCOL, openMinHz: 150, openMaxHz: 500 }
    );

    expect(result.segmentsFound).toBe(12);
    expect(result.segmentsExpected).toBe(12);
    expect(result.blockModeUsed).toBe("silence");
    expect(result.warnings).toHaveLength(0);

    expect(result.notes).toHaveLength(12);
    expect(result.notes[0]).toMatchObject({ string: 1, fret: 0, rep: 1 });
    expect(result.notes[5]).toMatchObject({ string: 1, fret: 2, rep: 2 });
    expect(result.notes[6]).toMatchObject({ string: 2, fret: 0, rep: 1 });
    expect(result.notes[11]).toMatchObject({ string: 2, fret: 2, rep: 2 });

    const ref1 = result.openReferencesHz.get(1)!;
    const ref2 = result.openReferencesHz.get(2)!;
    expect(Math.abs(1200 * Math.log2(ref1 / 220))).toBeLessThan(2);
    expect(Math.abs(1200 * Math.log2(ref2 / 330))).toBeLessThan(2);

    for (const note of result.notes) {
      expect(Number.isFinite(note.f0Hz)).toBe(true);
      expect(Number.isFinite(note.cents)).toBe(true);
      expect(Math.abs(note.cents!)).toBeLessThan(5);
    }
  });

  test("reports empty audio instead of throwing", () => {
    const result = scanGuitar(
      { samples: new Float64Array(SR), sampleRate: SR },
      { protocol: PROTOCOL }
    );
    expect(result.segmentsFound).toBe(0);
    expect(result.warnings.some((w) => w.includes("no note segments"))).toBe(true);
  });

  test("auto mode falls back to pitch-reset when silence finds one block", () => {
    const samples = synthesizeFastScanAudio();
    const result = scanGuitar({ samples, sampleRate: SR }, { protocol: PROTOCOL });

    expect(result.blockModeUsed).toBe("pitch-reset");
    expect(result.warnings.some((w) => w.includes("falling back"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("protocol expects"))).toBe(false);

    expect(result.notes).toHaveLength(12);
    expect(result.notes[0]).toMatchObject({ string: 1, fret: 0, rep: 1 });
    expect(result.notes[5]).toMatchObject({ string: 1, fret: 2, rep: 2 });
    expect(result.notes[6]).toMatchObject({ string: 2, fret: 0, rep: 1 });
    expect(result.notes[11]).toMatchObject({ string: 2, fret: 2, rep: 2 });

    const ref1 = result.openReferencesHz.get(1)!;
    const ref2 = result.openReferencesHz.get(2)!;
    expect(Math.abs(1200 * Math.log2(ref1 / 330))).toBeLessThan(5);
    expect(Math.abs(1200 * Math.log2(ref2 / 220))).toBeLessThan(5);

    for (const note of result.notes) {
      expect(Number.isFinite(note.f0Hz)).toBe(true);
      expect(Number.isFinite(note.cents)).toBe(true);
      expect(Math.abs(note.cents!)).toBeLessThan(5);
    }
  });
});
