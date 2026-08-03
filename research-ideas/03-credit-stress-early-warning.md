# Brief 3 — Credit-stress early warning

*Source items: 22/32, 42, 52, 62/122, 82, 92, 102, 112 (all variants of
"fracture mechanics / Paris law on capital ratios, NPLs, loss allowances,
stress-test shortfalls").*

**One-liner:** Predict which banks and borrowers are quietly deteriorating —
before the downgrade, the covenant breach, or the failure — and sell that lead
time to everyone with exposure.

## The opportunity

Credit deterioration is gradual and observable: capital ratios erode,
non-performing loans creep up, loss allowances build, funding costs rise, and
covenant cushions thin. The institutions with exposure — bond investors,
counterparties, depositors above insurance limits, and the banks' own risk
functions — pay dearly for advance warning. The 2023 regional-bank failures
showed how fast confidence collapses once deterioration is visible to everyone;
the money is in seeing it *first*.

This is the broadest-buyer idea of the three: anyone holding, lending to, or
transacting with a credit is a potential customer.

**Why now:** U.S. bank call reports (FFIEC), FDIC data, and stress-test results
are public and granular; the appetite for bank-credit monitoring spiked after
2023 and hasn't faded.

## What you'd actually build

"Paris law / fracture mechanics" is the metaphor — Paris law models fatigue-crack
growth per stress cycle. The seductive analogy is "small stresses accumulate
until sudden failure," and there's something to the framing (failures *are*
nonlinear and threshold-driven). But do not oversell the physics: a credit-risk
buyer wants a well-calibrated hazard model, not a crack-propagation PDE. Use the
metaphor for intuition, ship a defensible statistical model.

1. **Ingest structured regulatory data.** Call reports, FDIC financials,
   stress-test disclosures — a clean, wide time-series panel per institution.
2. **Feature engineering on trajectories.** Not just levels but *rates of
   change and acceleration* in capital, NPLs, allowances, funding mix, deposit
   flight, and concentration — the trajectory framing from "crack growth" is the
   genuinely useful bit.
3. **Hazard / survival model.** Estimate probability of downgrade, covenant
   breach, or failure over a horizon, calibrated against historical events.
   Gradient-boosted survival models will likely beat anything exotic; benchmark
   honestly.
4. **Peer + contagion context.** Flag whether stress is idiosyncratic or shared
   across a peer group / geography.
5. **Delivery:** a ranked risk dashboard + alerts + per-institution scorecards,
   plus an API for the numbers to flow into clients' own risk systems.

## Data sources

- FFIEC call reports and UBPR; FDIC institution financials and failure history
  (the labels for training).
- Federal Reserve stress-test (CCAR/DFAST) results and capital plans.
- For the *borrower* (non-bank) version: EDGAR filings, covenant data, rating-
  agency history, and market spreads.
- Market data (CDS, bond spreads, equity) to validate lead time.

Primary data is public — like Brief 2, low licensing friction.

## Who pays and how

- **Primary buyers:** fixed-income and credit hedge funds, corporate treasurers
  managing bank-counterparty risk, large depositors, insurers, and bank/credit-
  union risk teams wanting an external check. Regulators and deposit brokers are
  a secondary market.
- **Model:** tiered SaaS (dashboard seats) + a data/API feed for institutions
  that want the scores in their own models. Recurring revenue; sticky once wired
  into a treasury or risk workflow.

## Competitive landscape

Established but beatable: **rating agencies (slow, lagging), Moody's Analytics,
KBRA, Bloomberg's credit tools, and CAMELS-style bank scorers.** The knock on
incumbents is *timeliness* — ratings lag reality. A faster, trajectory-based
early-warning product that leads the agencies by a quarter is a real wedge,
especially after 2023 exposed how slow official signals were.

## Moat

A calibrated, back-tested model with a track record of catching failures early; a
proprietary event-labeled dataset; and workflow integration. As with Brief 2, a
few *public, correct, early* calls build outsized credibility.

## Risks and constraints

- **Reputational and legal sensitivity.** Publicly ranking banks as likely to
  fail can be self-fulfilling and legally fraught. Distribution and wording need
  care and counsel — lean toward subscriber-only, evidence-based scoring.
- **No confidential supervisory information.** Building on CSI or confidential
  supervisory letters (which some source items implied) is illegal to
  redistribute. Public data only.
- **Rare-event calibration.** Failures are infrequent; avoid overfitting to the
  handful of historical events and be explicit about uncertainty.

## MVP

Build the U.S. bank early-warning version first: a hazard model over call-report
trajectories, validated against historical failures and downgrades on a strict
point-in-time basis. Ship a ranked watchlist + scorecards to credit funds and
corporate treasurers, then extend to non-bank corporate borrowers.

## First moves

1. Assemble the point-in-time call-report panel and the FDIC failure/downgrade
   labels.
2. Fit and back-test the hazard model; confirm it leads rating actions and
   spread widening by a meaningful margin.
3. Get counsel on how bank-level scores are worded and distributed.
4. Recruit 2–3 design partners (one credit fund, one corporate treasury) and
   tune the scorecard to their decisions.
