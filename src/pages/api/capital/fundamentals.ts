// Public SEC EDGAR Company Facts fundamentals endpoint for Viden Capital.
// Free, unauthenticated, fair-access compliant. Never logs symbols or private watchlists.

import type { NextApiRequest, NextApiResponse } from 'next';
import { normalizeSymbol } from '../../../lib/capital/providers';
import { fetchSecFundamentals } from '../../../lib/capital/sec-edgar';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rawSymbol = req.query.symbol;
  if (typeof rawSymbol !== 'string') {
    return res.status(400).json({ error: 'Missing symbol parameter' });
  }

  let symbol: string;
  try {
    symbol = normalizeSymbol(rawSymbol);
  } catch {
    return res.status(400).json({ error: 'Invalid ticker symbol' });
  }

  try {
    const data = await fetchSecFundamentals(symbol);
    res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=21600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).json(data);
  } catch (err: any) {
    const status = err && typeof err.statusCode === 'number' ? err.statusCode : 502;
    return res.status(status).json({
      symbol,
      available: false,
      error:
        status === 429
          ? 'SEC EDGAR fair-access rate limit reached; try again shortly.'
          : 'SEC EDGAR temporarily unavailable; local imported fundamentals remain intact.'
    });
  }
}
