/**
 * Structured report exporters: JSON, CSV, and LaTeX table.
 */

import type { FretIntonation } from "../analysis/intonation-model";
import type { CompensationResult } from "../analysis/compensation";
import type { FretPhysicsPrediction } from "../analysis/fretting-physics";

export interface IntonationDiagnosticReport {
  readonly stringLabel: string;
  readonly openStringTargetHz: number;
  readonly generatedAtIso: string;
  readonly frets: readonly FretIntonation[];
  readonly notes?: readonly string[];
  /** Present when scale length was known and compensation was computed. */
  readonly compensation?: CompensationResult;
  /** French-model predicted errors when string physics were supplied. */
  readonly physics?: {
    readonly actionMm: number;
    readonly stringPreset: string;
    readonly predictedCents: readonly FretPhysicsPrediction[];
    /** Total ΔS from naive ET frets (includes any factory compensation). */
    readonly predictedDeltaSMm: number;
    /**
     * measured ΔS − predicted ΔS (mm). Not a pure model residual: the
     * measurement is relative to the guitar's *current* saddle position,
     * while the prediction is from zero. Positive = current setup is
     * sharper than a naive ET build would be (less existing compensation).
     */
    readonly deltaSDifferenceMm: number;
  };
}

export function toJson(report: IntonationDiagnosticReport): string {
  return JSON.stringify(report, null, 2);
}

export function toCsv(report: IntonationDiagnosticReport): string {
  const header = "fret,target_hz,measured_inf_hz,cents_error,glide_alpha,tau_sec,peak_amplitude";
  const rows = report.frets.map((f) =>
    [
      f.fret,
      f.targetHz.toFixed(6),
      f.fInfHz.toFixed(6),
      f.centsError.toFixed(4),
      f.glideAlpha.toFixed(6),
      f.tauSec.toFixed(4),
      f.peakAmplitude.toFixed(6),
    ].join(",")
  );
  return [header, ...rows].join("\n") + "\n";
}

export function toLatexTable(report: IntonationDiagnosticReport): string {
  const lines: string[] = [];
  lines.push("\\begin{table}[htbp]");
  lines.push("\\centering");
  lines.push(
    `\\caption{Intonation diagnosis for ${escapeLatex(report.stringLabel)} (open target ${report.openStringTargetHz.toFixed(3)}~Hz).}`
  );
  lines.push("\\label{tab:intonation}");
  lines.push("\\begin{tabular}{rrrrrr}");
  lines.push("\\toprule");
  lines.push(
    "Fret & Target (Hz) & $f_\\infty$ (Hz) & Error (cent) & $\\alpha$ & $\\tau$ (s) \\\\"
  );
  lines.push("\\midrule");
  for (const f of report.frets) {
    lines.push(
      [
        f.fret,
        f.targetHz.toFixed(3),
        f.fInfHz.toFixed(3),
        f.centsError.toFixed(2),
        f.glideAlpha.toFixed(4),
        f.tauSec.toFixed(3),
      ].join(" & ") + " \\\\"
    );
  }
  lines.push("\\bottomrule");
  lines.push("\\end{tabular}");
  lines.push("\\end{table}");

  const comp = report.compensation;
  if (comp) {
    lines.push("");
    lines.push("\\begin{table}[htbp]");
    lines.push("\\centering");
    lines.push(
      `\\caption{Saddle compensation for ${escapeLatex(report.stringLabel)} (scale ${comp.scaleLengthMm.toFixed(1)}~mm).}`
    );
    lines.push("\\label{tab:compensation}");
    lines.push("\\begin{tabular}{rrr}");
    lines.push("\\toprule");
    lines.push("Fret & Solo $\\Delta S$ (mm) & Residual (cent) \\\\");
    lines.push("\\midrule");
    const byFret = new Map(comp.perFretDeltaSMm.map((p) => [p.fret, p.deltaSMm]));
    for (const r of comp.residualCents) {
      const solo = byFret.get(r.fret);
      lines.push(
        [
          r.fret,
          solo !== undefined ? solo.toFixed(3) : "---",
          r.cents.toFixed(2),
        ].join(" & ") + " \\\\"
      );
    }
    lines.push("\\bottomrule");
    lines.push("\\end{tabular}");
    lines.push("");
    lines.push(
      `Optimal saddle move: $\\Delta S = ${comp.deltaSMm.toFixed(3)}$~mm ` +
        `(RMS ${comp.rmsCentsBefore.toFixed(2)}\\,$\\rightarrow\\,${comp.rmsCentsAfter.toFixed(2)}$~cent).`
    );
    lines.push("\\end{table}");
  }

  const phys = report.physics;
  if (phys) {
    lines.push("");
    lines.push("\\begin{table}[htbp]");
    lines.push("\\centering");
    lines.push(
      `\\caption{French-model physics prediction for ${escapeLatex(report.stringLabel)} ` +
        `(action ${phys.actionMm.toFixed(2)}~mm, ${escapeLatex(phys.stringPreset)} string).}`
    );
    lines.push("\\label{tab:physics}");
    lines.push("\\begin{tabular}{rrrr}");
    lines.push("\\toprule");
    lines.push("Fret & Stretch (cent) & Bending (cent) & Total (cent) \\\\");
    lines.push("\\midrule");
    for (const p of phys.predictedCents) {
      lines.push(
        [
          p.fret,
          p.stretchCents.toFixed(2),
          p.bendingCents.toFixed(2),
          p.totalCents.toFixed(2),
        ].join(" & ") + " \\\\"
      );
    }
    lines.push("\\bottomrule");
    lines.push("\\end{tabular}");
    lines.push("");
    lines.push(
      `Predicted total $\\Delta S = ${phys.predictedDeltaSMm.toFixed(3)}$~mm ` +
        `(from naive ET frets); measured $-$ predicted $= ${phys.deltaSDifferenceMm.toFixed(3)}$~mm ` +
        `(measured is relative to the current saddle).`
    );
    lines.push("\\end{table}");
  }

  return lines.join("\n") + "\n";
}

function escapeLatex(s: string): string {
  return s.replace(/([\\{}$&#_%])/g, "\\$1");
}
