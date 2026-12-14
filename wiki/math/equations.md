# Numbered equations

**(1)** [1. Signal conditioning](01-signal-conditioning.md)

$$
y[n] = \mathcal{F}^{-1}\!\bigl\{
\bigl|H(e^{j\omega})\bigr|^{2}\, X(e^{j\omega})
\bigr\}.
$$

**(2)** [1. Signal conditioning](01-signal-conditioning.md)

$$
H(z) = \frac{b_0 + b_1 z^{-1} + b_2 z^{-2}}
{1   + a_1 z^{-1} + a_2 z^{-2}},
$$

**(3)** [1. Signal conditioning](01-signal-conditioning.md)

$$
e_W[n] = \sqrt{\frac{1}{W}
\sum_{m=\max(0,\,n-W+1)}^{n} x[m]^{2}}.
$$

**(4)** [1. Signal conditioning](01-signal-conditioning.md)

$$
\theta_{\mathrm{on}} = \mu + \max(6\sigma,\; 10^{-4}),
\qquad
\theta_{\mathrm{off}} = 0.4\,\theta_{\mathrm{on}}.
$$

**(5)** [2. Note segmentation](02-note-segmentation.md)

$$
A_{\mathrm{peak}}
= \max_{n \in [n_{\mathrm{start}},\, n_{\mathrm{start}} + 0.05 f_s]}
\lvert x[n]\rvert,
$$

**(6)** [2. Note segmentation](02-note-segmentation.md)

$$
E_{\mathrm{attack}}
= \sqrt{\frac{1}{N_a}
\sum_{n = n_{\mathrm{start}}}^{n_{\mathrm{start}} + N_a} x[n]^{2}},
\qquad N_a = \lceil 0.02 f_s \rceil .
$$

**(7)** [3. Sub-sample pitch estimation](03-sub-sample-pitch-estimation.md)

$$
d(\tau) = \sum_{j=0}^{W-\tau-1}
\bigl(x[j] - x[j+\tau]\bigr)^{2},
$$

**(8)** [3. Sub-sample pitch estimation](03-sub-sample-pitch-estimation.md)

$$
d'(\tau) =
\begin{cases}
1, & \tau = 0,\\[4pt]
\dfrac{d(\tau)}
{\frac{1}{\tau}\sum_{k=1}^{\tau} d(k)},
& \tau > 0.
\end{cases}
$$

**(9)** [3. Sub-sample pitch estimation](03-sub-sample-pitch-estimation.md)

$$
R(\tau) = \frac{\sum_{j} x[j]\,\hat{x}(j+\tau)}
{\sqrt{\sum_j x[j]^2 \;\sum_j \hat{x}(j+\tau)^2}},
\qquad
\hat{x}(t) = \sum_{m = \lfloor t\rfloor - a + 1}^{\lfloor t\rfloor + a}
x[m]\, L(t-m),
$$

**(10)** [3. Sub-sample pitch estimation](03-sub-sample-pitch-estimation.md)

$$
L(u) =
\begin{cases}
1, & u = 0,\\[4pt]
\dfrac{a \sin(\pi u)\,\sin(\pi u / a)}{\pi^{2} u^{2}},
& 0 < \lvert u\rvert < a,\\[6pt]
0, & \lvert u\rvert \ge a.
\end{cases}
$$

**(11)** [3. Sub-sample pitch estimation](03-sub-sample-pitch-estimation.md)

$$
f_k \approx k f_0 \sqrt{1 + B k^{2}},
$$

**(12)** [3. Sub-sample pitch estimation](03-sub-sample-pitch-estimation.md)

$$
\rho = \min\!\left(
1,\;
\frac{\kappa \sum_{k=1}^{K}
\bigl|X_w(2\pi f_k / f_s)\bigr|^{2}}
{\sum_{n} \bigl(x[n] w[n]\bigr)^{2}}
\right),
$$

**(13)** [3. Sub-sample pitch estimation](03-sub-sample-pitch-estimation.md)

$$
\mathcal{F}_i =
\bigl(t_i,\; f_{0,i},\; c_i,\; \rho_i,\; \mathrm{rms}_i,\;
d'(\tau^{*}),\; R(\tau^{*})\bigr),
$$

**(14)** [4. Per-partial tracking and joint glide fit](04-per-partial-tracking-and-joint-glide-fit.md)

$$
\hat{\nu}_k(\Delta t) =
\nu_{\infty,1}\, k \sqrt{1 + B k^{2}}\;
\bigl(1 + \alpha\, e^{-\Delta t / \tau}\bigr).
$$

**(15)** [4. Per-partial tracking and joint glide fit](04-per-partial-tracking-and-joint-glide-fit.md)

$$
\mathcal{C}(\theta) =
\sum_{i} w_i \bigl(
\nu_{k_i}(t_i; \theta) - \hat{\nu}_{k_i}(t_i)
\bigr)^{2},
\qquad
w_i \propto \frac{A_{k_i}}{k_i}.
$$

**(16)** [4. Per-partial tracking and joint glide fit](04-per-partial-tracking-and-joint-glide-fit.md)

$$
\varepsilon(n) = 1200\log_2\!\left(
\frac{\nu_{\infty,1}(n)}
{\nu_{\mathrm{open}}\, 2^{n/12}}
\right).
$$

**(17)** [5. Matrix pencil damping estimation](05-matrix-pencil-damping-estimation.md)

$$
\mathbf{\Psi} =
\bigl(\mathbf{V}_1^{\mathsf H}\mathbf{V}_1\bigr)^{-1}
\mathbf{V}_1^{\mathsf H}\mathbf{V}_2,
$$

**(18)** [5. Matrix pencil damping estimation](05-matrix-pencil-damping-estimation.md)

$$
\hat{f} = \frac{\theta_z f_s}{2\pi},
\qquad
\hat{\alpha}_{\mathrm{sec}} = -\frac{\ln\lvert z_1\rvert}{f_s^{-1}}
= -f_s \ln\lvert z_1\rvert,
\qquad
\tau_{\mathrm{amp}} = 1 / \hat{\alpha}_{\mathrm{sec}}.
$$

**(19)** [6. Relaxation and amplitude-coupling models](06-relaxation-and-amplitude-coupling-models.md)

$$
f_0(t) = f_{\infty} + \Delta f_0\,
e^{-(t - t_0)/\tau_f}.
$$

**(20)** [6. Relaxation and amplitude-coupling models](06-relaxation-and-amplitude-coupling-models.md)

$$
w_i = \bigl(1 - d'(\tau^{*})_i\bigr)\,
\sqrt{\mathrm{rms}_i}.
$$

**(21)** [6. Relaxation and amplitude-coupling models](06-relaxation-and-amplitude-coupling-models.md)

$$
\Delta f_0(A_{\mathrm{peak}})
= \alpha_n\, A_{\mathrm{peak}}^{2} + \beta_n.
$$

**(22)** [6. Relaxation and amplitude-coupling models](06-relaxation-and-amplitude-coupling-models.md)

$$
f_{\mathrm{target}}(n) = f_{\mathrm{open}}\, 2^{n/12},
\qquad
\varepsilon(n) = 1200 \log_2
\frac{f_{\infty}(n)}{f_{\mathrm{target}}(n)}
\;\text{cents}.
$$

---

[Mathematical Formulation of the Guitar Intonation Diagnosis Tool](README.md)
