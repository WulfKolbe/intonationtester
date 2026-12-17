/**
 * Per-partial trajectory tracking and joint stiff-string + pitch-glide fit.
 *
 * Model: f_k(dt) = fInf * k * sqrt(1 + B k^2) * (1 + alpha * exp(-dt / tau))
 *
 * Fitted by Levenberg-Marquardt on magnitude-weighted observations.
 */

export interface PartialObservation {
  readonly harmonicIndex: number;
  readonly timeSec: number;
  readonly freqHz: number;
  readonly magnitude: number;
}

export interface JointGlideFit {
  readonly fInfFundamentalHz: number;
  readonly inharmonicityB: number;
  readonly glideAlpha: number;
  readonly tauSec: number;
  readonly weightedRmseCents: number;
  readonly iterations: number;
  readonly converged: boolean;
}

function createHannWindow(winLen: number): Float64Array {
  const twoPiOverNm1 = winLen > 1 ? (2.0 * Math.PI) / (winLen - 1) : 0.0;
  const win = new Float64Array(winLen);
  for (let n = 0; n < winLen; n++) {
    win[n] = winLen > 1 ? 0.5 * (1.0 - Math.cos(twoPiOverNm1 * n)) : 1.0;
  }
  return win;
}

function hannDtftMagnitude(
  windowedBuf: Float64Array,
  winLen: number,
  freqHz: number,
  sampleRate: number
): number {
  const omega = (2.0 * Math.PI * freqHz) / sampleRate;
  const coeff = 2.0 * Math.cos(omega);
  let s1 = 0.0;
  let s2 = 0.0;
  for (let n = 0; n < winLen; n++) {
    const s0 = windowedBuf[n]! + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.sqrt(Math.max(0.0, power));
}

function refinePartialPeakHz(
  windowedBuf: Float64Array,
  winLen: number,
  sampleRate: number,
  centerHz: number,
  halfSpanBins = 3
): { freqHz: number; magnitude: number } {
  const df = sampleRate / winLen;
  const centerBin = Math.round(centerHz / df);
  const minBin = Math.max(1, centerBin - halfSpanBins);
  const maxBin = Math.min(Math.floor(winLen / 2) - 2, centerBin + halfSpanBins);

  // Stage 1: coarse integer-bin DTFT scan
  let bestBin = minBin;
  let bestMag = -1.0;
  for (let b = minBin; b <= maxBin; b++) {
    const mag = hannDtftMagnitude(windowedBuf, winLen, (b * sampleRate) / winLen, sampleRate);
    if (mag > bestMag) {
      bestMag = mag;
      bestBin = b;
    }
  }

  // Stage 2: golden-section refinement of |DTFT(f)| on [f_bin - df, f_bin + df]
  const invPhi = (Math.sqrt(5) - 1) / 2;
  let lo = Math.max(df, (bestBin - 1) * df);
  let hi = Math.min(0.45 * sampleRate, (bestBin + 1) * df);
  let x1 = hi - invPhi * (hi - lo);
  let x2 = lo + invPhi * (hi - lo);
  let f1 = hannDtftMagnitude(windowedBuf, winLen, x1, sampleRate);
  let f2 = hannDtftMagnitude(windowedBuf, winLen, x2, sampleRate);

  for (let iter = 0; iter < 40 && hi - lo > 1e-4; iter++) {
    if (f1 < f2) {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + invPhi * (hi - lo);
      f2 = hannDtftMagnitude(windowedBuf, winLen, x2, sampleRate);
    } else {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - invPhi * (hi - lo);
      f1 = hannDtftMagnitude(windowedBuf, winLen, x1, sampleRate);
    }
  }

  const freqHz = 0.5 * (lo + hi);
  const magnitude = hannDtftMagnitude(windowedBuf, winLen, freqHz, sampleRate);
  return { freqHz, magnitude: Math.max(magnitude, bestMag) };
}

export function coarseSeedF0Hz(
  samples: Float64Array,
  start: number,
  winLen: number,
  sampleRate: number,
  minFreqHz: number,
  maxFreqHz: number
): number | null {
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreqHz));
  const tauMax = Math.min(Math.floor(winLen / 2) - 1, Math.ceil(sampleRate / minFreqHz));
  if (tauMax <= tauMin) return null;

  const diff = new Float64Array(tauMax + 1);
  let cumSum = 0.0;
  let bestTau = -1;
  let bestCmndf = Infinity;

  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0.0;
    const limit = winLen - tau;
    for (let j = 0; j < limit; j++) {
      const d = samples[start + j]! - samples[start + j + tau]!;
      s += d * d;
    }
    diff[tau] = s;
    cumSum += s;
    const cmndf = cumSum > 1e-18 ? (s * tau) / cumSum : 1.0;

    if (tau >= tauMin && cmndf < bestCmndf) {
      bestCmndf = cmndf;
      bestTau = tau;
    }
    if (tau >= tauMin && cmndf < 0.15 && tau + 1 <= tauMax) {
      let ns = 0.0;
      const nLim = winLen - (tau + 1);
      for (let j = 0; j < nLim; j++) {
        const nd = samples[start + j]! - samples[start + j + tau + 1]!;
        ns += nd * nd;
      }
      const nextCmndf =
        cumSum + ns > 1e-18 ? (ns * (tau + 1)) / (cumSum + ns) : 1.0;
      if (nextCmndf > cmndf) {
        bestTau = tau;
        break;
      }
    }
  }

  return bestTau > 0 ? sampleRate / bestTau : null;
}

export function trackPartialsOverTime(
  samples: Float64Array,
  options: {
    readonly sampleRate: number;
    readonly minFreqHz: number;
    readonly maxFreqHz: number;
    readonly numPartials: number;
    readonly frameDurationSec?: number;
    readonly hopDurationSec?: number;
    readonly initialBGuess?: number;
  }
): PartialObservation[] {
  const {
    sampleRate,
    minFreqHz,
    maxFreqHz,
    numPartials,
    frameDurationSec = 0.04,
    hopDurationSec = 0.008,
    initialBGuess = 1e-4,
  } = options;

  const winLen = Math.max(64, Math.round(frameDurationSec * sampleRate));
  const hopLen = Math.max(1, Math.round(hopDurationSec * sampleRate));
  const hann = createHannWindow(winLen);
  const windowedBuf = new Float64Array(winLen);
  const observations: PartialObservation[] = [];

  for (let start = 0; start + winLen <= samples.length; start += hopLen) {
    const seedF0 = coarseSeedF0Hz(samples, start, winLen, sampleRate, minFreqHz, maxFreqHz);
    if (!seedF0) continue;

    for (let n = 0; n < winLen; n++) {
      windowedBuf[n] = samples[start + n]! * hann[n]!;
    }

    const timeSec = (start + 0.5 * winLen) / sampleRate;
    for (let k = 1; k <= numPartials; k++) {
      const expectedHz = k * seedF0 * Math.sqrt(1.0 + initialBGuess * k * k);
      if (expectedHz >= 0.45 * sampleRate) break;

      const peak = refinePartialPeakHz(windowedBuf, winLen, sampleRate, expectedHz);
      if (peak.magnitude > 0) {
        observations.push({
          harmonicIndex: k,
          timeSec,
          freqHz: peak.freqHz,
          magnitude: peak.magnitude,
        });
      }
    }
  }

  return observations;
}

function solveLinear4x4(
  A: readonly [
    readonly [number, number, number, number],
    readonly [number, number, number, number],
    readonly [number, number, number, number],
    readonly [number, number, number, number]
  ],
  b: readonly [number, number, number, number]
): [number, number, number, number] | null {
  const M: number[][] = [
    [A[0][0], A[0][1], A[0][2], A[0][3], b[0]],
    [A[1][0], A[1][1], A[1][2], A[1][3], b[1]],
    [A[2][0], A[2][1], A[2][2], A[2][3], b[2]],
    [A[3][0], A[3][1], A[3][2], A[3][3], b[3]],
  ];

  for (let col = 0; col < 4; col++) {
    let pivot = col;
    let maxAbs = Math.abs(M[col]![col]!);
    for (let row = col + 1; row < 4; row++) {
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
    for (let row = col + 1; row < 4; row++) {
      const factor = M[row]![col]! / diag;
      for (let c = col; c < 5; c++) {
        M[row]![c] = M[row]![c]! - factor * M[col]![c]!;
      }
    }
  }

  const x3 = M[3]![4]! / M[3]![3]!;
  const x2 = (M[2]![4]! - M[2]![3]! * x3) / M[2]![2]!;
  const x1 = (M[1]![4]! - M[1]![2]! * x2 - M[1]![3]! * x3) / M[1]![1]!;
  const x0 = (M[0]![4]! - M[0]![1]! * x1 - M[0]![2]! * x2 - M[0]![3]! * x3) / M[0]![0]!;

  if (![x0, x1, x2, x3].every(Number.isFinite)) return null;
  return [x0, x1, x2, x3];
}

/**
 * Jointly fits asymptotic fundamental, inharmonicity B, glide alpha, and
 * relaxation tau across tracked partial observations.
 */
export function fitJointStiffStringGlide(
  observations: readonly PartialObservation[],
  options: {
    readonly onsetTimeSec?: number;
    readonly skipInitialSec?: number;
    readonly maxIterations?: number;
  } = {}
): JointGlideFit {
  const { onsetTimeSec = 0, skipInitialSec = 0.02, maxIterations = 150 } = options;

  const valid = observations.filter(
    (o) =>
      o.timeSec - onsetTimeSec >= skipInitialSec &&
      Number.isFinite(o.freqHz) &&
      o.freqHz > 0 &&
      o.magnitude > 0
  );

  if (valid.length < 8) {
    throw new Error(`Need at least 8 partial observations for joint fit; got ${valid.length}.`);
  }

  const n = valid.length;
  const dt = new Float64Array(n);
  const kArr = new Float64Array(n);
  const kSqArr = new Float64Array(n);
  const freq = new Float64Array(n);
  const weight = new Float64Array(n);

  let wSum = 0.0;
  for (let i = 0; i < n; i++) {
    const o = valid[i]!;
    dt[i] = Math.max(0, o.timeSec - onsetTimeSec);
    kArr[i] = o.harmonicIndex;
    kSqArr[i] = o.harmonicIndex * o.harmonicIndex;
    freq[i] = o.freqHz;
    const w = o.magnitude / Math.max(1, o.harmonicIndex);
    weight[i] = w;
    wSum += w;
  }
  for (let i = 0; i < n; i++) {
    weight[i] = (weight[i]! * n) / wSum;
  }

  const lateK1 = valid.filter((o) => o.harmonicIndex === 1).slice(-3);
  let fInf =
    lateK1.length > 0
      ? lateK1.reduce((acc, o) => acc + o.freqHz, 0) / lateK1.length
      : valid[valid.length - 1]!.freqHz /
        Math.max(1, valid[valid.length - 1]!.harmonicIndex);

  let B = 1e-4;
  let alpha = 0.01;
  let tau = 0.25;

  const evalCost = (f0: number, bVal: number, aVal: number, tauVal: number): number => {
    let sum = 0.0;
    for (let i = 0; i < n; i++) {
      const k = kArr[i]!;
      const k2 = kSqArr[i]!;
      const stretch = k * Math.sqrt(Math.max(1e-6, 1.0 + bVal * k2));
      const glide = 1.0 + aVal * Math.exp(-dt[i]! / tauVal);
      const pred = f0 * stretch * glide;
      const err = freq[i]! - pred;
      sum += weight[i]! * err * err;
    }
    return sum;
  };

  let cost = evalCost(fInf, B, alpha, tau);
  let lambda = 1e-3;
  let converged = false;
  let iterations = 0;

  for (let iter = 0; iter < maxIterations; iter++) {
    iterations = iter + 1;

    const JTWJ: number[][] = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    const g = [0, 0, 0, 0];

    for (let i = 0; i < n; i++) {
      const t = dt[i]!;
      const k = kArr[i]!;
      const k2 = kSqArr[i]!;
      const w = weight[i]!;

      const sqrtTerm = Math.sqrt(Math.max(1e-6, 1.0 + B * k2));
      const stretch = k * sqrtTerm;
      const expTerm = Math.exp(-t / tau);
      const glide = 1.0 + alpha * expTerm;
      const pred = fInf * stretch * glide;
      const res = freq[i]! - pred;

      const df0 = stretch * glide;
      const dB = fInf * glide * ((k * k2) / (2.0 * sqrtTerm));
      const dAlpha = fInf * stretch * expTerm;
      const dTau = fInf * stretch * alpha * expTerm * (t / (tau * tau));

      const gradRow = [df0, dB, dAlpha, dTau];
      for (let r = 0; r < 4; r++) {
        g[r]! += w * gradRow[r]! * res;
        for (let c = r; c < 4; c++) {
          JTWJ[r]![c]! += w * gradRow[r]! * gradRow[c]!;
        }
      }
    }

    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < r; c++) {
        JTWJ[r]![c] = JTWJ[c]![r]!;
      }
    }

    const scales = [1, 1e-6, 1, 1];
    for (let r = 0; r < 4; r++) {
      JTWJ[r]![r]! += lambda * Math.max(JTWJ[r]![r]!, scales[r]!) * scales[r]!;
    }

    const step = solveLinear4x4(
      JTWJ as unknown as readonly [
        readonly [number, number, number, number],
        readonly [number, number, number, number],
        readonly [number, number, number, number],
        readonly [number, number, number, number]
      ],
      g as [number, number, number, number]
    );

    if (!step) {
      lambda *= 10;
      if (lambda > 1e12) break;
      continue;
    }

    const candFInf = fInf + step[0];
    const candB = Math.max(0.0, Math.min(0.02, B + step[1]));
    const candAlpha = Math.max(-0.25, Math.min(0.5, alpha + step[2]));
    const candTau = Math.max(0.02, Math.min(8.0, tau + step[3]));

    if (candFInf <= 10.0) {
      lambda *= 10;
      continue;
    }

    const candCost = evalCost(candFInf, candB, candAlpha, candTau);
    if (candCost < cost) {
      const relDelta =
        Math.abs(step[0]) / Math.max(1, fInf) +
        Math.abs(candB - B) / Math.max(1e-5, B) +
        Math.abs(candAlpha - alpha) / Math.max(1e-3, Math.abs(alpha)) +
        Math.abs(candTau - tau) / tau;

      fInf = candFInf;
      B = candB;
      alpha = candAlpha;
      tau = candTau;
      cost = candCost;
      lambda = Math.max(1e-10, lambda * 0.25);

      if (relDelta < 1e-7) {
        converged = true;
        break;
      }
    } else {
      lambda *= 10;
      if (lambda > 1e12) break;
    }
  }

  const weightedRmseHz = Math.sqrt(cost / n);
  const weightedRmseCents = 1200.0 * Math.log2((fInf + weightedRmseHz) / fInf);

  return {
    fInfFundamentalHz: fInf,
    inharmonicityB: B,
    glideAlpha: alpha,
    tauSec: tau,
    weightedRmseCents,
    iterations,
    converged,
  };
}
