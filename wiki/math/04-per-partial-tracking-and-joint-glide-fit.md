# 4. Per-partial tracking and joint glide fit

## 4.1 Partial peak tracking

Given a coarse seed $\hat{f}_0$ from CMNDF, each partial $k = 1,\dots,K$ is localized by maximizing the Hann-windowed DTFT magnitude over a one-bin neighbourhood of $k \hat{f}_0 \sqrt{1 + B_{\mathrm{guess}} k^2}$, refined by golden-section on $f$ (replacing biased log-parabolic bin interpolation).

## 4.2 Joint stiff-string glide model

Over relative post-onset time $\Delta t \ge t_{\mathrm{skip}} = 20\,\mathrm{ms}$ the partial frequencies obey

$$
\hat{\nu}_k(\Delta t) =
\nu_{\infty,1}\, k \sqrt{1 + B k^{2}}\;
\bigl(1 + \alpha\, e^{-\Delta t / \tau}\bigr). \tag{14}
$$

Parameters $\theta = (\nu_{\infty,1}, B, \alpha, \tau)$ are estimated by Levenberg–Marquardt on the magnitude-weighted cost

$$
\mathcal{C}(\theta) =
\sum_{i} w_i \bigl(
\nu_{k_i}(t_i; \theta) - \hat{\nu}_{k_i}(t_i)
\bigr)^{2},
\qquad
w_i \propto \frac{A_{k_i}}{k_i}. \tag{15}
$$

Bounds: $B \in [0, 0.02]$, $\alpha \in [-0.25, 0.5]$, $\tau \in [0.02, 8]~\mathrm{s}$, $\nu_{\infty,1} > 10~\mathrm{Hz}$.

**Proposition 1**. *In the static limit $\alpha \to 0$, $\nu_{\infty,1}$ equals the ideal (inharmonicity-corrected) fundamental, so that fret intonation error against equal temperament is

$$
\varepsilon(n) = 1200\log_2\!\left(
\frac{\nu_{\infty,1}(n)}
{\nu_{\mathrm{open}}\, 2^{n/12}}
\right). \tag{16}
$$

*

---

[Mathematical Formulation of the Guitar Intonation Diagnosis Tool](README.md) · [← 3. Sub-sample pitch estimation](03-sub-sample-pitch-estimation.md) · [5. Matrix pencil damping estimation →](05-matrix-pencil-damping-estimation.md)
