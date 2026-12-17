/**
 * Physics-based prediction of fretted pitch error (French, Engineering the
 * Guitar, §4.2.3), used to cross-check empirical ΔS.
 *
 * Two effects make a fretted note sharp relative to ideal 12-TET length:
 *
 * 1. Fretting stretch — pressing the string down a height h lengthens the
 *    path, raising tension via Hooke's law:
 *
 *      L'     = √(a²+h²) + √((L₀−a)²+h²)
 *      ΔL     = L' − L₀
 *      ΔT     = E·A·ΔL / L₀
 *      cents  ≈ 600·log₂(1 + ΔT/T)          (f ∝ √T at fixed length)
 *
 * 2. Bending stiffness — the fundamental of a stiff string runs sharp;
 *    worse as the speaking length L_n shortens (French eq. for n = 1):
 *
 *      f₁/f₁₀ = 1 + (r²/L_n)·√(πE/T)
 *                + (4 + π²/2)·πE·r⁴ / (4·T·L_n²)
 *
 * T is the open-string tension from Mersenne: T = 4·μ·L₀²·f₀², with
 * μ = ρ·A for a plain (unwound) string.
 *
 * These predictions assume uniform action height h at every fret (French's
 * worked example uses h at the 12th). Real setups ramp h with fret number;
 * pass `actionMmAtFret` if needed. The model is a lower-bound estimate of
 * sharping — finger softness, neck relief and pickup pull are omitted.
 */

import { fitDeltaSMm } from "./compensation";

export interface StringPhysics {
  /** Nominal scale length, nut to saddle, mm. */
  readonly scaleLengthMm: number;
  /** Open-string fundamental, Hz (used to derive tension). */
  readonly openHz: number;
  /** String height above the fret at fret 12, mm (standard action). */
  readonly actionMm: number;
  /** Core diameter for tension/area (plain: full diameter), mm. */
  readonly coreDiameterMm: number;
  /**
   * Diameter governing bending stiffness, mm. Defaults to coreDiameterMm.
   * For wound strings pass the *core* wire diameter here (the winding adds
   * mass but little bending stiffness).
   */
  readonly bendingDiameterMm?: number;
  /** Elastic modulus, Pa (steel ≈ 200e9, nylon ≈ 2–4e9). */
  readonly youngsModulusPa: number;
  /** Material density, kg/m³ (steel ≈ 7850, nylon ≈ 1150). */
  readonly densityKgM3: number;
  /** Optional direct μ (kg/m); overrides density·area (wound strings). */
  readonly massPerUnitLengthKgM?: number;
}

export interface FretPhysicsPrediction {
  readonly fret: number;
  /** Ideal speaking length at this fret, mm. */
  readonly lengthMm: number;
  /** Open-string tension, N. */
  readonly tensionN: number;
  /** Tension increase from fretting stretch, N. */
  readonly deltaTensionN: number;
  /** Cents sharp from stretch alone. */
  readonly stretchCents: number;
  /** Cents sharp from bending stiffness alone. */
  readonly bendingCents: number;
  /** Total predicted cents sharp vs ideal ET length. */
  readonly totalCents: number;
}

const LN2 = Math.LN2;

function plainAreaM2(coreDiameterMm: number): number {
  const r = coreDiameterMm / 2000; // mm → m radius
  return Math.PI * r * r;
}

/** Open-string tension (N) from Mersenne with μ = ρA or explicit μ. */
export function openTensionN(p: StringPhysics): { tensionN: number; mu: number; areaM2: number } {
  const areaM2 = plainAreaM2(p.coreDiameterMm);
  const mu = p.massPerUnitLengthKgM ?? p.densityKgM3 * areaM2;
  const L0 = p.scaleLengthMm / 1000;
  const tensionN = 4 * mu * L0 * L0 * p.openHz * p.openHz;
  return { tensionN, mu, areaM2 };
}

/**
 * Ideal speaking length at fret n (rule of 17.817 / 2^(n/12)), mm.
 */
export function speakingLengthMm(scaleLengthMm: number, fret: number): number {
  return scaleLengthMm * Math.pow(2, -fret / 12);
}

/**
 * String height above fret n when open (mm). Standard action is measured
 * at the 12th fret; height ramps roughly linearly from ~0 at the nut
 * (French uses h at the fret being pressed — at fret 12, h = actionMm).
 */
export function actionAtFretMm(actionMm12: number, fret: number): number {
  if (fret <= 0) return 0;
  // Linear ramp nut→12; continue the same slope past 12 (bridge is higher).
  return (actionMm12 * fret) / 12;
}

/**
 * Predicted pitch error at one fret from stretch + bending.
 *
 * @param actionMmOverride string height at this fret (mm); defaults to
 *   ramped `actionAtFretMm(p.actionMm, fret)`.
 */
export function predictFretCents(
  p: StringPhysics,
  fret: number,
  actionMmOverride?: number
): FretPhysicsPrediction {
  if (fret < 0) throw new Error(`fret must be >= 0, got ${fret}`);
  const h = (actionMmOverride ?? actionAtFretMm(p.actionMm, fret)) / 1000;
  const L0 = p.scaleLengthMm / 1000;
  const Ln = speakingLengthMm(p.scaleLengthMm, fret) / 1000;
  const a = L0 - Ln; // distance from nut to fret

  const { tensionN: T, areaM2 } = openTensionN(p);
  if (T <= 0) throw new Error("non-positive tension; check openHz / string params");
  const E = p.youngsModulusPa;

  // --- 1. Fretting stretch (French eq. for path length) ---
  // Fret 0 is the open string: no fretting displacement (a = 0 makes the
  // path formula spuriously include a vertical segment at the nut).
  let deltaT = 0;
  let stretchCents = 0;
  if (fret >= 1) {
    const pathM = Math.sqrt(a * a + h * h) + Math.sqrt(Ln * Ln + h * h);
    const deltaL = pathM - L0;
    deltaT = (E * areaM2 * deltaL) / L0;
    // f ∝ √T (length effect on tension path is second-order vs speaking length)
    stretchCents = (600 / LN2) * Math.log(1 + Math.max(-0.99, deltaT / T));
  }

  // --- 2. Bending stiffness on the fundamental (French §4.2.3) ---
  const r = (p.bendingDiameterMm ?? p.coreDiameterMm) / 2000;
  const Tt = T + Math.max(0, deltaT); // use post-stretch tension
  const term1 = (r * r / Ln) * Math.sqrt((Math.PI * E) / Tt);
  const term2 =
    ((4 + (Math.PI * Math.PI) / 2) * Math.PI * E * Math.pow(r, 4)) /
    (4 * Tt * Ln * Ln);
  const bendRatio = 1 + term1 + term2;
  const bendingCents = (1200 / LN2) * Math.log(bendRatio);

  return {
    fret,
    lengthMm: Ln * 1000,
    tensionN: T,
    deltaTensionN: deltaT,
    stretchCents,
    bendingCents,
    totalCents: stretchCents + bendingCents,
  };
}

/** Predicted cents for every fret in `frets`. */
export function predictFretCentsSeries(
  p: StringPhysics,
  frets: readonly number[]
): FretPhysicsPrediction[] {
  return frets.map((n) => predictFretCents(p, n));
}

/**
 * Least-squares saddle move (mm) that would cancel the *predicted* physics
 * error — same residual model as the empirical fit in compensation.ts, so
 * predicted and measured ΔS are directly comparable.
 */
export function predictDeltaSMm(
  p: StringPhysics,
  frets: readonly number[]
): number {
  const fretted = frets.filter((n) => n >= 1);
  if (fretted.length === 0) throw new Error("need frets >= 1");
  // Fret 0 is tuned to reference pitch, so its static bending offset is
  // already absorbed into the open-string tuning.
  const openCents = predictFretCents(p, 0).totalCents;
  const points = fretted.map((n) => ({
    fret: n,
    centsError: predictFretCents(p, n).totalCents - openCents,
  }));
  return fitDeltaSMm(points, p.scaleLengthMm);
}

/** Presets matching French's material discussion (steel vs nylon). */
export const STRING_PRESETS = {
  /** Plain steel electric/acoustic (ASTM A228-class). */
  steel: { youngsModulusPa: 200e9, densityKgM3: 7850 },
  /** Nylon classical (E ≈ 1/30 of steel — French §4.2.3). */
  nylon: { youngsModulusPa: 3.5e9, densityKgM3: 1150 },
} as const;

/** Common scale lengths (French Table 2.3). */
export const SCALE_PRESETS = {
  fender: 648, // 25.5 in
  gibson: 629, // 24.75 in
  classical: 650,
} as const;
