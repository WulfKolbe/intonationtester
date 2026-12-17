/**
 * Stage 3: High-precision sub-sample pitch tracking.
 * CMNDF (YIN) integer lag search + Lanczos-windowed sinc refinement via
 * golden-section maximization of normalized cross-correlation + inharmonicity-
 * aware DTFT harmonic verification.
 */

export interface PitchEstimatorConfig {
  readonly sampleRate: number;
  readonly minFreqHz: number;
  readonly maxFreqHz: number;
  readonly frameDurationSec?: number; // Default: 0.032 s
  readonly hopDurationSec?: number; // Default: 0.005 s
  readonly aperiodicityThreshold?: number; // Default: 0.15
  readonly lanczosRadius?: number; // Default: 4
  readonly inharmonicityB?: number; // Default: 0.0001
  readonly targetFreqHz?: number;
}

export interface PitchFrame {
  readonly frameIndex: number;
  readonly timeSec: number;
  readonly tauSamples: number;
  readonly f0Hz: number;
  readonly centsFromTarget: number;
  readonly rmsAmplitude: number;
  readonly aperiodicity: number;
  readonly correlation: number;
  readonly harmonicSupport: number;
}

const INV_GOLDEN_RATIO = (Math.sqrt(5) - 1) / 2;

function lanczosKernel(u: number, a: number): number {
  const absU = Math.abs(u);
  if (absU < 1e-12) return 1.0;
  if (absU >= a) return 0.0;
  const piU = Math.PI * u;
  const piUOverA = piU / a;
  return (a * Math.sin(piU) * Math.sin(piUOverA)) / (piU * piU);
}

function fractionalNormalizedCorrelation(
  samples: Float64Array,
  start: number,
  compareLen: number,
  tau: number,
  a: number,
  weights: Float64Array
): number {
  const tauInt = Math.floor(tau);
  const frac = tau - tauInt;
  const span = 2 * a;
  for (let idx = 0; idx < span; idx++) {
    const k = idx - a + 1;
    weights[idx] = lanczosKernel(frac - k, a);
  }

  let num = 0.0;
  let normX = 0.0;
  let normY = 0.0;

  const firstBase = start + tauInt;
  const lastBase = start + compareLen - 1 + tauInt;
  const allInBounds = firstBase - a + 1 >= 0 && lastBase + a < samples.length;

  if (allInBounds) {
    for (let j = 0; j < compareLen; j++) {
      const idx = start + j;
      const x = samples[idx]!;
      const base = idx + tauInt - a + 1;
      let y = 0.0;
      for (let m = 0; m < span; m++) {
        y += samples[base + m]! * weights[m]!;
      }
      num += x * y;
      normX += x * x;
      normY += y * y;
    }
  } else {
    for (let j = 0; j < compareLen; j++) {
      const idx = start + j;
      const x = samples[idx]!;
      const base = idx + tauInt - a + 1;
      let y = 0.0;
      for (let m = 0; m < span; m++) {
        const sIdx = base + m;
        if (sIdx >= 0 && sIdx < samples.length) {
          y += samples[sIdx]! * weights[m]!;
        }
      }
      num += x * y;
      normX += x * x;
      normY += y * y;
    }
  }

  const denom = Math.sqrt(normX * normY);
  return denom > 1e-18 ? num / denom : 0.0;
}

function refineLagGoldenSection(
  samples: Float64Array,
  start: number,
  compareLen: number,
  tau0: number,
  a: number,
  weights: Float64Array,
  tolerance = 1e-6
): { tau: number; correlation: number } {
  let left = tau0 - 0.6;
  let right = tau0 + 0.6;

  let x1 = right - INV_GOLDEN_RATIO * (right - left);
  let x2 = left + INV_GOLDEN_RATIO * (right - left);
  let f1 = fractionalNormalizedCorrelation(samples, start, compareLen, x1, a, weights);
  let f2 = fractionalNormalizedCorrelation(samples, start, compareLen, x2, a, weights);

  while (right - left > tolerance) {
    if (f1 < f2) {
      left = x1;
      x1 = x2;
      f1 = f2;
      x2 = left + INV_GOLDEN_RATIO * (right - left);
      f2 = fractionalNormalizedCorrelation(samples, start, compareLen, x2, a, weights);
    } else {
      right = x2;
      x2 = x1;
      f2 = f1;
      x1 = right - INV_GOLDEN_RATIO * (right - left);
      f1 = fractionalNormalizedCorrelation(samples, start, compareLen, x1, a, weights);
    }
  }

  const bestTau = 0.5 * (left + right);
  const bestCorr = fractionalNormalizedCorrelation(
    samples,
    start,
    compareLen,
    bestTau,
    a,
    weights
  );
  return { tau: bestTau, correlation: bestCorr };
}

interface HannWindowCache {
  readonly win: Float64Array;
  readonly powerScale: number;
}

function createHannWindowCache(windowLen: number): HannWindowCache {
  const twoPiOverNm1 = windowLen > 1 ? (2.0 * Math.PI) / (windowLen - 1) : 0.0;
  const win = new Float64Array(windowLen);
  let sumW = 0;
  let sumW2 = 0;
  for (let n = 0; n < windowLen; n++) {
    const w = 0.5 * (1.0 - Math.cos(twoPiOverNm1 * n));
    win[n] = w;
    sumW += w;
    sumW2 += w * w;
  }
  const powerScale = sumW > 1e-18 ? (2.0 * sumW2) / (sumW * sumW) : 0.0;
  return { win, powerScale };
}

function evaluateHarmonicSupport(
  samples: Float64Array,
  start: number,
  windowLen: number,
  sampleRate: number,
  f0Hz: number,
  inharmonicityB: number,
  hann: HannWindowCache,
  windowedBuf: Float64Array,
  maxHarmonics = 4
): number {
  const { win, powerScale } = hann;
  if (powerScale <= 0) return 0.0;

  let windowedSignalEnergy = 0;
  for (let n = 0; n < windowLen; n++) {
    const s = samples[start + n]! * win[n]!;
    windowedBuf[n] = s;
    windowedSignalEnergy += s * s;
  }

  if (windowedSignalEnergy <= 1e-18) return 0.0;

  let harmonicPowerSum = 0.0;
  for (let k = 1; k <= maxHarmonics; k++) {
    const fk = k * f0Hz * Math.sqrt(1.0 + inharmonicityB * k * k);
    if (fk >= 0.48 * sampleRate) break;

    const omega = (2.0 * Math.PI * fk) / sampleRate;
    const coeff = 2.0 * Math.cos(omega);
    let s1 = 0.0;
    let s2 = 0.0;
    for (let n = 0; n < windowLen; n++) {
      const s0 = windowedBuf[n]! + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    harmonicPowerSum += powerScale * power;
  }

  return Math.min(1.0, harmonicPowerSum / windowedSignalEnergy);
}

export function estimatePitchTrajectory(
  samples: Float64Array,
  config: PitchEstimatorConfig
): PitchFrame[] {
  const {
    sampleRate,
    minFreqHz,
    maxFreqHz,
    frameDurationSec = 0.032,
    hopDurationSec = 0.005,
    aperiodicityThreshold = 0.15,
    lanczosRadius = 4,
    inharmonicityB = 0.0001,
    targetFreqHz,
  } = config;

  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreqHz));
  const tauMax = Math.ceil(sampleRate / minFreqHz);
  const hopSamples = Math.max(1, Math.round(hopDurationSec * sampleRate));

  const minRequiredWindow = tauMax * 2 + 2 * lanczosRadius + 4;
  const frameLen = Math.max(Math.round(frameDurationSec * sampleRate), minRequiredWindow);
  const compareLen = frameLen - tauMax - 2 * lanczosRadius - 2;

  if (compareLen < tauMax) {
    throw new Error(
      `Frame length (${frameLen}) too short for minFreqHz (${minFreqHz} Hz) at ${sampleRate} Hz.`
    );
  }

  const cmndf = new Float64Array(tauMax + 1);
  const lanczosWeights = new Float64Array(2 * lanczosRadius);
  const hannCache = createHannWindowCache(frameLen);
  const windowedBuf = new Float64Array(frameLen);
  const results: PitchFrame[] = [];
  let frameIndex = 0;

  for (let frameStart = 0; frameStart + frameLen <= samples.length; frameStart += hopSamples) {
    const anchorStart = frameStart + lanczosRadius + 1;

    let sumSq = 0.0;
    for (let j = 0; j < frameLen; j++) {
      const v = samples[frameStart + j]!;
      sumSq += v * v;
    }
    const rmsAmplitude = Math.sqrt(sumSq / frameLen);

    if (rmsAmplitude < 1e-6) {
      frameIndex++;
      continue;
    }

    cmndf[0] = 1.0;
    let runningSum = 0.0;

    for (let tau = 1; tau <= tauMax; tau++) {
      let diffSq = 0.0;
      for (let j = 0; j < compareLen; j++) {
        const delta = samples[anchorStart + j]! - samples[anchorStart + j + tau]!;
        diffSq += delta * delta;
      }
      runningSum += diffSq;
      cmndf[tau] = runningSum > 1e-18 ? (diffSq * tau) / runningSum : 1.0;
    }

    let selectedTau = -1;
    for (let tau = Math.max(2, tauMin); tau < tauMax; tau++) {
      const val = cmndf[tau]!;
      if (val < aperiodicityThreshold && val <= cmndf[tau - 1]! && val < cmndf[tau + 1]!) {
        selectedTau = tau;
        break;
      }
    }

    if (selectedTau === -1) {
      let bestVal = Infinity;
      for (let tau = Math.max(2, tauMin); tau <= tauMax; tau++) {
        if (cmndf[tau]! < bestVal) {
          bestVal = cmndf[tau]!;
          selectedTau = tau;
        }
      }
    }

    const aperiodicity = cmndf[selectedTau]!;

    const { tau: refinedTau, correlation } = refineLagGoldenSection(
      samples,
      anchorStart,
      compareLen,
      selectedTau,
      lanczosRadius,
      lanczosWeights
    );

    const f0Hz = sampleRate / refinedTau;
    const centsFromTarget =
      targetFreqHz && targetFreqHz > 0 ? 1200.0 * Math.log2(f0Hz / targetFreqHz) : 0.0;

    const harmonicSupport = evaluateHarmonicSupport(
      samples,
      frameStart,
      frameLen,
      sampleRate,
      f0Hz,
      inharmonicityB,
      hannCache,
      windowedBuf
    );

    results.push({
      frameIndex,
      timeSec: (frameStart + 0.5 * frameLen) / sampleRate,
      tauSamples: refinedTau,
      f0Hz,
      centsFromTarget,
      rmsAmplitude,
      aperiodicity,
      correlation,
      harmonicSupport,
    });

    frameIndex++;
  }

  return results;
}
