// Edge-cached weekday post-close batch snapshot endpoint for Viden Capital.
// Refreshes completed daily closes and technical indicators for the watchlist
// with bounded concurrency, partial-session guards, and Yahoo -> Stooq fallback.
// Never accepts arbitrary upstream URLs or logs private symbols.

import fs from 'node:fs';
import path from 'node:path';
import type { NextApiRequest, NextApiResponse } from 'next';
import { fetchQuoteSeries, normalizeSymbol } from '../../../lib/capital/providers';

const PRIVATE_SYMBOLS = new Set(['SPCX', 'ANT']);
const MAX_SYMBOLS = 60;
const CONCURRENCY = 8;
const MEMORY_CACHE_MS = 30 * 60 * 1000;

interface SnapshotQuote {
  symbol: string;
  currency: string;
  price: number;
  prevClose: number | null;
  dayMove: number | null;
  date: string;
  low52: number | null;
  high52: number | null;
  ma20: number | null;
  ma50: number | null;
  ma100: number | null;
  ma200: number | null;
  rsi: number | null;
  gap: number | null;
  relVol: number | null;
  provider: string;
  isPartialSession: boolean;
  splits: string[];
  /** Latest 260 daily OHLCV bars for charts & correlation matrix */
  ohlcv: Array<[string, number | null, number, number, number, number | null]>;
}

interface SnapshotResponse {
  generatedAt: string;
  latestMarketDate: string | null;
  requestedCount: number;
  refreshedCount: number;
  failedCount: number;
  quotes: Record<string, SnapshotQuote>;
  errors: Record<string, string>;
}

let cachedDefaultSnapshot: { expiresAt: number; payload: SnapshotResponse } | null = null;

function round4(v: number): number {
  return Number(v.toFixed(4));
}

function computeSma(closes: number[], period: number): number | null {
  if (closes.length < period) return null;
  let sum = 0;
  for (let i = closes.length - period; i < closes.length; i += 1) sum += closes[i];
  return round4(sum / period);
}

function computeWilderRsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss += -d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i += 1) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

function loadDefaultPublicSymbols(): string[] {
  try {
    const fp = path.join(process.cwd(), 'public', 'capital', 'research-data.json');
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    const recs = Array.isArray(raw?.records) ? raw.records : [];
    const syms: string[] = [];
    for (const r of recs) {
      if (!r || typeof r.symbol !== 'string') continue;
      const clean = r.symbol.trim().toUpperCase();
      if (PRIVATE_SYMBOLS.has(clean)) continue;
      try {
        syms.push(normalizeSymbol(clean));
      } catch {
        // skip invalid
      }
    }
    return syms;
  } catch {
    return [];
  }
}

async function runPool<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;
  async function runner() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols.trim() : '';
  const force = req.query.force === '1' || req.query.force === 'true';
  const isDefaultRequest = !rawSymbols;

  if (isDefaultRequest && !force && cachedDefaultSnapshot && cachedDefaultSnapshot.expiresAt > Date.now()) {
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=14400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).json(cachedDefaultSnapshot.payload);
  }

  let symbols: string[];
  if (isDefaultRequest) {
    symbols = loadDefaultPublicSymbols();
  } else {
    const parts = rawSymbols
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, MAX_SYMBOLS);
    const dedup = new Set<string>();
    for (const p of parts) {
      try {
        const clean = normalizeSymbol(p);
        if (!PRIVATE_SYMBOLS.has(clean)) dedup.add(clean);
      } catch {
        // ignore invalid ticker
      }
    }
    symbols = Array.from(dedup);
  }

  if (!symbols.length) {
    return res.status(400).json({ error: 'No valid public symbols to refresh' });
  }

  const quotes: Record<string, SnapshotQuote> = {};
  const errors: Record<string, string> = {};
  let latestMarketDate: string | null = null;

  await runPool(symbols, CONCURRENCY, async (sym) => {
    try {
      const series = await fetchQuoteSeries(sym, { range: '2y', bypassCache: force });
      const ohlcv = Array.isArray(series.ohlcv) ? series.ohlcv : [];
      if (!ohlcv.length) {
        errors[sym] = 'No completed daily bars returned';
        return;
      }

      const last = ohlcv[ohlcv.length - 1];
      const prev = ohlcv.length >= 2 ? ohlcv[ohlcv.length - 2] : null;
      const price = last[4];
      const prevClose = prev ? prev[4] : null;
      const dayMove = prevClose && prevClose > 0 ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : null;

      const closes = ohlcv.map((b) => b[4]);
      const win252 = ohlcv.slice(-252);
      const low52 = win252.length ? round4(Math.min(...win252.map((b) => b[3]))) : null;
      const high52 = win252.length ? round4(Math.max(...win252.map((b) => b[2]))) : null;

      const ma20 = computeSma(closes, 20);
      const ma50 = computeSma(closes, 50);
      const ma100 = computeSma(closes, 100);
      const ma200 = computeSma(closes, 200);
      const rsi = computeWilderRsi(closes, 14);
      const gap = ma200 && ma200 > 0 ? Number((((price - ma200) / ma200) * 100).toFixed(2)) : null;

      const vols20 = ohlcv
        .slice(-21, -1)
        .map((b) => b[5])
        .filter((v): v is number => typeof v === 'number' && v > 0);
      const lastVol = last[5];
      const avgVol20 = vols20.length >= 10 ? vols20.reduce((a, b) => a + b, 0) / vols20.length : null;
      const relVol = avgVol20 && typeof lastVol === 'number' && lastVol > 0 ? Number((lastVol / avgVol20).toFixed(2)) : null;

      const dt = series.lastCompleteCloseDate || last[0];
      if (dt && (!latestMarketDate || dt > latestMarketDate)) {
        latestMarketDate = dt;
      }

      quotes[sym] = {
        symbol: sym,
        currency: series.currency,
        price: round4(price),
        prevClose: prevClose !== null ? round4(prevClose) : null,
        dayMove,
        date: dt,
        low52,
        high52,
        ma20,
        ma50,
        ma100,
        ma200,
        rsi,
        gap,
        relVol,
        provider: series.provider,
        isPartialSession: series.isPartialSession,
        splits: series.splits || [],
        ohlcv: ohlcv.slice(-260)
      };
    } catch {
      errors[sym] = 'Quote provider unavailable';
    }
  });

  const payload: SnapshotResponse = {
    generatedAt: new Date().toISOString(),
    latestMarketDate,
    requestedCount: symbols.length,
    refreshedCount: Object.keys(quotes).length,
    failedCount: Object.keys(errors).length,
    quotes,
    errors
  };

  if (isDefaultRequest && payload.refreshedCount > 0) {
    cachedDefaultSnapshot = { expiresAt: Date.now() + MEMORY_CACHE_MS, payload };
  }

  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=14400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).json(payload);
}
