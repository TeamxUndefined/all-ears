# Made with Sarvam: evidence and independent checks

## What Sarvam did—and what it did not do

On 29 December 2026, Sarvam made the six sample packs in three stages:

| Stage | Sarvam's work | Evidence |
|---|---|---|
| **Speak** | **36 Bulbul v4 Flash calls**, one for each original coarse passage in Hindi, Gujarati, English, Marathi, Tamil and Bengali. `voices.jsonl` records the exact text, speaker, character count, listed price, text hash and returned-WAV hash. | 4,270 characters; **₹8.54 estimated in the original ledger**. Original API request IDs were not saved. |
| **Write down** | The original `back.mjs` experiment cut each recording passage and sent it to **Saaras v3**. Its per-call receipts were not retained. The new checker repeats this step for all **59 final passages** and retains every receipt and transcript. | `check-2026-12-29.jsonl` and `scripts/check-with-sarvam.mjs`. |
| **Choose** | For seven originally judged wishes, two differently prompted **Sarvam 105B** readings plus one **Sarvam Prism** presence check produced the decisions: **21 model calls**. Plain local rules combined the answers. | `plans.jsonl`; per-call cost and request IDs are honestly marked `not saved`. |

Sarvam did **not** author the story texts or application; the author wrote those. Deterministic local code joins the audio and finds pauses. The 12 current displayed wishes include plans copied or derived locally for translated tortoise versions, not 12 separate original judge runs. The live checker therefore re-asks **all 12** and compares each result with `plan.json`.

The film's piano is **VSCO 2 CE, CC0**; paper sounds are **Kenney, CC0**. Neither came from Sarvam.

## Re-run the independent check

Generated voice files are not tracked as loose files. First reproduce the packs below, or keep your generated `recording.wav` / `recording.m4a` in each story folder. Compressed M4A passage cutting needs `ffmpeg`; source WAVs need only Node.js 22+.

From the repository root, with your own key:

```sh
node scripts/check-with-sarvam.mjs --dry-run
SARVAM_API_KEY=your-key node scripts/check-with-sarvam.mjs --max-rupees 8
```

The dry run makes **no request**. The default stop is **₹8**; the whole job is estimated before the first call and cannot start above that cap. `--audio-root /path/to/wavs` optionally reads `<story>.wav` originals. Use `--output` for another proof path. Each response is saved after it arrives.

## Recreate a pack with your own key

`voices.jsonl` contains the original coarse texts, so no private draft folder is needed. These paid commands overwrite the generated recordings and text/plan files; work on a copy if you want to keep the current versions. They append new dated proof and never alter the two historical ledgers.

```sh
# 1. Speak the coarse passages, then join them with 650 ms pauses.
SARVAM_API_KEY=your-key node scripts/record-passages.mjs --source proof/voices.jsonl

# 2. Split at the voice's pauses. The six original marker sets are included.
node scripts/cut-passages.mjs
# For another story: node scripts/cut-passages.mjs --cuts /path/to/cuts.json

# 3. Ask 105B twice and Prism once for every prepared wish.
SARVAM_API_KEY=your-key node tools/make-plans.mjs

# 4. Check the new pack before spending anything, then run it.
node scripts/check-with-sarvam.mjs --dry-run
SARVAM_API_KEY=your-key node scripts/check-with-sarvam.mjs --max-rupees 8
```

A cuts file maps each story to one array per coarse part; each nested array gives each replacement passage's opening words. The generators record request IDs returned by Sarvam, requested/returned models, times, input and audio hashes, and prices when available. `npm test` uses fake Sarvam responses and makes no paid calls.

## Result of the checked-in live run

`check-2026-12-29.jsonl` contains **59 transcription results, 12 plan comparisons and 36 judge-response receipts: 95 paid API calls**, all with returned request IDs and no HTTP error. The conservative estimated spend was **₹3.80**, not an invoice total.

| Story | Passages | Mean word difference | Exact regenerated-plan matches |
|---|---:|---:|---:|
| Aamai | 9 | 16.32% | 0/2 |
| Ball | 11 | 0.00% | 1/2 |
| Kachbo | 9 | 5.49% | 0/2 |
| Kasav | 9 | 6.65% | 0/2 |
| Khichdi | 12 | 5.14% | 0/2 |
| Kochchhop | 9 | 10.57% | 0/2 |

This is **not a clean equivalence claim**. Word difference is Levenshtein distance over normalized words divided by reference words, not a judgement of meaning. Models and speech recognition vary. A matching paper log only shows what we recorded; the reproducible command and returned request IDs are the independent check. They do not prove authorship of the texts, correctness of every model choice, the price on Sarvam's invoice, or facts about calls whose original IDs were not saved.
