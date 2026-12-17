/**
 * Full intonation analysis of one guitar take.
 *
 *   bun run scripts/analyze-recording.ts WAV SCALE_MM OUT_PREFIX [a:b]
 *
 * Defaults (run from the repository root):
 *   WAV         data/fretking1.wav
 *   SCALE_MM    648
 *   OUT_PREFIX  report_fretking1     -> .json, .csv, .plucks.csv
 *   a:b         half-open global pluck-index range (a file may hold >1 take)
 *
 * Originally written for data/fretking1.wav (Fretking, original strings).
 *
 * The take does NOT match the standard segment structure: plucks come in
 * groups of ~3 per fret, 0.30–0.40 s apart, and the envelope-gate
 * segmenter merges each group into one segment (its 5 ms envelope also
 * ripples at the 82 Hz fundamental). So:
 *   1. pluck onsets from a 30 ms HPF-RMS rise detector (refractory 0.18 s)
 *   2. slice each pluck [onset, next onset)
 *   3. wide rough f0 -> string runs (drop >= 6 st, pluck within 60 c of
 *      the next nominal open, next pluck inside that string's range) ->
 *      within a run re-estimate f0 over the string's own range only (the
 *      wide search locks onto weak 82/110 Hz components that are ~18 dB
 *      below the real note) -> sequential ladder snap (fret may only
 *      stay or advance 1-2, error <= 100 c, else the pluck is dropped)
 *   4. per pluck: narrow pitch trajectory -> relaxation fit -> fIntonationHz
 *   5. per (string, fret): median over reps; open ref = median of fret 0
 *   6. saddle compensation ΔS per string (Mersenne, scale length)
 */

import { readWavFile } from "../src/io/wav-reader";
import { applyIir, butterworthHighpass, rmsEnvelope } from "../src/dsp/filters";
import { roughF0Hz } from "../src/analysis/rough-scan";
import { estimatePitchTrajectory } from "../src/dsp/pitch-estimator";
import { fitPitchRelaxation } from "../src/analysis/intonation-model";
import { computeSaddleCompensation } from "../src/analysis/compensation";

const WAV = process.argv[2] ?? "data/fretking1.wav";
const SCALE_MM = Number(process.argv[3] ?? 648);
const OUT_PREFIX = process.argv[4] ?? "report_fretking1";
// optional half-open global pluck-index range "a:b" (a file may hold >1 take)
const RANGE = process.argv[5];
const RANGE_LO = RANGE ? Number(RANGE.split(":")[0]) : 0;
const RANGE_HI = RANGE ? Number(RANGE.split(":")[1]) : Infinity;

const NOMINAL_OPEN: Record<number, number> = {
  6: 82.406889,
  5: 110.0,
  4: 146.832383,
  3: 195.997718,
  2: 246.941651,
  1: 329.627557,
};
const STRING_ORDER = [6, 5, 4, 3, 2, 1];
const FRET_MAX = 22;

function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
const cents = (f: number, target: number): number => 1200 * Math.log2(f / target);

// ------------------------------------------------------- 1. pluck onsets
const audio = await readWavFile(WAV);
const sr = audio.sampleRate;
const x = audio.samples;
console.log(
  `wav: ${WAV}  ${sr} Hz, ${audio.channels} ch, ${audio.bitDepth}-bit, ` +
    `${(x.length / sr).toFixed(1)} s`
);

const ENV_SEC = 0.03;
const detect = applyIir(x, butterworthHighpass(45, sr));
const env = rmsEnvelope(detect, sr, ENV_SEC);
const L = Math.round(ENV_SEC * sr);
const rise = new Float64Array(x.length);
let maxRise = 0;
for (let i = L; i < x.length; i++) {
  const r = env[i]! - env[i - L]!;
  rise[i] = r > 0 ? r : 0;
  if (r > maxRise) maxRise = r;
}
const refrac = Math.round(0.18 * sr);

// Threshold is a fraction of the *local* max rise over ±ROLL_WIN_SEC, not of the
// global max: a global threshold is set by the loudest passage and silences
// everything after it (quiet second takes, late single-string runs), which is
// exactly where whole fret ranges went undetected. The local version is strictly
// additive over the global one — it can only lower the bar, never raise it.
const ROLL_WIN_SEC = 4;
const ROLL_FRAC = 0.1;
const BLOCK = Math.round(0.25 * sr);
const nBlocks = Math.ceil(x.length / BLOCK);
const blockMax = new Float64Array(nBlocks);
for (let b = 0; b < nBlocks; b++) {
  let m = 0;
  const a = b * BLOCK;
  const z = Math.min(x.length, a + BLOCK);
  for (let i = Math.max(L, a); i < z; i++) if (rise[i]! > m) m = rise[i]!;
  blockMax[b] = m;
}
const halfBlocks = Math.round(ROLL_WIN_SEC / 0.25);
const rollMax = new Float64Array(nBlocks);
for (let b = 0; b < nBlocks; b++) {
  let m = 0;
  const lo = Math.max(0, b - halfBlocks);
  const hi = Math.min(nBlocks - 1, b + halfBlocks);
  for (let k = lo; k <= hi; k++) if (blockMax[k]! > m) m = blockMax[k]!;
  rollMax[b] = m;
}
const riseThrAt = (i: number) => ROLL_FRAC * rollMax[Math.min(nBlocks - 1, (i / BLOCK) | 0)]!;

const onsets: number[] = [];
{
  let i = L;
  while (i < rise.length) {
    const riseThr = riseThrAt(i);
    if (rise[i]! > riseThr) {
      let best = i;
      let bestV = rise[i]!;
      let j = i;
      const limit = Math.min(rise.length, i + Math.round(0.08 * sr));
      while (j < limit && rise[j]! > riseThrAt(j) * 0.4) {
        if (rise[j]! > bestV) {
          bestV = rise[j]!;
          best = j;
        }
        j++;
      }
      onsets.push(best);
      i = best + refrac;
    } else i++;
  }
}
console.log(
  `pluck onsets: ${onsets.length}  (global maxRise=${maxRise.toExponential(2)}, ` +
    `local thr=${ROLL_FRAC}x max rise over ±${ROLL_WIN_SEC}s)`
);

interface Pluck {
  idx: number;
  start: number;
  end: number;
  onsetSec: number;
  peakAmplitude: number;
}
const plucks: Pluck[] = [];
for (let idx = RANGE_LO; idx < Math.min(RANGE_HI, onsets.length); idx++) {
  const start = onsets[idx]!;
  const nextOnset = idx + 1 < onsets.length ? onsets[idx + 1]! : Math.min(x.length, start + Math.round(2 * sr));
  // a gap > 1 s means a take boundary or the end of the file: don't let the
  // slice swallow the break (or the next take). Otherwise trim 20 ms before
  // nextOnset so the next pluck's attack cannot bleed into the trailing frame.
  const rawEnd = nextOnset - start > sr ? start + Math.round(0.6 * sr) : nextOnset;
  const guard = Math.round(0.02 * sr);
  const end =
    rawEnd === nextOnset && nextOnset - start > Math.round(0.12 * sr)
      ? nextOnset - guard
      : rawEnd;
  let peak = 0;
  const peakEnd = Math.min(end, start + Math.round(0.05 * sr));
  for (let i = start; i < peakEnd; i++) {
    const a = Math.abs(x[i]!);
    if (a > peak) peak = a;
  }
  plucks.push({ idx, start, end, onsetSec: start / sr, peakAmplitude: peak });
}
if (plucks.length !== onsets.length) {
  console.log(`  range ${RANGE}: using plucks ${plucks[0]!.idx}..${plucks[plucks.length - 1]!.idx} (${plucks.length})`);
}

// ------------------------------------------------------- 2. wide rough f0
// Used only for run detection. A short fixed window is far more reliable
// than the full slice: over a long, decayed window the estimator readily
// slips a full octave below the note, and a wrong `rough[i+1]` then blocks
// the next run boundary (this is how the high-E run got swallowed here).
const rough: number[] = [];
for (let i = 0; i < plucks.length; i++) {
  const p = plucks[i]!;
  const shortEnd = Math.min(p.end, p.start + Math.round(0.3 * sr));
  rough.push(roughF0Hz(x.subarray(p.start, shortEnd), sr, 70, 1400, { hopSec: 0.02 }));
  if ((i + 1) % 100 === 0) console.log(`  rough f0 ${i + 1}/${plucks.length}`);
}

// ------------------------------------------- 3. string/fret labeling
//
// Runs: strings are played in order 6 -> 1, frets ascending within a
// string. A run boundary is a pitch drop >= 6 semitones where this pluck
// lands within 60 cents of the next string's nominal open and the NEXT
// pluck falls inside that string's full range (opens come in ~3 reps, but
// a single bad f0 must not be able to block a boundary — that is what
// cascaded here: one 600 Hz mis-measure held the tracker on string 4).
//
// Inside a run the wide (70-1400 Hz) rough f0 is unreliable: it locks
// onto weak 82/110 Hz components sitting ~18 dB under the real note.
// Re-estimate each pluck over the string's own range only, then snap
// sequentially (fret may stay or advance 1-2, <= 100 cents, else drop).
interface Labeled {
  pluckIdx: number;
  string: number;
  fret: number;
}
const labeled: Labeled[] = [];
const warnings: string[] = [];
const refinedF0 = new Map<number, number>();

const OPEN_TOLERANCE_CENTS = 80;
const BOUNDARY_OPEN_CENTS = 60;
const MAX_ALIGN_ERR_CENTS = 100;
const FRET_JUMP_MAX = 2;
const NEXT_LOOKAHEAD = 4;
const nearOpen = (f: number, stringNum: number, tol: number): boolean =>
  Number.isFinite(f) && Math.abs(cents(f, NOMINAL_OPEN[stringNum]!)) <= tol;
const stringRange = (s: number): [number, number] => [
  Math.max(70, NOMINAL_OPEN[s]! * 0.85),
  Math.min(1400, NOMINAL_OPEN[s]! * Math.pow(2, FRET_MAX / 12) * 1.25),
];

const runs: { string: number; indices: number[] }[] = [];
{
  let runString = STRING_ORDER[0]!;
  let indices: number[] = [];
  let prevFinite = NaN;
  let nextStrPos = 1; // position in STRING_ORDER of the next expected string

  for (let i = 0; i < rough.length; i++) {
    const f = rough[i]!;
    if (!Number.isFinite(f)) {
      indices.push(i);
      continue;
    }
    const nextString = nextStrPos < STRING_ORDER.length ? STRING_ORDER[nextStrPos]! : -1;
    let nextInRange = false;
    if (nextString > 0) {
      const [lo, hi] = stringRange(nextString);
      // Look a few plucks ahead, not just one: while the player repositions
      // between strings they knock open strings (82/110/170 Hz strays) that sit
      // outside the incoming string's range, and a strict look-ahead-1 then
      // blocks a boundary that is plainly correct — this is how the high-E run
      // got swallowed into string 2. Octave tolerance retained: the wide
      // estimator often locks half an octave below the note.
      for (let k = 1; k <= NEXT_LOOKAHEAD && !nextInRange; k++) {
        const nf = rough[i + k] ?? NaN;
        nextInRange =
          Number.isFinite(nf) &&
          ((nf >= lo && nf <= hi) || (nf * 2 >= lo && nf * 2 <= hi) || (nf / 2 >= lo && nf / 2 <= hi));
      }
    }
    const isBoundary =
      nextString > 0 &&
      Number.isFinite(prevFinite) &&
      f < prevFinite * Math.pow(2, -6 / 12) &&
      nearOpen(f, nextString, BOUNDARY_OPEN_CENTS) &&
      nextInRange;

    if (isBoundary) {
      runs.push({ string: runString, indices });
      runString = nextString;
      nextStrPos++;
      indices = [];
    }
    indices.push(i);
    prevFinite = f;
  }
  if (indices.length > 0) runs.push({ string: runString, indices });
}

if (runs.length !== STRING_ORDER.length) {
  warnings.push(
    `found ${runs.length} string run(s), expected ${STRING_ORDER.length}: ` +
      runs.map((r) => `str${r.string}@${plucks[r.indices[0]!]!.onsetSec.toFixed(1)}s(${r.indices.length})`).join(", ")
  );
}

const stringRef = new Map<number, number>();
for (const run of runs) {
  const s = run.string;
  const [lo, hi] = stringRange(s);

  // re-estimate every pluck of this run inside the string's own range
  for (const i of run.indices) {
    const p = plucks[i]!;
    let f = NaN;
    try {
      f = roughF0Hz(x.subarray(p.start, p.end), sr, lo, hi, { hopSec: 0.02 });
    } catch {
      f = NaN;
    }
    if (Number.isFinite(f)) refinedF0.set(i, f);
  }

  let prevFret = 0;
  const openVals: number[] = [];
  for (const i of run.indices) {
    const f = refinedF0.get(i);
    if (f === undefined) {
      warnings.push(`string ${s}: pluck ${plucks[i]!.idx} @${plucks[i]!.onsetSec.toFixed(1)}s has no pitch — skipped`);
      continue;
    }
    let best: { fret: number; err: number } | null = null;
    for (let fr = prevFret; fr <= Math.min(FRET_MAX, prevFret + FRET_JUMP_MAX); fr++) {
      const err = Math.abs(cents(f, NOMINAL_OPEN[s]! * Math.pow(2, fr / 12)));
      if (best === null || err < best.err) best = { fret: fr, err };
    }
    if (best === null || best.err > MAX_ALIGN_ERR_CENTS) {
      warnings.push(
        `string ${s}: pluck ${plucks[i]!.idx} @${plucks[i]!.onsetSec.toFixed(1)}s = ${f.toFixed(1)} Hz ` +
          `is ${best ? best.err.toFixed(0) : "∞"} ¢ from frets ${prevFret}–${Math.min(FRET_MAX, prevFret + FRET_JUMP_MAX)} — skipped`
      );
      continue;
    }
    labeled.push({ pluckIdx: i, string: s, fret: best.fret });
    if (best.fret === 0) openVals.push(f);
    prevFret = best.fret;
  }

  if (openVals.length === 0) {
    warnings.push(`string ${s}: no open plucks labeled — string dropped`);
    continue;
  }
  const ref = median(openVals);
  if (!nearOpen(ref, s, OPEN_TOLERANCE_CENTS)) {
    warnings.push(
      `string ${s}: run open ${ref.toFixed(2)} Hz is ${Math.abs(cents(ref, NOMINAL_OPEN[s]!)).toFixed(0)} ¢ from nominal — string dropped`
    );
    continue;
  }
  stringRef.set(s, ref);
}

console.log(
  `runs: ${runs.map((r) => `str${r.string}:${r.indices.length}`).join(" ")}, ` +
    `labeled: ${labeled.length}/${plucks.length}, ` +
    `refs: ${[...stringRef].map(([s, f]) => `${s}:${f.toFixed(2)}`).join(" ")}`
);

// ------------------------------------------------- 4. full fit per pluck
interface NoteFit {
  pluckIdx: number;
  string: number;
  fret: number;
  fHz: number;
  asymptoteReliable: boolean;
  tauSec: number;
  rmseCents: number;
  peakAmplitude: number;
  fallback: boolean;
}

let droppedOffTarget = 0;
/** Fit one pluck's relaxation curve around `expected`; null if unusable. */
const fitPluck = (pluckIdx: number, string: number, fret: number, ref: number): NoteFit | null => {
  const p = plucks[pluckIdx]!;
  const expected = ref * Math.pow(2, fret / 12);
  const half = Math.pow(2, 130 / 1200);
  let fHz = NaN;
  let asymptoteReliable = false;
  let tauSec = NaN;
  let rmseCents = NaN;
  let fallback = false;
  try {
    const frames = estimatePitchTrajectory(x.subarray(p.start, p.end), {
      sampleRate: sr,
      minFreqHz: expected / half,
      maxFreqHz: expected * half,
      inharmonicityB: 0.0002,
      hopDurationSec: 0.01,
    });
    if (frames.length < 8) throw new Error(`only ${frames.length} frames`);
    const fit = fitPitchRelaxation(frames);
    fHz = fit.fIntonationHz;
    asymptoteReliable = fit.asymptoteReliable;
    tauSec = fit.tauSec;
    rmseCents = fit.rmseCents;
  } catch (e) {
    fHz = refinedF0.get(pluckIdx) ?? NaN;
    fallback = true;
    warnings.push(
      `string ${string} fret ${fret} @${p.onsetSec.toFixed(1)}s: ` +
        `fit failed (${e instanceof Error ? e.message : e}) — string-range f0 used`
    );
  }
  if (!Number.isFinite(fHz) || Math.abs(cents(fHz, expected)) > 150) {
    droppedOffTarget++;
    warnings.push(
      `string ${string} fret ${fret} @${p.onsetSec.toFixed(1)}s: ` +
        `f=${Number.isFinite(fHz) ? fHz.toFixed(1) : "NaN"} Hz is ` +
        `${Number.isFinite(fHz) ? Math.abs(cents(fHz, expected)).toFixed(0) : "?"} ¢ from ` +
        `target ${expected.toFixed(1)} Hz — dropped`
    );
    return null;
  }
  return {
    pluckIdx,
    string,
    fret,
    fHz,
    asymptoteReliable,
    tauSec,
    rmseCents,
    peakAmplitude: p.peakAmplitude,
    fallback,
  };
};

const fits: NoteFit[] = [];
for (let k = 0; k < labeled.length; k++) {
  const lab = labeled[k]!;
  const ref = stringRef.get(lab.string);
  if (ref === undefined) continue;
  const fit = fitPluck(lab.pluckIdx, lab.string, lab.fret, ref);
  if (fit !== null) fits.push(fit);
  if ((k + 1) % 100 === 0) console.log(`  fit ${k + 1}/${labeled.length}`);
}

// 4b. The first pass snaps on the string-range rough f0, which can be off
// by a full semitone on a bad measure. Re-snap with the fitted pitches
// (far more accurate) on the measured open ladder, then refit whatever
// moves. Same constraints as the first pass: never go backwards, at most
// +2 frets, <= 100 cents, else leave the label alone.
let relabeled = 0;
for (const s of STRING_ORDER) {
  const ref = stringRef.get(s);
  if (ref === undefined) continue;
  const list = fits.filter((f) => f.string === s).sort((a, b) => a.pluckIdx - b.pluckIdx);
  let prevFret = 0;
  for (const f of list) {
    let best: { fret: number; err: number } | null = null;
    for (let fr = prevFret; fr <= Math.min(FRET_MAX, prevFret + FRET_JUMP_MAX); fr++) {
      const err = Math.abs(cents(f.fHz, ref * Math.pow(2, fr / 12)));
      if (best === null || err < best.err) best = { fret: fr, err };
    }
    if (best === null || best.err > MAX_ALIGN_ERR_CENTS) continue;
    if (best.fret !== f.fret) {
      const again = fitPluck(f.pluckIdx, s, best.fret, ref);
      if (again === null) continue;
      warnings.push(
        `string ${s}: pluck ${plucks[f.pluckIdx]!.idx} @${plucks[f.pluckIdx]!.onsetSec.toFixed(1)}s ` +
          `re-labeled fret ${f.fret} -> ${best.fret}`
      );
      fits[fits.indexOf(f)] = again;
      relabeled++;
    }
    prevFret = best.fret;
  }
}
if (relabeled > 0) console.log(`re-labeled ${relabeled} pluck(s) from the fitted pitches`);

// ------------------------------------------------------- 5. aggregate
interface FretRow {
  fret: number;
  reps: number;
  measuredHz: number;
  centsError: number;
}
const perString = new Map<number, FretRow[]>();
const openRefs = new Map<number, number>();
const diag = new Map<number, { asymptote: number; total: number; fallback: number }>();

for (const s of STRING_ORDER) {
  const openVals = fits.filter((f) => f.string === s && f.fret === 0).map((f) => f.fHz);
  if (openVals.length === 0) continue;
  const openRef = median(openVals);
  openRefs.set(s, openRef);

  const frets: FretRow[] = [];
  for (let fret = 0; fret <= FRET_MAX; fret++) {
    const vals = fits.filter((f) => f.string === s && f.fret === fret);
    if (vals.length === 0) continue;
    frets.push({
      fret,
      reps: vals.length,
      measuredHz: median(vals.map((v) => v.fHz)),
      centsError: cents(median(vals.map((v) => v.fHz)), openRef * Math.pow(2, fret / 12)),
    });
  }
  perString.set(s, frets);
  const of = fits.filter((f) => f.string === s);
  diag.set(s, {
    asymptote: of.filter((f) => f.asymptoteReliable).length,
    total: of.length,
    fallback: of.filter((f) => f.fallback).length,
  });
}

// ---------------------------------------------------------- 6. compensation
interface CompRow {
  string: number;
  deltaSMm: number;
  rmsBefore: number;
  rmsAfter: number;
  fretsUsed: number[];
}
const comps: CompRow[] = [];
for (const s of STRING_ORDER) {
  const frets = perString.get(s);
  if (!frets || frets.length < 2) continue;
  try {
    const c = computeSaddleCompensation(
      frets.filter((f) => f.fret >= 1).map((f) => ({ fret: f.fret, centsError: f.centsError })),
      SCALE_MM
    );
    comps.push({
      string: s,
      deltaSMm: c.deltaSMm,
      rmsBefore: c.rmsCentsBefore,
      rmsAfter: c.rmsCentsAfter,
      fretsUsed: [...c.fretsUsed],
    });
  } catch (e) {
    warnings.push(`string ${s}: compensation failed: ${e instanceof Error ? e.message : e}`);
  }
}

// --------------------------------------------------------------- 7. output
const fmt = (v: number, d = 1): string =>
  Number.isFinite(v) ? (v >= 0 ? `+${v.toFixed(d)}` : v.toFixed(d)) : " -- ";

console.log("");
console.log(
  `intonation vs ET-from-open (cents), scale ${SCALE_MM} mm, ` +
    `open refs: ${[...openRefs].map(([s, f]) => `${s}=${f.toFixed(3)}Hz`).join("  ")}`
);
console.log("");
const header = "fret |" + STRING_ORDER.map((s) => `  str${s}  `).join("|") + "|";
console.log(header);
console.log("-".repeat(header.length));
for (let fret = 0; fret <= FRET_MAX; fret++) {
  const cells = STRING_ORDER.map((s) => {
    const row = perString.get(s)?.find((r) => r.fret === fret);
    if (!row) return "   --   ";
    const c = fmt(row.centsError, 1);
    const rep = row.reps > 1 ? `(${row.reps})` : "   ";
    return `${c.padStart(6)}${rep}`.slice(0, 9);
  });
  console.log(`${String(fret).padStart(4)} |${cells.join("|")}|`);
}

console.log("");
console.log(`saddle compensation (scale ${SCALE_MM} mm, + = move toward tailpiece):`);
for (const c of comps) {
  console.log(
    `  string ${c.string}: ΔS = ${c.deltaSMm >= 0 ? "+" : ""}${c.deltaSMm.toFixed(3)} mm  ` +
      `RMS ${c.rmsBefore.toFixed(1)} → ${c.rmsAfter.toFixed(1)} ¢  ` +
      `(frets ${c.fretsUsed[0]}–${c.fretsUsed[c.fretsUsed.length - 1]}, n=${c.fretsUsed.length})`
  );
}

console.log("");
console.log("per-string summary:");
for (const s of STRING_ORDER) {
  const frets = perString.get(s);
  if (!frets) continue;
  const fr = frets.filter((f) => f.fret >= 1);
  const vals = fr.map((f) => f.centsError);
  const rms = Math.sqrt(vals.reduce((a, v) => a + v * v, 0) / Math.max(1, vals.length));
  const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const lo = fr.filter((f) => f.fret <= 5).map((f) => f.centsError);
  const hi = fr.filter((f) => f.fret >= 17).map((f) => f.centsError);
  const d = diag.get(s);
  const comp = comps.find((c) => c.string === s);
  const missing: number[] = [];
  for (let f = 0; f <= FRET_MAX; f++) if (!frets.some((r) => r.fret === f)) missing.push(f);
  console.log(
    `  string ${s}: ${fr.length} frets${missing.length ? ` (missing ${missing.join(",")})` : ""}, ` +
      `RMS ${rms.toFixed(1)} ¢, mean(1–5) ${fmt(mean(lo))} ¢, mean(17–22) ${fmt(mean(hi))} ¢, ` +
      `ΔS ${comp ? `${comp.deltaSMm >= 0 ? "+" : ""}${comp.deltaSMm.toFixed(2)} mm` : "n/a"}, ` +
      `fits ${d?.asymptote ?? 0}/${d?.total ?? 0} asymptote, ${d?.fallback ?? 0} fallback`
  );
}

for (const w of warnings) console.warn(`warning: ${w}`);

// ------------------------------------------------------------- 8. write out
const json = {
  guitar: WAV.split("/").pop()!.replace(/\.wav$/i, ""),
  sourceWav: WAV,
  generatedAtIso: new Date().toISOString(),
  scaleLengthMm: SCALE_MM,
  plucksDetected: plucks.length,
  plucksLabeled: labeled.length,
  plucksFit: fits.length,
  plucksDroppedOffTarget: droppedOffTarget,
  notes: [
    `onsetDetector=30ms HPF-RMS rise, threshold ${ROLL_FRAC}x local max rise over ${ROLL_WIN_SEC}s, refractory 0.18s`,
    `protocol=frets 0-${FRET_MAX}, ~3 reps per fret, string order 6->1`,
    `openRefsHz=${JSON.stringify(Object.fromEntries(openRefs))}`,
  ],
  strings: STRING_ORDER.filter((s) => perString.has(s)).map((s) => ({
    string: s,
    openHz: openRefs.get(s)!,
    frets: perString.get(s)!,
    compensation: comps.find((c) => c.string === s) ?? null,
    diagnostics: diag.get(s)!,
  })),
  warnings,
};
await Bun.write(`${OUT_PREFIX}.json`, JSON.stringify(json, null, 2));

const csvLines = ["string,fret,reps,open_hz,target_hz,measured_hz,cents_error"];
for (const s of STRING_ORDER) {
  const frets = perString.get(s);
  if (!frets) continue;
  const openRef = openRefs.get(s)!;
  for (const r of frets) {
    csvLines.push(
      [
        s,
        r.fret,
        r.reps,
        openRef.toFixed(6),
        (openRef * Math.pow(2, r.fret / 12)).toFixed(6),
        r.measuredHz.toFixed(6),
        r.centsError.toFixed(4),
      ].join(",")
    );
  }
}
await Bun.write(`${OUT_PREFIX}.csv`, csvLines.join("\n") + "\n");

const pluckLines = [
  "pluck_idx,onset_sec,string,fret,f_fit_hz,refined_f0_hz,expected_hz,cents_vs_fret,asymptote,tau_sec,rmse_cents,fallback",
];
for (const f of fits) {
  const ref = openRefs.get(f.string);
  if (ref === undefined) continue;
  const expected = ref * Math.pow(2, f.fret / 12);
  pluckLines.push(
    [
      plucks[f.pluckIdx]!.idx,
      plucks[f.pluckIdx]!.onsetSec.toFixed(3),
      f.string,
      f.fret,
      f.fHz.toFixed(4),
      (refinedF0.get(f.pluckIdx) ?? NaN).toFixed(4),
      expected.toFixed(4),
      cents(f.fHz, expected).toFixed(2),
      f.asymptoteReliable ? 1 : 0,
      Number.isFinite(f.tauSec) ? f.tauSec.toFixed(3) : "",
      Number.isFinite(f.rmseCents) ? f.rmseCents.toFixed(2) : "",
      f.fallback ? 1 : 0,
    ].join(",")
  );
}
await Bun.write(`${OUT_PREFIX}.plucks.csv`, pluckLines.join("\n") + "\n");

console.log(`\nwrote ${OUT_PREFIX}.json, ${OUT_PREFIX}.csv, ${OUT_PREFIX}.plucks.csv`);
