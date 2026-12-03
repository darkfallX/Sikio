# Sikio: measured ASR accuracy and review savings

Every number here was produced on real audio by `app/scripts/asr-proof.mjs` against Deepgram
nova-3. Nothing is seeded. Misses are published next to wins. Reproduce any row with the
commands shown. Clips themselves are not re-hosted in this repo (see Attribution).

## 1. The problem is real: ASR fails on African speech

On 15 Nigerian Pidgin clips (124s, 295 words) from an openly licensed dataset:

| Measure | Deepgram nova-3 |
|---|---:|
| Word error rate | **45%** (133 of 295 words) |
| Errors Sikio flagged for a human | **62%** (83 of 133) |
| Audio the reviewer had to hear | 71% (88s of 124s) |
| Of words sent to a human, share actually wrong | 68% |

```
node scripts/asr-proof.mjs --dir ../.claude/audio/pidgin-combined
```

A 45% word error rate is the honest proof that general ASR cannot caption Pidgin on its own.

## 2. The sweet spot: a real 37s Pidgin field recording (33% WER)

On moderately hard spontaneous Pidgin, Sikio is at its most useful:

| Measure | Value |
|---|---:|
| Word error rate | 33% |
| Errors Sikio caught | **68%** |
| Audio the reviewer heard | **49%** (under half) |

```
node scripts/asr-proof.mjs --file ../.claude/audio/<clip>.ogg --ref ../.claude/audio/<clip>.txt
```

The honest headline: **on real Nigerian Pidgin, Sikio catches about two thirds of the AI's
mistakes while a reviewer listens to only about half the audio** (a full human pass hears 100%).
How much is skipped depends on how bad the audio is: at 33% WER the reviewer skips ~half; at
45% WER so much is wrong that most of it must be heard.

## 3. What helped, and what did not (measured, including the misses)

- **African keyterm lexicon** (`app/public/clips/lexicon.json`, passed to nova-3 as keyterm
  prompts): fixes African **names, places and brands**. On the bundled studio clips it took
  word errors from 5 to 0 (both prior confident misses gone). On real Pidgin it changed
  almost nothing (133 vs 134 errors) because Pidgin errors are **grammar and function words**
  ("I no dey", "wetin", "sabi"), which are not keyterms. A narrow, honest win. Kept because it
  is free and improves the final captions.
- **Second listener (Deepgram + OpenAI Whisper, flag confident disagreements):** measured, it
  gave **no lift** on Pidgin (recall 62% to 62%). Two English-centric engines fail the same
  way on Pidgin, so cross-checking catches nothing there. Reported as a null result; it is a
  measurement in the harness (`--second`), not a shipped accuracy claim.

## 4. Coverage and cost, computed live per clip (unchanged, honest)

Studio shows, for every captioned clip:
- `audio skipped % = 1 - mergedFlaggedSeconds / clipDuration` (merged non-overlapping spans,
  `computeMergedDuration`). A statement about how much audio is routed to a human, not a claim
  about editor speed.
- Cost per minute = (x402 inference + human paid + held) / minutes, against a `$3.50/min`
  full-human baseline. When Sikio costs more (short clips, high fee), Studio says so and never
  shows a green savings figure.

## 5. Review-time A/B: only from a run you logged

Comparing editor time (full pass vs targeted) needs a real editor timed on the same clip.
Sikio ships no pre-measured A/B. Log your own in Receipts; with none it reads "No runs yet".

## What this proves, and what it does not

- **Proves:** general ASR fails heavily on African speech (45% WER on Pidgin); Sikio routes
  the uncertain parts to a human and catches most real errors (62% here, 68% on the 33%-WER
  clip) while cutting how much audio is heard.
- **Does not prove:** that Sikio beats a full human pass on quality, or that a human finishes
  faster (needs a logged A/B); and the accuracy mechanisms above do not make ASR itself much
  better on Pidgin. Sikio's value is the human-in-the-loop payment rail, not out-transcribing
  one engine.

## Attribution and reproducibility

- Pidgin clips: **michaelodafe/pidgin-asr-combined** (Hugging Face), **CC-BY-4.0**, which
  bundles asr-nigerian-pidgin-1.0 and community Pidgin speech. Fetched by
  `app/scripts/fetch-benchmark-clips.py` into a gitignored folder; not re-hosted here.
- Model: Deepgram nova-3. Second opinion: OpenAI whisper-1.
- Harness: `app/scripts/asr-proof.mjs` (`--dir`, `--file/--ref`, `--keyterm on|off`, `--second on`).
