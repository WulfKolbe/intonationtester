/**
 * Tests for French §4.2.3 fretting-stretch + bending-stiffness model.
 *
 * Worked example (French, Engineering the Guitar, §4.2.3):
 *   steel E string, L = 25.5 in (647.7 mm), h = 0.10 in (2.54 mm) at 12th,
 *   d = 0.010 in (0.254 mm), f₀ = 329.6 Hz, T = 16.3 lbf (72.5 N),
 *   12th fret (a = L/2):
 *     ΔT ≈ 0.072 lbf (0.32 N)
 *     stretch Δf ≈ 0.485 Hz
 *     bending Δf ≈ 0.766 Hz
 *     combined Δf ≈ 1.251 Hz
 *
 * At 12th fret the ideal pitch is 659.2 Hz, so the combined sharping is
 * ≈ 1200·log2(1 + 1.251/659.2) ≈ 3.3 ¢ (French quotes Hz, not cents).
 */

import { describe, expect, test } from "bun:test";
import {
  actionAtFretMm,
  openTensionN,
  predictDeltaSMm,
  predictFretCents,
  predictFretCentsSeries,
  SCALE_PRESETS,
  speakingLengthMm,
  STRING_PRESETS,
  type StringPhysics,
} from "../src/analysis/fretting-physics";

/** French's steel E-string example (metric) — high E, plain .010". */
const frenchSteelE: StringPhysics = {
  scaleLengthMm: 647.7,
  openHz: 329.6,
  actionMm: 2.54,
  coreDiameterMm: 0.254,
  youngsModulusPa: STRING_PRESETS.steel.youngsModulusPa,
  densityKgM3: STRING_PRESETS.steel.densityKgM3,
};

describe("openTensionN", () => {
  test("steel E string tension is order-of-magnitude ~70–90 N", () => {
    const { tensionN } = openTensionN(frenchSteelE);
    // French quotes 72.5 N; plain .010" steel at 329.6 Hz / 648 mm
    expect(tensionN).toBeGreaterThan(50);
    expect(tensionN).toBeLessThan(110);
  });

  test("tension scales as f²", () => {
    const twice: StringPhysics = { ...frenchSteelE, openHz: 659.2 };
    const t1 = openTensionN(frenchSteelE).tensionN;
    const t2 = openTensionN(twice).tensionN;
    expect(t2 / t1).toBeCloseTo(4, 6);
  });
});

describe("speakingLengthMm", () => {
  test("halves at the 12th fret", () => {
    expect(speakingLengthMm(647.7, 0)).toBeCloseTo(647.7, 9);
    expect(speakingLengthMm(647.7, 12)).toBeCloseTo(647.7 / 2, 9);
  });
});

describe("predictFretCents — French worked example", () => {
  test("12th fret: stretch ΔT order matches French (~0.32 N)", () => {
    const p = predictFretCents(frenchSteelE, 12);
    expect(p.deltaTensionN).toBeGreaterThan(0.1);
    expect(p.deltaTensionN).toBeLessThan(1.0);
  });

  test("12th fret: combined sharping is positive and a few cents", () => {
    const p = predictFretCents(frenchSteelE, 12);
    expect(p.stretchCents).toBeGreaterThan(0);
    expect(p.bendingCents).toBeGreaterThan(0);
    // French: 1.251 Hz at 659.2 Hz ≈ 3.3 ¢; allow generous model tolerance
    expect(p.totalCents).toBeGreaterThan(1);
    expect(p.totalCents).toBeLessThan(12);
  });

  test("bending sharping grows with fret number (shorter speaking length)", () => {
    const c12 = predictFretCents(frenchSteelE, 12).bendingCents;
    const c17 = predictFretCents(frenchSteelE, 17).bendingCents;
    const c1 = predictFretCents(frenchSteelE, 1).bendingCents;
    expect(c17).toBeGreaterThan(c12);
    expect(c12).toBeGreaterThan(c1);
  });

  test("fret 0 has zero stretch (no fretting) but nonzero bending", () => {
    const p = predictFretCents(frenchSteelE, 0);
    expect(Math.abs(p.stretchCents)).toBeLessThan(0.01);
    expect(p.bendingCents).toBeGreaterThan(0);
  });

  test("higher action increases stretch sharping", () => {
    const low = predictFretCents({ ...frenchSteelE, actionMm: 1.0 }, 12);
    const high = predictFretCents({ ...frenchSteelE, actionMm: 3.0 }, 12);
    expect(high.stretchCents).toBeGreaterThan(low.stretchCents);
  });

  test("nylon (softer E) has far less bending sharpness than steel", () => {
    const nylon: StringPhysics = {
      ...frenchSteelE,
      youngsModulusPa: STRING_PRESETS.nylon.youngsModulusPa,
      densityKgM3: STRING_PRESETS.nylon.densityKgM3,
      openHz: 329.6, // nylon E is ~same pitch
      coreDiameterMm: 0.7, // classical plain E is thicker
    };
    const steelBend = predictFretCents(frenchSteelE, 12).bendingCents;
    const nylonBend = predictFretCents(nylon, 12).bendingCents;
    expect(nylonBend).toBeLessThan(steelBend);
  });
});

describe("actionAtFretMm", () => {
  test("zero at the nut, equals action at fret 12, scales past 12", () => {
    expect(actionAtFretMm(1.5, 0)).toBe(0);
    expect(actionAtFretMm(1.5, 12)).toBeCloseTo(1.5, 9);
    expect(actionAtFretMm(1.5, 6)).toBeCloseTo(0.75, 9);
    expect(actionAtFretMm(1.5, 24)).toBeCloseTo(3.0, 9);
  });

  test("lower frets get proportionally less stretch than constant-action model", () => {
    const ramped = predictFretCents(frenchSteelE, 3);
    // Force the old constant-action height for comparison
    const constant = predictFretCents(frenchSteelE, 3, 2.54);
    expect(ramped.stretchCents).toBeLessThan(constant.stretchCents);
  });
});

describe("predictFretCentsSeries", () => {
  test("returns one entry per requested fret", () => {
    const series = predictFretCentsSeries(frenchSteelE, [0, 5, 12, 20]);
    expect(series).toHaveLength(4);
    expect(series.map((p) => p.fret)).toEqual([0, 5, 12, 20]);
  });
});

describe("predictDeltaSMm", () => {
  test("positive predicted sharping → positive predicted ΔS", () => {
    const frets = [1, 3, 5, 7, 9, 12, 15, 17, 19];
    const dS = predictDeltaSMm(frenchSteelE, frets);
    expect(dS).toBeGreaterThan(0);
    // Physics-only compensation is typically sub-mm to a few mm
    expect(dS).toBeLessThan(5);
  });

  test("rejects empty fret list", () => {
    expect(() => predictDeltaSMm(frenchSteelE, [])).toThrow();
    expect(() => predictDeltaSMm(frenchSteelE, [0])).toThrow();
  });
});

describe("presets", () => {
  test("scale presets are plausible guitar scales", () => {
    expect(SCALE_PRESETS.fender).toBeCloseTo(648, 0);
    expect(SCALE_PRESETS.gibson).toBeCloseTo(629, 0);
    expect(SCALE_PRESETS.classical).toBeCloseTo(650, 0);
  });

  test("steel modulus >> nylon modulus", () => {
    expect(STRING_PRESETS.steel.youngsModulusPa).toBeGreaterThan(
      10 * STRING_PRESETS.nylon.youngsModulusPa
    );
  });
});
