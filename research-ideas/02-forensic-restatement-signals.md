# Brief 2 — Forensic-accounting / restatement signals

*Source items: 29, 39, 49, 59, 69, 79, 99, 109, 119, 129 (all variants of
"dendrochronology / tree-ring cross-dating on amended filings, restatements,
enforcement timelines").*

**One-liner:** Systematically flag companies whose filings show the fingerprints
of accounting deterioration or manipulation — before the market reprices them —
and sell those flags to people who trade or litigate on them.

## The opportunity

Accounting fraud and earnings manipulation are detectable in the paper trail
*before* they blow up: serial restatements, quietly amended 10-K/10-Qs,
guidance revisions that don't reconcile, restatement waves that cluster across
peers, and enforcement timelines that rhyme with earlier cases. Today this
"forensic alpha" is produced by a small number of specialist short-sellers and
forensic-accounting boutiques doing painstaking manual work. A product that
surfaces the candidates automatically compresses weeks of analyst time into a
screen.

The buyers here *choose* to buy because the payoff is direct: a good short
thesis, a litigation lead, or an audit-risk flag is worth far more than the
subscription.

**Why now:** the full text of SEC filings, amendments, and enforcement actions is
machine-readable via EDGAR; LLMs make cross-document language and numeric
consistency analysis tractable at scale for the first time.

## What you'd actually build

"Dendrochronology cross-dating" is the metaphor — tree-ring dating aligns
overlapping ring sequences to place undated samples. The transferable idea is
*sequence alignment across many firms' filing histories to detect shared
patterns and anomalous deviations.* But be honest: most of the signal comes from
plainer techniques, and you should lead with those.

1. **Restatement + amendment detection.** Parse the EDGAR stream; detect
   amendments (10-K/A, 10-Q/A), restatement disclosures, and non-reliance 8-Ks.
   Rank by severity and recurrence.
2. **Numeric consistency checks.** Track whether restated figures, guidance, and
   reported actuals reconcile over time; flag firms whose numbers keep moving.
3. **Language drift + red-flag phrasing.** Detect hedging shifts, risk-factor
   changes, and boilerplate that mutates around trouble (embeddings/diffing beats
   any exotic model here).
4. **Cluster/wave detection.** Identify restatement waves across peers or
   auditors — genuinely where a cross-firm alignment method adds value, because a
   pattern shared across firms is more informative than any single firm's.
5. **Delivery:** a ranked watchlist + alerts + a per-company forensic dossier
   with the evidence and links.

## Data sources

- SEC EDGAR: 10-K/10-Q and their amendments, 8-Ks (esp. Item 4.02 non-reliance),
  proxy statements, comment-letter correspondence.
- SEC enforcement actions, Wells notices, AAERs (Accounting and Auditing
  Enforcement Releases) — for training/validation labels.
- Auditor changes and going-concern disclosures.
- Market data (to measure and prove the signal's forward return / event impact).

All primary data is public — a major advantage over Brief 1's licensing burden.

## Who pays and how

- **Primary buyers:** short-sellers and event-driven hedge funds, litigation
  finance firms, plaintiff securities-litigation shops, forensic-accounting and
  audit-quality teams, and short-oriented research shops.
- **Model:** high-priced research subscription (this audience pays well for edge)
  + a data/API tier for quant funds who want the signal as a factor. Consider a
  premium "deep dossier on demand" per-name upsell.

## Competitive landscape

Adjacent players exist — **Hindenburg-style research shops (a service, not a
product), Muddy Waters, forensic data vendors, MSCI/Audit Analytics, and academic
"M-score / F-score" fraud models.** None packages a *live, ranked, evidence-linked
forensic screen* aimed at traders and litigators. The gap is productizing what is
currently artisanal.

## Moat

A validated, back-tested signal with a public track record; a labeled dataset of
confirmed frauds/restatements that improves your model; and reputation — in this
market, being *right and early* a few times publicly is the moat.

## Risks and constraints

- **Defamation / market-manipulation exposure.** Publishing "this company may be
  manipulating earnings" carries legal risk. Frame outputs as signals and
  evidence, not accusations; get counsel early. This is the biggest constraint.
- **Base rates are low.** Fraud is rare, so false positives dominate; the product
  must be a *prioritized research aid*, not an oracle. Manage that expectation.
- **Look-ahead bias in back-tests.** Prove the signal with strictly
  point-in-time data or the track record is worthless.

## MVP

Build restatement/amendment/non-reliance detection over EDGAR, rank by a simple
severity score, and validate that the ranked list has forward negative returns on
a point-in-time back-test. Ship it as a weekly watchlist to a handful of short-
oriented funds before adding language and cluster analysis.

## First moves

1. Ingest EDGAR amendments + Item 4.02 8-Ks and build the labeled fraud/
   restatement set from AAERs.
2. Run a strict point-in-time back-test to establish the signal is real *before*
   selling anything.
3. Get securities-law counsel on how outputs are worded and distributed.
4. Land 2–3 design-partner funds and iterate the dossier format with them.
