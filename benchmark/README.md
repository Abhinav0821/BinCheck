# Reproducible BinCheck vision evaluation

The evaluation comprises 36 real photographs and two paired predictions per photograph. The fixed [manifest](manifest.json) identifies each example, declared stream, source, visual annotation and expected outcome. The photos and raw provider outputs are stored under the Git-ignored `data/benchmark` directory; the repository contains the source references, annotations, scripts and aggregate results.

## Sources and method

- [TU Wien SmartTrashCan dataset](https://doi.org/10.48436/27k90-dvw73), Wolling & Pal (2024). Thirty stratified images from domestic organic waste: 10 source-organic, 17 contaminated, 3 background. The original human semantic masks were reviewed and grouped into approximate contaminant bounding regions. A visibly printed tag and wooden food sticks in one original organic-labeled photo were mapped to the India 2026 collection rulebook. These images are the **development cohort** used to refine the verification trigger between iterations 1 and 2.
- [PhenomSG Waste Classification](https://www.kaggle.com/datasets/phenomsg/waste-classification), accessed through the cleaned [Hugging Face indexed copy](https://huggingface.co/datasets/huaweilin/waste-classification). Five visually reviewed sanitary and electronic-waste safety scenarios. The original dataset metadata lists MIT; images are retained locally. These include actual waste scenes and two sanitary-product scenes. The declared dry stream is counterfactual.
- [TACO / OpenLitterMap](https://github.com/pedropro/TACO), a labeled discarded battery in the wild. The source photo and bounding box reference are in `taco-source.json`. The declared dry stream is counterfactual.

The baseline uses single-pass vision with a suggested stream and 0.5 model-confidence threshold. The enhanced pipeline uses observable attributes, deterministic rules, a 0.65 heuristic threshold, selective verification and human-review escalation. Both use the same configured provider and model. A missed automated alert is counted as a false negative even if the system correctly requests review. Action recall counts either a confirmed alert or mandatory review on a contaminated photo. Region metrics use one-to-one IoU ≥ 0.3 matching against human-reviewed approximate regions. Scene-level safety detection is reported separately from the four annotated safety regions.

## Reproduce

Install Python dependencies `requests` and `Pillow` in an available environment. The TU Wien script fetches a stratified subset through HTTP byte ranges rather than downloading the entire archive. The safety challenge downloaders use fixed row/file references.

From the BinCheck root:

```bash
python3 benchmark/fetch_tuw.py
python3 benchmark/fetch_challenge.py
python3 benchmark/fetch_taco_battery.py
python3 benchmark/prepare_manifest.py
npm run benchmark -- --concurrency 2
```

The benchmark loads `.env.local` if available, uses configured API quota and persists each completed evaluation to `data/benchmark/predictions-<model>-v2.json`. It resumes rather than issuing repeated calls for already completed pairs. The development run reused the identical original baseline predictions and re-evaluated the enhanced pipeline. The report in `data/benchmark/report.json` is consumed by the dashboard. The tracked `results.json` is the final snapshot of the 36-image run (six-photo safety cohort separate); `development-results.json` and `iteration1-results.json` document the development iterations.

Use `BINCHECK_INPUT_USD_PER_MILLION` and `BINCHECK_OUTPUT_USD_PER_MILLION` for token-based cost estimates. Set `BINCHECK_MODEL` to evaluate another provider-supported model. Token use and latency are measured; actual invoices or provider-specific caching discounts are outside the estimate.

## Caveats

The 30-photo development cohort is a small single-household dataset, not an independent holdout after pipeline refinement. The independent safety challenge contains only six positive scenarios, including a product photo of unused diapers referred for review because it is outside the normal waste-bin workflow. All six produced either an alert or a review; five produced an automated safety alert. A real waste collector pilot and diverse household-disjoint test set are needed to estimate broader accuracy and environmental impact. This evaluation does not substantiate weight fine-tuning or autonomous safe handling.
