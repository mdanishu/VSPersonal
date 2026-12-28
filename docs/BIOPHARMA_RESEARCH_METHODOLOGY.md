# Viden Capital — Biopharma Research Module Methodology (REGN vs. LLY)

This document details the authoritative data foundation, financial equations, accounting reconciliation rules, Monte Carlo correlation structure, known limitations, and items requiring independent validation for the Viden Capital Biopharma Research module (`REGN → $300B` & Lilly Scale Study).

## 1. Authoritative Public Data Sources
Generated reproducibly via `node scripts/capital/build-biopharma-data.mjs` into `public/capital/biopharma-data.json`, with live on-demand checks via `GET /api/capital/biopharma`:
1. **SEC EDGAR Company Facts & Submissions:**
   - Regeneron Pharmaceuticals (`CIK 0000872589`) — 12 annual FY periods (`2014–2025`), 47 quarterly periods (`2015Q1–2026Q3`), exact `periodEnd`, original `filed` date, `acceptanceDateTime`, `accession`, `form`, `sourceUrl`, `currency`, `units`, and `restated` status.
   - Eli Lilly and Company (`CIK 0000059478`) — 12 annual FY periods (`2014–2025`), 47 quarterly periods (`2015Q1–2026Q3`).
2. **Official SEC Form 8-K Exhibit 99.1 Earnings Releases:** Verified GAAP revenue disaggregation (Product vs. Collaboration vs. Other) and separately labeled Non-GAAP adjusted earnings (REGN Q4 2025 & Q3 2026, LLY Q3 2026).
3. **Yahoo Finance Chart v8:** 15 years of daily unadjusted and split/dividend-adjusted closes (`2011-12-28` to `2026-12-28`) for `REGN` and `LLY`.
4. **ClinicalTrials.gov API v2:** Active interventional trial counts, clinical phase distribution, and therapeutic area mix for Regeneron (`235` active trials) and Eli Lilly (`388` active trials).

## 2. Key Financial & Accounting Methodologies
- **Share-Count & Market-Cap Consistency:** Market capitalization uses economic basic shares outstanding (`WeightedAverageNumberOfSharesOutstandingBasic`) consistently for both companies so Lilly's ~48M Employee Benefit Trust shares included in cover-page DEI shares are not erroneously counted in economic market cap (DEI & diluted share counts are preserved separately).
  - Frozen LLY Dec 31, 2025 Market Cap: **`$963.88B`** (`$1,074.68 × 896.9M` shares; TTM `2024Q4–2025Q3` filed `2025-10-30`).
  - Frozen LLY Dec 24, 2026 Market Cap: **`$1,203.90B`** (`$1,349.81 × 891.9M` shares; TTM `2025Q4–2026Q3` filed `2026-10-29`).
  - Frozen LLY Dec 31, 2026 Market Cap: **`PENDING`** until Dec 31, 2026 close (auto-captured via `/api/capital/biopharma` once available; never fabricated).
- **Exact Multiplicative Valuation Decomposition (LMDI):** Decomposes `M = Revenue × NetMargin × P/E` via Logarithmic Mean Divisia Index (`L(M0, M1) = (M1 − M0) / ln(M1 / M0)`) so `ΔM_rev + ΔM_margin + ΔM_multiple === M1 − M0` to machine precision, while also displaying pure unallocated effects and the explicit interaction term.
- **Separate Share Repurchase Bridge:** `EPS1 / EPS0 = (NI1 / NI0) × (S0 / S1)` and `P1 / P0 = (M1 / M0) × (S0 / S1)` are shown independently so buybacks are never mechanically equated to market capitalization growth.
- **Strict Point-in-Time Historical Lilly Time Machine:** Every historical snapshot (`2015, 2018, 2020–2026`) strictly enforces `originalFiledDate <= asOfDate` (preventing comparative-period restatement dates from leaking future information backward).
- **Reverse Valuation & FCFF Reverse DCF:**
  - Exact target identity: `Market Cap = Revenue × Net Margin × P/E`.
  - Reverse DCF distinguishes **Enterprise Value** (`EV = TargetMcap + TotalDebt − ExcessCash`) from **Equity Value** and **FCFF** (`NOPAT × (1 − NetReinvestmentRate)`) from **FCFE**. Excess cash (`TotalCashAndInvestments − OperatingCashReserve`) is bridged once between EV and Equity Value; interest income on excess cash is excluded from FCFF to guarantee zero double-counting. Requires `terminalGrowth < WACC`.
- **Product-Level Accounting Reconciliation (`REGN`):**
  - Sanofi global Dupixent/Kevzara net sales and Bayer ex-U.S. EYLEA net sales are tracked strictly in `partnerRecordedGlobalSalesB` and **never** counted as REGN corporate top-line revenue.
  - Models the Q3 2026 elimination of the Sanofi development balance (stepping up from historical ~38% effective retained share to configurable post-Q3 2026 contractual profit share — explicitly flagged as non-permanent).
  - Isolates the October 2026 **$1.0B Sanofi upfront** (recognized Q4 2026) in `oneTimeCollaborationRevenueB`, excluding it from `recurringRevenueB` and recurring CAGR.
  - Models the Next-Gen Long-Acting Immunology alliance separately under its disclosed 50:50 global profit/cost split.
- **Correlated Monte Carlo (`public/capital/biopharma-mc.js` & `biopharma-worker.js`):**
  - Deterministic Mulberry32 PRNG + Box-Muller Gaussian draws running 10,000 paths in a dedicated Web Worker.
  - Uses a Gaussian copula with explicit mechanism clusters (`il4_il13_immunology` ρ=0.65, `vegf_retinal` ρ=0.70, `oncology_io` ρ=0.55) distinct from independent obesity, Factor XI, MASH, and genetic clusters. All outputs are explicitly labeled **Conditional Model Outputs**, never objective real-world probabilities.

## 3. Known Limitations & Unresolved Financial Assumptions (For Independent Review)
1. **Provisional 2027 Consensus Anchor (`$20.38B`):** Used as an editable starting assumption in Top-Down scenarios until verified FY2026 10-K & 2027 guidance are filed; never mixed with GAAP actuals.
2. **Post-Q3 2026 Sanofi Collaboration Economics:** Effective retained share of Dupixent global sales is parameterized (`44%` default, editable 25–55%) rather than assuming a fixed contractual perpetuity; ex-US tiering and commercialization cost dynamics vary by quarter.
3. **Clinical PTRS & Correlation Priors:** Default pipeline PTRS values and cluster correlations (`ρ`) are transparent, editable institutional priors rather than statistically calibrated empirical survival models.
4. **LLY Operating Income XBRL Derivation:** Eli Lilly does not tag `us-gaap:OperatingIncomeLoss` in SEC XBRL; GAAP operating income is derived transparently as `Revenue − COGS − Total R&D (incl. Acquired IPR&D) − SG&A` and flagged with `operatingIncomeDerived: true`.
5. **Q4 Standalone Derivation:** SEC 10-K filings report full-year flows rather than standalone Q4 flows; Q4 quarterly history is derived cleanly as `FY − 9M` and flagged with `derivedQ4: true`.
6. **Tax, Working Capital & CapEx Granularity:** Bottom-up franchise projections apply a uniform corporate tax rate (`15%`) and FCF conversion (`90%`) rather than jurisdiction-specific Pillar Two / R&D tax-credit schedules.
