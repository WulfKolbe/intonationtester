# 7. Summary of tunable constants

**Table 1.** Default algorithm constants.

| Symbol                   | Value                   | Meaning                      |
|:-------------------------|:------------------------|:-----------------------------|
| $f_c$                    | 45 Hz                   | high-pass cutoff             |
| $W_{\mathrm{fast}}$      | 5 ms                    | onset RMS window             |
| $W_{\mathrm{slow}}$      | 25 ms                   | release RMS window           |
| $\theta_{\mathrm{aper}}$ | 0.15                    | CMNDF threshold              |
| $a$                      | 4                       | Lanczos radius               |
| $H$                      | 5 ms                    | frame hop                    |
| $W$                      | $\ge 2.5\,f_s/f_{\min}$ | frame length (default 32 ms) |
| $B_0$                    | $10^{-4}$               | initial inharmonicity guess  |
| $t_{\mathrm{skip}}$      | 20 ms                   | pick-scrape discard          |
| $K$                      | 4                       | harmonics in support check   |

---

[Mathematical Formulation of the Guitar Intonation Diagnosis Tool](README.md) · [← 6. Relaxation and amplitude-coupling models](06-relaxation-and-amplitude-coupling-models.md) · [References →](references.md)
