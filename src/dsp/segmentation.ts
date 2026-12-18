/**
 * Stage 2: Pre-conditioning and note segmentation.
 * Dual-timescale RMS envelopes + Schmitt-trigger hysteresis onset/offset
 * segmentation with initial pluck mechanics extraction (A_peak, E_attack).
 */

import {
  applyIir,
  butterworthHighpass,
  estimateNoiseFloor,
  filtfiltHighpass,
  rmsEnvelope,
} from "./filters";

export interface NoteSegment {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly onsetSec: number;
  readonly offsetSec: number;
  readonly peakAmplitude: number;
  readonly attackEnergy: number;
}

export interface SegmentationConfig {
  readonly sampleRate: number;
  readonly highpassHz?: number; // default 45
  readonly fastEnvSec?: number; // default 0.005
  readonly noiseWindowSec?: number; // default 0.05 (leading silence)
  readonly thresholdSigma?: number; // default 6
  readonly minNoteDurSec?: number; // default 0.08
  /** Onset = max(noise gate, onsetPeakRatio × global envelope peak). Must exceed releasePeakRatio. */
  readonly onsetPeakRatio?: number; // default 0.10
  /** Offset once envelope < max(noise gate, releasePeakRatio × note peak) for releaseHoldSec. */
  readonly releasePeakRatio?: number; // default 0.05
  readonly releaseHoldSec?: number; // default 0.03
}

/**
 * Segments a monophonic recording of sequential plucks into NoteSegments.
 * Uses peak-relative Schmitt hysteresis so ambient noise between plucks
 * cannot hold the gate open, and a release-hold time so short dips inside
 * a ringing note do not split it.
 */
export function segmentNotes(
  input: Float64Array,
  config: SegmentationConfig
): NoteSegment[] {
  const {
    sampleRate,
    highpassHz = 45,
    fastEnvSec = 0.005,
    noiseWindowSec = 0.05,
    thresholdSigma = 6,
    minNoteDurSec = 0.08,
    onsetPeakRatio = 0.10,
    releasePeakRatio = 0.05,
    releaseHoldSec = 0.03,
  } = config;

  // Causal HPF for onset envelopes: zero-phase (filtfilt) pre-rings around
  // sharp pluck transients and would trigger detection tens of ms early.
  const detectSignal = applyIir(input, butterworthHighpass(highpassHz, sampleRate));
  // Zero-phase HPF for downstream pitch analysis (phase-preserving).
  const analysisSignal = filtfiltHighpass(input, highpassHz, sampleRate);
  const fastEnv = rmsEnvelope(detectSignal, sampleRate, fastEnvSec);

  // Global envelope peak: onset must exceed a fraction of the strongest
  // pluck so low-level rustle cannot open the gate.
  let peakGlobal = 0;
  for (let i = 0; i < fastEnv.length; i++) {
    if (fastEnv[i]! > peakGlobal) peakGlobal = fastEnv[i]!;
  }

  // Noise gate from leading silence (if present). A file may start mid-note
  // (bare ffmpeg exports, cropped recordings): the leading window is then
  // already at note level and cannot serve as a silence baseline — fall back
  // to peak-relative gating with a negligible floor so onset and release
  // still work.
  const noiseWindowSamples = Math.max(8, Math.round(noiseWindowSec * sampleRate));
  const { median: leadMedian, sigma } = estimateNoiseFloor(fastEnv, noiseWindowSamples);
  const startsMidNote = peakGlobal > 0 && leadMedian > 0.5 * peakGlobal;
  const noiseGate = startsMidNote
    ? 1e-4
    : leadMedian + Math.max(thresholdSigma * sigma, 1e-4);
  const onThreshold = Math.max(noiseGate, onsetPeakRatio * peakGlobal);

  const holdSamples = Math.max(1, Math.round(releaseHoldSec * sampleRate));

  const segments: NoteSegment[] = [];
  let inNote = false;
  let onsetIdx = 0;
  let notePeak = 0;
  let belowCount = 0;

  for (let i = 0; i < analysisSignal.length; i++) {
    const fast = fastEnv[i]!;

    if (!inNote) {
      if (fast > onThreshold) {
        inNote = true;
        onsetIdx = i;
        notePeak = fast;
        belowCount = 0;
      }
    } else {
      if (fast > notePeak) notePeak = fast;
      const offThreshold = Math.max(noiseGate * 0.5, releasePeakRatio * notePeak);
      if (fast < offThreshold) {
        belowCount++;
        if (belowCount >= holdSamples) {
          const endIndex = i - holdSamples + 1;
          const durSec = (endIndex - onsetIdx) / sampleRate;
          if (durSec >= minNoteDurSec) {
            segments.push(buildSegment(analysisSignal, onsetIdx, endIndex, sampleRate));
          }
          inNote = false;
          belowCount = 0;
        }
      } else {
        belowCount = 0;
      }
    }
  }

  // Trailing note that never released before end of buffer
  if (inNote) {
    const durSec = (analysisSignal.length - onsetIdx) / sampleRate;
    if (durSec >= minNoteDurSec) {
      segments.push(buildSegment(analysisSignal, onsetIdx, analysisSignal.length, sampleRate));
    }
  }

  // Merge segments separated by < 5 ms (double-trigger guard)
  const merged: NoteSegment[] = [];
  const mergeGap = Math.round(0.005 * sampleRate);
  for (const seg of segments) {
    const prev = merged[merged.length - 1];
    if (prev && seg.startIndex - prev.endIndex < mergeGap) {
      merged[merged.length - 1] = buildSegment(
        analysisSignal,
        prev.startIndex,
        seg.endIndex,
        sampleRate
      );
    } else {
      merged.push(seg);
    }
  }

  return merged;
}

function buildSegment(
  samples: Float64Array,
  startIndex: number,
  endIndex: number,
  sampleRate: number
): NoteSegment {
  // A_peak: max |x| within first 50 ms
  const peakEnd = Math.min(endIndex, startIndex + Math.round(0.05 * sampleRate));
  let peakAmplitude = 0;
  for (let i = startIndex; i < peakEnd; i++) {
    const a = Math.abs(samples[i]!);
    if (a > peakAmplitude) peakAmplitude = a;
  }

  // E_attack: RMS over first 20 ms
  const attackEnd = Math.min(endIndex, startIndex + Math.round(0.02 * sampleRate));
  let sumSq = 0;
  const attackLen = Math.max(1, attackEnd - startIndex);
  for (let i = startIndex; i < attackEnd; i++) {
    sumSq += samples[i]! * samples[i]!;
  }
  const attackEnergy = Math.sqrt(sumSq / attackLen);

  return {
    startIndex,
    endIndex,
    onsetSec: startIndex / sampleRate,
    offsetSec: endIndex / sampleRate,
    peakAmplitude,
    attackEnergy,
  };
}
