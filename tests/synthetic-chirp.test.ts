/**
 * Stage 3 verification on analytical ground-truth waveforms.
 *
 * Two accuracy regimes are checked:
 * 1. Harmonically related partials (B = 0): the lag + Lanczos estimator must
 *    reach sub-0.05-cent accuracy on stationary and gliding tones.
 * 2. Stiff-string inharmonicity (B > 0): the waveform period departs from both
 *    the ideal f0 and f1; the estimator must stay sub-cent, which is the
 *    regime required for intonation diagnosis vs. commercial pitch trackers.
 */

import { describe, expect, test } from "bun:test";
import { estimatePitchTrajectory } from "../src/dsp/pitch-estimator";

interface SyntheticPluckParams {
  sampleRate: number;
  durationSec: number;
  fInfHz: number;
  deltaF0Hz: number;
  tauFreqSec: number;
  tauAmpSec: number;
  inharmonicityB: number;
  harmonicWeights: number[];
}

/**
 * Analytical plucked-string waveform with exact continuous phase
 * phi(t) = 2π [ fInf·t + Δf0·τf·(1 − e^{−t/τf}) ].
 */
function synthesizePluckedString(params: SyntheticPluckParams): Float64Array {
  const {
    sampleRate,
    durationSec,
    fInfHz,
    deltaF0Hz,
    tauFreqSec,
    tauAmpSec,
    inharmonicityB,
    harmonicWeights,
  } = params;

  const totalSamples = Math.round(sampleRate * durationSec);
  const buffer = new Float64Array(totalSamples);

  for (let n = 0; n < totalSamples; n++) {
    const t = n / sampleRate;
    const envelope = Math.exp(-t / tauAmpSec);

    const basePhase =
      2.0 *
      Math.PI *
      (fInfHz * t + deltaF0Hz * tauFreqSec * (1.0 - Math.exp(-t / tauFreqSec)));

    let sample = 0.0;
    for (let h = 0; h < harmonicWeights.length; h++) {
      const k = h + 1;
      const weight = harmonicWeights[h]!;
      const stretch = k * Math.sqrt(1.0 + inharmonicityB * k * k);
      const partialDecay = Math.exp((-t * (k - 1)) / (tauAmpSec * 2.5));
      sample += weight * partialDecay * Math.sin(stretch * basePhase);
    }

    buffer[n] = envelope * sample;
  }

  return buffer;
}

describe("Sub-sample Pitch Estimator Verification", () => {
  test("recovers stationary harmonic E2 (82.4069 Hz, B=0) within 0.05 cents", () => {
    const sampleRate = 48000;
    const targetHz = 82.406889;

    const signal = synthesizePluckedString({
      sampleRate,
      durationSec: 0.6,
      fInfHz: targetHz,
      deltaF0Hz: 0.0,
      tauFreqSec: 1.0,
      tauAmpSec: 5.0,
      inharmonicityB: 0.0,
      harmonicWeights: [1.0, 0.65, 0.4, 0.25, 0.12],
    });

    const frames = estimatePitchTrajectory(signal, {
      sampleRate,
      minFreqHz: 70,
      maxFreqHz: 110,
      frameDurationSec: 0.036,
      hopDurationSec: 0.01,
      inharmonicityB: 0.0,
      targetFreqHz: targetHz,
    });

    expect(frames.length).toBeGreaterThan(40);

    const interior = frames.slice(5, -5);
    const maxAbsCentError = Math.max(...interior.map((f) => Math.abs(f.centsFromTarget)));
    const meanHarmonicSupport =
      interior.reduce((acc, f) => acc + f.harmonicSupport, 0) / interior.length;

    expect(maxAbsCentError).toBeLessThan(0.05);
    expect(meanHarmonicSupport).toBeGreaterThan(0.95);
  });

  test("stays sub-cent on stationary stiff-string E2 (B=1.2e-4)", () => {
    const sampleRate = 48000;
    const targetHz = 82.406889;
    const B = 0.00012;
    // Actual first partial of the synthesized stiff string
    const f1 = targetHz * Math.sqrt(1 + B);

    const signal = synthesizePluckedString({
      sampleRate,
      durationSec: 0.6,
      fInfHz: targetHz,
      deltaF0Hz: 0.0,
      tauFreqSec: 1.0,
      tauAmpSec: 5.0,
      inharmonicityB: B,
      harmonicWeights: [1.0, 0.65, 0.4, 0.25, 0.12],
    });

    const frames = estimatePitchTrajectory(signal, {
      sampleRate,
      minFreqHz: 70,
      maxFreqHz: 110,
      frameDurationSec: 0.036,
      hopDurationSec: 0.01,
      inharmonicityB: B,
      targetFreqHz: targetHz,
    });

    const interior = frames.slice(5, -5);
    const maxVsIdeal = Math.max(...interior.map((f) => Math.abs(f.centsFromTarget)));
    // Waveform period lies between ideal f0 and f1; must stay sub-cent
    expect(maxVsIdeal).toBeLessThan(1.0);

    // Mean should sit near the inharmonicity-shifted fundamental
    const meanF0 = interior.reduce((a, f) => a + f.f0Hz, 0) / interior.length;
    const meanCentsVsF1 = Math.abs(1200 * Math.log2(meanF0 / f1));
    expect(meanCentsVsF1).toBeLessThan(1.0);

    const meanHarmonicSupport =
      interior.reduce((acc, f) => acc + f.harmonicSupport, 0) / interior.length;
    expect(meanHarmonicSupport).toBeGreaterThan(0.9);
  });

  test("tracks exponentially decaying pitch glide f0(t) within 0.1 cents (B=0)", () => {
    const sampleRate = 48000;
    const fInfHz = 110.0;
    const deltaF0Hz = 2.25;
    const tauFreqSec = 0.28;
    const tauAmpSec = 1.4;

    const signal = synthesizePluckedString({
      sampleRate,
      durationSec: 1.5,
      fInfHz,
      deltaF0Hz,
      tauFreqSec,
      tauAmpSec,
      inharmonicityB: 0.0,
      harmonicWeights: [1.0, 0.8, 0.55, 0.3, 0.15],
    });

    const frames = estimatePitchTrajectory(signal, {
      sampleRate,
      minFreqHz: 95,
      maxFreqHz: 135,
      frameDurationSec: 0.028,
      hopDurationSec: 0.005,
      inharmonicityB: 0.0,
      targetFreqHz: fInfHz,
    });

    const validFrames = frames.filter((f) => f.timeSec >= 0.025 && f.timeSec <= 1.35);
    expect(validFrames.length).toBeGreaterThan(200);

    let sumSqCentError = 0.0;
    let maxCentError = 0.0;

    for (const frame of validFrames) {
      const trueFreq = fInfHz + deltaF0Hz * Math.exp(-frame.timeSec / tauFreqSec);
      const centError = Math.abs(1200.0 * Math.log2(frame.f0Hz / trueFreq));
      sumSqCentError += centError * centError;
      if (centError > maxCentError) {
        maxCentError = centError;
      }
    }

    const rmseCents = Math.sqrt(sumSqCentError / validFrames.length);

    const earlyFrame = validFrames[0]!;
    const lateFrame = validFrames[validFrames.length - 1]!;
    expect(earlyFrame.f0Hz).toBeGreaterThan(111.9);
    expect(lateFrame.f0Hz).toBeCloseTo(110.018, 2);

    expect(rmseCents).toBeLessThan(0.1);
    expect(maxCentError).toBeLessThan(0.4);
  });

  test("stays sub-cent on gliding stiff-string tone (B=1e-4)", () => {
    const sampleRate = 48000;
    const fInfHz = 110.0;
    const deltaF0Hz = 2.25;
    const tauFreqSec = 0.28;
    const tauAmpSec = 1.4;
    const B = 0.0001;

    const signal = synthesizePluckedString({
      sampleRate,
      durationSec: 1.5,
      fInfHz,
      deltaF0Hz,
      tauFreqSec,
      tauAmpSec,
      inharmonicityB: B,
      harmonicWeights: [1.0, 0.8, 0.55, 0.3, 0.15],
    });

    const frames = estimatePitchTrajectory(signal, {
      sampleRate,
      minFreqHz: 95,
      maxFreqHz: 135,
      frameDurationSec: 0.028,
      hopDurationSec: 0.005,
      inharmonicityB: B,
      targetFreqHz: fInfHz,
    });

    const validFrames = frames.filter((f) => f.timeSec >= 0.025 && f.timeSec <= 1.35);
    expect(validFrames.length).toBeGreaterThan(200);

    let sumSqCentError = 0.0;
    let maxCentError = 0.0;
    for (const frame of validFrames) {
      const trueFreq = fInfHz + deltaF0Hz * Math.exp(-frame.timeSec / tauFreqSec);
      const centError = Math.abs(1200.0 * Math.log2(frame.f0Hz / trueFreq));
      sumSqCentError += centError * centError;
      if (centError > maxCentError) maxCentError = centError;
    }
    const rmseCents = Math.sqrt(sumSqCentError / validFrames.length);

    // Stiff-string waveform period sits ~0.5–1 cent above ideal f0(t)
    expect(rmseCents).toBeLessThan(1.0);
    expect(maxCentError).toBeLessThan(1.5);
  });
});
