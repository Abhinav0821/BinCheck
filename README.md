# BinCheck

**Prevent waste contamination before collection.**

BinCheck is a mobile-first adaptive waste-audit system for Indian housing societies. It allocates a limited daily inspection budget to households where intervention is likely to matter, detects sorting errors and safety risks in bin photos, and tracks whether residents or authorized collectors correct them. An impact dashboard shows verified diversions, representative contamination measurements, and the relative efficiency of adaptive and random inspections.

Built for **Arbiter Hacks V1 — Rethinking Waste**.

## The waste problem and how we would measure impact

Household waste segregation failures contaminate wet and dry collection streams and expose waste workers to hazardous and sanitary materials. Daily inspection of every household is costly and impractical. In a pilot society, BinCheck would allocate a fixed inspection budget and reserve 20% of slots for random household sampling. Measure pre-collection visible contamination and periodically weigh contaminants in sampled loads, compare two baseline weeks against four intervention weeks, and track confirmed corrections, safety-risk handovers, inspection time and contaminants found per audit. Compare the adaptive policy against a randomized inspection policy under equal staffing and audit budgets. The aim is lower contamination and higher verified prevention per minute; these are pilot endpoints, not results claimed from demonstration data.

The rulebook follows India's [Solid Waste Management Rules, 2026](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2246814&lang=1&reg=1), which prescribe four source-segregation streams (wet, dry, sanitary and special care). E-waste has a separate authorized handover pathway. Collection arrangements can vary locally.

## Run locally

Requires Node.js 22 or later.

```bash
npm ci
npm run seed        # optional: generated history from 200 households; preserves live records
npm run dev         # http://localhost:3000
```

Scanning requires one API credential in `.env.local`:

```dotenv
GEMINI_API_KEY=your_key
# or ANTHROPIC_API_KEY=your_key
```

Optional configuration:

| Environment variable | Purpose |
| --- | --- |
| `BINCHECK_PROVIDER` | `gemini` or `anthropic`; Gemini first if both are available |
| `BINCHECK_MODEL` | Override default `gemini-helium` or `claude-opus-5-5` |
| `BINCHECK_EFFORT` | `low`, `medium` or `high`; defaults to medium |
| `BINCHECK_DATA_DIR` | Writable persistent data directory, default `./data` |
| `BLOB_READ_WRITE_TOKEN` | Set automatically when a Vercel Blob store is connected. On Vercel, inspections and photos are then kept in that private store (see Deploying) |
| `BINCHECK_ACCESS_PIN` | Required in production for collector pages and APIs. HTTP Basic username `collector`; use a strong password and HTTPS. Development offers optional authentication. |
| `BINCHECK_INPUT_USD_PER_MILLION` | Actual provider input price in USD per million tokens |
| `BINCHECK_OUTPUT_USD_PER_MILLION` | Actual provider output price in USD per million tokens |
| `BINCHECK_BENCHMARK_DIR` | Path to local benchmark images/results, default `./data/benchmark` |

For a production-like run including offline app-shell caching:

```bash
npm run build
# Set BINCHECK_ACCESS_PIN to your chosen strong password in .env.local before starting.
npm start
```

Open BinCheck once online at localhost or over HTTPS to cache the app shell. Capture jobs are stored in IndexedDB and processed up to three at a time while an authorized collector page is open and connectivity is available. If the browser is closed during an upload, reopening the app resumes pending jobs. A failed API response remains in the queue for explicit retry. The backend deduplicates retried capture IDs. For a private pilot, use HTTPS. Production collector pages and APIs return an error until a collector password is configured. Resident feedback stays accessible through its private token. Local file storage is intended for a persistent, single-server pilot. Hosted on Vercel, the app uses a private Vercel Blob store instead (below).

## Deploying (Vercel free plan)

The sample society ships read-only with the app (`sample/scans.json.gz`). New and changed inspections and their photos are stored in a private Vercel Blob store, with conditional writes so concurrent server instances never overwrite each other. Without a connected store the deployment shows the sample and refuses uploads before any analysis call is made.

```bash
npx vercel login
npx vercel link
npx vercel blob create-store bincheck --access private --region bom1 --yes
npx vercel env add GEMINI_API_KEY production        # and BINCHECK_ACCESS_PIN
npx vercel deploy --prod
```

Server functions run in Mumbai (`vercel.json`). Use HTTPS links only and share the collector password with reviewers separately.

## Collector workflow

1. Configure a society, household roster, and daily audit budget. The sample society displays generated history; use a new society for live audits.
2. Select a prioritized or randomly sampled household in tower-by-tower, top-floor-first walking order. Batch and folder uploads match the filename or folder to the roster, then use file modification timestamps to assign remaining photos to the route. Review matches before submitting. Its bin stream and flat number are prefilled. Scan a printed bin QR label with the phone camera to prefill the same details directly.
3. Take a photo or submit a batch (up to 50). The app saves captures atomically on the device and runs AI analysis in the background while the collector continues. An audit is counted once per flat/day; retakes are separate manual inspections.
4. Review the annotated result. Confirm or edit uncertain detections, exclude false detections, add missed items, or complete a direct human inspection. Empty or unreadable AI output requires review.
5. Send the resident concise instructions through WhatsApp and explicitly confirm sending. Each outstanding finalized inspection has its own notice, including different bins from the same flat. The private feedback link lets the resident report a correction without exposing the bin photo or collector dashboard. A collector confirms safe diversion before it counts as verified prevention. Severe risks require an explicit safe-handover attestation.
6. Record occasional measured total and contaminant weights. The impact dashboard shows open alerts, verified diversions, corrections, repeated errors, representative random-sample contamination, weighed contamination, and operational timing.

## Technical design

### Adaptive inspection scheduling

For each household, a Beta(1,1) prior estimates the probability of a contamination event from its latest 20 prior complete inspections. The expected risk is combined with posterior uncertainty, overdue time, recent severe risks and recurrent contamination. A date-seeded shuffle allocates 20% of slots to representative random sampling first. Remaining slots are selected by priority. Same-day outcomes cannot influence that day's plan. The rule is published at `/how`.

Two comparisons are visible on the dashboard: historical replay restricted to observed household-days, and a fully synthetic 200-household experiment. The latter compares separate adaptive and uniform-random histories over identical simulated daily outcomes and equal budgets. At 25 inspections/day over 42 simulated days, the adaptive policy finds 790 contaminants vs. 412 under random selection in the documented stationary-risk scenario (1050 inspection slots each). These figures are simulated detections, not verified real-world waste diversion.

### Decision-aware vision and rule engine

- Gemini or Claude returns structured object detections, bounding boxes, material categories, handling requirements, visible condition and heuristic confidence. Zod validates the responses.
- TypeScript maps observed attributes to the 2026 rules, including food-soiled packaging and unwrapped sanitary waste. Scoring is deterministic and severity-weighted. The model does not compute the score.
- A second pass is called selectively for safety items, uncertainty that could change the decision, and empty detections. Sharp extracts a detail crop where helpful while preserving the full frame for matching and detection. Spatial agreement and decision-relevant attributes determine confirmation. Conflicts and failed verification remain visible for human review.
- Scoring, correction status, human review history and measured mass are separately persisted in each inspection record. This allows the dashboard to distinguish detections, reports, and verified corrective actions.
- The application uses Next.js 16, TypeScript, Tailwind CSS, Recharts, IndexedDB, a service worker, and a single-server atomic file store.

## Empirical model evaluation

**36 real photographs, paired baseline and enhanced inference using `gemini-helium`.** The development cohort contains 30 photos from TU Wien's manually labeled SmartTrashCan dataset; the enhanced pipeline was refined using this cohort after the initial evaluation. The separate six-photo safety challenge includes sanitary and electronic waste, an annotated discarded battery, and two sanitary-product scenarios. Challenge images outside actual bins are assigned a counterfactual dry collection stream; results do not establish real sorting behavior. One unused-diaper product photo was correctly referred for review by the enhanced model because it did not depict an actual waste bin.

| Metric (36 matched images) | Single-pass baseline | Enhanced |
| --- | ---: | ---: |
| Photo contamination precision | 92.0% | **95.7%** |
| Photo contamination recall | **95.8%** | 91.7% |
| Contaminant alert or mandatory review recall | 95.8% | 95.8% |
| Contaminant region precision (IoU ≥ 0.3) | 59.2% | **62.2%** |
| Contaminant region recall (IoU ≥ 0.3) | **87.9%** | 84.8% |
| Safety regions recalled | 4/4 | 4/4 |
| Safety challenge alert or review | 6/6 | 6/6 |
| Median AI latency | 8.24s | 8.92s |
| P95 AI latency | 13.38s | 24.28s |
| Mean AI calls | 1.00 | 1.28 |
| Mean input/output tokens | 2182 / 2075 | 3608 / 2940 |

The enhanced approach increases precision while preserving the same alert-or-review recall. It sends more cases for human review and has higher tail latency. Region recall decreases slightly. The benchmark is small, the development photos come from one source household, and the safety cohort is too small to establish general hazard recall. No measured field-level effect is claimed. Collector interaction time is recorded separately from AI latency; actual under-five-second usability is a field pilot target. Monetary cost is an estimate using public standard paid-tier rates for Gemini Helium ($1.50 input and $7.50 output per million tokens, [19 Dec 2026 pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-helium)) or explicitly configured rates. Free-tier usage, caching discounts and taxes are excluded. See [full paired results](benchmark/results.json), [initial development run](benchmark/iteration1-results.json), and [benchmark documentation](benchmark/README.md).

### Latest model comparison

Five Gemini models were compared on 26 matched held-out photographs. A later paired comparison of Helium and Gemini 3.1 Pro Preview covered 28 held-out photographs, 10 household photographs and 15 safety cases (including development and additional challenge cases). On the 28 held-out photographs Helium obtained F1 0.895 (17 TP, 1 FP, 3 FN), and Pro obtained 0.923. Helium detected 13/15 safety cases and referred the two remaining cases for review. None of these 15 cases was incorrectly cleared. The sample is small and partly drawn from an Austrian household; it does not establish performance across Indian housing societies. Pro's held-out selection-set paired bootstrap interval for F1 improvement includes zero, and Helium performed better on the 10 household photographs. The production model remains Helium. The local Qwen3-VL trial produced six predictions before a connection failure and is preliminary. See [five-model results](benchmark/models/results.json) and [paired results](benchmark/models/results-helium-pro.json).

### Fine-tuning decision

Fine-tuning could improve domain-specific classification and reduce uncertainty after collecting diverse Indian household inspection photos and high-quality human labels. The current 36 evaluation photos are insufficient and some are from the same household, so using them to train the model would risk overfitting and invalidate the evaluation. The configured Gemini Developer API model was not weight-fine-tuned. Google Cloud supports supervised multimodal tuning on certain Gemini models and recommends starting with at least 100 examples. [Google Cloud tuning data guidance](https://docs.cloud.google.com/gemini/platform/models/capabilities/tuning/supervised-tuning/prepare-data)

A subsequent 51/20/24-photo auxiliary MobileNetV3 experiment improved test AUROC from 0.671 (frozen head) to 0.707 (fine-tuned). The prespecified fusion gate failed. Retrospective threshold analysis suggests possible improvements that require an independent holdout before adoption. No auxiliary model is included in production. See the [fine-tuning experiment](benchmark/finetune/README.md).

The existing review records support gathering real training data. A future tuning study should independently label visible objects, confirm bounding boxes and condition attributes, split data by housing society, train only on the training split, select using a separate validation set, and compare on an untouched test set for safety recall, precision, cost, latency and coverage. Release a tuned model only if it improves these metrics under the intended real collection workflow.

## Tests and demo

```bash
npm test
npm run lint
npm run build
```

### Suggested 2–3 minute demo video

- 0:00–0:25 — explain contamination at source and the 25-of-200 inspection constraint.
- 0:25–0:55 — show the building map, risk-based and random slots, walking order, and batch capture.
- 0:55–1:35 — inspect a real public benchmark photo, show the annotated result and correct an uncertain item. Record a verified correction using the collector interface; label the scenario as a demonstration.
- 1:35–2:10 — show the resident feedback link, explicit notice confirmation, verified corrections and the society/tower/flat reports.
- 2:10–2:40 — show the held-out model comparison and the equal-budget policy simulation. Identify the sample data and explain the planned field pilot.

## What's next

Run the first real pilot in a consenting housing society, validate capture interaction and time budgets, collect independently reviewed Indian bin images, and evaluate a tuned lightweight detector or supported multimodal foundation model on a household-disjoint holdout. For deployment across multiple societies, move the atomic file store to transactional database storage and add individual collector accounts and role-based access.
