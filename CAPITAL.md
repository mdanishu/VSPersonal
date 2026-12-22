# Capital at /capital

Public static interface with no bundled personal lists. Imports, notes and targets live in localStorage on the site origin. Other scripts on the same origin can read them. Use a trusted device and export backups. Do not store sensitive account information.

## Using Robinhood through an agent

Use this prompt in an agent that already has access to Robinhood MCP.

> Read only the selected equity watchlist and available market quotes. Do not access holdings or place or change orders. Export a JSON array of objects containing symbol, price, date (YYYY-MM-DD of the quote), and source (Robinhood). Use numeric prices. If no reliable quote or date exists, return only the symbol. Include no personal identifiers, credentials, balances or account details.

Choose the destination list and import the JSON. This is manual transfer. The website never calls Robinhood. Use distinct symbols for different exchanges and compare prices only in the same currency.

## Optional price refresh

Set server-only FMP_API_KEY and CAPITAL_REFRESH_KEY (a random value of at least 24 characters) in Vercel, then redeploy. Enter only the refresh key in the page. Each manual refresh requests one FMP daily history per ticker. Check plan coverage, licensing and quotas. No automatic retries or scheduled refresh. Financials and ATH require separate imports.

## Snapshot format

Import a JSON array. For example

    [{"symbol":"ABC","date":"2026-01-02","price":10,"ath":20,"pe":15,"pe5":20,"forward":13,"fcf":4,"source":"Example"}]

See public/capital.js for keys. Supply complete snapshots per group. A newer date replaces prior technical values and a newer asOf (defaults to date) replaces prior financials. Only include positive meaningful five-year averages. Reverify ATH after splits and new highs. Export all includes notes and targets. Importing an export merges by name and ticker and can overwrite notes.

## Smoke checks

Open /capital and create a list. Paste ABC,abc and verify one row. Import the example and check a 50% drawdown, 100% upside and 25% P/E discount. Save a target and reload. Export, then restore into a fresh browser. Check narrow viewports and scrolling. Verify the API rejects unauthorized requests and that provider errors leave previous prices intact.
