// Public keyless ECB/Frankfurter daily FX reference rates endpoint for Viden Capital.
// Converts major listing currencies into USD (1 CCY = X USD) for transparent multi-currency
// Market Cap screening and Scenario Lab conversions. Zero API key, strict host allowlist.

import type { NextApiRequest, NextApiResponse } from 'next';

const FX_URL = 'https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,CAD,CHF,JPY,AUD,SEK,HKD';
const ALLOWED_FX_HOST = 'api.frankfurter.app';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

export const FALLBACK_FX_TO_USD: Record<string, number> = {
  USD: 1,
  EUR: 1.08,
  GBP: 1.27,
  CAD: 0.72,
  CHF: 1.13,
  JPY: 0.0067,
  AUD: 0.65,
  SEK: 0.094,
  HKD: 0.128
};

interface FxPayload {
  base: 'USD';
  source: string;
  asOfDate: string | null;
  retrievedAt: string;
  live: boolean;
  ratesToUsd: Record<string, number>;
}

let cachedFx: { expiresAt: number; payload: FxPayload } | null = null;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const nowMs = Date.now();
  if (cachedFx && cachedFx.expiresAt > nowMs) {
    res.setHeader('Cache-Control', 'public, s-maxage=43200, stale-while-revalidate=43200');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).json(cachedFx.payload);
  }

  const retrievedAt = new Date(nowMs).toISOString();
  try {
    const parsed = new URL(FX_URL);
    if (parsed.protocol !== 'https:' || parsed.hostname !== ALLOWED_FX_HOST) {
      throw new Error('Blocked FX host');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const upstream = await fetch(FX_URL, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        'User-Agent': 'VidenStrategy-CapitalResearch/1.0 (+https://www.videnstrategy.com)',
        Accept: 'application/json'
      }
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      throw new Error(`HTTP ${upstream.status}`);
    }
    const data: any = await upstream.json();
    const rawRates = data && data.rates && typeof data.rates === 'object' ? data.rates : null;
    if (!rawRates) throw new Error('Malformed FX response');

    const ratesToUsd: Record<string, number> = { ...FALLBACK_FX_TO_USD, USD: 1 };
    for (const [ccy, perUsd] of Object.entries(rawRates)) {
      const n = Number(perUsd);
      if (Number.isFinite(n) && n > 0) {
        // Frankfurter returns 1 USD = n CCY -> invert so 1 CCY = (1/n) USD
        ratesToUsd[ccy.toUpperCase()] = Number((1 / n).toFixed(6));
      }
    }

    const payload: FxPayload = {
      base: 'USD',
      source: 'ECB Reference Rates (Frankfurter Public API)',
      asOfDate: typeof data.date === 'string' ? data.date : null,
      retrievedAt,
      live: true,
      ratesToUsd
    };
    cachedFx = { expiresAt: nowMs + CACHE_TTL_MS, payload };
    res.setHeader('Cache-Control', 'public, s-maxage=43200, stale-while-revalidate=43200');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).json(payload);
  } catch {
    const fallback: FxPayload = {
      base: 'USD',
      source: 'Static Reference Fallback (ECB feed unreachable)',
      asOfDate: null,
      retrievedAt,
      live: false,
      ratesToUsd: { ...FALLBACK_FX_TO_USD }
    };
    res.setHeader('Cache-Control', 'public, s-maxage=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).json(fallback);
  }
}
