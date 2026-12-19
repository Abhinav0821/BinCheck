# Photo check and reused-photo detection

Two safeguards on the collector's photo, both in `src/lib/quality.ts`:

1. **On-phone photo check** (`measure` → `assess`). Before upload, the phone measures brightness, clipped highlights, contrast and normalized sharpness on a 320 px copy. If the photo looks unreadable, a sheet explains why and offers **Retake photo** or **Use anyway**. It **never blocks**. An override is saved with the inspection (`photoQuality.overridden`).
2. **Reused-photo detection** (`signature` + `src/lib/reuse.ts`). The server stores a 16×16 colour signature for every inspection photo. If a new photo matches an earlier photo of a *different* flat or day in the same society (Pearson correlation ≥ 0.95), the inspection goes to **review**, not to the resident, with a note that names the matching inspection.

## Design rule

Neither check may lower quality. The photo check must not warn on genuine photos, and reuse detection must not flag different bins. Thresholds are therefore set **10% beyond the worst genuine photo**. That costs some recall on bad photos in exchange for zero false alarms on good ones.

## Calibration (`calibrate.mts`, 118 real photos)

The photos are all of `data/benchmark` and `data/finetune/*`, with annotation masks excluded and byte-identical files removed.

| Variant | Should warn? | Warned |
|---|---|---|
| original | no | **0 / 118** |
| mild blur (σ 1.5) | no | **0 / 118** |
| mild dim (×0.6) | no | **0 / 118** |
| heavy JPEG (q 25) | no | **0 / 118** |
| blur σ 4 | yes | 55 / 118 |
| blur σ 8 | yes | 117 / 118 |
| very dark (×0.15) | yes | 64 / 118 |
| overexposed | yes | 12 / 118 |
| fog / low contrast | yes | 23 / 118 |

That is **0 false warnings across 472 acceptable photos**. It catches nearly all badly blurred photos and about half of the very dark ones. Overexposure and fog are caught only when severe. This is deliberate: misses only mean the analysis runs as it does today, which is no worse than before.

**Reuse:** 429 of 472 re-submissions (original or mildly edited copies) matched at ≥ 0.95. Of 6,903 pairs of distinct photos, 17 scored ≥ 0.95, and all 17 were consecutive frames of the same physical bin (checked by eye), so **no different bins matched**. A dHash fingerprint was tried first and rejected because different bins collided on composition.

Side finding: `finetune/validation/009` and `finetune/test/011` are near-copies across splits (see `benchmark/finetune/README.md`).

```bash
node --experimental-strip-types benchmark/quality/calibrate.mts   # writes results.json
```
