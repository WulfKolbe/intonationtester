/**
 * Phase-integrated synthetic benchmark for per-partial tracking and the
 * joint stiff-string glide fit (fInf, B, alpha, tau) under additive noise.
 */

import { describe, expect, test } from "bun:test";
import {
  fitJointStiffStringGlide,
  trackPartialsOverTime,
} from "../src/dsp/partial-glide-estimator";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianNoise(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

describe("Per-Partial Pitch Glide & Inharmonicity Estimator", () => {
  test("recovers f_inf, B, alpha, and tau from phase-integrated noisy multi-partial tone", () => {
    const sampleRate = 48000;
    const durationSec = 1.2;
    const totalSamples = Math.round(sampleRate * durationSec);

    const trueFInf = 110.0;
    const trueB = 2.5e-4;
    const trueAlpha = 0.02;
    const trueTau = 0.25;
    const noiseSigma = 0.002;

    const amplitudes = [1.0, 0.7, 0.45, 0.25];
    const phases = new Float64Array(amplitudes.length);
    const signal = new Float64Array(totalSamples);
    const rng = mulberry32(42);

    for (let n = 0; n < totalSamples; n++) {
      const t = n / sampleRate;
      const ampDecay = Math.exp(-t / 1.5);
      const glideFactor = 1.0 + trueAlpha * Math.exp(-t / trueTau);
      let s = 0.0;

      for (let idx = 0; idx < amplitudes.length; idx++) {
        const k = idx + 1;
        const instFreq = trueFInf * k * Math.sqrt(1.0 + trueB * k * k) * glideFactor;
        phases[idx] = phases[idx]! + ((2.0 * Math.PI) / sampleRate) * instFreq;
        s += amplitudes[idx]! * Math.exp((-t * (k - 1)) / 3.0) * Math.sin(phases[idx]!);
      }

      signal[n] = ampDecay * s + noiseSigma * gaussianNoise(rng);
    }

    const partials = trackPartialsOverTime(signal, {
      sampleRate,
      minFreqHz: 90,
      maxFreqHz: 140,
      numPartials: 4,
      frameDurationSec: 0.04,
      hopDurationSec: 0.01,
      initialBGuess: 1e-4,
    });

    const fit = fitJointStiffStringGlide(partials, {
      onsetTimeSec: 0,
      skipInitialSec: 0.025,
    });

    const fInfErrorCents = Math.abs(1200 * Math.log2(fit.fInfFundamentalHz / trueFInf));
    expect(fInfErrorCents).toBeLessThan(0.25);
    expect(Math.abs(fit.inharmonicityB - trueB)).toBeLessThan(1.5e-4);
    expect(Math.abs(fit.glideAlpha - trueAlpha)).toBeLessThan(0.005);
    expect(Math.abs(fit.tauSec - trueTau)).toBeLessThan(0.08);
  });

  test("coarseSeedF0Hz finds fundamental of a stationary tone", () => {
    const sampleRate = 48000;
    const f0 = 196.0; // G3
    const n = 2048;
    const sig = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate;
      sig[i] = 0.5 * Math.sin(2 * Math.PI * f0 * t) + 0.25 * Math.sin(4 * Math.PI * f0 * t);
    }
    // coarseSeedF0Hz is exported for seeding; verify via trackPartials instead
    const obs = trackPartialsOverTime(sig, {
      sampleRate,
      minFreqHz: 150,
      maxFreqHz: 250,
      numPartials: 2,
      frameDurationSec: 0.04,
      hopDurationSec: 0.01,
    });
    expect(obs.length).toBeGreaterThan(0);
    const k1 = obs.filter((o) => o.harmonicIndex === 1);
    const meanF1 = k1.reduce((a, o) => a + o.freqHz, 0) / k1.length;
    expect(Math.abs(1200 * Math.log2(meanF1 / f0))).toBeLessThan(20);
  });
});
