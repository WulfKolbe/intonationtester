# 1. Instruments, scale lengths and data files

All recordings are mono, 48 kHz, 24-bit WAV files stored in the `data/` directory of the repository. They were captured with two channels whose left and right samples were bit-identical; the files were therefore downmixed to one channel and silence-trimmed. Re-running the pipeline on these files reproduces the results obtained from the original stereo recordings exactly — same open-string references, same $\Delta S$, same RMS, same per-pluck cents, same pluck counts — for the Fender, Guild, Hoyer and Fretking takes.

**Table 1.** Recordings used in this report. Scale lengths as supplied by the owner; $\Delta S$ scales linearly with the scale length, so these values are required to convert the dimensionless pitch error into a saddle displacement in millimetres.

| Instrument          | Scale length      | Duration | File                         | Role      |
|:--------------------|:------------------|:---------|:-----------------------------|:----------|
| Fender Stratocaster | 25.5 in (648 mm)  | 163.2 s  | `data/FenderStrat_1.wav`     | measured  |
| Guild M-75          | 24.75 in (628 mm) | 170.6 s  | `data/GuildM75_1.wav`        | measured  |
| Hoyer M.27          | 25.2 in (640 mm)  | 162.2 s  | `data/hoyer1.wav`            | measured  |
| Fretking            | 25.5 in (648 mm)  | 181.1 s  | `data/fretking1.wav`         | reference |
| EVH Wolfgang        | 25.5 in (648 mm)  | 211.9 s  | `data/intonation_EVHA_1.wav` | before    |
| EVH Wolfgang        | 25.5 in (648 mm)  | 301.2 s  | `data/intonation_EVHA_2.wav` | after     |

Notes on the files:

- The three measured takes are independent recordings of different instruments. `hoyer1.wav` previously opened with a bit-identical copy of the first 212.5 s of `fretking1.wav`; that duplicate has been trimmed away, so the file now holds only the Hoyer take, whose first pluck falls at 1.317 s.

- Trimming removed silence only. 98.0 s came off the head of `GuildM75_1.wav` and 1.0 s off `fretking1.wav`; `FenderStrat_1.wav` was untouched at its head (first pluck at 0.793 s). No pluck was lost: the detector finds 445, 429, 421 and 483 onsets in the Fender, Guild, Hoyer and Fretking files, the same counts the originals yielded for these takes.

- `fretking1.wav` is the reference instrument on which the onset detector was validated: switching to the local-maximum threshold reproduced the previously accepted report in 125 of 132 table rows, the remaining 7 differing by at most 4.4 cent purely because additional plucks were recovered.

- `IDMT-SMT-GUITAR_V2/` in the same directory is an unrelated sample library and was not used.

---

[Guitar Intonation Diagnosis — Saddle Compensation Report](README.md) · [2. Method →](02-method.md)
