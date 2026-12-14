/**
 * Stage 1: Deterministic RIFF/WAV ingestion.
 * Parses standard RIFF/WAVE headers with DataView only (no native deps),
 * decoding 16-bit PCM, 24-bit PCM, and 32-bit IEEE float into Float64Array.
 */

export interface WavAudio {
  readonly sampleRate: number;
  readonly channels: number;
  readonly bitDepth: number;
  readonly samples: Float64Array;
}

export function decodeWav(buffer: ArrayBuffer, channelIndex = 0): WavAudio {
  const view = new DataView(buffer);

  if (buffer.byteLength < 12) {
    throw new Error("Buffer too small to be a RIFF/WAVE file");
  }
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    throw new Error("Invalid RIFF/WAVE header");
  }

  let offset = 12;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 48000;
  let bitDepth = 16;
  let dataOffset = 0;
  let dataLength = 0;

  while (offset + 8 <= view.byteLength) {
    const chunkId = view.getUint32(offset, false);
    const chunkSize = view.getUint32(offset + 4, true);

    if (chunkId === 0x666d7420) {
      // "fmt "
      audioFormat = view.getUint16(offset + 8, true);
      channels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitDepth = view.getUint16(offset + 22, true);
    } else if (chunkId === 0x64617461) {
      // "data"
      dataOffset = offset + 8;
      dataLength = Math.min(chunkSize, view.byteLength - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataOffset === 0) {
    throw new Error("No data chunk found in RIFF/WAVE file");
  }
  if (channelIndex < 0 || channelIndex >= channels) {
    throw new Error(`Channel index ${channelIndex} out of range (channels=${channels})`);
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`Unsupported audio format code ${audioFormat} (only PCM=1 and IEEE float=3)`);
  }
  if (![16, 24, 32].includes(bitDepth)) {
    throw new Error(`Unsupported bit depth ${bitDepth}`);
  }
  if (audioFormat === 3 && bitDepth !== 32) {
    throw new Error("IEEE float format requires 32-bit samples");
  }

  const bytesPerSample = bitDepth / 8;
  const frameCount = Math.floor(dataLength / (bytesPerSample * channels));
  const samples = new Float64Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    const bytePos = dataOffset + (i * channels + channelIndex) * bytesPerSample;
    if (audioFormat === 3 && bitDepth === 32) {
      samples[i] = view.getFloat32(bytePos, true);
    } else if (bitDepth === 16) {
      samples[i] = view.getInt16(bytePos, true) / 32768.0;
    } else if (bitDepth === 24) {
      const b0 = view.getUint8(bytePos);
      const b1 = view.getUint8(bytePos + 1);
      const b2 = view.getInt8(bytePos + 2);
      samples[i] = ((b2 << 16) | (b1 << 8) | b0) / 8388608.0;
    } else {
      // 32-bit PCM integer
      samples[i] = view.getInt32(bytePos, true) / 2147483648.0;
    }
  }

  return { sampleRate, channels, bitDepth, samples };
}

export async function readWavFile(filePath: string, channelIndex = 0): Promise<WavAudio> {
  const buffer = await Bun.file(filePath).arrayBuffer();
  return decodeWav(buffer, channelIndex);
}
