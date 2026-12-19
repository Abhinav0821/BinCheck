# Audit planner experiment (hierarchical risk model)

**Question:** does a hierarchical (society → tower → floor → flat) Bayesian risk
model with Thompson sampling choose better bins to inspect than the current
planner (`planAudits`: per-flat Beta(1,1) + hand-tuned priority formula)?

## Pre-registered adoption gate (written before any results)

Candidate `hier_ts` replaces `current` only if **all** hold, at the default
layout (10 towers × 10 floors × 2 flats), budget 25/day, 42 days, 40 seeds,
paired comparisons with common random numbers:

1. **S1–S4** (structured scenarios): 95% CI of the per-seed difference in dirty
   bins found (candidate − current) lies entirely above 0.
2. **S0** (the original stationary, unstructured simulation): the 95% CI of that
   difference is not entirely below 0 (no significant loss).
3. **Safety:** in no scenario is the 95% CI of the difference in safety hazards
   found entirely below 0.
4. **Historical replay** on the stored demo society: contaminants found ≥ current.
5. Society-wide estimate is unchanged (`hier_ts` keeps the same 20% random block).

Variant `pps` (drops the random block, Hájek estimator with known inclusion
probabilities) is adopted instead only if it also passes 1–3 **and** its
estimate RMSE is ≤ the current random-block RMSE in every scenario.

Ablations (`hier_greedy`, `flat_ts`) are reported to show which part helps;
they are not candidates. Hyper-parameters (half-life 30 days, safety bonus
0.15, PPS floor share 0.3) were fixed before running and are not tuned on these
results.

## Scenarios (simulation assumptions, stated explicitly)

| | contamination model |
|---|---|
| S0 | original three-class stationary mixture (72% / 30% / 6%), no spatial structure |
| S1 | logit-normal: base 20%, tower σ 0.8, floor σ 0.6, household σ 0.9 |
| S2 | S1 + 60% of households respond to a detected contamination (−1.5 logit, relapsing with a 20-day half-life) + rare lasting drifts |
| S3 | S1 + 30% of flats join the roster on day 14 (cold start) |
| S4 | S2 + S3 |

Hazard probability per contaminated bin: 3% + 25% × risk. These are modelling
assumptions, not measured Indian society data; the historical replay is the
only check on recorded inspections.

## Round 1 result (seeds 0–39): `hier_ts` FAILS — not adopted

Δ dirty bins found vs current (95% CI), 42 days × 25 slots:

| policy | S0 | S1 | S2 | S3 | S4 | replay Δ contaminants |
|---|---|---|---|---|---|---|
| hier_ts (candidate) | −79.9 [−86.7, −73.1] | −2.1 [−14.3, 10.1] | −26.1 [−38.2, −14.0] | −0.5 [−10.4, 9.4] | −26.2 [−35.5, −17.0] | +10 |
| hier_greedy | −16.8 [−23.7, −9.8] | +12.3 [1.3, 23.2] | −6.5 [−17.9, 5.0] | +19.6 [10.9, 28.2] | +0.6 [−8.2, 9.3] | +5 |
| flat_ts | −85.0 | −62.8 | −32.0 | −68.1 | −34.8 | −15 |
| pps | −213.0 | −142.3 | −108.0 | −145.7 | −103.0 | n/a |

Estimate RMSE (14-day window): random block 4.8–5.8 pts; PPS/Hájek 2.1–2.5 pts.

Reading: pooling is worth ~60 bins (flat_ts → hier_ts in S1), but Thompson
sampling over-explores at this budget; the current uncertainty + overdue bonus
is a strong baseline. PPS estimates prevalence far better but sacrifices
detection, so it fails gate 1.

## Round 2 pre-registration (one follow-up, then stop)

Candidate `hier_formula`: the current priority formula
(mean + 0.7·SD + 0.25·overdue + 0.15·safety + 0.06·repeated) evaluated on the
pooled, decayed posterior instead of the per-flat Beta(1,1). Same gate 1–5, run
on **fresh seeds 1000–1039** (never used above). No further candidates or
re-runs after this round, whatever the result.

## Round 2 result (fresh seeds 1000–1039): `hier_formula` FAILS — not adopted

| policy | S0 | S1 | S2 | S3 | S4 | replay Δ |
|---|---|---|---|---|---|---|
| hier_formula (candidate) | −41.6 [−49.7, −33.5] | +3.3 [−5.8, 12.4] | −10.6 [−18.6, −2.6] | +15.6 [5.3, 25.9] | −14.4 [−21.4, −7.5] | +5 |
| hier_greedy (reference) | −9.8 [−19.4, −0.1] | +15.7 [6.1, 25.4] | −2.3 [−11.2, 6.6] | +26.1 [14.1, 38.2] | −5.8 [−12.9, 1.2] | +5 |

## Conclusion

No candidate passed. **The app keeps the current planner (`planAudits`).**
`src/lib/risk-model.ts` is retained only as the code under test; nothing in the
app imports it.

What the evidence does support: pooling neighbours' evidence reliably helps
when many flats have little or no history (S3 cold start: +16 to +26 bins in
both rounds, CIs above zero). It does not help, and can hurt, once households
respond to corrections (S2/S4) or when there is no spatial structure (S0). The
current planner's decay-free uncertainty + overdue bonus re-checks corrected
households often enough to keep pace. A cold-start-only variant would be a new
hypothesis needing its own pre-registered test; it was not run here.
