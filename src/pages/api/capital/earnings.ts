// Public upcoming earnings calendar API endpoint for Viden Capital.
// Scans the next 45 days on Nasdaq's public calendar with 6h Vercel edge caching.
// Zero API keys, zero login, strictly allowlisted upstream host.

import fs from 'node:fs';
import path from 'node:path';
import type { NextApiRequest, NextApiResponse } from 'next';
import { fetchUpcomingEarnings, type EarningsCalendarResult } from '../../../lib/capital/earnings';
import { normalizeSymbol } from '../../../lib/capital/providers';

const PRIVATE_SYMBOLS = new Set(['SPCX', 'ANT']);
const MAX_SYMBOLS = 60;
const MEMORY_CACHE_MS = 6 * 60 * 60 * 1000;

let cachedDefaultEarnings: { expiresAt: number; payload: EarningsCalendarResult } | null = null;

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
        // skip
      }
    }
    return syms;
  } catch {
    return [];
  }
}

function loadBundledEarningsFallback(symbols: string[]): EarningsCalendarResult | null {
  try {
    const fp = path.join(process.cwd(), 'public', 'capital', 'earnings-calendar.json');
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as EarningsCalendarResult;
    if (!raw || !Array.isArray(raw.events)) return null;
    const todayIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
    const allowed = new Set(symbols.map((s) => s.toUpperCase()));
    const events = raw.events
      .filter((e) => e && allowed.has(String(e.symbol || '').toUpperCase()) && e.earningsDate >= todayIso)
      .sort((a, b) =>
        a.earningsDate !== b.earningsDate ? a.earningsDate.localeCompare(b.earningsDate) : a.symbol.localeCompare(b.symbol)
      );
    const bySymbol: Record<string, (typeof events)[number]> = {};
    for (const ev of events) bySymbol[ev.symbol] = ev;
    return {
      generatedAt: raw.generatedAt || new Date().toISOString(),
      windowStart: raw.windowStart || todayIso,
      windowEnd: raw.windowEnd || todayIso,
      daysScanned: raw.daysScanned || 45,
      matchedCount: events.length,
      source: raw.source || 'Nasdaq Earnings Calendar (Synced Snapshot)',
      events,
      bySymbol,
      warnings: []
    };
  } catch {
    return null;
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols.trim() : '';
  const force = req.query.force === '1' || req.query.force === 'true';
  const rawDays = Number(req.query.days);
  const days = Number.isFinite(rawDays) && rawDays >= 7 && rawDays <= 60 ? Math.round(rawDays) : 45;
  const isDefaultRequest = !rawSymbols && days === 45;

  if (isDefaultRequest && !force && cachedDefaultEarnings && cachedDefaultEarnings.expiresAt > Date.now()) {
    res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=43200');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).json(cachedDefaultEarnings.payload);
  }

  let symbols: string[];
  if (!rawSymbols) {
    symbols = loadDefaultPublicSymbols();
  } else {
    const dedup = new Set<string>();
    for (const raw of rawSymbols.split(',').slice(0, MAX_SYMBOLS)) {
      const t = raw.trim();
      if (!t) continue;
      try {
        const clean = normalizeSymbol(t);
        if (!PRIVATE_SYMBOLS.has(clean)) dedup.add(clean);
      } catch {
        // skip invalid
      }
    }
    symbols = Array.from(dedup);
  }

  if (!symbols.length) {
    return res.status(400).json({ error: 'No valid public symbols supplied' });
  }

  try {
    let payload = await fetchUpcomingEarnings(symbols, { days });
    if (payload.matchedCount === 0 && payload.warnings.length > 0) {
      const fallback = loadBundledEarningsFallback(symbols);
      if (fallback && fallback.matchedCount > 0) {
        payload = fallback;
      }
    }
    if (isDefaultRequest && payload.events.length > 0) {
      cachedDefaultEarnings = { expiresAt: Date.now() + MEMORY_CACHE_MS, payload };
    }
    res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=43200');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).json(payload);
  } catch {
    const fallback = loadBundledEarningsFallback(symbols);
    if (fallback) {
      res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=14400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).json(fallback);
    }
    return res.status(502).json({
      error: 'Public earnings calendar temporarily unavailable. Local earnings dates remain intact.'
    });
  }
}
