# 5. Matrix pencil damping estimation

For a band-isolated real damped sinusoid $y[n] \approx \mathrm{Re}(c\,z_1^{n})$ with $z_1 = e^{(-\alpha_d + j\omega_0)}$, the Hua–Sarkar method builds the Hankel matrix $\mathbf{Y} \in \mathbb{R}^{(N-L)\times(L+1)}$ with $\lfloor N/3 \rfloor \le L \le \lfloor N/2 \rfloor$, truncates the SVD to rank $M = 2$, and forms the shifted pencil

$$
\mathbf{\Psi} =
\bigl(\mathbf{V}_1^{\mathsf H}\mathbf{V}_1\bigr)^{-1}
\mathbf{V}_1^{\mathsf H}\mathbf{V}_2, \tag{17}
$$

whose eigenvalues are the poles $z_1, z_1^{*}$. Then

$$
\hat{f} = \frac{\theta_z f_s}{2\pi},
\qquad
\hat{\alpha}_{\mathrm{sec}} = -\frac{\ln\lvert z_1\rvert}{f_s^{-1}}
= -f_s \ln\lvert z_1\rvert,
\qquad
\tau_{\mathrm{amp}} = 1 / \hat{\alpha}_{\mathrm{sec}}. \tag{18}
$$

A least-squares amplitude/phase refit follows, with residual NRMSE used as a quality flag. On short windows ($N \approx 200$–$1500$) the estimate approaches the Cramér–Rao bound at high SNR.

---

[Mathematical Formulation of the Guitar Intonation Diagnosis Tool](README.md) · [← 4. Per-partial tracking and joint glide fit](04-per-partial-tracking-and-joint-glide-fit.md) · [6. Relaxation and amplitude-coupling models →](06-relaxation-and-amplitude-coupling-models.md)
