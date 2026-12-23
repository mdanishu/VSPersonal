// Public keyless FX reference rates endpoint for Viden Capital.
// Primary: Frankfurter v1 API (ECB rates); Fallback 1: Official ECB daily XML feed;
// Fallback 2: Documented static reference rates. Strict HTTPS host allowlist, 12h cache.

import type { NextApiRequest, NextApiResponse } from 'next';

const FRANKFURTER_URL =
  'https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,GBP,CAD,CHF,JPY,AUD,SEK,HKD';
const ECB_XML_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const ALLOWED_FX_HOSTS = new Set<string>(['api.frankfurter.dev', 'www.ecb.europa.eu']);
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

async function fetchSafe(url: string, accept: string): Promise<Response> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !ALLOWED_FX_HOSTS.has(parsed.hostname)) {
    throw new Error('Blocked FX host');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    return await fetch(url, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        'User-Agent': 'VidenStrategy-CapitalResearch/1.0 (+https://www.videnstrategy.com)',
        Accept: accept
      }
    });
  } finally {
    clearTimeout(timer);
  }
}

export function parseEcbXmlRatesToUsd(xml: string): { asOfDate: string | null; ratesToUsd: Record<string, number> } | null {
  const dateMatch = xml.match(/\btime=['"](\d{4}-\d{2}-\d{2})['"]/);
  const eurRates: Record<string, number> = { EUR: 1 };
  const cubeRe = /currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = cubeRe.exec(xml))) {
    const val = Number(m[2]);
    if (Number.isFinite(val) && val > 0) eurRates[m[1]] = val;
  }
  const usdPerEur = eurRates.USD;
  if (!usdPerEur || usdPerEur <= 0) return null;

  const ratesToUsd: Record<string, number> = { ...FALLBACK_FX_TO_USD, USD: 1, EUR: Number(usdPerEur.toFixed(6)) };
  for (const ccy of ['GBP', 'CAD', 'CHF', 'JPY', 'AUD', 'SEK', 'HKD']) {
    if (eurRates[ccy] > 0) {
      ratesToUsd[ccy] = Number((usdPerEur / eurRates[ccy]).toFixed(6));
    }
  }
  return { asOfDate: dateMatch ? dateMatch[1] : null, ratesToUsd };
}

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

  // 1. Try Frankfurter v1 API
  try {
    const upstream = await fetchSafe(FRANKFURTER_URL, 'application/json');
    if (upstream.ok) {
      const data: any = await upstream.json();
      const rawRates = data && data.rates && typeof data.rates === 'object' ? data.rates : null;
      if (rawRates) {
        const ratesToUsd: Record<string, number> = { ...FALLBACK_FX_TO_USD, USD: 1 };
        for (const [ccy, perUsd] of Object.entries(rawRates)) {
          const n = Number(perUsd);
          if (Number.isFinite(n) && n > 0) {
            ratesToUsd[ccy.toUpperCase()] = Number((1 / n).toFixed(6));
          }
        }
        const payload: FxPayload = {
          base: 'USD',
          source: 'ECB Reference Rates (Frankfurter v1)',
          asOfDate: typeof data.date === 'string' ? data.date : null,
          retrievedAt,
          live: true,
          ratesToUsd
        };
        cachedFx = { expiresAt: nowMs + CACHE_TTL_MS, payload };
        res.setHeader('Cache-Control', 'public, s-maxage=43200, stale-while-revalidate=43200');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.status(200).json(payload);
      }
    }
  } catch {
    // Fall through to official ECB XML feed
  }

  // 2. Fallback: Official ECB Daily XML Feed
  try {
    const ecbRes = await fetchSafe(ECB_XML_URL, 'application/xml,text/xml,*/*');
    if (ecbRes.ok) {
      const parsed = parseEcbXmlRatesToUsd(await ecbRes.text());
      if (parsed) {
        const payload: FxPayload = {
          base: 'USD',
          source: 'European Central Bank (ECB Daily XML)',
          asOfDate: parsed.asOfDate,
          retrievedAt,
          live: true,
          ratesToUsd: parsed.ratesToUsd
        };
        cachedFx = { expiresAt: nowMs + CACHE_TTL_MS, payload };
        res.setHeader('Cache-Control', 'public, s-maxage=43200, stale-while-revalidate=43200');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.status(200).json(payload);
      }
    }
  } catch {
    // Fall through to static reference table
  }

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
