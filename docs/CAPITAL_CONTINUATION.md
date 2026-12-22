# Viden Capital — Public Continuation Checklist

This checklist tracks future enhancements and operational follow-ups for `/capital`. It contains **zero personal data, private tickers, or external identifiers**.

## Completed in Current Milestone
- [x] Pure Node 12-tab XLSX workbook converter (`scripts/capital/import-workbook.mjs`) with alias preservation, percentage normalization, and atomic JSON export.
- [x] Multi-provider daily quote endpoint (`/api/capital`) with Yahoo Finance Chart v8 primary, Stooq CSV fallback, partial-session exclusion, host allowlist, TTL caching, and split detection.
- [x] SEC EDGAR XBRL Company Facts adapter (`/api/capital/fundamentals`) with fair-access pacing, YTD-vs-quarterly TTM deduplication, amendment preference, and direct filing links.
- [x] Documented public EIA U.S. Electricity Thesis benchmark endpoint (`/api/capital/eia`) & interactive 2030 trajectory stress test (`TWh` vs `GW` vs `GWh`).
- [x] Local closed-browser daily refresh scheduler (`scripts/capital/daily-refresh.mjs`) with dry-run, idempotent atomic snapshots, previous-good fallback, and OS schedule templates, plus optional non-personal GitHub Actions 5-ETF benchmark artifact workflow.
- [x] Pure financial engine (`public/capital/math.js`): split-adjusted ATH validation, signed drawdown & recovery upside, P/E discount, SMA 20/50/100/200, Wilder RSI-14, MACD, Bollinger Bands, relative volume, workbook entry-zone rules, fixed-band crossing alerts, configurable 100-point Viden Score (coverage-gated), Growth-at-a-Discount strict screen, Scenario Lab, 2D sensitivity, probability-weighted outcomes, DCF (EV vs Equity Value), Reverse DCF, and zero-cost deterministic summary.
- [x] Responsive Viden Strategy terminal UI (`public/capital.html`, `public/capital/capital.css`, `public/capital/app.js`, `public/capital/storage.js`, `public/capital/charts.js`) with `v1 -> v2` backed-up migration, IndexedDB history, Merge Preview, Offline Mode, Dark Mode, Comparison Matrix, Drawdown Heatmap, Valuation vs Growth Scatterplot, and zero-network Offline HTML export.

## Next Recommended Enhancements (Post-Review)
- [ ] **Live EIA API v2 Sync (Optional):** Add optional client-side import for EIA Electric Power Monthly CSV exports so users can drop in newly released monthly TWh tables directly in the browser.
- [ ] **Earnings Calendar Adapter:** Integrate a permissible free earnings-date calendar feed when available so upcoming earnings dates populate automatically in the Morning Summary (currently displayed only when supplied via import).
- [ ] **Multi-Currency Live FX Table:** Add a free public ECB daily FX reference rate endpoint (`/api/capital/fx`) so USD Market Cap conversions in the Growth-at-a-Discount screen stay current for EUR/GBP/CAD/JPY listings without manual FX overrides.
- [ ] **Historical Quarterly P/E Series:** Extend SEC EDGAR point-in-time valuation bands from annual 10-K filing-aligned points to quarterly 10-Q rolling TTM P/E bands when 5-year daily history is cached in IndexedDB.
- [ ] **Automated Browser E2E CI Job:** Add a lightweight headless Playwright/Chrome check against `next start` using the synthetic demo fixture in GitHub Actions PR checks.
- [ ] **Commercial Provider Review (If Scaling):** Before widening usage beyond personal research, review display rights for Yahoo Finance Chart v8 and evaluate a licensed end-of-day data provider if needed.
