# 5. Example: adjusting an EVH Wolfgang

This guitar shows the complete cycle: record, analyse, move the saddles, record again. The saddles were adjusted on the basis of the analysis of `data/intonation_EVHA_1.wav`; `data/intonation_EVHA_2.wav` is the same guitar after that adjustment. Both takes cover all six strings on frets 1–22, with 429 and 443 labelled plucks.

**Table 6.** EVH Wolfgang Standard before and after the adjustment. RMS error in cent is the measured error of each take over frets 1–22; $\Delta S$ in millimetres is the saddle move the analysis still asks for. Fret 16 of the B string is left out of both takes, see the text.

| String      | RMS before |   RMS after    | $\Delta S$ before | $\Delta S$ after |
|:------------|:----------:|:--------------:|:-----------------:|:----------------:|
| 6 (low E)   |   $5.4$    | $\mathbf{2.9}$ |      $+0.71$      |     $+0.39$      |
| 5 (A)       |   $5.9$    |     $6.3$      |      $-0.73$      |     $-0.91$      |
| 4 (D)       |   $6.3$    | $\mathbf{4.5}$ |      $+0.69$      |     $+0.39$      |
| 3 (G)       |   $5.4$    | $\mathbf{4.2}$ |      $+0.35$      |     $-0.11$      |
| 2 (B)       |   $4.0$    |     $3.8$      |      $+0.11$      |     $+0.50$      |
| 1 (high E)  |   $2.8$    | $\mathbf{2.0}$ |      $-0.04$      |     $+0.16$      |
| All strings |   $5.1$    | $\mathbf{4.2}$ |                   |                  |

The adjustment was successful: the error over the whole fingerboard fell from 5.1 cent to 4.2 cent RMS, and the low E string improved most, from 5.4 cent to 2.9 cent. Errors above 10 cent went from 7 to 4 of the 131 compared notes.

One string is left to do. The A string did not improve: it is still flat towards the upper frets, and the analysis still asks for about 0.9 mm towards the nut, which would bring it from 6.3 cent to about 3.3 cent.

### The omitted note.

For the B string at fret 16 the second take’s result file gives -48.4 cent. This is an analysis error, not a fault of the guitar. The three plucks last only about 0.3 s, and the pitch fit included the gaps between them. A direct spectral measurement finds them at about 613.5, 617 and 617 Hz, against 616.1 Hz expected. With that value included, the B string would show an RMS error of 11.0 cent.

---

[Guitar Intonation Diagnosis — Saddle Compensation Report](README.md) · [← 4. Discussion](04-discussion.md) · [6. Generated analysis files →](06-generated-analysis-files.md)
