/**
 * Stage 4: Time-evolution and amplitude-coupling intonation models.
 *
 * 1. Exponential pitch-relaxation fit: f0(t) = fInf + dF0 * exp(-(t-t0)/tau)
 * 2. Initial-volume sensitivity: dF0(A_peak) = alpha * A_peak^2 + beta
 * 3. Static intonation error vs equal temperament: cents(n).
 */

import type { PitchFrame } from "../dsp/pitch-estimator";

export interface PitchRelaxationFit {
  readonly fInfHz: number;
  readonly deltaF0Hz: number;
  readonly tauSec: number;
  readonly rmseCents: number;
  readonly converged: boolean;
  /**
   * Robust mid-note pitch (median of quality frames). Use this for
   * intonation cents when the asymptote is poorly identified
   * (`tauSec` at its bound or high `rmseCents`).
   */
  readonly fMedianHz: number;
  /**
   * Pitch measure recommended for intonation comparison: `fInfHz` when the
   * relaxation fit is well-conditioned, otherwise `fMedianHz`.
   */
  readonly fIntonationHz: number;
  /** True when fInfHz is considered reliable for intonation. */
  readonly asymptoteReliable: boolean;
}

export interface AmplitudeCouplingFit {
  readonly alpha: number; // dF0 per A_peak^2
  readonly beta: number; // offset Hz
  readonly rSquared: number;
}

export interface FretIntonation {
  readonly fret: number;
  readonly targetHz: number;
  readonly fInfHz: number;
  readonly centsError: number;
  readonly glideAlpha: number;
  readonly tauSec: number;
  readonly peakAmplitude: number;
}

/**
 * Fits f(t) = fInf + dF0 * exp(-(t - t0) / tau) by damped Gauss-Newton,
 * weighting each frame by confidence (1 - aperiodicity) * rmsAmplitude.
 */
export function fitPitchRelaxation(
  frames: readonly PitchFrame[],
  options: {
    skipInitialSec?: number;
    maxIterations?: number;
    /** Drop frames with aperiodicity above this (default 0.15). */
    maxAperiodicity?: number;
    /** Drop frames with harmonic support below this (default 0.5). */
    minHarmonicSupport?: number;
    /** Drop tail frames quieter than this fraction of peak RMS (default 0.1). */
    minRelativeRms?: number;
    /** Upper bound on tau — guitar tension relaxation is ≪ 1 s (default 2 s). */
    maxTauSec?: number;
  } = {}
): PitchRelaxationFit {
  const {
    skipInitialSec = 0.015,
    maxIterations = 100,
    maxAperiodicity = 0.15,
    minHarmonicSupport = 0.5,
    minRelativeRms = 0.1,
    maxTauSec = 2.0,
  } = options;

  const t0Raw = frames[0]?.timeSec ?? 0;
  let valid = frames.filter(
    (f) =>
      Number.isFinite(f.f0Hz) &&
      f.f0Hz > 0 &&
      f.aperiodicity < maxAperiodicity &&
      f.harmonicSupport >= minHarmonicSupport &&
      f.timeSec - t0Raw >= skipInitialSec
  );

  // Drop quiet release/inter-pluck tail frames (>20 dB below peak RMS) when
  // enough active sustain frames remain; avoids finger-lift pitch drops.
  if (minRelativeRms > 0 && valid.length >= 6) {
    let maxRms = 0;
    for (const f of valid) {
      if (f.rmsAmplitude > maxRms) maxRms = f.rmsAmplitude;
    }
    const rmsFloor = minRelativeRms * maxRms;
    const active = valid.filter((f) => f.rmsAmplitude >= rmsFloor);
    if (active.length >= 6) {
      valid = active;
    }
  }

  // Robust outlier rejection: drop frames far from the weighted median f0
  // (attack/release transients otherwise poison the nonlinear fit).
  if (valid.length >= 8) {
    const medianF = weightedMedianHz(valid);
    const outlierCents = 60;
    valid = valid.filter(
      (f) => Math.abs(1200 * Math.log2(f.f0Hz / medianF)) < outlierCents
    );
  }

  if (valid.length < 6) {
    throw new Error(`Need >= 6 valid frames for relaxation fit; got ${valid.length}.`);
  }

  const t0 = valid[0]!.timeSec;
  const n = valid.length;
  const t = new Float64Array(n);
  const y = new Float64Array(n);
  const w = new Float64Array(n);

  let wSum = 0;
  for (let i = 0; i < n; i++) {
    const f = valid[i]!;
    t[i] = f.timeSec - t0;
    y[i] = f.f0Hz;
    const conf = Math.max(0.05, 1 - f.aperiodicity);
    const amp = Math.max(1e-6, f.rmsAmplitude);
    w[i] = conf * Math.sqrt(amp);
    wSum += w[i]!;
  }
  for (let i = 0; i < n; i++) w[i] = (w[i]! * n) / wSum;

  // Seed: late mean -> fInf, early mean - late mean -> dF0, tau from half-decay
  const lateCount = Math.max(2, Math.floor(n / 4));
  let lateSum = 0;
  let lateW = 0;
  for (let i = n - lateCount; i < n; i++) {
    lateSum += w[i]! * y[i]!;
    lateW += w[i]!;
  }
  let fInf = lateSum / lateW;
  let earlySum = 0;
  let earlyW = 0;
  const earlyCount = Math.max(2, Math.floor(n / 4));
  for (let i = 0; i < earlyCount; i++) {
    earlySum += w[i]! * y[i]!;
    earlyW += w[i]!;
  }
  let dF0 = earlySum / earlyW - fInf;
  if (Math.abs(dF0) < 0.01) dF0 = 0.01;
  let tau = 0.3;

  const evalCost = (fInfV: number, dF0V: number, tauV: number): number => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const pred = fInfV + dF0V * Math.exp(-t[i]! / tauV);
      const r = y[i]! - pred;
      sum += w[i]! * r * r;
    }
    return sum;
  };

  let cost = evalCost(fInf, dF0, tau);
  let lambda = 1e-3;
  let converged = false;

  for (let iter = 0; iter < maxIterations; iter++) {
    // Normal equations for linearized params [fInf, dF0, tau]
    const JtJ = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const g = [0, 0, 0];

    for (let i = 0; i < n; i++) {
      const ti = t[i]!;
      const e = Math.exp(-ti / tau);
      const pred = fInf + dF0 * e;
      const r = y[i]! - pred;
      const wi = w[i]!;

      const d0 = 1;
      const d1 = e;
      const d2 = dF0 * e * (ti / (tau * tau));
      const row = [d0, d1, d2];

      for (let a = 0; a < 3; a++) {
        g[a]! += wi * row[a]! * r;
        for (let b = a; b < 3; b++) {
          JtJ[a]![b]! += wi * row[a]! * row[b]!;
        }
      }
    }
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < a; b++) JtJ[a]![b] = JtJ[b]![a]!;
    }

    // LM damping
    const scales = [1, 1, Math.max(0.01, tau)];
    for (let a = 0; a < 3; a++) {
      JtJ[a]![a]! += lambda * Math.max(JtJ[a]![a]!, 1e-12) * scales[a]!;
    }

    const step = solve3x3(JtJ, g);
    if (!step) {
      lambda *= 10;
      if (lambda > 1e12) break;
      continue;
    }

    const candFInf = fInf + step[0];
    const candDF0 = dF0 + step[1];
    const candTau = Math.max(0.01, Math.min(maxTauSec, tau + step[2]));

    if (candFInf <= 1) {
      lambda *= 10;
      continue;
    }

    const candCost = evalCost(candFInf, candDF0, candTau);
    if (candCost < cost) {
      const rel =
        Math.abs(step[0]) / Math.max(1, fInf) +
        Math.abs(step[1]) / Math.max(0.01, Math.abs(dF0)) +
        Math.abs(candTau - tau) / tau;
      fInf = candFInf;
      dF0 = candDF0;
      tau = candTau;
      cost = candCost;
      lambda = Math.max(1e-12, lambda * 0.25);
      if (rel < 1e-9) {
        converged = true;
        break;
      }
    } else {
      lambda *= 10;
      if (lambda > 1e12) break;
    }
  }

  // RMSE in cents against the fitted curve
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const pred = fInf + dF0 * Math.exp(-t[i]! / tau);
    const cents = 1200 * Math.log2(Math.max(1e-9, y[i]!) / Math.max(1e-9, pred));
    sumSq += cents * cents;
  }
  const rmseCents = Math.sqrt(sumSq / n);

  // Robust weighted median pitch from the (already outlier-filtered) frames
  const fMedianHz = weightedMedianArrays(y, w);

  // Asymptote is reliable only when tau is interior to its bound and the
  // fit residual is small; otherwise the extrapolation to t→∞ is
  // ill-conditioned and the median/sustain pitch should be used instead.
  const asymptoteReliable =
    converged &&
    tau < maxTauSec * 0.9 &&
    rmseCents < 5 &&
    Math.abs(1200 * Math.log2(fInf / fMedianHz)) < 30;

  return {
    fInfHz: fInf,
    deltaF0Hz: dF0,
    tauSec: tau,
    rmseCents,
    converged,
    fMedianHz,
    fIntonationHz: asymptoteReliable ? fInf : fMedianHz,
    asymptoteReliable,
  };
}

function weightedMedianHz(frames: readonly PitchFrame[]): number {
  const n = frames.length;
  const y = new Float64Array(n);
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const f = frames[i]!;
    y[i] = f.f0Hz;
    w[i] = Math.max(0.05, 1 - f.aperiodicity) * Math.sqrt(Math.max(1e-6, f.rmsAmplitude));
  }
  return weightedMedianArrays(y, w);
}

function weightedMedianArrays(values: Float64Array, weights: Float64Array): number {
  const n = values.length;
  const idx = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => values[a]! - values[b]!
  );
  let totalW = 0;
  for (let i = 0; i < n; i++) totalW += weights[i]!;
  if (totalW <= 0) return values[idx[Math.floor(n / 2)]!]!;
  const half = 0.5 * totalW;
  let cum = 0;
  for (let k = 0; k < n; k++) {
    const i = idx[k]!;
    cum += weights[i]!;
    if (cum >= half) return values[i]!;
  }
  return values[idx[n - 1]!]!;
}

function solve3x3(
  A: readonly (readonly number[])[],
  b: readonly number[]
): [number, number, number] | null {
  const M = [
    [A[0]![0]!, A[0]![1]!, A[0]![2]!, b[0]!],
    [A[1]![0]!, A[1]![1]!, A[1]![2]!, b[1]!],
    [A[2]![0]!, A[2]![1]!, A[2]![2]!, b[2]!],
  ];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    let maxAbs = Math.abs(M[col]![col]!);
    for (let row = col + 1; row < 3; row++) {
      const v = Math.abs(M[row]![col]!);
      if (v > maxAbs) {
        maxAbs = v;
        pivot = row;
      }
    }
    if (maxAbs < 1e-18) return null;
    if (pivot !== col) {
      const tmp = M[col]!;
      M[col] = M[pivot]!;
      M[pivot] = tmp;
    }
    const diag = M[col]![col]!;
    for (let row = col + 1; row < 3; row++) {
      const f = M[row]![col]! / diag;
      for (let c = col; c < 4; c++) M[row]![c]! -= f * M[col]![c]!;
    }
  }
  const x2 = M[2]![3]! / M[2]![2]!;
  const x1 = (M[1]![3]! - M[1]![2]! * x2) / M[1]![1]!;
  const x0 = (M[0]![3]! - M[0]![1]! * x1 - M[0]![2]! * x2) / M[0]![0]!;
  if (![x0, x1, x2].every(Number.isFinite)) return null;
  return [x0, x1, x2];
}

/**
 * Linear regression of initial pitch excursion dF0 against A_peak^2:
 *   dF0(A) = alpha * A^2 + beta
 * across multiple plucks of the same fret.
 */
export function fitAmplitudeCoupling(
  peakAmplitudes: readonly number[],
  deltaF0Hz: readonly number[]
): AmplitudeCouplingFit {
  const n = Math.min(peakAmplitudes.length, deltaF0Hz.length);
  if (n < 2) {
    throw new Error("Amplitude coupling fit needs >= 2 plucks.");
  }

  let sx = 0,
    sy = 0,
    sxx = 0,
    sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = peakAmplitudes[i]! * peakAmplitudes[i]!;
    const y = deltaF0Hz[i]!;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-18) {
    return { alpha: 0, beta: sy / n, rSquared: 0 };
  }
  const alpha = (n * sxy - sx * sy) / denom;
  const beta = (sy - alpha * sx) / n;

  const meanY = sy / n;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const x = peakAmplitudes[i]! * peakAmplitudes[i]!;
    const pred = alpha * x + beta;
    const r = deltaF0Hz[i]! - pred;
    ssRes += r * r;
    const d = deltaF0Hz[i]! - meanY;
    ssTot += d * d;
  }
  const rSquared = ssTot > 1e-18 ? 1 - ssRes / ssTot : 0;

  return { alpha, beta, rSquared };
}

/**
 * Equal-temperament target and static intonation error for fret n
 * relative to the asymptotic open-string pitch.
 */
export function fretTargetHz(openStringHz: number, fret: number): number {
  return openStringHz * Math.pow(2, fret / 12);
}

export function centsError(measuredHz: number, targetHz: number): number {
  return 1200 * Math.log2(measuredHz / targetHz);
}

export function buildFretIntonation(
  fret: number,
  openStringHz: number,
  fit: PitchRelaxationFit,
  peakAmplitude: number
): FretIntonation {
  const targetHz = fretTargetHz(openStringHz, fret);
  const measuredHz = fit.fIntonationHz;
  return {
    fret,
    targetHz,
    fInfHz: measuredHz,
    centsError: centsError(measuredHz, targetHz),
    glideAlpha: fit.deltaF0Hz / Math.max(1e-9, fit.fInfHz),
    tauSec: fit.tauSec,
    peakAmplitude,
  };
}
