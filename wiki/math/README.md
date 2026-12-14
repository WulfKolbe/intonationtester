# Mathematical Formulation of the Guitar Intonation Diagnosis Tool

This document collects the mathematical foundations of a sub-cent guitar intonation diagnosis pipeline: zero-phase and causal IIR conditioning, dual-timescale envelope segmentation, CMNDF/YIN lag estimation with Lanczos-windowed sinc refinement, inharmonicity-aware harmonic verification, per-partial pitch-glide modelling, Hua–Sarkar matrix pencil damping estimation, and the joint relaxation/amplitude-coupling regressions used to separate mechanical plucking bias from static fret–saddle geometry error.

## Contents

- [1. Signal conditioning](01-signal-conditioning.md)
- [2. Note segmentation](02-note-segmentation.md)
- [3. Sub-sample pitch estimation](03-sub-sample-pitch-estimation.md)
- [4. Per-partial tracking and joint glide fit](04-per-partial-tracking-and-joint-glide-fit.md)
- [5. Matrix pencil damping estimation](05-matrix-pencil-damping-estimation.md)
- [6. Relaxation and amplitude-coupling models](06-relaxation-and-amplitude-coupling-models.md)
- [7. Summary of tunable constants](07-summary-of-tunable-constants.md)
- [References](references.md)
- [All numbered equations](equations.md)

Source: [PDF](../../docs/intonation-math.pdf) · [LaTeX](../../docs/intonation-math.tex) · [Start page](../README.md)
