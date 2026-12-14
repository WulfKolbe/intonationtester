# 1. Signal conditioning

## 1.1 Zero-phase high-pass filtering

Sub-bass rumble is removed with a 2nd-order Butterworth high-pass of cutoff $f_c = 45\,\mathrm{Hz}$ via forward–backward (`filtfilt`) application, which cancels phase distortion:

$$
y[n] = \mathcal{F}^{-1}\!\bigl\{
\bigl|H(e^{j\omega})\bigr|^{2}\, X(e^{j\omega})
\bigr\}. \tag{1}
$$

The bilinear-transform design with pre-warping $\Omega = \tan(\pi f_c / f_s)$ yields the normalized biquad

$$
H(z) = \frac{b_0 + b_1 z^{-1} + b_2 z^{-2}}
{1   + a_1 z^{-1} + a_2 z^{-2}}, \tag{2}
$$

with Butterworth pole $Q = 1/\sqrt{2}$.

For *onset* detection a *causal* (forward-only) filter is used instead: zero-phase filtering pre-rings around sharp pluck transients and would trigger detection tens of milliseconds early (cf. Section [2](02-note-segmentation.md)).

## 1.2 Dual-timescale RMS envelopes

For window length $W = \lceil W_{\mathrm{sec}} f_s \rceil$ the trailing RMS envelope is

$$
e_W[n] = \sqrt{\frac{1}{W}
\sum_{m=\max(0,\,n-W+1)}^{n} x[m]^{2}}. \tag{3}
$$

We compute a fast envelope ($W_{\mathrm{fast}} = 5\,\mathrm{ms}$) for transient onset and a slow envelope ($W_{\mathrm{slow}} = 25\,\mathrm{ms}$) for release gating.

## 1.3 Noise floor

Over the leading silent window of length $N_0$ samples, let $\mu = \mathrm{median}\{e_{\mathrm{fast}}[n]\}_{n<N_0}$ and let $\sigma = 1.4826 \cdot \mathrm{MAD}$ be the robust Gaussian scale. The onset threshold is

$$
\theta_{\mathrm{on}} = \mu + \max(6\sigma,\; 10^{-4}),
\qquad
\theta_{\mathrm{off}} = 0.4\,\theta_{\mathrm{on}}. \tag{4}
$$

---

[Mathematical Formulation of the Guitar Intonation Diagnosis Tool](README.md) · [2. Note segmentation →](02-note-segmentation.md)
