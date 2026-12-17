/**
 * Tests for empirical saddle compensation (ΔS) from measured cents errors.
 */

import { describe, expect, test } from "bun:test";
import {
  computeSaddleCompensation,
  fitDeltaSMm,
  justDistanceCents,
  rationalPairPenalty,
  rationalWeightedCost,
  residualCents,
  soloDeltaSMm,
  unfrettedLengthMm,
  DEFAULT_JUST_RATIOS,
} from "../src/analysis/compensation";

const L0 = 647.7; // mm, 25.5" scale

describe("unfrettedLengthMm", () => {
  test("open string equals scale length; 12th fret is half", () => {
    expect(unfrettedLengthMm(L0, 0)).toBeCloseTo(L0, 9);
    expect(unfrettedLengthMm(L0, 12)).toBeCloseTo(L0 / 2, 9);
    expect(unfrettedLengthMm(L0, 24)).toBeCloseTo(L0 / 4, 9);
  });
});

describe("soloDeltaSMm", () => {
  test("zero cents error → zero ΔS", () => {
    expect(soloDeltaSMm(L0, 12, 0)).toBeCloseTo(0, 12);
  });

  test("sharp note needs positive ΔS (lengthen)", () => {
    const d = soloDeltaSMm(L0, 12, 10);
    expect(d).toBeGreaterThan(0);
    // With open-string retuning at fret 12 (L12 = L0/2):
    // (1 + ΔS/(L0/2)) / (1 + ΔS/L0) = k  ⇒  ΔS = L0·(k − 1)/(2 − k)
    const k = Math.pow(2, 10 / 1200);
    expect(d).toBeCloseTo((L0 * (k - 1)) / (2 - k), 9);
  });

  test("retuning open string matches Mersenne length ratio", () => {
    const d = soloDeltaSMm(L0, 7, 12);
    const l7 = unfrettedLengthMm(L0, 7);
    const ratioAfter = ((L0 + d) / (l7 + d)) / Math.pow(2, 7 / 12);
    expect(12 + 1200 * Math.log2(ratioAfter)).toBeCloseTo(0, 9);
  });

  test("flat note needs negative ΔS (shorten)", () => {
    expect(soloDeltaSMm(L0, 5, -8)).toBeLessThan(0);
  });

  test("round-trip: residual after solo ΔS is zero", () => {
    const c = 15.5;
    const d = soloDeltaSMm(L0, 7, c);
    expect(residualCents(L0, 7, c, d)).toBeCloseTo(0, 9);
  });
});

describe("computeSaddleCompensation", () => {
  test("rejects empty fretted set", () => {
    expect(() => computeSaddleCompensation([{ fret: 0, centsError: 0 }], L0)).toThrow();
    expect(() => computeSaddleCompensation([], L0)).toThrow();
  });

  test("rejects non-positive scale length", () => {
    expect(() => computeSaddleCompensation([{ fret: 5, centsError: 1 }], 0)).toThrow();
  });

  test("ideal saddle error (1200·log2((1+δ/Ln)/(1+δ/L0))) → recovers δ", () => {
    const trueOffset = 2.0; // saddle too far forward by 2 mm (frets sharp)
    const errors = Array.from({ length: 15 }, (_, i) => {
      const fret = i + 1;
      const ln = unfrettedLengthMm(L0, fret);
      return {
        fret,
        centsError: 1200 * Math.log2((1 + trueOffset / ln) / (1 + trueOffset / L0)),
      };
    });
    const r = computeSaddleCompensation(errors, L0);
    expect(r.deltaSMm).toBeCloseTo(trueOffset, 5);
    expect(r.rmsCentsAfter).toBeLessThan(1e-5);
    expect(r.fretsUsed).not.toContain(0);
  });

  test("improves RMS on mixed realistic errors", () => {
    // Pattern similar to AR_E: mild sharpness mid-neck
    const errors = [
      { fret: 1, centsError: 5.7 },
      { fret: 3, centsError: 5.4 },
      { fret: 5, centsError: 12.1 },
      { fret: 7, centsError: 8.1 },
      { fret: 9, centsError: 13.5 },
      { fret: 12, centsError: 5.2 },
      { fret: 15, centsError: 14.0 },
      { fret: 17, centsError: 13.2 },
      { fret: 19, centsError: 14.9 },
    ];
    const r = computeSaddleCompensation(errors, L0);
    expect(r.rmsCentsAfter).toBeLessThan(r.rmsCentsBefore);
    expect(Math.abs(r.deltaSMm)).toBeLessThan(5); // sub-5 mm saddle move
  });

  test("all-flat errors → negative ΔS", () => {
    const errors = [1, 3, 5, 7, 9, 12].map((fret) => ({ fret, centsError: -6 }));
    const r = computeSaddleCompensation(errors, L0);
    expect(r.deltaSMm).toBeLessThan(0);
  });

  test("zero errors → ΔS ≈ 0", () => {
    const errors = [1, 5, 12, 17].map((fret) => ({ fret, centsError: 0 }));
    const r = computeSaddleCompensation(errors, L0);
    expect(Math.abs(r.deltaSMm)).toBeLessThan(1e-6);
    expect(r.rmsCentsAfter).toBeLessThan(1e-6);
  });
});

describe("just distance & pair penalty", () => {
  test("ET fifth (700 ¢) is ~1.96 ¢ from 3:2", () => {
    expect(justDistanceCents(700, DEFAULT_JUST_RATIOS)).toBeCloseTo(1.955, 2);
  });

  test("ET major third (400 ¢) is ~13.69 ¢ from 5:4", () => {
    expect(justDistanceCents(400, DEFAULT_JUST_RATIOS)).toBeCloseTo(13.686, 2);
  });

  test("compound spans fold by octaves", () => {
    // 1900 ¢ = octave + fifth → same distance as 700 ¢ to 3:2
    expect(justDistanceCents(1900, DEFAULT_JUST_RATIOS)).toBeCloseTo(
      justDistanceCents(700, DEFAULT_JUST_RATIOS),
      9
    );
  });

  test("penalty is 0 on a just ratio and →1 far away", () => {
    expect(rationalPairPenalty(0, 12)).toBe(0);
    expect(rationalPairPenalty(12, 12)).toBeCloseTo(1 - Math.exp(-0.5), 12);
    expect(rationalPairPenalty(60, 12)).toBeGreaterThan(0.999);
  });
});

describe("rational-weighted compensation", () => {
  test("λ = 1 reproduces the plain LS fit", () => {
    const errors = [
      { fret: 1, centsError: 5.7 },
      { fret: 3, centsError: 5.4 },
      { fret: 5, centsError: 12.1 },
      { fret: 7, centsError: 8.1 },
      { fret: 9, centsError: 13.5 },
      { fret: 12, centsError: 5.2 },
      { fret: 15, centsError: 14.0 },
      { fret: 17, centsError: 13.2 },
      { fret: 19, centsError: 14.9 },
    ];
    const plain = computeSaddleCompensation(errors, L0);
    const lambda1 = computeSaddleCompensation(errors, L0, { lambda: 1 });
    expect(lambda1.deltaSMm).toBeCloseTo(plain.deltaSMm, 6);
    expect(lambda1.rmsCentsAfter).toBeCloseTo(plain.rmsCentsAfter, 6);
    expect(lambda1.rationalWeight?.lambda).toBe(1);
    expect(plain.rationalWeight).toBeUndefined();
  });

  test("rational weighting pulls ΔS toward the just-landing solution", () => {
    // c9 − c5 = −13.7 ¢ ≈ ET − just major third (5:4), so at ΔS = 0 the
    // 5→9 interval already lands on 386.3 ¢. Plain LS still chases the
    // positive residuals; the rational term discounts that pull.
    const errors = [
      { fret: 5, centsError: 20 },
      { fret: 9, centsError: 6.3 },
    ];
    const plain = computeSaddleCompensation(errors, L0);
    const weighted = computeSaddleCompensation(errors, L0, {});
    expect(plain.deltaSMm).toBeGreaterThan(0);
    expect(weighted.deltaSMm).toBeGreaterThan(0);
    expect(weighted.deltaSMm).toBeLessThan(plain.deltaSMm);
  });

  test("weighted ΔS has no higher rational-weighted cost than plain ΔS", () => {
    const errors = [
      { fret: 2, centsError: 9.4 },
      { fret: 5, centsError: 12.8 },
      { fret: 7, centsError: 4.1 },
      { fret: 9, centsError: 15.2 },
      { fret: 12, centsError: 7.7 },
      { fret: 16, centsError: 11.3 },
    ];
    const opts = { lambda: 0.3, sigmaCents: 12 };
    const plain = fitDeltaSMm(errors, L0);
    const weighted = fitDeltaSMm(errors, L0, opts);
    expect(rationalWeightedCost(errors, L0, weighted, opts)).toBeLessThanOrEqual(
      rationalWeightedCost(errors, L0, plain, opts) + 1e-9
    );
  });

  test("records resolved options in the result", () => {
    const errors = [
      { fret: 3, centsError: 4 },
      { fret: 8, centsError: 9 },
      { fret: 12, centsError: 6 },
    ];
    const r = computeSaddleCompensation(errors, L0, { lambda: 0.5, sigmaCents: 15 });
    expect(r.rationalWeight?.lambda).toBe(0.5);
    expect(r.rationalWeight?.sigmaCents).toBe(15);
    expect(r.rationalWeight?.ratios.length).toBe(DEFAULT_JUST_RATIOS.length);
    expect(Math.abs(r.deltaSMm)).toBeLessThan(5);
  });

  test("rejects invalid options", () => {
    const errors = [
      { fret: 5, centsError: 3 },
      { fret: 12, centsError: 3 },
    ];
    expect(() => computeSaddleCompensation(errors, L0, { lambda: 1.5 })).toThrow();
    expect(() => computeSaddleCompensation(errors, L0, { sigmaCents: 0 })).toThrow();
    expect(() => computeSaddleCompensation(errors, L0, { ratios: [] })).toThrow();
  });
});
