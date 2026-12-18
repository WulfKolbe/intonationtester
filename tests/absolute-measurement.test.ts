/**
 * Absolute-measurement verification on the full analyze chain.
 *
 * Ground truth: synthetic steady tones (same family as `ffmpeg -f lavfi -i
 * "sine=..."` exports) whose fretted frequencies carry the exact cents error
 * of a saddle sitting 1.5 mm too close to the nut. The chain under test —
 * segmentation → pitch frames → relaxation fit → report cents → saddle ΔS —
 * must recover the injected pattern precisely:
 *
 *   c_n = 1200 · log2( (1 − d/L0) / (1 − d/L_n0) ),  L_n0 = L0·2^(−n/12)
 *
 * which is exactly `residualCents(L0, n, 0, −d)` (a saddle move of −d creates
 * this pattern; the fit must return ΔS ≈ +d).
 */

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeWav } from "../src/io/wav-reader";
import { segmentNotes } from "../src/dsp/segmentation";
import { estimatePitchTrajectory } from "../src/dsp/pitch-estimator";
import { buildFretIntonation, fitPitchRelaxation } from "../src/analysis/intonation-model";
import { computeSaddleCompensation } from "../src/analysis/compensation";

const SR = 44100;
const SCALE_MM = 647.7;
const SADDLE_ERROR_MM = 1.5;
const OPEN_HZ = 82.4069;
const FRETS = [0, 3, 6, 9, 12];

function encodeWav16(samples: Float64Array, sampleRate: number): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  view.setUint32(0, 0x52494646, false);
  view.setUint32(4, 36 + dataBytes, true);
  view.setUint32(8, 0x57415645, false);
  view.setUint32(12, 0x666d7420, false);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461, false);
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return buf;
}

/** Exact cents error of fret n on a guitar whose saddle sits d mm too close. */
function injectedCents(fret: number): number {
  if (fret === 0) return 0;
  const ln0 = SCALE_MM * Math.pow(2, -fret / 12);
  return (
    1200 *
    Math.log2((1 - SADDLE_ERROR_MM / SCALE_MM) / (1 - SADDLE_ERROR_MM / ln0))
  );
}

/** ffmpeg-style steady sine with lead-in silence, 16-bit WAV round-trip. */
function synthToneWav(freqHz: number, leadSec = 0.4, durSec = 3): ArrayBuffer {
  const n = Math.round(SR * (leadSec + durSec));
  const samples = new Float64Array(n);
  const start = Math.round(leadSec * SR);
  for (let i = start; i < n; i++) {
    samples[i] = 0.4 * Math.sin((2 * Math.PI * freqHz * (i - start)) / SR);
  }
  return encodeWav16(samples, SR);
}

/** Mirrors cli.ts analyzeNote: ±130 cent window, guitar inharmonicity B. */
function analyzeNoteLikeCli(
  note: Float64Array,
  expectedHz: number | null
): ReturnType<typeof fitPitchRelaxation> {
  const minHz = 70;
  const windowCents = 130;
  const half = Math.pow(2, windowCents / 1200);
  const frames = estimatePitchTrajectory(note, {
    sampleRate: SR,
    minFreqHz: expectedHz === null ? minHz : expectedHz / half,
    maxFreqHz: expectedHz === null ? minHz * 2.2 : expectedHz * half,
    inharmonicityB: 0.0002,
  });
  expect(frames.length).toBeGreaterThanOrEqual(8);
  return fitPitchRelaxation(frames);
}

describe("Absolute measurement vs injected saddle error", () => {
  test("recovers per-fret cents and saddle ΔS from synthetic tones", async () => {
    const frets: number[] = [];
    const errors: number[] = [];
    let openMeasuredHz = 0;

    for (const fret of FRETS) {
      const trueHz = OPEN_HZ * Math.pow(2, fret / 12) * Math.pow(2, injectedCents(fret) / 1200);
      const decoded = decodeWav(synthToneWav(trueHz));

      const segments = segmentNotes(decoded.samples, {
        sampleRate: SR,
        noiseWindowSec: 0.08,
        minNoteDurSec: 0.15,
      });
      expect(segments).toHaveLength(1);
      const seg = segments[0]!;

      const expected = openMeasuredHz === 0 ? null : openMeasuredHz * Math.pow(2, fret / 12);
      const note = decoded.samples.subarray(seg.startIndex, seg.endIndex);
      const fit = analyzeNoteLikeCli(note, expected);
      if (fret === 0) openMeasuredHz = fit.fIntonationHz;

      const fInt = buildFretIntonation(fret, openMeasuredHz, fit, seg.peakAmplitude);
      frets.push(fInt.fret);
      errors.push(fInt.centsError);
    }

    // Open-string reference itself: absolute pitch within 0.1 cent
    expect(Math.abs(1200 * Math.log2(openMeasuredHz / OPEN_HZ))).toBeLessThan(0.1);

    // Per-fret report cents must match the injected ground truth
    for (let i = 0; i < FRETS.length; i++) {
      const dev = errors[i]! - injectedCents(FRETS[i]!);
      expect(Math.abs(dev)).toBeLessThan(0.25);
    }

    // Saddle fit must return the injected 1.5 mm within 0.1 mm
    const comp = computeSaddleCompensation(
      frets.map((f, i) => ({ fret: f, centsError: errors[i]! })),
      SCALE_MM
    );
    expect(Math.abs(comp.deltaSMm - SADDLE_ERROR_MM)).toBeLessThan(0.1);
    expect(comp.rmsCentsAfter).toBeLessThan(0.3);
  }, 120000);

  test("detects a steady tone that starts mid-file without lead-in silence", async () => {
    // Bare `ffmpeg -f lavfi -i sine=...` export: onset at t=0.
    const n = Math.round(SR * 2);
    const samples = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      samples[i] = 0.4 * Math.sin((2 * Math.PI * 110 * i) / SR);
    }
    const segments = segmentNotes(samples, { sampleRate: SR, noiseWindowSec: 0.08 });
    expect(segments).toHaveLength(1);
    expect(segments[0]!.startIndex / SR).toBeLessThan(0.05);
    expect(segments[0]!.offsetSec).toBeGreaterThan(1.9);
  });

  test("analyze CLI refuses to write a report when the fret-0 reference is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "intonation-ref-"));
    try {
      const refPath = join(dir, "ref.wav");
      const fret1Path = join(dir, "fret1.wav");
      const outPrefix = join(dir, "report");
      await Bun.write(refPath, encodeWav16(new Float64Array(Math.round(SR * 2)), SR));
      await Bun.write(fret1Path, synthToneWav(OPEN_HZ * Math.pow(2, 1 / 12)));

      const proc = Bun.spawn(
        [
          process.execPath,
          "src/cli.ts",
          "analyze",
          refPath,
          fret1Path,
          "--fret-start",
          "0",
          "--out-prefix",
          outPrefix,
        ],
        { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" }
      );
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);

      expect(code).toBe(1);
      expect(stderr + stdout).toContain("reference note (fret 0)");
      expect(existsSync(`${outPrefix}.json`)).toBe(false);
      expect(existsSync(`${outPrefix}.csv`)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});
