# 2. Note segmentation

A Schmitt trigger with hysteresis $(\theta_{\mathrm{on}}, \theta_{\mathrm{off}})$ partitions the buffer into note segments $[n_{\mathrm{start}}, n_{\mathrm{end}}]$: onset when $e_{\mathrm{fast}}$ rises above $\theta_{\mathrm{on}}$; offset when both $e_{\mathrm{fast}}$ and $e_{\mathrm{slow}}$ fall below $\theta_{\mathrm{off}}$ after a minimum duration of $80\,\mathrm{ms}$. Segments separated by less than $2\,\mathrm{ms}$ are merged (double-trigger guard).

For each segment we extract the initial pluck mechanics

$$
\begin{align}
A_{\mathrm{peak}}
&= \max_{n \in [n_{\mathrm{start}},\, n_{\mathrm{start}} + 0.05 f_s]}
\lvert x[n]\rvert, \tag{5} \\
E_{\mathrm{attack}}
&= \sqrt{\frac{1}{N_a}
\sum_{n = n_{\mathrm{start}}}^{n_{\mathrm{start}} + N_a} x[n]^{2}},
\qquad N_a = \lceil 0.02 f_s \rceil . \tag{6}
\end{align}
$$

---

[Mathematical Formulation of the Guitar Intonation Diagnosis Tool](README.md) · [← 1. Signal conditioning](01-signal-conditioning.md) · [3. Sub-sample pitch estimation →](03-sub-sample-pitch-estimation.md)
