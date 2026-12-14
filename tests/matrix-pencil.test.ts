/**
 * Hua–Sarkar Matrix Pencil: recover frequency and damping of a synthetic
 * band-isolated damped real sinusoid with known ground truth.
 */

import { describe, expect, test } from "bun:test";
import { estimatePartialMatrixPencil } from "../src/dsp/matrix-pencil-partial";

function synthDamped(
  sampleRate: number,
  durationSec: number,
  freqHz: number,
  dampingPerSec: number,
  amplitude = 1.0,
  phase = 0.3
): Float64Array {
  const n = Math.round(sampleRate * durationSec);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    out[i] = amplitude * Math.exp(-dampingPerSec * t) * Math.cos(2 * Math.PI * freqHz * t + phase);
  }
  return out;
}

describe("Matrix Pencil (Hua–Sarkar) partial estimator", () => {
  test("recovers frequency of a noiseless damped sinusoid within 0.1 Hz", () => {
    const sampleRate = 48000;
    const trueFreq = 440.0;
    const trueDamping = 8.0; // 1/e amplitude in 125 ms
    const win = synthDamped(sampleRate, 0.03, trueFreq, trueDamping);

    const est = estimatePartialMatrixPencil(win, sampleRate);

    expect(Math.abs(est.freqHz - trueFreq)).toBeLessThan(0.1);
    expect(Math.abs(est.dampingPerSec - trueDamping)).toBeLessThan(1.0);
    expect(est.residualNrmse).toBeLessThan(0.05);
  });

  test("recovers frequency of a second partial (880 Hz) within 0.2 Hz", () => {
    const sampleRate = 48000;
    const win = synthDamped(sampleRate, 0.025, 880.0, 12.0, 0.7, -0.8);
    const est = estimatePartialMatrixPencil(win, sampleRate);
    expect(Math.abs(est.freqHz - 880.0)).toBeLessThan(0.2);
  });

  test("rejects windows shorter than 16 samples", () => {
    expect(() => estimatePartialMatrixPencil(new Float64Array(8), 48000)).toThrow(
      /too short/
    );
  });

  test("pole magnitude matches exp(-alpha/fs)", () => {
    const sampleRate = 48000;
    const damping = 5.0;
    const win = synthDamped(sampleRate, 0.03, 300.0, damping);
    const est = estimatePartialMatrixPencil(win, sampleRate);
    const expectedMag = Math.exp(-damping / sampleRate);
    expect(est.poleMagnitude).toBeCloseTo(expectedMag, 5);
  });
});
