# 3. Sub-sample pitch estimation

## 3.1 CMNDF / YIN lag search

On a frame of length $W$ samples spanning at least $2.5$ periods of the lowest expected frequency, the squared difference function and its cumulative mean normalization are

$$
\begin{align}
d(\tau) &= \sum_{j=0}^{W-\tau-1}
\bigl(x[j] - x[j+\tau]\bigr)^{2}, \tag{7} \\
d'(\tau) &=
\begin{cases}
1, & \tau = 0,\\[4pt]
\dfrac{d(\tau)}
{\frac{1}{\tau}\sum_{k=1}^{\tau} d(k)},
& \tau > 0.
\end{cases} \tag{8}
\end{align}
$$

A fixed comparison length $L = W - \tau_{\max} - 2a - 2$ (with Lanczos radius $a$) is used for all lags so that the search is not biased by the shrinking overlap of (7).

The integer lag $\tau_0$ is the first local minimum of $d'$ below $\theta_{\mathrm{aper}} = 0.15$ inside $[\tau_{\min}, \tau_{\max}] = [\lceil f_s/f_{\max}\rceil, \lceil f_s/f_{\min}\rceil]$, falling back to the global minimum. Expected fret frequency $f_{\mathrm{est}}(n) = f_{\mathrm{open}} 2^{n/12}$ may bound the search to $\pm 150$ cents once the open string is known, preventing octave jumps.

## 3.2 Lanczos-windowed sinc interpolation

Parabolic interpolation of $d'(\tau)$ is biased at non-integer periods. Instead we maximize the normalized cross-correlation

$$
R(\tau) = \frac{\sum_{j} x[j]\,\hat{x}(j+\tau)}
{\sqrt{\sum_j x[j]^2 \;\sum_j \hat{x}(j+\tau)^2}},
\qquad
\hat{x}(t) = \sum_{m = \lfloor t\rfloor - a + 1}^{\lfloor t\rfloor + a}
x[m]\, L(t-m), \tag{9}
$$

over $\tau \in [\tau_0 - 0.6,\; \tau_0 + 0.6]$ by golden-section search ($a = 4$), with the Lanczos kernel

$$
L(u) =
\begin{cases}
1, & u = 0,\\[4pt]
\dfrac{a \sin(\pi u)\,\sin(\pi u / a)}{\pi^{2} u^{2}},
& 0 < \lvert u\rvert < a,\\[6pt]
0, & \lvert u\rvert \ge a.
\end{cases} \tag{10}
$$

The sub-sample period is $\tau^{*}$, and $f_0 = f_s / \tau^{*}$.

## 3.3 Inharmonicity-aware harmonic verification

Stiff strings stretch partials according to

$$
f_k \approx k f_0 \sqrt{1 + B k^{2}}, \tag{11}
$$

with inharmonicity coefficient $B \propto L^{-4}$. With Hann window $w[n]$ and coherent-gain normalization $\kappa = 2\sum w^2 / (\sum w)^2$, the harmonic support ratio is

$$
\rho = \min\!\left(
1,\;
\frac{\kappa \sum_{k=1}^{K}
\bigl|X_w(2\pi f_k / f_s)\bigr|^{2}}
{\sum_{n} \bigl(x[n] w[n]\bigr)^{2}}
\right), \tag{12}
$$

with $K = 4$. Low $\rho$ flags sub-harmonic or octave errors; $d'(\tau^{*})$ serves as the aperiodicity / confidence measure.

## 3.4 Frame record

Each hop ($H = 5\,\mathrm{ms}$) yields

$$
\mathcal{F}_i =
\bigl(t_i,\; f_{0,i},\; c_i,\; \rho_i,\; \mathrm{rms}_i,\;
d'(\tau^{*}),\; R(\tau^{*})\bigr), \tag{13}
$$

where $c_i = 1200 \log_2(f_{0,i} / f_{\mathrm{target}})$ is the cent deviation from a reference pitch.

---

[Mathematical Formulation of the Guitar Intonation Diagnosis Tool](README.md) · [← 2. Note segmentation](02-note-segmentation.md) · [4. Per-partial tracking and joint glide fit →](04-per-partial-tracking-and-joint-glide-fit.md)
