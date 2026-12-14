/**
 * End-to-end pipeline: synthesize sequential plucks → write WAV →
 * readWav → segment → pitch-track → relaxation fit → report exporters.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeWav, readWavFile } from "../src/io/wav-reader";
import { segmentNotes } from "../src/dsp/segmentation";
import { estimatePitchTrajectory } from "../src/dsp/pitch-estimator";
import { buildFretIntonation, fitPitchRelaxation } from "../src/analysis/intonation-model";
import { toCsv, toJson, toLatexTable, type IntonationDiagnosticReport } from "../src/output/report";

function encodeWav16(samples: Float64Array, sampleRate: number): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  view.setUint32(0, 0x52494646, false);
  view.setUint32(4, 36 + dataBytes, true);
  view.setUint32(8, 0x57415645, false);
  view.setUint32(12, 0x666d7420, false);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461, false);
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  void bytes;
  return buf;
}

function synthPluckTone(
  sampleRate: number,
  freqHz: number,
  durSec: number,
  amp: number,
  leadSilenceSec = 0.08
): Float64Array {
  const n = Math.round(sampleRate * (leadSilenceSec + durSec));
  const out = new Float64Array(n);
  const start = Math.round(leadSilenceSec * sampleRate);
  for (let i = 0; i < n - start; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-t / 0.4);
    out[start + i] =
      amp * env * (Math.sin(2 * Math.PI * freqHz * t) + 0.5 * Math.sin(4 * Math.PI * freqHz * t));
  }
  return out;
}

describe("End-to-end pipeline", () => {
  test("WAV round-trip → segment → pitch → fit → report", async () => {
    const fs = 48000;
    const trueF0 = 110.0; // A2
    const signal = synthPluckTone(fs, trueF0, 1.2, 0.4);

    // Round-trip through 16-bit WAV
    const wav = encodeWav16(signal, fs);
    const decoded = decodeWav(wav);
    expect(decoded.sampleRate).toBe(fs);
    expect(decoded.samples.length).toBe(signal.length);

    // Quantization error bound
    let maxQuantErr = 0;
    for (let i = 0; i < signal.length; i++) {
      maxQuantErr = Math.max(maxQuantErr, Math.abs(decoded.samples[i]! - signal[i]!));
    }
    // 16-bit round-trip: encoder scales by 32767, decoder by 32768
    expect(maxQuantErr).toBeLessThan(2 / 32768);

    // Segment
    const segments = segmentNotes(decoded.samples, {
      sampleRate: fs,
      noiseWindowSec: 0.06,
    });
    expect(segments.length).toBe(1);
    const seg = segments[0]!;
    expect(Math.abs(seg.onsetSec - 0.08)).toBeLessThan(0.03);
    expect(seg.peakAmplitude).toBeGreaterThan(0.3);

    // Pitch track the note
    const note = decoded.samples.subarray(seg.startIndex, seg.endIndex);
    const frames = estimatePitchTrajectory(note, {
      sampleRate: fs,
      minFreqHz: 95,
      maxFreqHz: 135,
      targetFreqHz: trueF0,
    });
    expect(frames.length).toBeGreaterThan(50);

    const interior = frames.slice(5, -5);
    const meanF0 = interior.reduce((a, f) => a + f.f0Hz, 0) / interior.length;
    expect(Math.abs(1200 * Math.log2(meanF0 / trueF0))).toBeLessThan(2.0);

    // Relaxation fit (near-stationary: small Δf0 expected)
    const fit = fitPitchRelaxation(frames);
    expect(Math.abs(1200 * Math.log2(fit.fInfHz / trueF0))).toBeLessThan(2.0);
    expect(fit.tauSec).toBeGreaterThan(0.01);

    // Report exporters
    const fretInt = buildFretIntonation(0, trueF0, fit, seg.peakAmplitude);
    const report: IntonationDiagnosticReport = {
      stringLabel: "5",
      openStringTargetHz: trueF0,
      generatedAtIso: new Date().toISOString(),
      frets: [fretInt],
    };
    const json = toJson(report);
    const csv = toCsv(report);
    const tex = toLatexTable(report);
    expect(JSON.parse(json).frets).toHaveLength(1);
    expect(csv.split("\n")[0]).toContain("fret,target_hz");
    expect(tex).toContain("\\begin{tabular}");
    expect(tex).toContain("0 &");
  }, 30000);

  test("readWavFile loads a file from disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "intonation-"));
    try {
      const fs = 44100;
      const signal = synthPluckTone(fs, 82.41, 0.5, 0.3, 0.06);
      const path = join(dir, "e2.wav");
      await Bun.write(path, encodeWav16(signal, fs));

      const audio = await readWavFile(path);
      expect(audio.sampleRate).toBe(44100);
      expect(audio.samples.length).toBe(signal.length);
      expect(Math.abs(audio.samples[0]!)).toBeLessThan(0.01);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
