# 6. Generated analysis files

The pipeline emits three files per run: a JSON summary, the per-string $\Delta S$ table as CSV, and a per-pluck CSV. For this report:

    report_strat_v4.{json,csv,plucks.csv}    Fender Strat, scale 648 mm
    report_guild_628.{json,csv,plucks.csv}   Guild M-75,   scale 628 mm
    report_hoyer_640.{json,csv,plucks.csv}   Hoyer M.27,   scale 640 mm
    report_fretking1.{json,csv,plucks.csv}   Fretking reference, scale 648 mm
    report_evha1.{json,csv,plucks.csv}       EVH Wolfgang before, scale 648 mm
    report_evha2.{json,csv,plucks.csv}       EVH Wolfgang after,  scale 648 mm

All six report sets live in the repository root, alongside the WAVs in `data/`. They are derived artefacts: the commands below regenerate them. These six sets are published with the repository; `.gitignore` excludes any other `report*` output.

---

[Guitar Intonation Diagnosis — Saddle Compensation Report](README.md) · [← 5. Example: adjusting an EVH Wolfgang](05-example-adjusting-an-evh-wolfgang.md) · [7. Reproduction →](07-reproduction.md)
