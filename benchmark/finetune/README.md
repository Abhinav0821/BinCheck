# Wet-bin transfer-learning experiment

This experiment tests a domain-specific lightweight visual verifier for BinCheck. It does not modify the existing Gemini or Claude foundation model weights.

## Experimental design

- Source: [TU Wien SmartTrashCan](https://doi.org/10.48436/27k90-dvw73), domestic organic waste and non-organic contamination photographs labeled by the dataset authors.
- Model: ImageNet-pretrained [MobileNetV3-Small](https://docs.pytorch.org/vision/stable/models/generated/torchvision.models.mobilenet_v3_small.html), a two-class contamination head, comparing frozen feature extraction with actual fine-tuning of the final three feature blocks.
- Input: 320×320 RGB, ImageNet normalization, training-only horizontal flip and mild color jitter. Preserve the full frame.
- Split: 51 training (19 organic, 32 non-organic), 20 validation (8 organic, 12 non-organic), 24 test (10 organic, 14 non-organic), fixed from collection-date groups in `split-manifest.json`. Exclude dates in the earlier 36-photo experiment's TU Wien cohort from validation and test; 26 earlier development images are included in training. Cap nearby frames per day and class.
- Select the checkpoint and candidate using validation AUROC. Select an escalation threshold allowing at most one validation false positive. Compare frozen and fine-tuned models on the untouched test split after selection.
- Measure integration on the identical 24 held-out photos. A classifier flag may turn a current clear wet-bin decision into human review; it cannot dismiss detections or authorize disposal. Pre-specified adoption gate: rescue at least one otherwise false-clear contaminated photo, with at most two additional escalations of clean photos.

The images originate from one household. Date-grouped evaluation controls same-day leakage but does not establish generalization across households, cameras, cities, or waste streams. The independent test uses published source labels, not object detection labels; it measures photo-level wet-bin contamination. The existing Gemini model remains necessary for item localization, disposal instructions, and safety alerts.

## Run

Install PyTorch, matching torchvision, Pillow, NumPy, scikit-learn and requests into a suitable Python environment. On the local Mac we used torch 2.9.0 and torchvision 0.24.0, with the latter installed into the ignored `data/finetune/deps` directory. The dataset downloader retrieves only the selected ZIP byte ranges (approximately 1.32 GB compressed) and caches resized JPEGs locally.

```bash
python3 benchmark/finetune/fetch_split.py
python3 benchmark/finetune/train.py
node --env-file-if-exists=.env.local --experimental-strip-types benchmark/finetune/evaluate_hybrid.mts
```

Training outputs `data/finetune/wet-verifier.pt`, `training-results.json` and measured warm CPU latency. The paired live-provider comparison writes `hybrid-results.json` and retains model responses for reproducible resumption. Images, weights and raw API responses are kept locally in the ignored `data` directory. No cloud training job is required.

## Result (run 19 Dec 2026): gate not met, verifier not adopted

| Candidate | Validation AUROC | Test AUROC | Test TP / FP (14 contaminated, 10 clean) |
|---|---|---|---|
| Frozen head | 0.844 | 0.671 | 9 / 2 |
| Fine-tuned (selected) | 0.906 | 0.707 | 8 / 1 |

Validation AUROC (20 photos) overstated held-out performance. Warm CPU latency is about 58 ms median.

Paired with Gemini (`gemini-helium`) on the same 24 held-out photos:

| | False clears (of 14) | Clean photos escalated (of 10) |
|---|---|---|
| Gemini pipeline | 2 | 8 |
| Pipeline + verifier | 2 | 8 |

The verifier rescued neither false clear. Both are near-pure organic photos (for example a banana with a produce sticker), with classifier scores of 0.49 and 0.65. A retrospective threshold check shows that lowering the gate to 0.6467 would rescue one false clear and lowering it to 0.4881 would rescue both, with no additional clean-photo escalations in this paired sample. The five clean photos previously cited as extra escalations were already flagged by Gemini. These thresholds were selected after inspecting the test outcomes and require validation on a fresh, independent cohort. The original pre-specified gate failed, so the verifier remains experimental.

Most of the eight clean-photo escalations, seven of them, are a taxonomy disagreement rather than a detection error. The source dataset counts paper towels and tissues, tea-bag tags and wooden sticks or plant labels as organic (they are accepted in Austrian bio-waste bins). BinCheck's rulebook currently routes paper and wood to dry. This held-out set therefore cannot measure clean-bin specificity under Indian rules.

## Follow-up: stronger backbones and detector hints (19 Dec 2026), not adopted

Same splits, same selection rule (validation AUROC), test evaluated once. Scripts were exploratory and are not part of the app.

| Local model used as an auxiliary signal | Validation AUROC | Test AUROC | CPU ms/photo |
|---|---|---|---|
| MobileNetV3-Small, fine-tuned (above) | 0.906 | 0.707 | 58 |
| DINOv2-small + logistic regression | 0.802 | 0.736 | 34 |
| DINOv2-base + logistic regression | 0.750 | 0.757 | 111 |
| SigLIP-base + logistic regression | 0.938 | 0.721 | — |
| OWLv2 open-vocabulary detector, max non-organic score (zero-shot) | 0.385 | 0.736 | ~4,800 |

The reported auxiliary backbones land at 0.71–0.76 on the held-out test set. The SigLIP result was reported by the exploratory run but its raw output was not retained for independent verification. With only 51 training photos from one household, the limit is the data, not the architecture. OWLv2's strongest "plastic bag" detection is usually the black bin liner. It does localize the produce sticker in one false clear, but scores it no higher (about 0.20) than tea-bag tags in clean photos, so feeding its boxes to Gemini as focus regions would add noise without a measurable gain. It would also add about 5 s of CPU latency.

## Data note: near-duplicate across splits

While calibrating reused-photo detection (`benchmark/quality`), `validation/009` and `test/011` turned out to be near-copies of the same bin (colour-signature similarity ≥ 0.95). With one shared image, test scores could be slightly optimistic. The effect on the reported numbers is at most one image, and the verifier was not adopted either way.
