# Viden Capital — Public Continuation Checklist

This checklist tracks future enhancements and operational follow-ups for `/capital`. It contains **zero personal data, private tickers, or external identifiers**.

## Completed in Current Milestone
- [x] Pure Node 12-tab XLSX workbook converter (`scripts/capital/import-workbook.mjs`) with `xl/styles.xml` percentage scaling (>500% growth accurate), 12-tab cross-checks, Scorecard summary separation, alias preservation, optional allowlisted market-only enrichment (`--rh-raw` / `--snapshot`), and atomic JSON export.
- [x] Direct browser import for abbreviated `snapshot.json`, 31-column `All Data` CSV (in-app modal date picker), and full Viden v2 backups (restoring saved views, custom columns, score weights, and custom scenarios) with non-destructive Merge Preview.
- [x] Multi-provider daily quote endpoint (`/api/capital`) with Yahoo Finance Chart v8 primary, Stooq CSV fallback (`.US`, `.DE`, `.PA`, `.L`, `.TO`, `.T`), partial-session exclusion, host allowlist, TTL caching, and split detection.
- [x] SEC EDGAR XBRL Company Facts adapter (`/api/capital/fundamentals`) with fair-access pacing, YTD-vs-quarterly TTM deduplication, amendment preference, and direct filing links.
- [x] Public keyless ECB/Frankfurter FX reference endpoint (`/api/capital/fx`) with 12-hour cache and static fallback for multi-currency Market Cap screening and Scenario Lab FX conversions.
- [x] Documented public EIA U.S. Electricity Thesis benchmark endpoint (`/api/capital/eia`), local EIA CSV/JSON import, structured observations table, and interactive 2030 trajectory stress test (`TWh` vs `GW` vs `GWh`).
- [x] Local closed-browser daily refresh scheduler (`scripts/capital/daily-refresh.mjs`) with dry-run, idempotent atomic snapshots, previous-good fallback, and OS schedule templates, plus optional non-personal GitHub Actions 5-ETF benchmark artifact workflow.
- [x] Pure financial engine (`public/capital/math.js`): split-adjusted ATH validation, signed drawdown & recovery upside, P/E discount, Price/FCF, SMA 20/50/100/200, Wilder RSI-14, MACD, Bollinger Bands, relative volume, period returns, max drawdown, workbook entry-zone rules, fixed-band crossing & distinct-snapshot change alerts, configurable 100-point Viden Score (coverage-gated), Growth-at-a-Discount strict screen, persistent Bear/Base/Bull/Custom Scenario Lab, editable 6-case probability weighting, 2D sensitivity, DCF (EV vs Equity Value), Reverse DCF, and zero-cost deterministic summary.
- [x] Responsive Viden Strategy terminal UI (`public/capital.html`, `public/capital/capital.css`, `public/capital/app.js`, `public/capital/storage.js`, `public/capital/charts.js`) with `v1 -> v2` backed-up migration, IndexedDB history, Merge Preview, Offline Mode, Dark Mode, unlimited Compare Matrix with sector/currency parity, Provenance & Technicals/52w-Range/Returns cards, Drawdown Heatmap, Valuation vs Growth Scatterplot, and complete zero-network Offline HTML export (including scorecards & scenarios).

## Next Recommended Enhancements (Post-Review)
- [ ] **Earnings Calendar Adapter:** Integrate a permissible free earnings-date calendar feed when available so upcoming earnings dates populate automatically in the Morning Summary (currently supported via import and personal Edit Research modal).
- [ ] **Historical Quarterly P/E Series:** Extend SEC EDGAR point-in-time valuation bands from annual 10-K filing-aligned points to quarterly 10-Q rolling TTM P/E bands when 5-year daily history is cached in IndexedDB.
- [ ] **Automated Browser E2E CI Job:** Add a lightweight headless Playwright/Chrome check against `next start` using the synthetic demo fixture in GitHub Actions PR checks.
- [ ] **Commercial Provider Review (If Scaling):** Before widening usage beyond personal research, review display rights for Yahoo Finance Chart v8 and evaluate a licensed end-of-day data provider if needed.
