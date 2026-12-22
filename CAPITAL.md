# Viden Capital (`/capital`)

Evidence-based, zero-cost, local-first investment research terminal built into Viden Strategy (`public/capital.html` served via `next.config.js` rewrite `/capital -> /capital.html`). No login, paid API keys, brokerage access, advertising, or behavioral tracking.

## Quick Start

1. Open `/capital` on desktop or mobile.
2. Start with one of three paths:
   - **Load Synthetic Demo** — explore 6 fictional multi-sector/multi-currency companies (including EUR listing, unprofitable growth, deteriorating forward P/E, and Growth-at-a-Discount examples).
   - **Import JSON / CSV** — import a full research JSON export, an array of dated records, or a 31-column `All Data` CSV. Every import displays a **Merge Preview** before modifying local state.
   - **+ Add Tickers** — paste any ticker symbols and click **Refresh Prices** or **Fetch SEC EDGAR** inside the company drawer.

## Local Workbook Converter (12-Tab XLSX -> Private Import JSON)

Keep raw research workbooks and generated JSON files **outside this public repository** (e.g., `~/viden-private/`):

```bash
node scripts/capital/import-workbook.mjs \
  --in ~/viden-private/research-workbook.xlsx \
  --out ~/viden-private/viden-research-import.json
```

Features:
- Pure Node 22+ zero-dependency XLSX reader (parses all 12 tabs: `Overview`, `All Data`, `Entry Watchlist`, `Deep Dives`, `Scorecards`, `Scenario Models`, etc.).
- Reads the true market close date from `Overview` (`Data as of`), never file timestamps.
- Maps columns by normalized headers, joins by normalized symbol, preserves historical aliases (`ALIAS (PRIMARY.EX)`) without splicing price histories across listings, validates duplicate symbols, currency mismatches, percentages vs. fractions, and inverted zones.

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

- **Daily Prices (`/api/capital?symbol=MSFT&range=2y|5y`):** Primary Yahoo Finance Chart v8 (unofficial free feed; subject to throttling/change) with automatic fallback to Stooq public daily CSV. Enforces strict host allowlists, timeouts, 15-minute caching, retry backoff, and partial trading session exclusion so in-progress intraday bars are never labeled completed closes.
- **SEC EDGAR Fundamentals (`/api/capital/fundamentals?symbol=MSFT`):** Official SEC EDGAR XBRL Company Facts with fair-access User-Agent, conservative pacing, amendment preference, YTD-vs-quarterly TTM deduplication (no double counting), point-in-time filing dates, and direct clickable `sec.gov` filing links. Foreign non-SEC listings return an explicit unavailable notice.
- **U.S. Electricity Thesis (`/api/capital/eia`):** Documented public U.S. EIA reference series separating annual generation (`TWh`), installed summer capacity (`GW`), peak demand (`GW`), and battery storage (`GW` / `GWh`) with selectable 2030 growth paths including a doubling stress test.

## Privacy & Local Storage

- All watchlists, notes, targets, tags, saved views, and imported research stay strictly inside the browser (`viden.capital.v2` in `localStorage` + OHLCV/SEC history in IndexedDB `viden-capital-db`).
- Legacy `viden.capital.v1` data is backed up (`viden.capital.v1.backup.YYYY-MM-DD`) before migrating automatically to v2 while preserving unknown fields.
- Browser storage is unencrypted and isolated per origin (preview and production origins do not share storage). Use **Export JSON** for full backups and **Offline HTML** for a self-contained static dossier with `Content-Security-Policy: default-src 'none'`.
- Toggle **Offline Mode** in the top bar to hard-block all outbound quote and SEC requests.

## Running Tests & Production Build

```bash
npm test
npm run build
```
