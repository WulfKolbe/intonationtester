# 6. Relaxation and amplitude-coupling models

## 6.1 Exponential pitch relaxation

The instantaneous tension increase from string displacement $\xi(t)$ scales as $\Delta T \propto \xi^{2}$, producing an exponential glide toward the zero-amplitude pitch (after discarding the pick-scrape window $t < 15\,\mathrm{ms}$):

$$
f_0(t) = f_{\infty} + \Delta f_0\,
e^{-(t - t_0)/\tau_f}. \tag{19}
$$

Parameters are fit by damped Gauss–Newton / LM with frame weights

$$
w_i = \bigl(1 - d'(\tau^{*})_i\bigr)\,
\sqrt{\mathrm{rms}_i}. \tag{20}
$$

## 6.2 Initial-volume sensitivity

Across multiple plucks at the same fret, linear regression of the initial excursion against squared peak amplitude isolates dynamic sharping from static geometry:

$$
\Delta f_0(A_{\mathrm{peak}})
= \alpha_n\, A_{\mathrm{peak}}^{2} + \beta_n. \tag{21}
$$

Here $\alpha_n$ captures mechanical action / aggressive-attack bias, while $\beta_n$ and $f_{\infty}(n)$ carry the saddle–fret geometry error that intonation adjustment must correct.

## 6.3 Equal-temperament reference

$$
f_{\mathrm{target}}(n) = f_{\mathrm{open}}\, 2^{n/12},
\qquad
\varepsilon(n) = 1200 \log_2
\frac{f_{\infty}(n)}{f_{\mathrm{target}}(n)}
\;\text{cents}. \tag{22}
$$

---

[Mathematical Formulation of the Guitar Intonation Diagnosis Tool](README.md) · [← 5. Matrix pencil damping estimation](05-matrix-pencil-damping-estimation.md) · [7. Summary of tunable constants →](07-summary-of-tunable-constants.md)
