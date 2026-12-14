# 7. Reproduction

    # from the repository root
    bun run scripts/analyze-recording.ts \
        data/FenderStrat_1.wav 648 report_strat_v4
    bun run scripts/analyze-recording.ts \
        data/GuildM75_1.wav   628 report_guild_628
    bun run scripts/analyze-recording.ts \
        data/hoyer1.wav       640 report_hoyer_640
    bun run scripts/analyze-recording.ts \
        data/fretking1.wav    648 report_fretking1
    bun run scripts/analyze-recording.ts \
        data/intonation_EVHA_1.wav 648 report_evha1
    bun run scripts/analyze-recording.ts \
        data/intonation_EVHA_2.wav 648 report_evha2

`scripts/analyze-recording.ts` takes the arguments `WAV SCALE_MM OUT_PREFIX [a:b]` and writes `OUT_PREFIX{.json,.csv,.plucks.csv}`. The optional `a:b` is a half-open global pluck-index range used to isolate one take inside a file that holds several. None of the commands above needs it: the duplicate Fretking take that used to prefix `hoyer1.wav` has been trimmed away, so the whole file is now the Hoyer take.

---

[Guitar Intonation Diagnosis — Saddle Compensation Report](README.md) · [← 6. Generated analysis files](06-generated-analysis-files.md)
