// Public market data provider layer for Viden Capital.
// Enforces host allowlists, timeouts, bounded concurrency, TTL caching,
// retry backoff, partial-session exclusion, and per-field provenance.
// No user credentials, API keys, or arbitrary upstream URLs.

export type DataOrigin = 'reported' | 'estimated' | 'calculated' | 'manual';

export interface FieldProvenance {
  source: string;
  origin: DataOrigin;
  marketDate: string | null;
  retrievedAt: string;
  asOfPeriod?: string | null;
  note?: string;
}

export interface SplitEvent {
  date: string;
  numerator: number;
  denominator: number;
  ratio: number;
}

export type PriceBasis =
  | 'total-return-adjusted'
  | 'split-and-dividend-adjusted'
  | 'split-adjusted-close'
  | 'adjusted-synthetic'
  | 'raw';

export interface QuoteBar {
  date: string;
  open: number | null;
  high: number;
  low: number;
  close: number;
  adjClose?: number | null;
  volume: number | null;
}

export interface QuoteSeriesResult {
  symbol: string;
  currency: string;
  exchangeTimezone: string;
  provider: string;
  providerTier: 'unofficial-primary' | 'public-fallback';
  providerNotice: string;
  retrievedAt: string;
  lastCompleteCloseDate: string;
  isPartialSession: boolean;
  /** Basis of ohlcv[i][4] close values */
  priceBasis: PriceBasis;
  /** Basis of adjSeries when total-return adjusted closes are available */
  adjustedBasis: PriceBasis | null;
  /** Legacy tuple format: [date, close, low, high] for backward compatibility */
  bars: Array<[string, number, number, number]>;
  /** Full OHLCV bars: [date, open, high, low, close, volume] */
  ohlcv: Array<[string, number | null, number, number, number, number | null]>;
  /** Optional split-and-dividend adjusted close series: [date, adjClose] */
  adjSeries: Array<[string, number]>;
  /** Legacy split date strings for backward compatibility */
  splits: string[];
  /** Detailed split events */
  splitEvents: SplitEvent[];
  provenance: {
    price: FieldProvenance;
    history: FieldProvenance;
  };
  warnings: string[];
}

export interface FetchOptions {
  range?: '2y' | '5y';
  fetchImpl?: typeof fetch;
  nowMs?: number;
  bypassCache?: boolean;
}

const SYMBOL_RE = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;
const ALLOWED_HOSTS = new Set<string>([
  'query1.finance.yahoo.com',
  'stooq.com'
]);

const DEFAULT_TIMEOUT_MS = 7500;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;

interface CacheEntry {
  expiresAt: number;
  value: QuoteSeriesResult;
}

const responseCache = new Map<string, CacheEntry>();

export function normalizeSymbol(raw: string): string {
  const s = String(raw || '').trim().toUpperCase();
  if (!SYMBOL_RE.test(s)) {
    throw new Error('Invalid symbol format');
  }
  return s;
}

export function assertAllowedUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS upstream requests are permitted');
  }
  if (!ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error('Blocked upstream host');
  }
  return parsed;
}

export function clearProviderCache(): void {
  responseCache.clear();
}

function getCached(cacheKey: string, nowMs: number): QuoteSeriesResult | null {
  const entry = responseCache.get(cacheKey);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    responseCache.delete(cacheKey);
    return null;
  }
  return entry.value;
}

function setCached(cacheKey: string, value: QuoteSeriesResult, nowMs: number): void {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(cacheKey, { expiresAt: nowMs + CACHE_TTL_MS, value });
}

function formatDateInTimeZone(epochSeconds: number, timeZone: string): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    const out = fmt.format(new Date(epochSeconds * 1000));
    if (/^\d{4}-\d{2}-\d{2}$/.test(out)) return out;
  } catch {
    // Fallback to UTC ISO slice below
  }
  return new Date(epochSeconds * 1000).toISOString().slice(0, 10);
}

async function fetchWithRetry(
  url: string,
  fetchImpl: typeof fetch,
  retries = 1
): Promise<Response> {
  assertAllowedUrl(url);
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const res = await fetchImpl(url, {
        signal: controller.signal,
        redirect: 'error',
        headers: {
          'User-Agent': 'VidenStrategy-CapitalResearch/1.0 (+https://www.videnstrategy.com)',
          Accept: 'application/json,text/csv,*/*'
        }
      });
      clearTimeout(timer);
      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }
  throw lastErr || new Error('Upstream request failed');
}

export function parseYahooChartPayload(
  symbol: string,
  payload: any,
  nowMs: number
): QuoteSeriesResult {
  const result = payload && payload.chart && Array.isArray(payload.chart.result)
    ? payload.chart.result[0]
    : null;
  if (!result || !result.meta || !Array.isArray(result.timestamp) || !result.timestamp.length) {
    throw new Error('Malformed Yahoo chart response');
  }
  const meta = result.meta;
  const metaSymbol = String(meta.symbol || '').toUpperCase();
  if (metaSymbol !== symbol) {
    throw new Error('Upstream symbol mismatch');
  }
  const currency = typeof meta.currency === 'string' && meta.currency.trim()
    ? meta.currency.trim().toUpperCase()
    : '';
  if (!currency) {
    throw new Error('Missing currency in upstream response');
  }

  const tz = typeof meta.exchangeTimezoneName === 'string' && meta.exchangeTimezoneName
    ? meta.exchangeTimezoneName
    : 'America/New_York';
  const quoteObj = result.indicators && Array.isArray(result.indicators.quote)
    ? result.indicators.quote[0]
    : null;
  if (!quoteObj || !Array.isArray(quoteObj.close)) {
    throw new Error('Missing OHLCV quote series');
  }

  const nowSec = Math.floor(nowMs / 1000);
  const regularPeriod = meta.currentTradingPeriod && meta.currentTradingPeriod.regular;
  const sessionInProgress = Boolean(
    regularPeriod &&
      Number.isFinite(regularPeriod.start) &&
      Number.isFinite(regularPeriod.end) &&
      nowSec >= regularPeriod.start &&
      nowSec < regularPeriod.end
  );
  const inProgressDay = sessionInProgress && regularPeriod
    ? formatDateInTimeZone(regularPeriod.start, tz)
    : null;

  const warnings: string[] = [];
  if (sessionInProgress) {
    warnings.push('Trading session in progress; partial intraday bar excluded from completed closes.');
  }

  const adjObj = result.indicators && Array.isArray(result.indicators.adjclose)
    ? result.indicators.adjclose[0]
    : null;
  const rawAdjArr: Array<number | null> | null = adjObj && Array.isArray(adjObj.adjclose) ? adjObj.adjclose : null;

  const byDate = new Map<string, QuoteBar>();
  const timestamps: number[] = result.timestamp;
  for (let i = 0; i < timestamps.length; i += 1) {
    const t = timestamps[i];
    const close = quoteObj.close[i];
    if (!Number.isFinite(t) || t > nowSec + 60 || !(typeof close === 'number' && Number.isFinite(close) && close > 0)) {
      continue;
    }
    const dayStr = formatDateInTimeZone(t, tz);
    if (inProgressDay && dayStr === inProgressDay) {
      continue;
    }
    const rawOpen = Array.isArray(quoteObj.open) ? quoteObj.open[i] : null;
    const rawHigh = Array.isArray(quoteObj.high) ? quoteObj.high[i] : null;
    const rawLow = Array.isArray(quoteObj.low) ? quoteObj.low[i] : null;
    const rawVol = Array.isArray(quoteObj.volume) ? quoteObj.volume[i] : null;
    const rawAdj = rawAdjArr ? rawAdjArr[i] : null;

    const high = typeof rawHigh === 'number' && Number.isFinite(rawHigh) && rawHigh > 0
      ? Math.max(rawHigh, close)
      : close;
    const low = typeof rawLow === 'number' && Number.isFinite(rawLow) && rawLow > 0
      ? Math.min(rawLow, close)
      : close;
    const open = typeof rawOpen === 'number' && Number.isFinite(rawOpen) && rawOpen > 0 ? rawOpen : null;
    const volume = typeof rawVol === 'number' && Number.isFinite(rawVol) && rawVol >= 0 ? Math.round(rawVol) : null;
    const adjClose = typeof rawAdj === 'number' && Number.isFinite(rawAdj) && rawAdj > 0 ? rawAdj : null;

    byDate.set(dayStr, { date: dayStr, open, high, low, close, adjClose, volume });
  }

  const sortedBars = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  if (!sortedBars.length) {
    throw new Error('No completed daily closes available');
  }

  const adjSeries: Array<[string, number]> = [];
  for (const b of sortedBars) {
    if (typeof b.adjClose === 'number' && Number.isFinite(b.adjClose) && b.adjClose > 0) {
      adjSeries.push([b.date, b.adjClose]);
    }
  }
  const hasFullAdj = adjSeries.length === sortedBars.length;

  const splitEvents: SplitEvent[] = [];
  const rawSplits = result.events && result.events.splits ? Object.values(result.events.splits) : [];
  for (const s of rawSplits as any[]) {
    if (!s || !Number.isFinite(s.date)) continue;
    const dateStr = formatDateInTimeZone(s.date, tz);
    const num = Number(s.numerator);
    const den = Number(s.denominator);
    if (Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0) {
      splitEvents.push({ date: dateStr, numerator: num, denominator: den, ratio: Number((num / den).toFixed(6)) });
    }
  }
  splitEvents.sort((a, b) => a.date.localeCompare(b.date));

  const retrievedAt = new Date(nowMs).toISOString();
  const lastCompleteCloseDate = sortedBars[sortedBars.length - 1].date;

  return {
    symbol,
    currency,
    exchangeTimezone: tz,
    provider: 'Yahoo Finance Chart v8',
    providerTier: 'unofficial-primary',
    providerNotice: 'Unofficial free public chart feed; subject to throttling or change. Verify against official exchange records.',
    retrievedAt,
    lastCompleteCloseDate,
    isPartialSession: sessionInProgress,
    priceBasis: 'split-adjusted-close',
    adjustedBasis: hasFullAdj ? 'total-return-adjusted' : null,
    bars: sortedBars.map((b) => [b.date, b.close, b.low, b.high]),
    ohlcv: sortedBars.map((b) => [b.date, b.open, b.high, b.low, b.close, b.volume]),
    adjSeries: hasFullAdj ? adjSeries : [],
    splits: splitEvents.map((s) => s.date),
    splitEvents,
    provenance: {
      price: {
        source: 'Yahoo Finance Chart v8',
        origin: 'reported',
        marketDate: lastCompleteCloseDate,
        retrievedAt
      },
      history: {
        source: 'Yahoo Finance Chart v8',
        origin: 'reported',
        marketDate: lastCompleteCloseDate,
        retrievedAt,
        note: `${sortedBars.length} completed daily bars (${hasFullAdj ? 'split + adjclose' : 'split-adjusted close only'})`
      }
    },
    warnings
  };
}

function toStooqSymbol(symbol: string): { stooqSymbol: string; currency: string; tz: string } | null {
  if (/^[A-Z0-9-]+$/.test(symbol)) {
    return { stooqSymbol: `${symbol.toLowerCase()}.us`, currency: 'USD', tz: 'America/New_York' };
  }
  if (symbol.endsWith('.DE')) {
    return { stooqSymbol: symbol.toLowerCase(), currency: 'EUR', tz: 'Europe/Berlin' };
  }
  if (symbol.endsWith('.PA')) {
    return { stooqSymbol: `${symbol.slice(0, -3).toLowerCase()}.fr`, currency: 'EUR', tz: 'Europe/Paris' };
  }
  if (symbol.endsWith('.L')) {
    return { stooqSymbol: `${symbol.slice(0, -2).toLowerCase()}.uk`, currency: 'GBP', tz: 'Europe/London' };
  }
  if (symbol.endsWith('.TO')) {
    return { stooqSymbol: `${symbol.slice(0, -3).toLowerCase()}.ca`, currency: 'CAD', tz: 'America/Toronto' };
  }
  if (symbol.endsWith('.T')) {
    return { stooqSymbol: `${symbol.slice(0, -2).toLowerCase()}.jp`, currency: 'JPY', tz: 'Asia/Tokyo' };
  }
  return null;
}

export function parseStooqCsvPayload(
  symbol: string,
  csvText: string,
  currency: string,
  tz: string,
  nowMs: number,
  range: '2y' | '5y' = '2y'
): QuoteSeriesResult {
  const lines = String(csvText || '').trim().split(/\r?\n/);
  if (lines.length < 2 || !/^date,open,high,low,close/i.test(lines[0])) {
    throw new Error('Malformed Stooq CSV response');
  }

  const todayLocal = formatDateInTimeZone(Math.floor(nowMs / 1000), tz);
  const cutoffYears = range === '5y' ? 5 : 2;
  const cutoffDate = new Date(nowMs);
  cutoffDate.setUTCFullYear(cutoffDate.getUTCFullYear() - cutoffYears);
  const cutoffIso = cutoffDate.toISOString().slice(0, 10);

  // Determine whether US/local market is potentially still in session today
  // Conservative rule: if local hour < 17 on a weekday, exclude today's bar from Stooq since Stooq has no trading-period metadata.
  let excludeToday = false;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      hour12: false
    }).formatToParts(new Date(nowMs));
    const wd = parts.find((p) => p.type === 'weekday')?.value || '';
    const hr = Number(parts.find((p) => p.type === 'hour')?.value || '24');
    if (!['Sat', 'Sun'].includes(wd) && hr < 17) {
      excludeToday = true;
    }
  } catch {
    excludeToday = false;
  }

  const bars: QuoteBar[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(',');
    if (cols.length < 5) continue;
    const dateStr = cols[0].trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
    if (dateStr < cutoffIso || dateStr > todayLocal) continue;
    if (excludeToday && dateStr === todayLocal) continue;
    const open = Number(cols[1]);
    const high = Number(cols[2]);
    const low = Number(cols[3]);
    const close = Number(cols[4]);
    const volume = cols[5] !== undefined ? Number(cols[5]) : null;
    if (!(Number.isFinite(close) && close > 0)) continue;
    bars.push({
      date: dateStr,
      open: Number.isFinite(open) && open > 0 ? open : null,
      high: Number.isFinite(high) && high > 0 ? Math.max(high, close) : close,
      low: Number.isFinite(low) && low > 0 ? Math.min(low, close) : close,
      close,
      volume: volume !== null && Number.isFinite(volume) && volume >= 0 ? Math.round(volume) : null
    });
  }

  bars.sort((a, b) => a.date.localeCompare(b.date));
  if (!bars.length) {
    throw new Error('No completed Stooq bars available');
  }

  const retrievedAt = new Date(nowMs).toISOString();
  const lastCompleteCloseDate = bars[bars.length - 1].date;
  const warnings = [
    'Served via Stooq public CSV fallback; split metadata is not included by Stooq.'
  ];
  if (excludeToday) {
    warnings.push('Conservative intraday guard active; current session date excluded until post-close.');
  }

  return {
    symbol,
    currency,
    exchangeTimezone: tz,
    provider: 'Stooq Daily CSV',
    providerTier: 'public-fallback',
    providerNotice: 'Public daily CSV fallback. Currency is inferred from exchange suffix; verify corporate actions independently.',
    retrievedAt,
    lastCompleteCloseDate,
    isPartialSession: excludeToday,
    priceBasis: 'split-and-dividend-adjusted',
    adjustedBasis: 'split-and-dividend-adjusted',
    bars: bars.map((b) => [b.date, b.close, b.low, b.high]),
    ohlcv: bars.map((b) => [b.date, b.open, b.high, b.low, b.close, b.volume]),
    adjSeries: bars.map((b) => [b.date, b.close]),
    splits: [],
    splitEvents: [],
    provenance: {
      price: {
        source: 'Stooq Daily CSV',
        origin: 'reported',
        marketDate: lastCompleteCloseDate,
        retrievedAt
      },
      history: {
        source: 'Stooq Daily CSV',
        origin: 'reported',
        marketDate: lastCompleteCloseDate,
        retrievedAt,
        note: `${bars.length} completed daily bars`
      }
    },
    warnings
  };
}

export async function fetchQuoteSeries(
  rawSymbol: string,
  options: FetchOptions = {}
): Promise<QuoteSeriesResult> {
  const symbol = normalizeSymbol(rawSymbol);
  const range: '2y' | '5y' = options.range === '5y' ? '5y' : '2y';
  const fetchImpl = options.fetchImpl || fetch;
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  const cacheKey = `${symbol}:${range}`;

  if (!options.bypassCache) {
    const hit = getCached(cacheKey, nowMs);
    if (hit) return hit;
  }

  const errors: string[] = [];

  // 1. Primary: Yahoo Finance Chart v8
  try {
    const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      symbol
    )}?range=${range}&interval=1d&events=splits`;
    const res = await fetchWithRetry(yahooUrl, fetchImpl, 1);
    if (res.ok) {
      const json = await res.json();
      const parsed = parseYahooChartPayload(symbol, json, nowMs);
      setCached(cacheKey, parsed, nowMs);
      return parsed;
    }
    errors.push(`Yahoo HTTP ${res.status}`);
  } catch (err: any) {
    errors.push(`Yahoo: ${err && err.message ? err.message : 'failed'}`);
  }

  // 2. Fallback: Stooq Public Daily CSV
  const stooqSpec = toStooqSymbol(symbol);
  if (stooqSpec) {
    try {
      const stooqUrl = `https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSpec.stooqSymbol)}&i=d`;
      const res = await fetchWithRetry(stooqUrl, fetchImpl, 1);
      if (res.ok) {
        const csv = await res.text();
        const parsed = parseStooqCsvPayload(
          symbol,
          csv,
          stooqSpec.currency,
          stooqSpec.tz,
          nowMs,
          range
        );
        parsed.warnings.unshift(`Primary provider unavailable (${errors.join('; ')}).`);
        setCached(cacheKey, parsed, nowMs);
        return parsed;
      }
      errors.push(`Stooq HTTP ${res.status}`);
    } catch (err: any) {
      errors.push(`Stooq: ${err && err.message ? err.message : 'failed'}`);
    }
  }

  const err: any = new Error(`All public quote providers failed (${errors.join('; ')})`);
  err.statusCode = errors.some((e) => e.includes('429')) ? 429 : 502;
  throw err;
}

/**
 * Bounded-concurrency batch helper with per-symbol isolation.
 */
export async function fetchQuoteBatch(
  symbols: string[],
  options: FetchOptions & { maxConcurrency?: number } = {}
): Promise<Array<{ symbol: string; ok: boolean; data?: QuoteSeriesResult; error?: string }>> {
  const maxConcurrency = Math.max(1, Math.min(options.maxConcurrency || 4, 6));
  const uniqueSymbols = Array.from(new Set(symbols.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean)));
  const results: Array<{ symbol: string; ok: boolean; data?: QuoteSeriesResult; error?: string }> = new Array(
    uniqueSymbols.length
  );
  let cursor = 0;

  async function worker() {
    while (cursor < uniqueSymbols.length) {
      const idx = cursor;
      cursor += 1;
      const sym = uniqueSymbols[idx];
      try {
        const data = await fetchQuoteSeries(sym, options);
        results[idx] = { symbol: sym, ok: true, data };
      } catch (err: any) {
        results[idx] = {
          symbol: sym,
          ok: false,
          error: err && err.message ? err.message : 'Refresh failed'
        };
      }
    }
  }

  const workers: Promise<void>[] = [];
  for (let i = 0; i < Math.min(maxConcurrency, uniqueSymbols.length); i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}
