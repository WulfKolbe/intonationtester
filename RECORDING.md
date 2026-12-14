# Recording protocol — one WAV per guitar

Follow this exactly so every note can be labeled automatically afterwards.
**234 notes per guitar, ≈ 6–8 minutes per take.**

## Setup

- **Tuning:** standard EADGBE. Do not retune during the take.
- **Recorder:** phone or audio interface, mono (or the first channel),
  16-bit WAV, 44.1 or 48 kHz.
- **Microphone:** 30–50 cm from the 12th fret, guitar in normal playing
  position.
- **Room:** quiet, no talking, no background music, phone on silent.
- **Files:** one continuous take per guitar. Name the file after the
  guitar, e.g. `gibson-lespaul-1976.wav`.

## Note order — string by string, strings 6 → 1

Play the strings in this order: **6 (low E) → 5 (A) → 4 (D) → 3 (G) →
2 (B) → 1 (high E)**. For each string:

1. **Open string × 3 plucks** — soft, then medium, then hard.
2. **Fret 1 × 3 plucks** — soft, medium, hard.
3. **Fret 2 × 3 plucks** — soft, medium, hard.
4. … continue up to **fret 12 × 3 plucks**.

Then pause (see below) and move to the next string.

Per string: 3 + 12 × 3 = **39 plucks**. Whole guitar: 6 × 39 = **234 plucks**.

## Timing

- **≥ 0.5 s between plucks** — let each note ring about a second before
  the next pluck.
- **≥ 1.5 s between strings** (count "one-one-thousand, two-one-thousand")
  — this pause is what marks the string boundary (a faster take without
  it works too, see below).
- **3 s of silence** before the first pluck and after the last one.

## Fast variant (no long pauses)

Waiting for full ring-out on the low frets is slow, and the intonation
glide is only right after the attack — so a quicker take is acceptable:

- Keep the string/note order and the soft → medium → hard pattern, but
  **skip the ≥ 1.5 s pauses between strings**; a short breath is enough.
- **≥ 0.5 s between plucks** still helps; if notes merge, the scan
  reports the frets it lost ("no note for fret …").
- You may play past fret 12 — pass `--fret-max` (e.g. 22) so those
  notes get labeled instead of flagged.

`scan` handles this automatically: it tries silence-gap string blocks
first and, when they cannot be found, falls back to pitch-reset
detection (a pitch drop > 2 semitones starts the next string), labeling
each note by snapping its pitch to the chromatic ladder of that string.
The standard timing above still gives complete per-fret coverage.

## Plucking

- Use the same attack spot and the same plectrum/fingers throughout the
  take.
- Make the three strengths clearly distinct:
  - **soft** — barely audible but clean,
  - **medium** — normal playing volume,
  - **hard** — firm, but without fretting out or choking the note.
- Let every note decay naturally; damp only during the silences.

## Checklist before stopping

- [ ] All 6 strings, each with 3 open plucks and frets 1–12 × 3
- [ ] String order never deviated (6 → 1), frets ascending within each string
- [ ] Every note plucked soft / medium / hard, in that order
- [ ] Long pause (≥ 1.5 s) taken between strings
- [ ] No speech, phone silenced, no retuning
- [ ] File named after the guitar

## Common mistakes

- **Different note order** (e.g. all opens first, or strings 1 → 6) —
  every note gets mislabeled afterwards.
- **Pauses too short** — string boundaries fall back to pitch-reset
  detection, but merged plucks lose intermediate frets (reported as
  "no note for fret …"). Keep the long pauses for full coverage.
- **Retuning mid-take** — open-string references become inconsistent.
- **Skipped notes** — if you lose your place, counting is off for
  everything that follows: note the time and re-record the guitar
  (it only takes ~7 minutes).
- **Fluffed a note** — just pluck the *same* note again right away; the
  pluck count stays correct. A single bad pluck only costs one row.
- **Accidental noise during a pause** — can be detected as an extra note
  and shift the mapping; keep the silences clean.
