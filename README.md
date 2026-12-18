# BinCheck

**Catch the wrong item before it ruins the load.**

BinCheck is for housing societies. The waste collector photographs each household's bin at the doorstep. BinCheck finds every item that is in the wrong stream and scores the segregation with a published formula. It then sends the household one plain instruction per mistake, in English or Hindi, and the society dashboard tracks the contamination rate week by week.

Built for **Arbiter Hacks V1, Theme Track: Rethinking Waste**.

## The waste problem we target

India's Solid Waste Management Rules, 2016 require every household to segregate waste at source into wet, dry and domestic hazardous streams, with sanitary waste wrapped separately. In practice, segregation fails at the bin. A few wrong items spoil a whole load:
- A plastic bag in the wet bin ruins compost.
- Food in the dry bin soils the recyclables.
- A battery or diaper in either bin puts waste workers at risk.

Collectors see this every morning but have no way to tell a household specifically what went wrong. Societies have no number to manage against.

**How we would measure whether it works:** the primary metric is the **contamination rate**, the share of counted items found in the wrong bin. We would measure it for every household in a pilot society:
- **Baseline:** two weeks of scans with no feedback sent to households.
- **Feedback period:** four weeks with feedback sent to households.
- **Success:** the society's weekly contamination rate falls below 10%, the level that composting units and material recovery facilities can work with, and at least 70% of households improve their own rate.

We would also track three secondary metrics:
- the number of safety-risk items (batteries, sharps, sanitary waste) intercepted before collection
- the share of perfectly sorted bins
- agreement between BinCheck and a collector's manual check on a weekly 5% sample, to keep the model honest

## What it does

1. **Scan** (`/`). Pick the society, the flat and which bin it is (wet, dry, hazardous, sanitary, e-waste), then take a photo. BinCheck returns:
   - the photo with every item outlined: red for the wrong bin, green for correct, dashed grey for "not sure"
   - a 0–100 score and an A–F grade
   - a "what to fix" list ordered by harm, each entry saying where the item belongs, with a one-line instruction in English or Hindi
2. **Share.** One tap sends the household a WhatsApp message linking to its result card (`/scan/[id]`).
3. **Society dashboard** (`/dashboard`). Shows:
   - the weekly contamination rate against the 10% target
   - the most common wrong items
   - safety-risk items caught
   - each household's earlier and recent contamination, sorted so the collector knows whose door to knock on first
4. **How scoring works** (`/how`). The full rulebook and harm matrix, published so any resident can check their grade.

### Design decisions that matter
- **The model classifies; code scores.** Claude only says what each item is, which stream it belongs to and where it is. The score is plain arithmetic in [`src/lib/rules.ts`](src/lib/rules.ts), covered by unit tests:

  `score = 100 × correct ÷ (correct + harm points)`

- **Not every mistake is equal.** Harm weights are 3 for a safety risk, 2 for an item that spoils the load and 1 for a nuisance. One battery in an otherwise clean dry bin drops the grade to D.
- **Never penalise what the camera couldn't see.** Items with confidence below 0.5 are shown with a dashed outline and never counted.
- **Pixel-exact boxes.** The browser resizes each photo to exactly the size Claude processes ([`src/lib/image.ts`](src/lib/image.ts)). The bounding boxes Claude returns therefore line up with the stored image, with no rescaling guesswork.
- **Hindi first-class.** Every instruction and summary comes back in English and in conversational Hindi. The whole UI switches with one toggle.

## How we built it

- **Next.js 16** (App Router, TypeScript, Tailwind CSS 4) and **Recharts** for the dashboard.
- **A vision model from either provider**, behind one interface ([`src/lib/analyze.ts`](src/lib/analyze.ts)). Both return the same JSON, validated by a Zod schema, and use the same India-specific rules card in the system prompt.
  - **Gemini** (`gemini-helium` by default) through Google's `@google/genai` SDK. It returns normalised `box_2d` boxes, which we convert to pixels.
  - **Claude** (`claude-opus-5-5`) through the Anthropic SDK. It returns pixel boxes and uses structured outputs and server-side refusal fallbacks.
  - Scoring never depends on which model ran.
- **Storage:** a small file-backed store (`data/scans.json` plus the photos), enough for a society pilot and isolated in [`src/lib/store.ts`](src/lib/store.ts) so it can be swapped for Postgres.
- **Tests:** unit tests for the scoring rules (`npm test`).

## Run it

```bash
npm install
# needed for scanning only: put ONE of these in .env.local
# GEMINI_API_KEY=...       free tier from Google AI Studio (aistudio.google.com)
# ANTHROPIC_API_KEY=...
npm run seed                         # optional: 6 weeks of clearly labelled sample data for the dashboard
npm run dev                          # http://localhost:3000
```

Optional settings:
- `BINCHECK_PROVIDER` (`gemini` or `anthropic`; default: whichever key is set, Gemini first)
- `BINCHECK_MODEL` (default `gemini-helium` or `claude-opus-5-5`)
- `BINCHECK_EFFORT` (`low`, `medium` or `high`; default `medium`)
- `BINCHECK_DATA_DIR` (default `./data`)

On Gemini's free tier, Google may use prompts and responses to improve its products. For a real pilot, use a paid key: Gemini prepaid credits can be bought with UPI in India.

Sample data is marked `demo: true`. The dashboard labels it as sample data, and scans from the scanner appear alongside it.

## What we'd do next

- **Pilot** with one housing society and publish the before/after contamination numbers.
- **Measure accuracy:** build a labelled set of Indian household bin photos and report per-stream precision and recall. Use collector corrections ("this was actually correct") as feedback.
- **Collector mode:** a queue of flats on each route, offline capture, and uploads that sync later.
- **Ward-level view** for urban local bodies: contamination by society, and where to send awareness drives.
- **More languages:** Tamil, Bengali, Marathi and Kannada, plus a voice note version of the feedback for residents who prefer audio.
