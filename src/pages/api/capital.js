// Public daily market history endpoint for Viden Capital.
// Preserves { symbol, currency, bars, splits } while adding full OHLCV,
// provider fallback (Yahoo Finance Chart v8 -> Stooq CSV), partial-session guards,
// and per-field provenance. Never logs symbols or accepts arbitrary URLs.

import { fetchQuoteSeries, normalizeSymbol } from '../../lib/capital/providers';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rawSymbol = req.query && req.query.symbol;
  const rawRange = req.query && req.query.range;
  if (typeof rawSymbol !== 'string') {
    return res.status(400).json({ error: 'Missing symbol parameter' });
  }

  let symbol;
  try {
    symbol = normalizeSymbol(rawSymbol);
  } catch {
    return res.status(400).json({ error: 'Invalid ticker symbol' });
  }

  const range = rawRange === '5y' ? '5y' : '2y';

  try {
    const result = await fetchQuoteSeries(symbol, { range });
    res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=900');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).json(result);
  } catch (err) {
    const status = err && typeof err.statusCode === 'number' ? err.statusCode : 502;
    return res.status(status).json({
      error: status === 429
        ? 'Public quote provider rate limited. Last local snapshot remains intact.'
        : 'Public quote providers temporarily unavailable. Last local snapshot remains intact.',
      symbol
    });
  }
}
