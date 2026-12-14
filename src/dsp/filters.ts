/**
 * Zero-phase Butterworth filtering (forward-backward filtfilt) and
 * dual-timescale RMS envelope detection.
 */

export interface BiquadCoefficients {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

/**
 * Designs a 2nd-order Butterworth high-pass biquad via bilinear transform
 * with frequency pre-warping. Normalized: a0 = 1.
 */
export function butterworthHighpass(fcHz: number, sampleRate: number): BiquadCoefficients {
  if (fcHz <= 0 || fcHz >= sampleRate / 2) {
    throw new Error(`Highpass cutoff ${fcHz} Hz must be in (0, Nyquist) for fs=${sampleRate}`);
  }
  const theta = (2 * Math.PI * fcHz) / sampleRate;
  const cosTheta = Math.cos(theta);
  const sinTheta = Math.sin(theta);
  // Butterworth Q for 2nd order = 1/sqrt(2)
  const alpha = sinTheta / (2 * Math.SQRT2);

  const b0 = (1 + cosTheta) / 2;
  const b1 = -(1 + cosTheta);
  const b2 = (1 + cosTheta) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosTheta;
  const a2 = 1 - alpha;

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

/**
 * Direct-form II transposed IIR filter over a copy of the input.
 */
export function applyIir(samples: Float64Array, c: BiquadCoefficients): Float64Array {
  const out = new Float64Array(samples.length);
  let z1 = 0;
  let z2 = 0;
  for (let n = 0; n < samples.length; n++) {
    const x = samples[n]!;
    const y = c.b0 * x + z1;
    z1 = c.b1 * x - c.a1 * y + z2;
    z2 = c.b2 * x - c.a2 * y;
    out[n] = y;
  }
  return out;
}

/**
 * Zero-phase forward-backward (filtfilt) filtering: filters forward,
 * reverses, filters again. Compensates the magnitude response by
 * squaring it; phase cancels exactly for linear-phase-symmetric use.
 */
export function filtfiltHighpass(
  samples: Float64Array,
  fcHz: number,
  sampleRate: number
): Float64Array {
  const c = butterworthHighpass(fcHz, sampleRate);
  const forward = applyIir(samples, c);
  const reversed = new Float64Array(forward.length);
  for (let i = 0; i < forward.length; i++) {
    reversed[i] = forward[forward.length - 1 - i]!;
  }
  const backward = applyIir(reversed, c);
  const out = new Float64Array(backward.length);
  for (let i = 0; i < backward.length; i++) {
    out[i] = backward[backward.length - 1 - i]!;
  }
  return out;
}

/**
 * Computes a sliding-window RMS envelope with window length `windowSec`.
 * Output sample i corresponds to the window ending at sample i
 * (causal trailing window), useful for onset detection.
 */
export function rmsEnvelope(samples: Float64Array, sampleRate: number, windowSec: number): Float64Array {
  const win = Math.max(1, Math.round(windowSec * sampleRate));
  const out = new Float64Array(samples.length);
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!;
    sumSq += x * x;
    if (i >= win) {
      const old = samples[i - win]!;
      sumSq -= old * old;
    }
    out[i] = Math.sqrt(sumSq / Math.min(i + 1, win));
  }
  return out;
}

/**
 * Estimates noise floor as the median and robust sigma (MAD-based) of the
 * first `noiseWindowSec` of the envelope (assumed pre-attack silence).
 */
export function estimateNoiseFloor(
  envelope: Float64Array,
  noiseWindowSamples: number
): { median: number; sigma: number } {
  const n = Math.min(noiseWindowSamples, envelope.length);
  if (n <= 0) return { median: 0, sigma: 0 };
  const slice = Array.from(envelope.subarray(0, n)).sort((a, b) => a - b);
  const median = slice[Math.floor(n / 2)]!;
  const absDevs = slice.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = absDevs[Math.floor(n / 2)]!;
  // MAD to sigma for Gaussian: 1.4826
  const sigma = 1.4826 * mad;
  return { median, sigma };
}
