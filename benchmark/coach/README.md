# Resident coach

The resident feedback page (`/resident/[id]/[token]`) shows a short note in the household's language, written from the inspection's detected items, with a **Listen** button that uses the phone's speech voices.

## What is sent to the model

Only the item labels, the target streams and the fixed rule-based instructions. The photo, flat number, society and resident are never sent. Requests use `store: false`.

## Guardrails (`src/lib/coach.ts`)

- The prompt restricts the model to the listed items: 2–3 sentences, ≤ 55 words, in the household's script, for ordinary waste. If any item requires special handling (battery, sanitary, e-waste), the entire note is generated from the fixed rulebook instructions and directs the resident to the authorized collector.
- `validateNote` rejects a note that is empty, longer than 70 words, mentions a different number of items, or is not ≥ 60% in the expected script.
- If the API key is missing, the output is malformed, validation fails or the API errors, the page shows a **deterministic template note** instead (using the existing rulebook translations), so a note always appears.
- The per-item cards from the rules engine stay below the note, so the note never replaces the authoritative instructions.
- Notes under review, and clean bins, get no note. AI notes are cached per language and keyed to the rulebook and inspection inputs. Edits invalidate the cache and in-flight requests are checked before returning.

## Historical live evaluation (19 Dec 2026, `eval.mts`)

These measurements predate the deterministic safety-note change and do not characterize the revised implementation.

12 demo inspections with wrong items, 4 of them containing safety items, × English, Hindi, Tamil = 36 notes, model `gemini-helium`.

| Metric | Result |
|---|---|
| AI notes passing validation | **36 / 36** (0 template fallbacks) |
| Safety items given the hand-over instruction | 12 / 12 (read by hand) |
| Latency, median / p95 | 1.98 s / 2.86 s |
| Tokens per note, in / out | ~504 / ~120 |

All 36 notes were read by hand. None named an item that was not detected, and all gave the correct bin. Tamil and Hindi notes sometimes keep the English item name in brackets, e.g. "டயபர் (diaper)", which is fine for readability. The translations are machine-assisted; native-speaker review is still advised.

```bash
node --env-file=.env.local --experimental-strip-types benchmark/coach/eval.mts   # writes results.json
```
