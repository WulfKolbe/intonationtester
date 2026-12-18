/**
 * CLI entry point for the Guitar Intonation Diagnosis Tool.
 *
 * Usage:
 *   bun run src/cli.ts analyze <wav...> --string-label 6 --fret-start 0 [--out-prefix report]
 *   bun run src/cli.ts analyze <single-wav> --sequential --string-label E
 *   bun run src/cli.ts segments <wav> [--out segments.json]
 *   bun run src/cli.ts pitch <wav> [--min-hz 70] [--max-hz 1300] [--out frames.csv]
 *   bun run src/cli.ts scan <wav> [--out scan.csv] [--fret-max 12] [--reps 3]
 */

import { buildFretIntonation, fitPitchRelaxation, type PitchRelaxationFit } from "./analysis/intonation-model";
import {
  computeSaddleCompensation,
  resolveRationalWeight,
  type JustRatio,
  type RationalWeightOptions,
} from "./analysis/compensation";
import { scanGuitar, type ScanBlockMode, type ScanProtocol } from "./analysis/rough-scan";
import {
  predictDeltaSMm,
  predictFretCentsSeries,
  SCALE_PRESETS,
  STRING_PRESETS,
  type StringPhysics,
} from "./analysis/fretting-physics";
import { readWavFile } from "./io/wav-reader";
import { estimatePitchTrajectory } from "./dsp/pitch-estimator";
import { segmentNotes } from "./dsp/segmentation";
import { toCsv, toJson, toLatexTable, type IntonationDiagnosticReport } from "./output/report";

interface Args {
  readonly command: string;
  readonly positional: string[];
  readonly flags: Map<string, string>;
}

const BOOLEAN_FLAGS = new Set(["sequential", "rational-weight", "help"]);

function parseArgs(argv: string[]): Args {
  const command = argv[0] ?? "help";
  const positional: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!BOOLEAN_FLAGS.has(key) && next !== undefined && !next.startsWith("--")) {
        flags.set(key, next);
        i++;
      } else {
        flags.set(key, "true");
      }
    } else {
      positional.push(a);
    }
  }
  return { command, positional, flags };
}

function num(flags: Map<string, string>, key: string, fallback: number): number {
  const v = flags.get(key);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) {
    throw new Error(`--${key} must be a number, got "${v}"`);
  }
  return n;
}

function str(flags: Map<string, string>, key: string, fallback: string): string {
  return flags.get(key) ?? fallback;
}

function parseJustRatios(spec: string): JustRatio[] {
  return spec.split(",").map((part) => {
    const m = part.trim().match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
    if (!m) {
      throw new Error(`--just-ratios expects a comma-separated p:q list, got "${part}"`);
    }
    const p = Number(m[1]);
    const q = Number(m[2]);
    if (!(p > 0 && q > 0)) {
      throw new Error(`--just-ratios ratio must be positive, got "${part}"`);
    }
    return [p, q] as JustRatio;
  });
}

function parseStringOrder(spec: string): number[] {
  const parts = spec.includes(",") ? spec.split(",") : spec.split("");
  const order = parts.map((p) => Number(p.trim()));
  if (order.length === 0 || order.some((n) => !Number.isInteger(n) || n < 1)) {
    throw new Error(`--string-order expects digits like 654321, got "${spec}"`);
  }
  return order;
}

const usage = `Guitar Intonation Diagnosis Tool

Usage:
  bun run src/cli.ts analyze <wav...> [--string-label 6] [--fret-start 0]
      [--min-hz 70] [--window-cents 130] [--scale-mm 647.7] [--out-prefix report]
      [--rational-weight] [--lambda 0.3] [--sigma-cents 12]
      [--just-ratios 2:1,3:2,4:3,5:4,6:5,5:3,8:5,9:8,15:8]
  bun run src/cli.ts analyze <single-wav> --sequential [--string-label E]
      [--fret-start 0] [--scale-mm 647.7] [--out-prefix report]
      [--action-mm 1.5] [--string-preset steel|nylon] [--core-diameter-mm 0.254]
      [--scale-preset fender|gibson|classical]
  bun run src/cli.ts segments <wav> [--out segments.json]
  bun run src/cli.ts pitch <wav> [--min-hz 70] [--max-hz 1300] [--target-hz 0] [--out frames.csv]
  bun run src/cli.ts scan <wav> [--out scan.csv] [--string-label ID]
      [--fret-max 12] [--reps 3] [--gap-sec 1.0] [--string-order 654321]
      [--blocks auto|silence|pitch]
  bun run src/cli.ts visualize <wav> [--out-prefix vis] [--segment N]

Notes:
  analyze expects one WAV per fret in fret order (open string first when
  --fret-start 0). With --sequential, a single WAV holds sequential frets
  (e.g. IDMT-SMT-GUITAR dataset2): one note segment per fret.

  --scale-mm sets the nominal scale length used to convert cents errors
  into saddle compensation ΔS (mm). Positive ΔS = move saddle toward the
  tailpiece (lengthen string, flatten fretted notes).

  --rational-weight enables pairwise just-interval weighting of the ΔS fit:
  residual errors that land a fret pair on a rational ratio (default set
  above) are discounted so ET error can cancel across frets. --lambda is
  the plain-LS blend (default 0.3), --sigma-cents the Gaussian width of
  the just-proximity discount (default 12).

  scan reads the simplified one-WAV-per-guitar recording (RECORDING.md):
  string-by-string, open × reps then frets 1..fret-max × reps, long
  silence between strings. It writes a rough per-note f0/ET-cents CSV.
  --blocks selects how string boundaries are found: silence gaps
  (silence), pitch resets (pitch), or auto (default) — silence first,
  falling back to pitch resets when the block count is wrong, so fast
  takes without long pauses still scan.

  With --action-mm (and optionally --string-preset / --core-diameter-mm),
  the report also includes a French §4.2.3 physics prediction of per-fret
  stretch + bending-sharpness and the ΔS that model implies, for comparison
  against the empirical fit.

  visualize writes waveform + spectrogram PNGs via ffmpeg (sox is used
  for level stats; sox spectrogram renders blank on some builds).
`;

interface FretAnalysis {
  readonly fret: number;
  readonly fit: PitchRelaxationFit;
  readonly peakAmplitude: number;
}

function analyzeNote(
  note: Float64Array,
  sampleRate: number,
  expectedHz: number | null,
  minHz: number,
  windowCents: number
): PitchRelaxationFit {
  let minFreqHz: number;
  let maxFreqHz: number;
  if (expectedHz === null) {
    minFreqHz = minHz;
    maxFreqHz = minHz * 2.2;
  } else {
    const half = Math.pow(2, windowCents / 1200);
    minFreqHz = expectedHz / half;
    maxFreqHz = expectedHz * half;
  }
  const frames = estimatePitchTrajectory(note, {
    sampleRate,
    minFreqHz,
    maxFreqHz,
    inharmonicityB: 0.0002,
  });
  if (frames.length < 8) {
    throw new Error(`only ${frames.length} pitch frames`);
  }
  return fitPitchRelaxation(frames);
}

function logFret(fret: number, fit: PitchRelaxationFit, cents: number): void {
  console.log(
    `fret ${fret}: f=${fit.fIntonationHz.toFixed(4)} Hz ` +
      `(f_inf=${fit.fInfHz.toFixed(4)}, med=${fit.fMedianHz.toFixed(4)}, ` +
      `${fit.asymptoteReliable ? "asymptote" : "median"}), ` +
      `cents=${cents.toFixed(2)}, tau=${fit.tauSec.toFixed(3)} s, ` +
      `glide_alpha=${(fit.deltaF0Hz / Math.max(1e-9, fit.fInfHz)).toFixed(4)}, ` +
      `rmse=${fit.rmseCents.toFixed(3)}¢`
  );
}

async function writeReports(outPrefix: string, report: IntonationDiagnosticReport): Promise<void> {
  await Bun.write(`${outPrefix}.json`, toJson(report));
  await Bun.write(`${outPrefix}.csv`, toCsv(report));
  await Bun.write(`${outPrefix}.tex`, toLatexTable(report));
  console.log(`wrote ${outPrefix}.json, ${outPrefix}.csv, ${outPrefix}.tex`);
}

function buildReport(
  stringLabel: string,
  openMeasuredHz: number,
  results: FretAnalysis[],
  notes: string[],
  scaleLengthMm: number | null,
  physics?: {
    actionMm: number;
    stringPreset: string;
    coreDiameterMm: number;
    bendingDiameterMm: number | null;
    youngsModulusPa: number;
    densityKgM3: number;
  },
  rational?: RationalWeightOptions
): IntonationDiagnosticReport {
  const frets = results.map((r) =>
    buildFretIntonation(r.fret, openMeasuredHz, r.fit, r.peakAmplitude)
  );
  let compensation;
  if (scaleLengthMm !== null && frets.length >= 2) {
    try {
      compensation = computeSaddleCompensation(
        frets.map((f) => ({ fret: f.fret, centsError: f.centsError })),
        scaleLengthMm,
        rational
      );
    } catch (e) {
      console.warn(`warning: compensation not computed: ${e instanceof Error ? e.message : e}`);
    }
  }
  let physicsResult: IntonationDiagnosticReport["physics"];
  if (physics && scaleLengthMm !== null && frets.length >= 2) {
    try {
      const sp: StringPhysics = {
        scaleLengthMm,
        openHz: openMeasuredHz,
        actionMm: physics.actionMm,
        coreDiameterMm: physics.coreDiameterMm,
        ...(physics.bendingDiameterMm !== null
          ? { bendingDiameterMm: physics.bendingDiameterMm }
          : {}),
        youngsModulusPa: physics.youngsModulusPa,
        densityKgM3: physics.densityKgM3,
      };
      const fretNums = frets.map((f) => f.fret);
      const predictedCents = predictFretCentsSeries(sp, fretNums);
      const predictedDeltaSMm = predictDeltaSMm(sp, fretNums);
      const measured = compensation?.deltaSMm ?? 0;
      physicsResult = {
        actionMm: physics.actionMm,
        stringPreset: physics.stringPreset,
        predictedCents,
        predictedDeltaSMm,
        deltaSDifferenceMm: measured - predictedDeltaSMm,
      };
    } catch (e) {
      console.warn(
        `warning: physics prediction failed: ${e instanceof Error ? e.message : e}`
      );
    }
  }
  return {
    stringLabel,
    openStringTargetHz: openMeasuredHz,
    generatedAtIso: new Date().toISOString(),
    frets,
    notes,
    ...(compensation ? { compensation } : {}),
    ...(physicsResult ? { physics: physicsResult } : {}),
  };
}

async function cmdAnalyze(args: Args): Promise<void> {
  if (args.positional.length === 0) {
    console.error("analyze requires at least one WAV file");
    process.exit(1);
  }
  const stringLabel = str(args.flags, "string-label", "?");
  const fretStart = num(args.flags, "fret-start", 0);
  const minHz = num(args.flags, "min-hz", 70);
  const outPrefix = str(args.flags, "out-prefix", "report");
  const windowCents = num(args.flags, "window-cents", 130);
  let scaleMm = num(args.flags, "scale-mm", 647.7);
  const sequential = args.flags.get("sequential") === "true";

  // Optional French-model physics (needs --action-mm to enable)
  const actionMm = args.flags.has("action-mm") ? num(args.flags, "action-mm", 1.5) : null;
  const stringPresetName = str(args.flags, "string-preset", "steel");
  const stringPreset =
    STRING_PRESETS[stringPresetName as keyof typeof STRING_PRESETS];
  if (!stringPreset) {
    console.error(`--string-preset must be one of: ${Object.keys(STRING_PRESETS).join(", ")}`);
    process.exit(1);
  }
  const coreDiameterMm = num(args.flags, "core-diameter-mm", 0.254);
  const bendingDiameterMm = args.flags.has("bending-diameter-mm")
    ? num(args.flags, "bending-diameter-mm", 0.254)
    : null;
  const scalePresetName = args.flags.get("scale-preset");
  if (scalePresetName !== undefined) {
    const preset = SCALE_PRESETS[scalePresetName as keyof typeof SCALE_PRESETS];
    if (preset === undefined) {
      console.error(`--scale-preset must be one of: ${Object.keys(SCALE_PRESETS).join(", ")}`);
      process.exit(1);
    }
    scaleMm = preset;
  }

  // Optional rational-interval weighting of the saddle-compensation fit
  let rational: RationalWeightOptions | undefined;
  if (args.flags.has("rational-weight") && args.flags.get("rational-weight") !== "false") {
    const lambda = num(args.flags, "lambda", 0.3);
    const sigmaCents = num(args.flags, "sigma-cents", 12);
    const ratiosSpec = str(args.flags, "just-ratios", "");
    try {
      rational = {
        lambda,
        sigmaCents,
        ...(ratiosSpec !== "" ? { ratios: parseJustRatios(ratiosSpec) } : {}),
      };
      // Validate eagerly so bad flags fail before any audio work.
      resolveRationalWeight(rational);
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  }

  const results: FretAnalysis[] = [];
  const openState: { hz: number | null } = { hz: null };

  const runFret = (
    fret: number,
    note: Float64Array,
    sampleRate: number,
    peakAmplitude: number,
    source: string
  ): void => {
    const expected =
      openState.hz === null
        ? null
        : openState.hz * Math.pow(2, (fret - fretStart) / 12);
    try {
      const fit = analyzeNote(note, sampleRate, expected, minHz, windowCents);
      if (openState.hz === null) openState.hz = fit.fIntonationHz;
      results.push({ fret, fit, peakAmplitude });
      const target = openState.hz * Math.pow(2, (fret - fretStart) / 12);
      logFret(fret, fit, 1200 * Math.log2(fit.fIntonationHz / target));
    } catch (e) {
      console.warn(
        `warning: fret ${fret} (${source}): ${e instanceof Error ? e.message : e}`
      );
    }
  };

  if (sequential) {
    const path = args.positional[0]!;
    const audio = await readWavFile(path);
    const segments = segmentNotes(audio.samples, {
      sampleRate: audio.sampleRate,
      noiseWindowSec: 0.5,
      minNoteDurSec: 0.3,
    });
    if (segments.length === 0) {
      console.error(
        `no note segments detected in ${path} — the note needs a detectable onset ` +
          `(lead-in silence before it starts)`
      );
      process.exit(1);
    }
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      const note = audio.samples.subarray(seg.startIndex, seg.endIndex);
      runFret(fretStart + i, note, audio.sampleRate, seg.peakAmplitude, `segment ${i}`);
    }
  } else {
    for (let i = 0; i < args.positional.length; i++) {
      const path = args.positional[i]!;
      const fret = fretStart + i;
      const audio = await readWavFile(path);
      const segments = segmentNotes(audio.samples, {
        sampleRate: audio.sampleRate,
        noiseWindowSec: 0.08,
        minNoteDurSec: 0.15,
      });
      if (segments.length === 0) {
        console.warn(
          `warning: no note segments detected in ${path} — the note needs a detectable ` +
            `onset (lead-in silence before it starts)`
        );
        continue;
      }
      const seg = segments[0]!;
      const note = audio.samples.subarray(seg.startIndex, seg.endIndex);
      runFret(fret, note, audio.sampleRate, seg.peakAmplitude, path);
    }
  }

  if (openState.hz === null || results.length === 0) {
    console.error("no frets could be analyzed");
    process.exit(1);
  }
  // Every fret target is anchored on the reference note at fretStart; if that
  // note was not analyzed, later frets would silently inherit its pitch slot
  // and the report would claim a wrong absolute pitch (e.g. a missing open
  // string turns fret 3 into a -300 cent "error").
  if (!results.some((r) => r.fret === fretStart)) {
    console.error(
      `reference note (fret ${fretStart}) could not be analyzed; fret targets are ` +
        `anchored on it, so no absolute report can be written. Its note segment ` +
        `must be detected (file starts with lead-in silence, contains a clear onset).`
    );
    process.exit(1);
  }
  const openMeasuredHz = openState.hz;
  const report = buildReport(stringLabel, openMeasuredHz, results, [
    sequential ? `sequential=${args.positional[0]}` : `files=${args.positional.length}`,
    `windowCents=±${windowCents}`,
    `openMeasuredHz=${openMeasuredHz.toFixed(4)}`,
    `scaleLengthMm=${scaleMm}`,
    ...(rational
      ? [
          `rationalWeight=lambda=${rational.lambda ?? 0.3}`,
          `sigmaCents=${rational.sigmaCents ?? 12}`,
        ]
      : []),
    ...(actionMm !== null
      ? [
          `actionMm=${actionMm}`,
          `stringPreset=${stringPresetName}`,
          `coreDiameterMm=${coreDiameterMm}`,
          ...(bendingDiameterMm !== null ? [`bendingDiameterMm=${bendingDiameterMm}`] : []),
        ]
      : []),
  ], scaleMm,
    actionMm !== null
      ? {
          actionMm,
          stringPreset: stringPresetName,
          coreDiameterMm,
          bendingDiameterMm,
          youngsModulusPa: stringPreset.youngsModulusPa,
          densityKgM3: stringPreset.densityKgM3,
        }
      : undefined,
    rational
  );
  await writeReports(outPrefix, report);

  if (report.compensation) {
    const c = report.compensation;
    const mode = c.rationalWeight
      ? `, rational-weighted λ=${c.rationalWeight.lambda} σ=${c.rationalWeight.sigmaCents}¢`
      : "";
    console.log(
      `saddle compensation: ΔS = ${c.deltaSMm.toFixed(3)} mm ` +
        `(+ = toward tailpiece), RMS ${c.rmsCentsBefore.toFixed(2)} → ${c.rmsCentsAfter.toFixed(2)} ¢ ` +
        `over frets [${c.fretsUsed.join(", ")}]${mode}`
    );
  }
  if (report.physics) {
    const p = report.physics;
    console.log(
      `physics prediction: total ΔS = ${p.predictedDeltaSMm.toFixed(3)} mm ` +
        `from naive ET frets (measured − predicted = ${p.deltaSDifferenceMm.toFixed(3)} mm; ` +
        `measured is relative to current saddle), action ${p.actionMm} mm, ${p.stringPreset}`
    );
  }
}

async function cmdSegments(args: Args): Promise<void> {
  const path = args.positional[0];
  if (!path) {
    console.error("segments requires a WAV file");
    process.exit(1);
  }
  const audio = await readWavFile(path);
  const segments = segmentNotes(audio.samples, { sampleRate: audio.sampleRate });
  const out = str(args.flags, "out", "segments.json");
  const payload = segments.map((s) => ({
    onsetSec: s.onsetSec,
    offsetSec: s.offsetSec,
    peakAmplitude: s.peakAmplitude,
    attackEnergy: s.attackEnergy,
    startIndex: s.startIndex,
    endIndex: s.endIndex,
  }));
  await Bun.write(out, JSON.stringify(payload, null, 2));
  console.log(`detected ${segments.length} note(s); wrote ${out}`);
}

async function cmdPitch(args: Args): Promise<void> {
  const path = args.positional[0];
  if (!path) {
    console.error("pitch requires a WAV file");
    process.exit(1);
  }
  const minHz = num(args.flags, "min-hz", 70);
  const maxHz = num(args.flags, "max-hz", 1300);
  const targetHz = num(args.flags, "target-hz", 0);
  const audio = await readWavFile(path);
  const frames = estimatePitchTrajectory(audio.samples, {
    sampleRate: audio.sampleRate,
    minFreqHz: minHz,
    maxFreqHz: maxHz,
    ...(targetHz > 0 ? { targetFreqHz: targetHz } : {}),
  });
  const out = str(args.flags, "out", "frames.csv");
  const header = "time_sec,f0_hz,cents,rms,aperiodicity,correlation,harmonic_support";
  const lines = frames.map(
    (f) =>
      [
        f.timeSec.toFixed(6),
        f.f0Hz.toFixed(6),
        f.centsFromTarget.toFixed(4),
        f.rmsAmplitude.toFixed(6),
        f.aperiodicity.toFixed(6),
        f.correlation.toFixed(6),
        f.harmonicSupport.toFixed(6),
      ].join(",")
  );
  await Bun.write(out, header + "\n" + lines.join("\n") + "\n");
  console.log(`${frames.length} frames; wrote ${out}`);
}

async function cmdScan(args: Args): Promise<void> {
  const path = args.positional[0];
  if (!path) {
    console.error("scan requires a WAV file");
    process.exit(1);
  }
  const out = str(args.flags, "out", "scan.csv");
  const stringLabel =
    args.flags.get("string-label") ??
    path.split("/").pop()?.replace(/\.wav$/i, "") ??
    "guitar";
  const fretMax = num(args.flags, "fret-max", 12);
  const reps = num(args.flags, "reps", 3);
  const gapSec = num(args.flags, "gap-sec", 1.0);
  const blocksArg = str(args.flags, "blocks", "auto");
  let blockMode: ScanBlockMode;
  switch (blocksArg) {
    case "auto":
      blockMode = "auto";
      break;
    case "silence":
      blockMode = "silence";
      break;
    case "pitch":
    case "pitch-reset":
      blockMode = "pitch-reset";
      break;
    default:
      console.error(`invalid --blocks ${blocksArg} (expected auto|silence|pitch)`);
      process.exit(1);
      return;
  }
  let protocol: ScanProtocol;
  try {
    protocol = {
      stringOrder: parseStringOrder(str(args.flags, "string-order", "654321")),
      fretMax,
      reps,
      gapThresholdSec: gapSec,
    };
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
    return;
  }

  const audio = await readWavFile(path);
  const result = scanGuitar(audio, { protocol, blockMode });

  console.log(
    `scan ${stringLabel}: ${result.segmentsFound}/${result.segmentsExpected} segments ` +
      `(${protocol.stringOrder.length} strings × ${protocol.reps * (1 + protocol.fretMax)} notes, ` +
      `${result.blockModeUsed} structure)`
  );
  for (const strNum of protocol.stringOrder) {
    const ref = result.openReferencesHz.get(strNum);
    if (ref === undefined) continue;
    const rows = result.notes.filter((n) => n.string === strNum);
    const opens = rows.filter((n) => n.fret === 0);
    const openOk = opens.filter((n) => Number.isFinite(n.f0Hz)).length;
    let maxFret = 0;
    for (const n of rows) if (n.fret > maxFret) maxFret = n.fret;
    const parts: string[] = [];
    for (let fret = 1; fret <= maxFret; fret++) {
      const cents = rows
        .filter((n) => n.fret === fret && Number.isFinite(n.cents))
        .map((n) => n.cents)
        .sort((a, b) => a - b);
      if (cents.length > 0) {
        const med = cents[Math.floor(cents.length / 2)]!;
        parts.push(`${fret}:${med >= 0 ? "+" : ""}${med.toFixed(1)}`);
      }
    }
    console.log(
      `string ${strNum}: open ref ${ref.toFixed(3)} Hz (${openOk}/${opens.length} plucks) | ¢ by fret: ${parts.join(" ")}`
    );
  }
  for (const w of result.warnings) console.warn(`warning: ${w}`);

  const header =
    "string,fret,rep,onset_sec,offset_sec,peak_amplitude,f0_hz,target_hz,cents";
  const lines = result.notes.map((n) =>
    [
      n.string,
      n.fret,
      n.rep,
      n.onsetSec.toFixed(3),
      n.offsetSec.toFixed(3),
      n.peakAmplitude.toFixed(6),
      Number.isFinite(n.f0Hz) ? n.f0Hz.toFixed(6) : "",
      Number.isFinite(n.targetHz) ? n.targetHz.toFixed(6) : "",
      Number.isFinite(n.cents) ? n.cents.toFixed(3) : "",
    ].join(",")
  );
  await Bun.write(out, header + "\n" + lines.join("\n") + "\n");
  console.log(`wrote ${out} (${result.notes.length} rows)`);
}

async function runCmd(bin: string, argv: string[]): Promise<void> {
  const proc = Bun.spawn([bin, ...argv], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    throw new Error(`${bin} ${argv.join(" ")} failed (exit ${code}):\n${stderr || stdout}`);
  }
}

async function cmdVisualize(args: Args): Promise<void> {
  const path = args.positional[0];
  if (!path) {
    console.error("visualize requires a WAV file");
    process.exit(1);
  }
  const outPrefix = str(args.flags, "out-prefix", "vis");
  const segmentIdx = args.flags.has("segment") ? num(args.flags, "segment", -1) : null;
  const audio = await readWavFile(path);

  let sourcePath = path;
  let label = "full";
  if (segmentIdx !== null) {
    const segments = segmentNotes(audio.samples, {
      sampleRate: audio.sampleRate,
      noiseWindowSec: 0.5,
      minNoteDurSec: 0.3,
    });
    const seg = segments[segmentIdx];
    if (!seg) {
      console.error(`segment ${segmentIdx} not found (${segments.length} segments)`);
      process.exit(1);
    }
    sourcePath = `${outPrefix}_seg${segmentIdx}.wav`;
    const note = audio.samples.subarray(seg.startIndex, seg.endIndex);
    await writeTrimmedWav(sourcePath, note, audio.sampleRate);
    label = `seg${segmentIdx}`;
    console.log(
      `segment ${segmentIdx}: ${seg.onsetSec.toFixed(3)}–${seg.offsetSec.toFixed(3)} s → ${sourcePath}`
    );
  }

  const wavePng = `${outPrefix}_${label}_wave.png`;
  const specPng = `${outPrefix}_${label}_spec.png`;

  // Waveform (ffmpeg showwavespic). sox `wave plot` needs gnuplot;
  // sox `spectrogram` currently renders blank plots on this system.
  await runCmd("ffmpeg", [
    "-y",
    "-i", sourcePath,
    "-lavfi", "showwavespic=s=1200x300:colors=cyan",
    "-frames:v", "1",
    "-update", "1",
    wavePng,
  ]);
  console.log(`wrote ${wavePng}`);

  // Spectrogram (ffmpeg showspectrumpic), log-frequency for harmonic detail
  await runCmd("ffmpeg", [
    "-y",
    "-i", sourcePath,
    "-lavfi", "showspectrumpic=s=1200x600:legend=1:scale=log",
    "-frames:v", "1",
    "-update", "1",
    specPng,
  ]);
  console.log(`wrote ${specPng}`);

  // Level stats via sox (works; only spectrogram is broken)
  const statOut = `${outPrefix}_${label}_stat.txt`;
  const proc = Bun.spawn(["sox", sourcePath, "-n", "stat"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [so, se] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  await Bun.write(statOut, (se + so).trim() + "\n");
  console.log(`wrote ${statOut}`);
}

async function writeTrimmedWav(
  path: string,
  samples: Float64Array,
  sampleRate: number
): Promise<void> {
  // 16-bit PCM mono WAV
  const n = samples.length;
  const dataSize = n * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  await Bun.write(path, buf);
}

const args = parseArgs(process.argv.slice(2));

switch (args.command) {
  case "analyze":
    await cmdAnalyze(args);
    break;
  case "segments":
    await cmdSegments(args);
    break;
  case "pitch":
    await cmdPitch(args);
    break;
  case "scan":
    await cmdScan(args);
    break;
  case "visualize":
    await cmdVisualize(args);
    break;
  default:
    console.log(usage);
    break;
}
