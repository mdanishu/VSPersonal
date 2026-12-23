# Viden Capital (`/capital`)

Evidence-based, zero-cost, local-first investment research terminal built into Viden Strategy (`public/capital.html` served via `next.config.js` rewrite `/capital -> /capital.html`). No login, paid API keys, brokerage access, advertising, or behavioral tracking.

## Quick Start

1. Open `/capital` on desktop or mobile.
2. Start with one of three paths:
   - **Load Synthetic Demo** — explore 6 fictional multi-sector/multi-currency companies (including EUR listing, unprofitable growth, deteriorating forward P/E, Growth-at-a-Discount, SEC forensics, quarterly rolling TTM P/E bands, and synthetic `SPY`/`XLI`/`XLU`/`SMH` benchmarks).
   - **Import JSON / CSV** — import a full research JSON export, an array of dated records, or a 31-column `All Data` CSV. Every import displays a **Merge Preview** before modifying local state.
   - **+ Add Tickers** — paste any ticker symbols and click **Refresh Prices**, **Refresh SEC (US)**, or **Load Benchmarks** from the Morning Summary bar.

## Local Workbook Converter (12-Tab XLSX -> Private Import JSON)

Keep raw research workbooks and generated JSON files **outside this public repository** (e.g., `~/viden-private/`):

```bash
node scripts/capital/import-workbook.mjs \
  --in ~/viden-private/research-workbook.xlsx \
  --out ~/viden-private/viden-research-import.json \
  [--rh-raw ~/viden-private/rh_raw.json] \
  [--snapshot ~/viden-private/snapshot.json]
```

Features:
- Pure Node 22+ zero-dependency XLSX reader parsing `xl/styles.xml` percentage formats accurately (including >500% growth cells) and cross-checking all 12 tabs (`Overview`, `Master Ranked`, `Financial Health`, `Technicals`, `Historical Valuation`, `Entry Watchlist`, `All Data`, `Deep Dives`, `Scorecards`, `Scenario Models`).
- Reads the true market close date from `Overview` (`Data as of`), never file timestamps.
- Maps columns by normalized headers, joins by normalized symbol, separates Scorecard summary rows from individual criteria, preserves historical aliases (`ALIAS (PRIMARY.EX)`) without splicing price histories across listings, validates duplicate symbols, currency mismatches, percentages vs. fractions, and inverted zones.
- Optional `--rh-raw` enrichment reads strictly allowlisted public market fields (52-week range, market cap, shares, dividend yield, sector/industry, non-interpolated daily OHLCV with glitch-bar guards) and ignores any account, position, or order fields.
- Browser **Import JSON / CSV** also accepts abbreviated `snapshot.json` files (`{ asOf, stocks: [...] }`), full Viden v2 backups (restoring saved views, custom columns, weights, and custom scenarios), and 31-column `All Data` CSV files (via an in-app market-date modal + Merge Preview).

## Closed-Browser Daily Updates

Because a remote worker cannot write to a closed browser's local storage, Viden Capital provides a local scheduler job for any trusted machine outside Git:

```bash
# View OS-specific crontab / LaunchAgent / Task Scheduler setup
node scripts/capital/daily-refresh.mjs --print-schedule

# Dry run (no files written)
node scripts/capital/daily-refresh.mjs \
  --in ~/viden-private/viden-research-import.json \
  --out-dir ~/viden-private/daily --dry-run

# Run and write atomic daily snapshot + latest.json
node scripts/capital/daily-refresh.mjs \
  --in ~/viden-private/viden-research-import.json \
  --out-dir ~/viden-private/daily
```

Then open `/capital` and click **Sync Local File** (or **Import JSON / CSV**) to merge `latest.json` with preview.

## Data Sources & Provenance

- **Daily Prices & Benchmarks (`/api/capital?symbol=MSFT&range=2y|5y`):** Primary Yahoo Finance Chart v8 (unofficial free feed; subject to throttling/change) with automatic fallback to Stooq public daily CSV (`.US`, `.DE`, `.PA`, `.L`, `.TO`, `.T`). Enforces strict host allowlists, timeouts, 15-minute caching, retry backoff, and partial trading session exclusion so in-progress intraday bars are never labeled completed closes. Supports **Load Benchmarks** (`SPY`, `XLU`, `XLI`, `SMH`) for strictly date-aligned alpha, beta, annualized volatility, pullback diagnostics, and Compare-view pairwise correlation heatmaps.
- **SEC EDGAR Fundamentals, Forensics & Filings (`/api/capital/fundamentals?symbol=MSFT`):** Official SEC EDGAR XBRL Company Facts + Submissions API with fair-access User-Agent, conservative pacing, amendment preference, YTD-vs-quarterly TTM deduplication (no double counting), **quarterly rolling 10-Q TTM valuation bands (±1σ)** with optional price-chart channel overlay, **Peak-Cycle normalized-margin P/E check**, **Earnings Quality & Forensics** (FCF/Net Income conversion, SBC % revenue & % FCF, True FCF ex-SBC & yield, 3Y–5Y share count CAGR, 5Y Gross→Operating→Net margin trajectory), batch **Refresh SEC (US)** button, and a Morning Summary recent `10-K`/`10-Q`/`8-K` (Item 2.02 earnings) filings feed. Foreign non-SEC listings are skipped gracefully with an explicit notice.
- **Public FX Reference Rates (`/api/capital/fx`):** Keyless Frankfurter (`api.frankfurter.dev`) + official ECB Daily XML fallback (strict host allowlist, 12-hour cache, static fallback) for multi-currency USD Market Cap screening and Scenario Lab FX conversions.
- **U.S. Electricity Thesis (`/api/capital/eia`):** Documented public U.S. EIA reference series separating annual generation (`TWh`), installed summer capacity (`GW`), peak demand (`GW`), and battery storage (`GW` / `GWh`) with selectable 2030 growth paths (including a doubling stress test) plus local EIA CSV/JSON import.

## Privacy & Local Storage

- All watchlists, notes, targets, earnings dates, custom saved scenarios, tags, saved views, and imported research stay strictly inside the browser (`viden.capital.v2` in `localStorage` + OHLCV/SEC history in IndexedDB `viden-capital-db`).
- Legacy `viden.capital.v1` data is backed up (`viden.capital.v1.backup.YYYY-MM-DD`) before migrating automatically to v2 while preserving unknown fields.
- Browser storage is unencrypted and isolated per origin (preview and production origins do not share storage). Use **Export JSON** for full backups and **Offline HTML** for a self-contained static dossier (including tables, deep dives, scorecards, and scenarios) with `Content-Security-Policy: default-src 'none'`.
- Toggle **Offline Mode** in the top bar to hard-block all outbound quote, FX, and SEC requests.

## Running Tests & Production Build

```bash
npm test
npm run build
```
