# 2. Method

Pluck onsets are found from the rise of a 30 ms RMS envelope of the 45 Hz-high-passed signal. The detection threshold is $0.1$ times the *local* maximum rise over a $\pm4\,\mathrm{s}$ window, with a refractory period of 0.18 s; using a local rather than a global maximum prevents the loudest passage of a take from silencing every quieter passage after it. Plucks are then grouped into one run per string in the order 6→1, and within each run the pitch is re-estimated inside that string’s own range and snapped sequentially to a fret.

For every string the reported error is referenced to that string’s own open note, so

$$
\varepsilon(f) = 1200 \log_2 \frac{f_{\mathrm{meas}}(f)}
{f_{\mathrm{open}}\, 2^{f/12}}
\qquad [\text{cents}], \tag{1}
$$

which is independent of scale length. The saddle displacement that removes the systematic part of $\varepsilon$ is then obtained from the fitted asymptotic error and scales linearly with the scale length $L$:

$$
\Delta S \;\propto\; L \,\bigl(2^{\varepsilon_\infty/1200} - 1\bigr). \tag{2}
$$

> **Sign convention.** $\Delta S > 0$ means the saddle must move *toward the tailpiece* (lengthening the speaking length, flattening the fretted notes); $\Delta S < 0$ means toward the nut.

---

[Guitar Intonation Diagnosis — Saddle Compensation Report](README.md) · [← 1. Instruments, scale lengths and data files](01-instruments-scale-lengths-and-data-files.md) · [3. Results →](03-results.md)
