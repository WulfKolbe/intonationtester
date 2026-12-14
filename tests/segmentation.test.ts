/**
 * Stage 2 verification: dual-timescale envelope segmentation of synthetic
 * sequential plucks with known onsets, A_peak, and E_attack.
 */

import { describe, expect, test } from "bun:test";
import { filtfiltHighpass, rmsEnvelope } from "../src/dsp/filters";
import { segmentNotes } from "../src/dsp/segmentation";

function synthPluckSequence(
  sampleRate: number,
  events: readonly { onsetSec: number; freqHz: number; amp: number }[],
  totalSec = 2.0,
  noteDurSec = 0.4
): Float64Array {
  const n = Math.round(sampleRate * totalSec);
  const out = new Float64Array(n);
  for (const ev of events) {
    const start = Math.round(ev.onsetSec * sampleRate);
    const dur = Math.min(n - start, Math.round(noteDurSec * sampleRate));
    for (let i = 0; i < dur; i++) {
      const t = i / sampleRate;
      const env = Math.exp(-t / 0.15);
      const s =
        env *
        ev.amp *
        (Math.sin(2 * Math.PI * ev.freqHz * t) +
          0.5 * Math.sin(4 * Math.PI * ev.freqHz * t) +
          0.3 * Math.sin(6 * Math.PI * ev.freqHz * t));
      out[start + i]! += s;
    }
  }
  return out;
}

describe("Zero-phase high-pass filter", () => {
  test("attenuates DC and passes a mid-band tone", () => {
    const fs = 48000;
    const n = 4800;
    const sig = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / fs;
      sig[i] = 0.5 + 0.3 * Math.sin(2 * Math.PI * 220 * t);
    }
    const filtered = filtfiltHighpass(sig, 45, fs);

    // DC component should be removed after settling
    let lateMean = 0;
    for (let i = n / 2; i < n; i++) lateMean += filtered[i]!;
    lateMean /= n / 2;
    expect(Math.abs(lateMean)).toBeLessThan(0.02);

    // 220 Hz should largely pass
    let latePower = 0;
    for (let i = n / 2; i < n; i++) latePower += filtered[i]! * filtered[i]!;
    expect(Math.sqrt(latePower / (n / 2))).toBeGreaterThan(0.15);
  });
});

describe("RMS envelope", () => {
  test("tracks amplitude of a constant tone", () => {
    const fs = 48000;
    const n = 4800;
    const sig = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      sig[i] = 0.5 * Math.sin((2 * Math.PI * 100 * i) / fs);
    }
    const env = rmsEnvelope(sig, fs, 0.01);
    // RMS of sine = A/sqrt(2) ≈ 0.354
    expect(env[n - 1]!).toBeCloseTo(0.5 / Math.SQRT2, 2);
  });
});

describe("Note segmentation", () => {
  test("detects three sequential plucks with correct onset times", () => {
    const fs = 48000;
    const events = [
      { onsetSec: 0.1, freqHz: 82.41, amp: 0.4 },
      { onsetSec: 0.7, freqHz: 82.41, amp: 0.25 },
      { onsetSec: 1.3, freqHz: 82.41, amp: 0.55 },
    ];
    const sig = synthPluckSequence(fs, events, 2.0);

    const segments = segmentNotes(sig, { sampleRate: fs, noiseWindowSec: 0.08 });

    expect(segments.length).toBe(3);
    for (let i = 0; i < 3; i++) {
      const seg = segments[i]!;
      expect(Math.abs(seg.onsetSec - events[i]!.onsetSec)).toBeLessThan(0.03);
      expect(seg.endIndex).toBeGreaterThan(seg.startIndex);
    }
  });

  test("extracts larger A_peak for a harder pluck", () => {
    const fs = 48000;
    const events = [
      { onsetSec: 0.1, freqHz: 110, amp: 0.15 },
      { onsetSec: 0.8, freqHz: 110, amp: 0.6 },
    ];
    const sig = synthPluckSequence(fs, events, 1.6);
    const segments = segmentNotes(sig, { sampleRate: fs, noiseWindowSec: 0.08 });

    expect(segments.length).toBe(2);
    expect(segments[1]!.peakAmplitude).toBeGreaterThan(segments[0]!.peakAmplitude);
    expect(segments[1]!.attackEnergy).toBeGreaterThan(segments[0]!.attackEnergy);
  });

  test("returns empty array for silence", () => {
    const fs = 48000;
    const silence = new Float64Array(fs);
    const segments = segmentNotes(silence, { sampleRate: fs });
    expect(segments.length).toBe(0);
  });
});
