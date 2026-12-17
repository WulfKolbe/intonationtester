/**
 * Empirical saddle compensation from measured fret errors.
 *
 * Model (saddle-only, fixed rule-of-17.817 frets — the electric-guitar
 * adjustment):
 *
 *   P_n  = L0 · (1 − 2^(−n/12))          fret n position from nut
 *   L_n  = (L0 + ΔS) − P_n
 *        = L0 · 2^(−n/12) + ΔS            vibrating length at fret n
 *
 * Moving the saddle by ΔS also changes the open-string vibrating length to
 * L0 + ΔS, and the open string is retuned to f_open (so √(T/μ) scales by
 * 1 + ΔS / L0). By Mersenne's law, the fretted-to-open pitch ratio becomes
 *
 *   f_n' / f_open = (L0 + ΔS) / (L_n0 + ΔS)
 *                 = 2^(n/12) · (1 + ΔS / L0) / (1 + ΔS / L_n0),
 *
 * where L_n0 = L0 · 2^(−n/12). A cents error c_n (sharp > 0) is therefore
 * zeroed by a solo saddle move solving (1 + ΔS/L_n0) / (1 + ΔS/L0) = k_n,
 * k_n = 2^(c_n/1200):
 *
 *   ΔS_n = L_n0 · (k_n − 1) / (1 − k_n · 2^(−n/12))
 *
 * The optimal single ΔS minimises Σ_n r_n(ΔS)² over fretted notes
 * (fret ≥ 1; the open string is the tuning reference), with
 *
 *   r_n(ΔS) = c_n − 1200 · log2((1 + ΔS / L_n0) / (1 + ΔS / L0))
 *
 * Optional rational-interval weighting (`RationalWeightOptions`): residual
 * interval errors that land a pair of frets on a just (rational) ratio are
 * tolerated, so ET error on one fret can be cancelled by residual error on
 * another. The cost becomes a blend
 *
 *   cost = λ · mean_n(r_n²) + (1−λ) · mean_pairs(ρ_ij · e_ij²)
 *   e_ij = r_j − r_i                       (ET-interval residual, cents)
 *   ρ_ij = 1 − exp(−d_ij² / (2σ²))         (0 on a just ratio, →1 far away)
 *   d_ij = cents distance of the achieved interval span_ij + e_ij to the
 *          nearest just ratio (any octave)
 *
 * Positive ΔS = saddle moves toward the tailpiece (longer string,
 * flattens fretted notes). Nut compensation (design-stage) is out of
 * scope here; luthiers adjust the saddle on electrics.
 */

export interface FretErrorPoint {
  readonly fret: number;
  /** Sharpness relative to ET-from-open, cents (sharp > 0). */
  readonly centsError: number;
}

/** Just ratio as [numerator, denominator], e.g. [3, 2] for a pure fifth. */
export type JustRatio = readonly [number, number];

/** Common guitar-relevant just ratios (reached from any octave). */
export const DEFAULT_JUST_RATIOS: readonly JustRatio[] = [
  [2, 1],
  [3, 2],
  [4, 3],
  [5, 4],
  [6, 5],
  [5, 3],
  [8, 5],
  [9, 8],
  [15, 8],
];

export interface RationalWeightOptions {
  /**
   * Blend of the plain per-fret LS term (1 = plain LS only, 0 = pure
   * pairwise rational weighting). Default 0.3. Note λ = 0 alone cannot pin
   * down a common-mode offset (pairwise terms cancel it), so keep λ > 0.
   */
  readonly lambda?: number;
  /** Gaussian width in cents for the just-proximity discount. Default 12. */
  readonly sigmaCents?: number;
  /** Just ratios that count as "rational". Default `DEFAULT_JUST_RATIOS`. */
  readonly ratios?: readonly JustRatio[];
}

export interface ResolvedRationalWeight {
  readonly lambda: number;
  readonly sigmaCents: number;
  readonly ratios: readonly JustRatio[];
}

export interface CompensationResult {
  readonly scaleLengthMm: number;
  /** Least-squares optimal saddle move, mm (positive = move back). */
  readonly deltaSMm: number;
  /** ΔS that would fix each fret alone (fret ≥ 1). */
  readonly perFretDeltaSMm: readonly { fret: number; deltaSMm: number }[];
  /** Residual cents after applying optimal ΔS. */
  readonly residualCents: readonly { fret: number; cents: number }[];
  readonly rmsCentsBefore: number;
  readonly rmsCentsAfter: number;
  /** Frets used in the fit (excludes fret 0). */
  readonly fretsUsed: readonly number[];
  /** Present when rational-interval weighting was enabled. */
  readonly rationalWeight?: ResolvedRationalWeight;
}

/** Vibrating length at fret n with zero compensation, mm. */
export function unfrettedLengthMm(scaleLengthMm: number, fret: number): number {
  return scaleLengthMm * Math.pow(2, -fret / 12);
}

/**
 * Solo saddle move (mm) that would zero the cents error at one fret after
 * retuning the open string to its reference pitch.
 * Positive = lengthen (flatten a sharp note).
 */
export function soloDeltaSMm(scaleLengthMm: number, fret: number, centsError: number): number {
  const ratio = Math.pow(2, -fret / 12);
  const l0 = scaleLengthMm * ratio;
  const k = Math.pow(2, centsError / 1200);
  const denom = 1 - k * ratio;
  if (denom <= 1e-9) {
    return Infinity;
  }
  return (l0 * (k - 1)) / denom;
}

/**
 * Cents residual at fret n after a saddle move ΔS (mm) and retuning the
 * open string to its reference pitch.
 */
export function residualCents(
  scaleLengthMm: number,
  fret: number,
  centsError: number,
  deltaSMm: number
): number {
  const l0 = unfrettedLengthMm(scaleLengthMm, fret);
  const num = 1 + deltaSMm / l0;
  const den = 1 + deltaSMm / scaleLengthMm;
  if (num <= 0 || den <= 0) {
    return num <= 0 ? Infinity : -Infinity;
  }
  return centsError - 1200 * Math.log2(num / den);
}

/** Cents size of a just ratio, e.g. (3,2) → ~701.955 ¢. */
export function justCents(ratio: JustRatio): number {
  return 1200 * Math.log2(ratio[0] / ratio[1]);
}

/**
 * Cents distance from an achieved interval to the nearest just target,
 * folding by octaves (compound spans compare against ratio + 1200·k).
 */
export function justDistanceCents(
  achievedCents: number,
  ratios: readonly JustRatio[]
): number {
  let best = Infinity;
  for (const ratio of ratios) {
    const jc = justCents(ratio);
    const k = Math.round((achievedCents - jc) / 1200);
    const d = Math.abs(achievedCents - (jc + 1200 * k));
    if (d < best) best = d;
  }
  return best;
}

/**
 * Penalty multiplier on a pair's ET-interval error: 0 when the achieved
 * interval sits on a just ratio (error fully tolerated → residuals may
 * cancel across frets), →1 far from any just ratio (full ET penalty).
 */
export function rationalPairPenalty(distanceCents: number, sigmaCents: number): number {
  return 1 - Math.exp(-(distanceCents * distanceCents) / (2 * sigmaCents * sigmaCents));
}

/** Validate and fill in defaults for rational weighting. */
export function resolveRationalWeight(
  options: RationalWeightOptions = {}
): ResolvedRationalWeight {
  const lambda = options.lambda ?? 0.3;
  const sigmaCents = options.sigmaCents ?? 12;
  const ratios = options.ratios ?? DEFAULT_JUST_RATIOS;
  if (!(Number.isFinite(lambda) && lambda >= 0 && lambda <= 1)) {
    throw new Error(`lambda must be in [0, 1], got ${lambda}`);
  }
  if (!(Number.isFinite(sigmaCents) && sigmaCents > 0)) {
    throw new Error(`sigmaCents must be positive, got ${sigmaCents}`);
  }
  if (ratios.length === 0) {
    throw new Error("ratios must contain at least one just ratio");
  }
  for (const [p, q] of ratios) {
    if (!(Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0)) {
      throw new Error(`invalid just ratio [${p}, ${q}]`);
    }
  }
  return { lambda, sigmaCents, ratios };
}

/**
 * Blended cost (plain LS + pairwise rational discount) for a candidate ΔS.
 * Exported for tests and inspection; the minimiser is `fitDeltaSMm`.
 */
export function rationalWeightedCost(
  errors: readonly FretErrorPoint[],
  scaleLengthMm: number,
  deltaSMm: number,
  rational: RationalWeightOptions = {}
): number {
  return buildRationalCost(errors, scaleLengthMm, resolveRationalWeight(rational))(
    deltaSMm
  );
}

function buildRationalCost(
  errors: readonly FretErrorPoint[],
  scaleLengthMm: number,
  opts: ResolvedRationalWeight
): (deltaSMm: number) => number {
  const pts = errors
    .filter((e) => e.fret >= 1 && Number.isFinite(e.centsError))
    .slice()
    .sort((a, b) => a.fret - b.fret);
  const n = pts.length;
  if (n === 0) {
    throw new Error("need at least one fretted note (fret >= 1) with a finite cents error");
  }
  const l0 = pts.map((p) => unfrettedLengthMm(scaleLengthMm, p.fret));
  const c = pts.map((p) => p.centsError);
  const pairs: { readonly i: number; readonly j: number; readonly spanCents: number }[] =
    [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      pairs.push({ i, j, spanCents: 100 * (pts[j]!.fret - pts[i]!.fret) });
    }
  }
  const inv2Sigma2 = 1 / (2 * opts.sigmaCents * opts.sigmaCents);
  return (deltaSMm: number): number => {
    const r = c.map((cn, k) => residualCents(scaleLengthMm, pts[k]!.fret, cn, deltaSMm));
    let plain = 0;
    for (const v of r) plain += v * v;
    plain /= n;
    let pair = 0;
    if (pairs.length > 0) {
      for (const { i, j, spanCents } of pairs) {
        const e = r[j]! - r[i]!;
        const achieved = spanCents + e;
        const dist = justDistanceCents(achieved, opts.ratios);
        const rho = 1 - Math.exp(-dist * dist * inv2Sigma2);
        pair += rho * e * e;
      }
      pair /= pairs.length;
    }
    return opts.lambda * plain + (1 - opts.lambda) * pair;
  };
}

function rms(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v * v;
  return Math.sqrt(sum / values.length);
}

/**
 * LS (optionally rational-weighted) saddle move for arbitrary cents errors
 * (shared by empirical and physics-predicted fits).
 *
 * Without `rational`: plain unweighted Σ r², golden-section search.
 * With `rational`: blended plain + pairwise just-interval cost; the Gaussian
 * discount makes the cost non-quadratic, so a coarse grid scan brackets the
 * minimum before golden-section refinement.
 */
export function fitDeltaSMm(
  errors: readonly FretErrorPoint[],
  scaleLengthMm: number,
  rational?: RationalWeightOptions
): number {
  const fretted = errors.filter((e) => e.fret >= 1 && Number.isFinite(e.centsError));
  if (fretted.length === 0) {
    throw new Error("need at least one fretted note (fret >= 1) with a finite cents error");
  }
  const cost =
    rational === undefined
      ? (d: number): number => {
          let sum = 0;
          for (const e of fretted) {
            const r = residualCents(scaleLengthMm, e.fret, e.centsError, d);
            sum += r * r;
          }
          return sum;
        }
      : buildRationalCost(fretted, scaleLengthMm, resolveRationalWeight(rational));
  const minL0 = Math.min(...fretted.map((e) => unfrettedLengthMm(scaleLengthMm, e.fret)));
  const finiteSolos = fretted
    .map((e) => soloDeltaSMm(scaleLengthMm, e.fret, e.centsError))
    .filter(Number.isFinite);
  const minSolo = finiteSolos.length > 0 ? Math.min(...finiteSolos) : 0;
  const maxSolo = finiteSolos.length > 0 ? Math.max(...finiteSolos) : 0;
  const loBound = Math.max(minSolo * 1.5 - 1, -minL0 * 0.9);
  const hiBound = Math.min(Math.max(maxSolo * 1.5 + 1, 1), scaleLengthMm * 0.5);
  let lo = loBound;
  let hi = hiBound;
  if (rational !== undefined) {
    // Coarse grid: locate the basin of the (possibly non-quadratic) cost.
    const gridN = 512;
    let bestI = 0;
    let bestV = Infinity;
    for (let i = 0; i <= gridN; i++) {
      const d = loBound + ((hiBound - loBound) * i) / gridN;
      const v = cost(d);
      if (v < bestV) {
        bestV = v;
        bestI = i;
      }
    }
    lo = Math.max(loBound, loBound + ((hiBound - loBound) * (bestI - 1)) / gridN);
    hi = Math.min(hiBound, loBound + ((hiBound - loBound) * (bestI + 1)) / gridN);
  }
  const phi = (Math.sqrt(5) - 1) / 2;
  let a = lo;
  let b = hi;
  let c = b - phi * (b - a);
  let d = a + phi * (b - a);
  let fc = cost(c);
  let fd = cost(d);
  for (let i = 0; i < 80; i++) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - phi * (b - a);
      fc = cost(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + phi * (b - a);
      fd = cost(d);
    }
    if (b - a < 1e-9) break;
  }
  return (a + b) / 2;
}

/**
 * Least-squares optimal saddle compensation for a set of measured fret
 * errors. Fret 0 is excluded (open string = tuning reference).
 *
 * Pass `rational` to enable the optional pairwise just-interval weighting
 * (see `RationalWeightOptions`); omitted → plain unweighted LS.
 */
export function computeSaddleCompensation(
  errors: readonly FretErrorPoint[],
  scaleLengthMm: number,
  rational?: RationalWeightOptions
): CompensationResult {
  if (!Number.isFinite(scaleLengthMm) || scaleLengthMm <= 0) {
    throw new Error(`scaleLengthMm must be positive, got ${scaleLengthMm}`);
  }
  const fretted = errors.filter((e) => e.fret >= 1 && Number.isFinite(e.centsError));
  if (fretted.length === 0) {
    throw new Error("need at least one fretted note (fret >= 1) with a finite cents error");
  }

  const perFretDeltaSMm = fretted.map((e) => ({
    fret: e.fret,
    deltaSMm: soloDeltaSMm(scaleLengthMm, e.fret, e.centsError),
  }));

  const deltaSMm = fitDeltaSMm(fretted, scaleLengthMm, rational);

  const residualCentsList = fretted.map((e) => ({
    fret: e.fret,
    cents: residualCents(scaleLengthMm, e.fret, e.centsError, deltaSMm),
  }));

  const resolvedRational =
    rational !== undefined ? resolveRationalWeight(rational) : undefined;

  return {
    scaleLengthMm,
    deltaSMm,
    perFretDeltaSMm,
    residualCents: residualCentsList,
    rmsCentsBefore: rms(fretted.map((e) => e.centsError)),
    rmsCentsAfter: rms(residualCentsList.map((r) => r.cents)),
    fretsUsed: fretted.map((e) => e.fret),
    ...(resolvedRational ? { rationalWeight: resolvedRational } : {}),
  };
}
