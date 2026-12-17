/**
 * Hua–Sarkar Matrix Pencil estimation of a single band-isolated real
 * damped sinusoid: frequency f0 and exponential decay rate alpha_sec.
 *
 * y[n] ≈ Re(c * z^n), z = exp((-alpha_d + j*omega_0))
 * Hankel SVD (rank M=2) → shifted-subspace 2x2 eigenproblem → poles.
 */

export interface Complex {
  readonly re: number;
  readonly im: number;
}

export interface MatrixPencilEstimate {
  readonly freqHz: number;
  readonly dampingPerSec: number;
  readonly decayTimeConstSec: number;
  readonly poleMagnitude: number;
  readonly singularValues: readonly number[];
  readonly residualNrmse: number;
}

function cAbs(a: Complex): number {
  return Math.hypot(a.re, a.im);
}

function cSqrt(a: Complex): Complex {
  const r = cAbs(a);
  if (r < 1e-30) return { re: 0, im: 0 };
  const cosHalf = Math.sqrt(Math.max(0, (r + a.re) * 0.5));
  const sinHalf = Math.sqrt(Math.max(0, (r - a.re) * 0.5)) * (a.im >= 0 ? 1 : -1);
  return { re: cosHalf, im: sinHalf };
}

/**
 * Thin SVD A = U * diag(s) * V^T for real m x n matrix (m >= n)
 * via one-sided Jacobi orthogonalization on columns.
 */
function thinSvdReal(
  A: Float64Array[],
  m: number,
  n: number,
  maxSweeps = 60
): { U: Float64Array[]; s: Float64Array; V: Float64Array[] } {
  const J: Float64Array[] = Array.from({ length: n }, (_, col) => {
    const v = new Float64Array(m);
    for (let row = 0; row < m; row++) v[row] = A[row]![col]!;
    return v;
  });

  const V: Float64Array[] = Array.from({ length: n }, (_, col) => {
    const v = new Float64Array(n);
    v[col] = 1.0;
    return v;
  });

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let converged = true;

    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const colP = J[p]!;
        const colQ = J[q]!;

        let app = 0.0;
        let aqq = 0.0;
        let apq = 0.0;
        for (let i = 0; i < m; i++) {
          const vp = colP[i]!;
          const vq = colQ[i]!;
          app += vp * vp;
          aqq += vq * vq;
          apq += vp * vq;
        }

        const eps = 1e-15 * Math.sqrt(app * aqq);
        if (Math.abs(apq) <= eps) continue;
        converged = false;

        const tau = (aqq - app) / (2.0 * apq);
        const t =
          tau >= 0
            ? 1.0 / (tau + Math.sqrt(1.0 + tau * tau))
            : -1.0 / (-tau + Math.sqrt(1.0 + tau * tau));
        const c = 1.0 / Math.sqrt(1.0 + t * t);
        const s = t * c;

        for (let i = 0; i < m; i++) {
          const vp = colP[i]!;
          const vq = colQ[i]!;
          colP[i] = c * vp - s * vq;
          colQ[i] = s * vp + c * vq;
        }

        const vColP = V[p]!;
        const vColQ = V[q]!;
        for (let i = 0; i < n; i++) {
          const rp = vColP[i]!;
          const rq = vColQ[i]!;
          vColP[i] = c * rp - s * rq;
          vColQ[i] = s * rp + c * rq;
        }
      }
    }

    if (converged) break;
  }

  const norms = new Float64Array(n);
  for (let col = 0; col < n; col++) {
    let sumSq = 0.0;
    const v = J[col]!;
    for (let i = 0; i < m; i++) sumSq += v[i]! * v[i]!;
    norms[col] = Math.sqrt(sumSq);
  }

  const order = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => norms[b]! - norms[a]!
  );

  const s = new Float64Array(n);
  const U: Float64Array[] = Array.from({ length: m }, () => new Float64Array(n));
  const Vsorted: Float64Array[] = Array.from({ length: n }, () => new Float64Array(n));

  for (let k = 0; k < n; k++) {
    const src = order[k]!;
    const sigma = norms[src]!;
    s[k] = sigma;
    const jCol = J[src]!;
    const vCol = V[src]!;

    for (let row = 0; row < m; row++) {
      U[row]![k] = sigma > 1e-18 ? jCol[row]! / sigma : 0.0;
    }
    for (let row = 0; row < n; row++) {
      Vsorted[row]![k] = vCol[row]!;
    }
  }

  return { U, s, V: Vsorted };
}

function eigenvalues2x2Real(a: number, b: number, c: number, d: number): [Complex, Complex] {
  const trace = a + d;
  const det = a * d - b * c;
  const disc: Complex = {
    re: trace * trace * 0.25 - det,
    im: 0.0,
  };
  const sqrtDisc = cSqrt(disc);
  const halfTr = trace * 0.5;
  return [
    { re: halfTr + sqrtDisc.re, im: sqrtDisc.im },
    { re: halfTr - sqrtDisc.re, im: -sqrtDisc.im },
  ];
}

function orthonormalizeColumns(cols: Float64Array[], rows: number): void {
  const k = cols.length;
  for (let j = 0; j < k; j++) {
    const col = cols[j]!;
    // Two-pass Modified Gram-Schmidt for numerical stability
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < j; i++) {
        const prev = cols[i]!;
        let dot = 0.0;
        for (let r = 0; r < rows; r++) dot += col[r]! * prev[r]!;
        for (let r = 0; r < rows; r++) col[r]! -= dot * prev[r]!;
      }
    }
    let normSq = 0.0;
    for (let r = 0; r < rows; r++) normSq += col[r]! * col[r]!;
    const norm = Math.sqrt(normSq);
    if (norm > 1e-18) {
      const inv = 1.0 / norm;
      for (let r = 0; r < rows; r++) col[r]! *= inv;
    } else {
      // Fallback unit vector orthogonal to earlier columns
      col.fill(0);
      col[j % rows] = 1.0;
      for (let i = 0; i < j; i++) {
        const prev = cols[i]!;
        let dot = 0.0;
        for (let r = 0; r < rows; r++) dot += col[r]! * prev[r]!;
        for (let r = 0; r < rows; r++) col[r]! -= dot * prev[r]!;
      }
      let n2 = 0.0;
      for (let r = 0; r < rows; r++) n2 += col[r]! * col[r]!;
      const inv = 1.0 / Math.max(1e-18, Math.sqrt(n2));
      for (let r = 0; r < rows; r++) col[r]! *= inv;
    }
  }
}

/**
 * Deterministic block subspace iteration for the top-k singular values and
 * right singular vectors of a large real m x n matrix Y.
 */
function truncatedSvdSubspace(
  Y: Float64Array[],
  m: number,
  n: number,
  kTarget = 6,
  iters = 10
): { s: Float64Array; V: Float64Array[] } {
  const k = Math.min(kTarget, m, n);
  const Qcols: Float64Array[] = Array.from({ length: k }, (_, j) => {
    const v = new Float64Array(n);
    for (let c = 0; c < n; c++) {
      // Deterministic broadband seed across frequencies
      v[c] = Math.sin(0.37 * (j + 1) * (c + 1) + 0.013 * c * c + j * 1.1);
    }
    return v;
  });
  orthonormalizeColumns(Qcols, n);

  const Pcols: Float64Array[] = Array.from({ length: k }, () => new Float64Array(m));

  for (let it = 0; it < iters; it++) {
    // P = Y * Q
    for (let j = 0; j < k; j++) Pcols[j]!.fill(0);
    for (let r = 0; r < m; r++) {
      const yRow = Y[r]!;
      for (let j = 0; j < k; j++) {
        const qCol = Qcols[j]!;
        let sum = 0.0;
        for (let c = 0; c < n; c++) sum += yRow[c]! * qCol[c]!;
        Pcols[j]![r] = sum;
      }
    }
    orthonormalizeColumns(Pcols, m);

    // Q = Y^T * P
    for (let j = 0; j < k; j++) Qcols[j]!.fill(0);
    for (let r = 0; r < m; r++) {
      const yRow = Y[r]!;
      for (let j = 0; j < k; j++) {
        const pVal = Pcols[j]![r]!;
        if (pVal === 0) continue;
        const qCol = Qcols[j]!;
        for (let c = 0; c < n; c++) qCol[c]! += yRow[c]! * pVal;
      }
    }
    orthonormalizeColumns(Qcols, n);
  }

  // B = Y * Q (m x k), then exact Jacobi SVD on the skinny m x k matrix
  const B: Float64Array[] = Array.from({ length: m }, (_, r) => {
    const yRow = Y[r]!;
    const bRow = new Float64Array(k);
    for (let j = 0; j < k; j++) {
      const qCol = Qcols[j]!;
      let sum = 0.0;
      for (let c = 0; c < n; c++) sum += yRow[c]! * qCol[c]!;
      bRow[j] = sum;
    }
    return bRow;
  });

  const { s, V: Vk } = thinSvdReal(B, m, k);

  // V = Q * Vk (n x k)
  const V: Float64Array[] = Array.from({ length: n }, (_, c) => {
    const vRow = new Float64Array(k);
    for (let j = 0; j < k; j++) {
      let sum = 0.0;
      for (let p = 0; p < k; p++) {
        sum += Qcols[p]![c]! * Vk[p]![j]!;
      }
      vRow[j] = sum;
    }
    return vRow;
  });

  return { s, V };
}

/**
 * Estimates frequency and exponential amplitude damping of a single
 * band-isolated real partial over a short window (Hua–Sarkar, rank M=2).
 */
export function estimatePartialMatrixPencil(
  windowSamples: Float64Array,
  sampleRate: number,
  pencilParameterL?: number
): MatrixPencilEstimate {
  const N = windowSamples.length;
  if (N < 16) {
    throw new Error(`Window length (${N}) is too short for Matrix Pencil estimation.`);
  }

  const L = Math.max(
    4,
    Math.min(Math.floor(N / 2), pencilParameterL ?? Math.floor(N / 3))
  );
  const rows = N - L;
  const cols = L + 1;

  const Y: Float64Array[] = Array.from({ length: rows }, (_, r) => {
    const rowArr = new Float64Array(cols);
    for (let c = 0; c < cols; c++) {
      rowArr[c] = windowSamples[r + c]!;
    }
    return rowArr;
  });

  const { s, V } =
    cols <= 32 ? thinSvdReal(Y, rows, cols) : truncatedSvdSubspace(Y, rows, cols);

  const M = 2;
  if (cols < M) {
    throw new Error("Hankel matrix has fewer than 2 columns; cannot extract rank-2 pencil.");
  }

  let g1_00 = 0,
    g1_01 = 0,
    g1_11 = 0;
  let g12_00 = 0,
    g12_01 = 0,
    g12_10 = 0,
    g12_11 = 0;

  for (let r = 0; r < L; r++) {
    const v1a = V[r]![0]!;
    const v1b = V[r]![1]!;
    const v2a = V[r + 1]![0]!;
    const v2b = V[r + 1]![1]!;

    g1_00 += v1a * v1a;
    g1_01 += v1a * v1b;
    g1_11 += v1b * v1b;

    g12_00 += v1a * v2a;
    g12_01 += v1a * v2b;
    g12_10 += v1b * v2a;
    g12_11 += v1b * v2b;
  }

  const detG1 = g1_00 * g1_11 - g1_01 * g1_01;
  if (Math.abs(detG1) < 1e-24) {
    throw new Error("Singular V1^T * V1 gram matrix in Matrix Pencil step.");
  }

  const inv00 = g1_11 / detG1;
  const inv01 = -g1_01 / detG1;
  const inv11 = g1_00 / detG1;

  const psi00 = inv00 * g12_00 + inv01 * g12_10;
  const psi01 = inv00 * g12_01 + inv01 * g12_11;
  const psi10 = inv01 * g12_00 + inv11 * g12_10;
  const psi11 = inv01 * g12_01 + inv11 * g12_11;

  const [lam1, lam2] = eigenvalues2x2Real(psi00, psi01, psi10, psi11);
  const chosenPole = lam1.im >= 0 ? lam1 : lam2;

  const mag = Math.max(1e-9, cAbs(chosenPole));
  const angleRad = Math.atan2(Math.abs(chosenPole.im), chosenPole.re);
  const freqHz = (angleRad * sampleRate) / (2.0 * Math.PI);
  const dampingPerSec = Math.max(0.0, -Math.log(mag) * sampleRate);
  const decayTimeConstSec = dampingPerSec > 1e-9 ? 1.0 / dampingPerSec : Infinity;

  // Least-squares amplitude/phase refinement
  let sCC = 0,
    sCS = 0,
    sSS = 0,
    sYC = 0,
    sYS = 0;
  for (let n = 0; n < N; n++) {
    const t = n / sampleRate;
    const env = Math.exp(-dampingPerSec * t);
    const w = 2.0 * Math.PI * freqHz * t;
    const cTerm = env * Math.cos(w);
    const sTerm = -env * Math.sin(w);
    const yVal = windowSamples[n]!;

    sCC += cTerm * cTerm;
    sCS += cTerm * sTerm;
    sSS += sTerm * sTerm;
    sYC += yVal * cTerm;
    sYS += yVal * sTerm;
  }

  const detLS = sCC * sSS - sCS * sCS;
  let errSq = 0;
  let sigSq = 0;
  if (Math.abs(detLS) > 1e-24) {
    const aCoeff = (sYC * sSS - sYS * sCS) / detLS;
    const bCoeff = (sCC * sYS - sCS * sYC) / detLS;
    for (let n = 0; n < N; n++) {
      const t = n / sampleRate;
      const env = Math.exp(-dampingPerSec * t);
      const w = 2.0 * Math.PI * freqHz * t;
      const recon = env * (aCoeff * Math.cos(w) - bCoeff * Math.sin(w));
      const diff = windowSamples[n]! - recon;
      errSq += diff * diff;
      sigSq += windowSamples[n]! * windowSamples[n]!;
    }
  } else {
    for (let n = 0; n < N; n++) {
      sigSq += windowSamples[n]! * windowSamples[n]!;
    }
  }

  const residualNrmse = sigSq > 1e-24 ? Math.sqrt(errSq / sigSq) : 0.0;

  return {
    freqHz,
    dampingPerSec,
    decayTimeConstSec,
    poleMagnitude: mag,
    singularValues: Array.from(s.slice(0, Math.min(6, s.length))),
    residualNrmse,
  };
}
