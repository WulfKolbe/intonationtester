# Guitar Intonation Diagnosis Tool

Sub-cent, time-resolved pitch tracking for guitar intonation diagnostics.
Analyses frequencies of each tone related to each fret and string, tracking
the post-pluck pitch relaxation and its coupling to pluck velocity, so that
static saddle/fret geometry error can be separated from dynamic sharping.

Built in **Bun TypeScript** with **zero runtime dependencies** — RIFF/WAV
parsing, IIR filtering, YIN/CMNDF pitch estimation, Lanczos sinc refinement,
Hua–Sarkar matrix pencil, and Levenberg–Marquardt fits are all implemented
in pure TS and unit-tested against analytical ground truths.

A demonstration of [PDFDRILL](https://github.com/WulfKolbe/pdfdrill): the source documents were drilled with PDFDRILL (Mathpix).

## Summary

Record a guitar string by string, plucking each fret in turn, and this
command-line tool tells you how well the instrument plays in tune and how far
to move each saddle to improve it:

1. **Find the notes** – split the WAV recording into individual plucks.
2. **Measure the pitch** – follow each note's frequency while it decays. A
   plucked string starts slightly sharp and then settles, so the tool estimates
   the settled pitch as well as the initial glide.
3. **Compare** – express each fretted note's error in cents against equal
   temperament, relative to the measured open string.
4. **Recommend** – calculate the saddle move per string, in millimetres, that
   minimises the overall error, and write the results as JSON, CSV and LaTeX.

More detail:

- [The wiki](https://wulfkolbe.github.io/intonationtester/) – report and mathematics to read
  in the browser; [`index.html`](index.html) is the same wiki as one file for offline use
- [`docs/intonation-math.pdf`](docs/intonation-math.pdf) – the full mathematics
  ([LaTeX](docs/intonation-math.tex))
- [`docs/intonation-report.pdf`](docs/intonation-report.pdf) – measurements and
  saddle recommendations for real guitars ([LaTeX](docs/intonation-report.tex));
  its data are the `report_*` files in this folder
- [Example: adjusting an EVH Wolfgang](wiki/report/05-example-adjusting-an-evh-wolfgang.md) –
  the same guitar recorded before and after moving its saddles: the overall error
  fell from 5.1 to 4.2 cents RMS
- [`RECORDING.md`](RECORDING.md) – how to record a guitar for analysis
- [`data/`](data) – the guitar recordings (mono, 24-bit, 48 kHz,
  silence at the start and end removed)

## Pipeline

```text
[WAV Binary]
   │  (1) Deterministic RIFF/WAVE decoder → Float64Array
   ▼
[Float64 Mono Buffer + Metadata]
   │  (2) Causal HPF envelopes → Schmitt-trigger note segmentation
   ▼
[NoteSegment[]]  A_peak, E_attack
   │  (3) CMNDF/YIN lag + Lanczos-sinc golden-section refinement
   │      + inharmonicity-aware DTFT harmonic verification
   ▼
[FrameEstimate[]]  (t_i, f0_i, cents_i, confidence_i, rms_i)
   │  (4) Exponential f0(t) relaxation fit  ·  per-partial glide fit
   │      (f∞, B, α, τ)  ·  A_peak² amplitude coupling
   ▼
[IntonationDiagnosticReport]  →  JSON · CSV · LaTeX
```

### Stage highlights

| Stage | Module | Method |
|-------|--------|--------|
| 1 · Ingest | `src/io/wav-reader.ts` | Direct `DataView` RIFF parse; 16/24-bit PCM, 32-bit float |
| 2 · Segment | `src/dsp/filters.ts`, `segmentation.ts` | Causal Butterworth HPF envelopes for onset; zero-phase `filtfilt` for analysis; dual-timescale RMS + hysteresis; `A_peak`, `E_attack` |
| 3 · Pitch | `src/dsp/pitch-estimator.ts` | CMNDF (YIN) integer lag → Lanczos-windowed sinc cross-correlation via golden section → DTFT harmonic comb with Parseval-correct support ratio |
| 3b · Partials | `src/dsp/partial-glide-estimator.ts` | Per-partial DTFT peak tracking; joint LM fit of `f_k(Δt) = f∞ · k√(1+Bk²) · (1+α e^{−Δt/τ})` |
| 3c · Damping | `src/dsp/matrix-pencil-partial.ts` | Hua–Sarkar matrix pencil (Hankel SVD, rank M=2) for `(f, α_damp)` of a band-isolated partial |
| 4 · Model | `src/analysis/intonation-model.ts` | Weighted GN/LM fit of `f0(t) = f∞ + Δf0·e^{−(t−t0)/τ}`; regression `Δf0 = α·A_peak² + β`; cents vs `2^(n/12)` |
| 4b · Compensate | `src/analysis/compensation.ts` | Mersenne `f ∝ 1/L` → least-squares saddle move ΔS (mm) from measured cents errors |
| 4c · Physics | `src/analysis/fretting-physics.ts` | French §4.2.3 fretting-stretch + bending-stiffness prediction of per-fret cents and total ΔS |
| Out | `src/output/report.ts` | JSON, CSV, LaTeX `booktabs` table |

## Quick start

```bash
# Requires Bun ≥ 1.2 (visualization also uses ffmpeg for PNGs)
bun install
bun test                 # full suite (78 tests)
bun run typecheck        # tsc --noEmit

# Segment a recording of sequential plucks
bun run src/cli.ts segments string6.wav --out segments.json

# Frame-wise pitch trajectory
bun run src/cli.ts pitch string6.wav --min-hz 70 --max-hz 1300 --target-hz 82.41

# Full intonation report: one WAV per fret, open string first
bun run src/cli.ts analyze fret0.wav fret1.wav ... fret12.wav \
  --string-label 6 --fret-start 0 --scale-mm 647.7 --out-prefix report_string6

# Or: single WAV with sequential frets 0–20 (e.g. IDMT-SMT-GUITAR dataset2)
bun run src/cli.ts analyze path/to/AR_E_fret_0-20.wav --sequential \
  --string-label E --scale-mm 647.7 --out-prefix report_AR_E

# Waveform + spectrogram PNGs for the whole file or one note segment
bun run src/cli.ts visualize path/to/AR_E_fret_0-20.wav --segment 12 \
  --out-prefix vis_AR_E

# Rough scan of a full-guitar recording (one WAV per guitar, see RECORDING.md)
# --blocks auto|silence|pitch picks string-boundary detection; auto falls back
# to pitch resets, so fast takes without long pauses still scan
bun run src/cli.ts scan gibson-lespaul-1976.wav --out scan_LP.csv
```

Outputs `report_*.{json,csv,tex}`. The first fret (or first segment with
`--sequential`) sets the measured open-string reference; later frets are
searched within ±130 ¢ of equal temperament relative to that reference.
When the exponential-glide asymptote is ill-conditioned (τ at bound or high
residual), the report falls back to the mid-note median pitch.

### Saddle compensation (ΔS)

With a known scale length (`--scale-mm`, default 647.7 mm = 25.5″), measured
cents errors are converted into the **single saddle move** that minimises
overall fretted error (Mersenne, `f ∝ 1/L`):

```text
L_n(ΔS) = L0 · 2^(−n/12) + ΔS          vibrating length at fret n
ΔS_n    = L_n0 · (2^(c_n/1200) − 1)     solo fix for cents error c_n
ΔS*     = argmin Σ_n [c_n − 1200·log2(1 + ΔS/L_n0)]²   (frets ≥ 1)
```

Positive `ΔS` = move the saddle **toward the tailpiece** (lengthen the string,
flatten sharp fretted notes). Fret 0 is excluded — the open string is the
tuning reference. This matches the practical electric-guitar workflow: one
saddle adjustment per string (unwind → move block → retune), rather than
re-cutting frets.

Example (IDMT `AR_E_fret_0-20`, 647.7 mm): ΔS ≈ **+2.62 mm**, RMS error
16.5 ¢ → 8.4 ¢ across frets 1–20.

#### Rational-interval weighting (optional)

Passing `--rational-weight` (CLI) / a `RationalWeightOptions` argument
(library) blends in a pairwise term so residual errors that land a fret
pair on a **just ratio** are tolerated — ET error on one fret can be
cancelled by residual error on another:

```text
cost = λ · mean_n(r_n²) + (1−λ) · mean_pairs(ρ_ij · e_ij²)
e_ij = r_j − r_i                              interval residual (¢)
ρ_ij = 1 − exp(−d_ij² / (2σ²))                0 on a just ratio, →1 far away
d_ij = distance of achieved interval (100·(j−i) + e_ij) to nearest just ratio
```

Defaults: `λ = 0.3` (`--lambda`), `σ = 12 ¢` (`--sigma-cents`), ratios
`2:1, 3:2, 4:3, 5:4, 6:5, 5:3, 8:5, 9:8, 15:8` (`--just-ratios p:q,...`,
octave-compound spans fold automatically). `λ = 1` reproduces the plain LS
fit. The trade-off: plain RMS may rise slightly while common intervals
(fifths, thirds) get purer.

### Physics prediction (optional)

Passing `--action-mm` (string height at fret 12, mm) enables a cross-check
from first principles (French, *Engineering the Guitar*, §4.2.3):

```text
Fretting stretch:  L' = √(a²+h²) + √((L₀−a)²+h²)
                   ΔT = E·A·(L'−L₀)/L₀          cents ≈ 600·log₂(1+ΔT/T)
Bending (n = 1):   f₁/f₁₀ = 1 + (r²/L_n)·√(πE/T) + (4+π²/2)·πE·r⁴/(4TL_n²)
```

Action ramps linearly from ~0 at the nut to `--action-mm` at fret 12.
String material via `--string-preset steel|nylon`; gauge via
`--core-diameter-mm` (tension/area) and `--bending-diameter-mm` (stiffness —
for wound strings pass the *core* wire diameter, since the winding adds mass
but little bending stiffness). Scale presets: `--scale-preset
fender|gibson|classical`.

```bash
bun run src/cli.ts analyze AR_E_fret_0-20.wav --sequential \
  --action-mm 1.5 --string-preset steel \
  --core-diameter-mm 1.168 --bending-diameter-mm 0.66 \
  --out-prefix report_AR_E
```

The report’s `physics.predictedDeltaSMm` is the **total** ΔS from naive ET
frets (no factory compensation). The empirical `compensation.deltaSMm` is
only the *additional* move from the guitar’s current saddle — so
`measured − predicted` folds in existing compensation and model residual;
it is not a pure fit error. The prediction is an order-of-magnitude
cross-check, not a drop-in replacement for the measured fit.

## Recording protocol

For the simplified **one-WAV-per-guitar** campaign (234 plucks, string by
string, read by `bun run src/cli.ts scan`), follow **[RECORDING.md](RECORDING.md)**.

For the per-fret / `--sequential` analyze workflow:

1. Record **one string at a time**, fret 0 (open) through fret 12 (or 15),
   one WAV file per fret — or a single file with sequential plucks passed
   with `--sequential` (one note segment per fret).
2. Lead each file with **≥ 50 ms of silence** for noise-floor estimation.
3. Pluck each note with **soft / medium / hard** dynamics when you need the
   `∂f/∂A_peak²` sensitivity curve (multiple plucks per fret).
4. Mono or first channel of a 16/24/32-bit WAV at any standard rate
   (44.1 / 48 / 96 kHz).

## Accuracy (verified by tests)

| Test | Ground truth | Asserted |
|------|--------------|----------|
| Stationary harmonic E2 | 82.406889 Hz, B=0 | max error **< 0.05 cent** |
| Stationary stiff-string E2 | B=1.2×10⁻⁴ | sub-cent vs ideal f₀; support > 0.9 |
| Exponential glide (B=0) | f∞=110, Δf0=2.25 Hz, τ=0.28 s | RMSE **< 0.1 cent**, late frame → f∞ |
| Stiff-string glide | B=10⁻⁴ | RMSE **< 1 cent** (waveform-period bias) |
| Joint partial glide fit | f∞, B, α, τ + noise | f∞ < 0.25 ¢, α, τ recovered |
| Matrix pencil | damped sinusoid | f within 0.1 Hz, damping within 1 s⁻¹ |
| Relaxation fit | synthetic frames | f∞, Δf0, τ recovered |
| WAV decode | 16/24/32-bit | exact sample values |
| Segmentation | known pluck onsets | 3/3 onsets within 30 ms |

> **Note on stiff-string bias.** For B > 0 the autocorrelation peak follows
> the *waveform period*, which lies between the ideal f₀ and the first
> partial f₁ = f₀√(1+B). Stage 4’s joint fit recovers the ideal f∞ from the
> full partial comb; Stage 3 alone is intentionally only guaranteed sub-cent.

## Directory layout

```text
guitar-intonation/
├── package.json              # zero runtime deps; Bun native APIs only
├── tsconfig.json
├── README.md
├── RECORDING.md               # one-WAV-per-guitar recording protocol
├── docs/
│   ├── intonation-math.tex   # full mathematical formulation (LaTeX)
│   └── references.bib        # DAFx-09, Hua–Sarkar, Smith, etc.
├── src/
│   ├── cli.ts
│   ├── io/wav-reader.ts
│   ├── dsp/
│   │   ├── filters.ts
│   │   ├── segmentation.ts
│   │   ├── pitch-estimator.ts
│   │   ├── partial-glide-estimator.ts
│   │   └── matrix-pencil-partial.ts
│   ├── analysis/intonation-model.ts
│   ├── analysis/compensation.ts
│   ├── analysis/fretting-physics.ts
│   ├── analysis/rough-scan.ts
│   └── output/report.ts
├── wiki/                     # the documents as Markdown pages, generated from docs/*.tex
├── build/                    # builds wiki/ and index.html, see build/README.md
└── tests/
    ├── wav-parser.test.ts
    ├── segmentation.test.ts
    ├── synthetic-chirp.test.ts
    ├── partial-glide.test.ts
    ├── matrix-pencil.test.ts
    ├── intonation-model.test.ts
    ├── compensation.test.ts
    ├── fretting-physics.test.ts
    └── rough-scan.test.ts
```

## Mathematical documentation

See [`docs/intonation-math.tex`](docs/intonation-math.tex) for the full
derivation: CMNDF, Lanczos kernel, golden-section correlation refinement,
inharmonicity model, exponential relaxation, matrix pencil, and the
`A_peak²` coupling regression. Build with:

```bash
pdflatex docs/intonation-math.tex
```

## References

- de Cheveigné & Kawahara (2002), *YIN* — fundamental frequency estimation
- Hua & Sarkar (1990), *Matrix Pencil Method* for damped sinusoids
- Lee, Smith, Abel & Berners (DAFx-09), per-partial pitch glide models
- J. O. Smith, *Simple Strings* — stiff-string harmonics
- Abel & Smith (2009), DFT peak interpolation for pitch tracking
- Cass (2016), *The Geometry of Guitar Intonation* — saddle/nut compensation models
- French (2009), *Engineering the Guitar* — fretting stretch, bending stiffness, scale lengths

## License

[MIT](LICENSE)

---

Analysis code, mathematics and calculations by OpenCode running MiMo-V2.6-Flash (free).
Wiki build and publishing with Claude Code.
