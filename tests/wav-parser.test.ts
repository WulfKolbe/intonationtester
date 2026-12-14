/**
 * Stage 1 verification: RIFF/WAVE decoding for 16-bit PCM, 24-bit PCM,
 * and 32-bit IEEE float, plus header validation errors.
 */

import { describe, expect, test } from "bun:test";
import { decodeWav } from "../src/io/wav-reader";

function buildWav(opts: {
  sampleRate: number;
  channels: number;
  audioFormat: number;
  bitDepth: number;
  payload: Uint8Array;
}): ArrayBuffer {
  const { sampleRate, channels, audioFormat, bitDepth, payload } = opts;
  const fmtSize = 16;
  const riffSize = 4 + (8 + fmtSize) + (8 + payload.length);
  const buf = new ArrayBuffer(12 + 8 + fmtSize + 8 + payload.length);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  // RIFF header
  view.setUint32(0, 0x52494646, false); // "RIFF"
  view.setUint32(4, riffSize, true);
  view.setUint32(8, 0x57415645, false); // "WAVE"

  // fmt chunk
  view.setUint32(12, 0x666d7420, false); // "fmt "
  view.setUint32(16, fmtSize, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  const byteRate = (sampleRate * channels * bitDepth) / 8;
  view.setUint32(28, byteRate, true);
  view.setUint16(32, (channels * bitDepth) / 8, true);
  view.setUint16(34, bitDepth, true);

  // data chunk
  view.setUint32(12 + 8 + fmtSize, 0x64617461, false); // "data"
  view.setUint32(12 + 8 + fmtSize + 4, payload.length, true);
  bytes.set(payload, 12 + 8 + fmtSize + 8);

  return buf;
}

describe("WAV reader", () => {
  test("decodes 16-bit PCM mono correctly", () => {
    const samples = [0, 16384, -16384, 32767, -32768];
    const payload = new Uint8Array(samples.length * 2);
    const dv = new DataView(payload.buffer);
    samples.forEach((s, i) => dv.setInt16(i * 2, s, true));

    const wav = buildWav({
      sampleRate: 48000,
      channels: 1,
      audioFormat: 1,
      bitDepth: 16,
      payload,
    });
    const audio = decodeWav(wav);

    expect(audio.sampleRate).toBe(48000);
    expect(audio.channels).toBe(1);
    expect(audio.bitDepth).toBe(16);
    expect(audio.samples.length).toBe(5);
    expect(audio.samples[0]).toBeCloseTo(0, 10);
    expect(audio.samples[1]).toBeCloseTo(0.5, 4);
    expect(audio.samples[2]).toBeCloseTo(-0.5, 4);
    expect(audio.samples[3]).toBeCloseTo(32767 / 32768, 6);
    expect(audio.samples[4]).toBeCloseTo(-1, 6);
  });

  test("decodes 24-bit PCM with sign extension", () => {
    // 24-bit value 0x400000 = +4194304 → 0.5
    const payload = new Uint8Array(3);
    payload[0] = 0x00;
    payload[1] = 0x00;
    payload[2] = 0x40;

    // second sample: 0xC00000 → negative
    const payload2 = new Uint8Array(6);
    payload2.set(payload, 0);
    payload2[3] = 0x00;
    payload2[4] = 0x00;
    payload2[5] = 0xc0;

    const wav = buildWav({
      sampleRate: 44100,
      channels: 1,
      audioFormat: 1,
      bitDepth: 24,
      payload: payload2,
    });
    const audio = decodeWav(wav);

    expect(audio.bitDepth).toBe(24);
    expect(audio.samples.length).toBe(2);
    expect(audio.samples[0]).toBeCloseTo(0.5, 5);
    // 0xC00000 as signed 24-bit = -4194304 → -0.5
    expect(audio.samples[1]).toBeCloseTo(-0.5, 5);
  });

  test("decodes 32-bit IEEE float", () => {
    const payload = new Uint8Array(8);
    const dv = new DataView(payload.buffer);
    dv.setFloat32(0, 0.25, true);
    dv.setFloat32(4, -0.75, true);

    const wav = buildWav({
      sampleRate: 48000,
      channels: 1,
      audioFormat: 3,
      bitDepth: 32,
      payload,
    });
    const audio = decodeWav(wav);

    expect(audio.samples.length).toBe(2);
    expect(audio.samples[0]).toBeCloseTo(0.25, 6);
    expect(audio.samples[1]).toBeCloseTo(-0.75, 6);
  });

  test("selects the requested channel from interleaved stereo", () => {
    // stereo: L=+1.0, R=-0.5 repeated 2 frames (16-bit)
    const payload = new Uint8Array(8);
    const dv = new DataView(payload.buffer);
    dv.setInt16(0, 32767, true);
    dv.setInt16(2, -16384, true);
    dv.setInt16(4, 32767, true);
    dv.setInt16(6, -16384, true);

    const wav = buildWav({
      sampleRate: 48000,
      channels: 2,
      audioFormat: 1,
      bitDepth: 16,
      payload,
    });
    const left = decodeWav(wav, 0);
    const right = decodeWav(wav, 1);

    expect(left.samples.length).toBe(2);
    expect(left.samples[0]).toBeCloseTo(32767 / 32768, 5);
    expect(right.samples[0]).toBeCloseTo(-0.5, 4);
  });

  test("rejects non-RIFF data", () => {
    const junk = new ArrayBuffer(32);
    expect(() => decodeWav(junk)).toThrow(/Invalid RIFF/);
  });

  test("rejects out-of-range channel index", () => {
    const payload = new Uint8Array(4);
    const wav = buildWav({
      sampleRate: 48000,
      channels: 1,
      audioFormat: 1,
      bitDepth: 16,
      payload,
    });
    expect(() => decodeWav(wav, 3)).toThrow(/Channel index/);
  });
});
