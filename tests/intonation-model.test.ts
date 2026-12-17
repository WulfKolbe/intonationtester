/**
 * Stage 4 verification: exponential pitch-relaxation fit, A_peak²
 * amplitude coupling regression, and equal-temperament fret targets.
 */

import { describe, expect, test } from "bun:test";
import {
  buildFretIntonation,
  centsError,
  fitAmplitudeCoupling,
  fitPitchRelaxation,
  fretTargetHz,
} from "../src/analysis/intonation-model";
import type { PitchFrame } from "../src/dsp/pitch-estimator";

function synthFrames(
  fInf: number,
  dF0: number,
  tau: number,
  count = 80
): PitchFrame[] {
  const frames: PitchFrame[] = [];
  for (let i = 0; i < count; i++) {
    const timeSec = 0.02 + i * 0.01;
    const f0Hz = fInf + dF0 * Math.exp(-timeSec / tau);
    frames.push({
      frameIndex: i,
      timeSec,
      tauSamples: 48000 / f0Hz,
      f0Hz,
      centsFromTarget: 0,
      rmsAmplitude: 0.3 * Math.exp(-timeSec / 1.2),
      aperiodicity: 0.05,
      correlation: 0.99,
      harmonicSupport: 0.98,
    });
  }
  return frames;
}

describe("Pitch relaxation fit", () => {
  test("recovers f_inf, deltaF0, and tau from synthetic frames", () => {
    const trueFInf = 110.0;
    const trueDF0 = 1.8;
    const trueTau = 0.35;

    const frames = synthFrames(trueFInf, trueDF0, trueTau);
    const fit = fitPitchRelaxation(frames);

    expect(Math.abs(1200 * Math.log2(fit.fInfHz / trueFInf))).toBeLessThan(1.0);
    expect(Math.abs(fit.deltaF0Hz - trueDF0)).toBeLessThan(0.25);
    expect(Math.abs(fit.tauSec - trueTau)).toBeLessThan(0.05);
    expect(fit.rmseCents).toBeLessThan(2.0);
  });

  test("throws with too few frames", () => {
    expect(() => fitPitchRelaxation(synthFrames(110, 1, 0.3).slice(0, 3))).toThrow(
      /Need >= 6/
    );
  });

  test("ignores quiet damped release-tail frames with shifted pitch", () => {
    const active = synthFrames(616.0, 0.2, 0.2, 12);
    // Append 18 quiet (-30 dB RMS) tail frames sitting 80 cents flat (e.g., finger lift)
    const tail: PitchFrame[] = Array.from({ length: 18 }, (_, i) => ({
      frameIndex: 12 + i,
      timeSec: 0.02 + (12 + i) * 0.01,
      tauSamples: 48000 / 585,
      f0Hz: 585.0,
      centsFromTarget: 0,
      rmsAmplitude: 0.002,
      aperiodicity: 0.04,
      correlation: 0.95,
      harmonicSupport: 0.9,
    }));
    const fit = fitPitchRelaxation([...active, ...tail]);
    expect(Math.abs(1200 * Math.log2(fit.fIntonationHz / 616.0))).toBeLessThan(2.0);
  });
});

describe("Amplitude coupling regression", () => {
  test("recovers alpha and beta from dF0 = alpha·A² + beta", () => {
    const trueAlpha = 4.5;
    const trueBeta = 0.4;
    const peaks = [0.2, 0.35, 0.5, 0.65, 0.8];
    const dF0s = peaks.map((a) => trueAlpha * a * a + trueBeta);

    const fit = fitAmplitudeCoupling(peaks, dF0s);

    expect(fit.alpha).toBeCloseTo(trueAlpha, 6);
    expect(fit.beta).toBeCloseTo(trueBeta, 6);
    expect(fit.rSquared).toBeCloseTo(1.0, 6);
  });

  test("throws with fewer than 2 plucks", () => {
    expect(() => fitAmplitudeCoupling([0.5], [1.0])).toThrow(/>= 2/);
  });
});

describe("Fret targets and intonation report rows", () => {
  test("fretTargetHz follows 2^(n/12)", () => {
    expect(fretTargetHz(82.4069, 0)).toBeCloseTo(82.4069, 4);
    expect(fretTargetHz(82.4069, 12)).toBeCloseTo(164.8138, 3);
    expect(fretTargetHz(82.4069, 5)).toBeCloseTo(110.0, 1);
  });

  test("centsError is 0 at target and +100 at one semitone up", () => {
    expect(centsError(440, 440)).toBeCloseTo(0, 9);
    expect(centsError(440 * Math.pow(2, 1 / 12), 440)).toBeCloseTo(100, 6);
    expect(centsError(440 * Math.pow(2, -1 / 12), 440)).toBeCloseTo(-100, 6);
  });

  test("buildFretIntonation reports sharp/flat correctly", () => {
    const fit = {
      fInfHz: 111.0,
      deltaF0Hz: 1.5,
      tauSec: 0.3,
      rmseCents: 0.4,
      converged: true,
      fMedianHz: 111.2,
      fIntonationHz: 111.0,
      asymptoteReliable: true,
    };
    // fret 5 on A2=110 open target... using open 110: target fret 0 = 110
    const row = buildFretIntonation(0, 110, fit, 0.5);
    expect(row.centsError).toBeGreaterThan(0);
    expect(row.centsError).toBeCloseTo(centsError(111, 110), 6);
    expect(row.glideAlpha).toBeCloseTo(1.5 / 111, 6);
  });
});
