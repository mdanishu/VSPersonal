# Capital

Open /capital. No login, site key, brokerage access, or private spreadsheet URL is needed. The default page is empty. All research, edits and lists are local to this origin and browser. Export before changing devices, moving from preview to production or clearing browser storage. Other scripts on the same origin can access local storage.

## Import

Use Import data with an exported JSON file, an array of dated records or a Google Sheets All Data CSV with its 31 original columns. Supply the close date when prompted. The CSV imports into the selected list. A CSV does not refresh narrative research or scorecards. Numeric percentages in JSON are percentage points. CSV percentages can be fractions or formatted percentages. Keep one currency per exchange-specific ticker.

    [{"symbol":"ABC","date":"2026-01-02","price":10,"ath":20,"pe":15,"pe5":20,"forward":13,"fcf":4,"source":"Example"}]

Dated updates preserve newer prices and financials. A new snapshot replaces values within its group. Export all includes notes and targets. Merging an export may overwrite those notes. Exclude account identifiers, tokens and holdings. Never commit real exports.

## Refresh

Manual price refresh or an optional weekday check after 16:30 New York time while the tab is active. The site server receives individual symbols, fetches public Yahoo Finance chart data and caches responses for 15 minutes. No authentication. This unofficial feed can throttle, block or change. Review provider rights before wider use. No scraping fallback. Errors preserve the last good snapshot. Inspect dates for stale data. Currency mismatches and newly detected splits require manual review. Fundamentals, ratings, scenarios, snapshot zones and ATH require imports. A high beyond imported ATH invalidates that figure. Two years of quotes cannot establish a lifetime high.

Select a symbol to compare dated research and current available technical anchors. Bands use up to two distinct levels no more than 3% above the last close, excluding empty capped bands. The historical P/E anchor holds imported earnings constant. These are mechanical reference levels, not recommendations.

## Smoke checks

Import the example and verify a 50% drawdown, 100% upside and 25% discount. Add a target and reload. Export and reimport in another browser. Check a failed refresh leaves existing data intact. Check small screens and research dialogs.
