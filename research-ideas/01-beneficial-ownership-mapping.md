# Brief 1 — Beneficial-ownership network mapping

*Source items: 24, 34, 44, 54, 64, 84, 94, 104, 114, 124 (all variants of
"coalescent theory / ancestral reconstruction on ownership chains").*

**One-liner:** Resolve who *ultimately* owns and controls a company by stitching
corporate filings, registries, and leaks into a queryable ownership graph — and
sell that answer to everyone legally obligated to know it.

## The opportunity

Every regulated financial institution, and a growing set of corporates, has a
legal duty to identify the *ultimate beneficial owner* (UBO) behind their
customers and counterparties — AML/KYC, sanctions screening, and third-party due
diligence. The answer is deliberately hidden behind layers of holding companies,
nominees, and cross-border shells. Resolving it by hand is slow, expensive, and
error-prone, and the penalties for getting it wrong (sanctions breaches, AML
fines) run into the hundreds of millions.

This is the single strongest idea on the list because the buyer is not *choosing*
to buy analytics for edge — they are *compelled* to buy it to stay compliant.
Demand is regulatory, not discretionary.

**Why now:** the U.S. Corporate Transparency Act and equivalent global registries
are pushing more ownership data into structured form, sanctions regimes have
grown far more complex since 2022, and leak corpora (Panama/Pandora Papers,
OpenCorporates, ICIJ) have normalized graph-based ownership analysis.

## What you'd actually build

Ignore "coalescent theory" — that's the decorative metaphor. Population genetics
reconstructs ancestry from present-day samples; here you're doing entity
resolution and graph traversal on ownership edges. The real work is:

1. **Ingestion + entity resolution.** Normalize company/person names across
   jurisdictions, dedupe entities that appear under spelling and transliteration
   variants, and link records that refer to the same real-world party. This is
   80% of the value and 80% of the difficulty.
2. **Ownership graph construction.** Model shareholding %, control rights,
   directorships, and nominee relationships as a typed graph.
3. **UBO resolution + risk propagation.** Walk the graph to compute effective
   ownership through chains, flag circular/opaque structures, and propagate risk
   signals (a sanctioned party anywhere upstream taints everything downstream).
4. **Delivery:** a search UI + an API that returns "who owns X, and is anyone in
   the chain sanctioned/PEP/adverse-media flagged."

Graph analytics (centrality, community detection, shortest-path-to-sanctioned)
does earn its keep here — it's how you surface hidden control that a flat records
search misses.

## Data sources

- Corporate registries (Companies House UK, EU registries, U.S. state filings,
  the FinCEN BOI registry where accessible).
- OpenCorporates and commercial aggregators.
- SEC filings (13D/G, Schedule 13, proxy statements) for public-company chains.
- Sanctions/PEP/watchlists (OFAC, EU, UN) and adverse-media feeds.
- ICIJ leak datasets for enrichment (with care — see risks).

## Who pays and how

- **Primary buyers:** bank compliance/AML teams, fintech onboarding, crypto
  exchanges, corporate procurement/third-party-risk, law firms doing diligence.
- **Model:** annual SaaS seats + metered API calls (per-entity resolution or
  per-screen). Enterprise contracts land in the six figures; this is a
  recurring-revenue business, not a one-off.

## Competitive landscape

Real and well-funded: **Sayari, Kharon, Quantexa, Moody's/Bureau van Dijk
(Orbis), LexisNexis, Dun & Bradstreet.** This validates the market but means you
do not win on "we have a graph." You win on a wedge: a specific jurisdiction or
sector others cover poorly, better entity resolution in a hard region, faster
crypto/on-chain ownership linking, or a price point that opens the mid-market
that incumbents ignore.

## Moat

Data-network effects (resolved entities compound), proprietary entity-resolution
quality, and integration lock-in once you're wired into a compliance workflow.
The graph itself is not defensible; the *resolution accuracy and coverage* are.

## Risks and constraints

- **Data licensing.** Several sources restrict redistribution; leak data has
  ethical and legal handling constraints. Get licensing right before scaling.
- **False positives are the product's reputation.** A wrong "sanctioned owner"
  flag blocks a legitimate customer; a missed one causes a fine. Precision/recall
  is the whole game.
- **Incumbents with deep pockets.** Do not fight them head-on; find the wedge.

## MVP

Pick one jurisdiction with good open registry data (e.g. UK Companies House) plus
one clean external need (crypto-exchange onboarding). Build entity resolution +
UBO walk + sanctions cross-check over that slice, and sell it as a focused API to
5–10 design-partner fintechs before broadening coverage.

## First moves

1. Confirm licensing terms for the registries and watchlists you'd depend on.
2. Build the entity-resolution core on one jurisdiction and benchmark
   precision/recall against a hand-labeled set — this is the make-or-break.
3. Find 3 design partners in one buyer segment and price against the manual
   effort you replace.
