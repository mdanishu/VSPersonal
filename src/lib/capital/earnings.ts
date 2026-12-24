// Public earnings calendar adapter for Viden Capital.
// Uses Nasdaq's free public earnings calendar JSON endpoint (zero API keys),
// strictly allowlisted to api.nasdaq.com with timeouts and bounded concurrency.

export type EarningsTimeOfDay = 'BMO' | 'AMC' | 'TBD';

export interface EarningsCalendarEvent {
  symbol: string;
  name: string;
  earningsDate: string; // ISO YYYY-MM-DD
  timeOfDay: EarningsTimeOfDay;
  fiscalQuarter: string | null;
  epsForecast: string | null;
  lastYearEps: string | null;
  lastYearReportDate: string | null;
  numEstimates: number | null;
  source: string;
  retrievedAt: string;
}

export interface EarningsCalendarResult {
  generatedAt: string;
  windowStart: string;
  windowEnd: string;
  daysScanned: number;
  matchedCount: number;
  source: string;
  events: EarningsCalendarEvent[];
  bySymbol: Record<string, EarningsCalendarEvent>;
  warnings: string[];
}

const ALLOWED_HOST = 'api.nasdaq.com';
const DEFAULT_TIMEOUT_MS = 2800;
const CONCURRENCY = 6;

export function normalizeTimeOfDay(raw: unknown): EarningsTimeOfDay {
  const s = String(raw || '').toLowerCase();
  if (s.includes('pre-market') || s === 'bmo') return 'BMO';
  if (s.includes('after-hours') || s.includes('after-market') || s === 'amc') return 'AMC';
  return 'TBD';
}

export function cleanOptionalText(raw: unknown): string | null {
  const s = String(raw ?? '').trim();
  if (!s || s === 'N/A' || s === '--' || s === 'null') return null;
  return s;
}

export function listWeekdayDates(startIso: string, calendarDays: number): string[] {
  const dates: string[] = [];
  const start = new Date(`${startIso}T12:00:00Z`);
  if (!Number.isFinite(start.getTime())) return dates;
  const clamped = Math.max(1, Math.min(60, Math.round(calendarDays)));
  for (let i = 0; i < clamped; i += 1) {
    const d = new Date(start.getTime() + i * 86400 * 1000);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue; // skip weekends
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

export function parseNasdaqCalendarRows(
  rows: unknown,
  dateIso: string,
  allowedSymbols: Set<string>,
  retrievedAt: string
): EarningsCalendarEvent[] {
  if (!Array.isArray(rows)) return [];
  const out: EarningsCalendarEvent[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const sym = String(row.symbol || '')
      .trim()
      .toUpperCase();
    if (!sym || !allowedSymbols.has(sym)) continue;
    const estNum = Number(row.noOfEsts);
    out.push({
      symbol: sym,
      name: String(row.name || sym).trim(),
      earningsDate: dateIso,
      timeOfDay: normalizeTimeOfDay(row.time),
      fiscalQuarter: cleanOptionalText(row.fiscalQuarterEnding),
      epsForecast: cleanOptionalText(row.epsForecast),
      lastYearEps: cleanOptionalText(row.lastYearEPS),
      lastYearReportDate: cleanOptionalText(row.lastYearRptDt),
      numEstimates: Number.isFinite(estNum) && estNum > 0 ? estNum : null,
      source: 'Nasdaq Earnings Calendar',
      retrievedAt
    });
  }
  return out;
}

async function fetchNasdaqDay(
  dateIso: string,
  fetchImpl: typeof fetch
): Promise<unknown[]> {
  const url = `https://${ALLOWED_HOST}/api/calendar/earnings?date=${encodeURIComponent(dateIso)}`;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== ALLOWED_HOST) {
    throw new Error('Blocked upstream host');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; VidenCapitalResearch/1.0)',
        Accept: 'application/json'
      }
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: { rows?: unknown[] } };
    return Array.isArray(json?.data?.rows) ? json.data!.rows! : [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchUpcomingEarnings(
  symbols: string[],
  options?: {
    days?: number;
    startDate?: string;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  }
): Promise<EarningsCalendarResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const retrievedAt = new Date(nowMs).toISOString();
  const startDate =
    options?.startDate && /^\d{4}-\d{2}-\d{2}$/.test(options.startDate)
      ? options.startDate
      : new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/New_York',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(new Date(nowMs));

  const days = Math.max(7, Math.min(60, options?.days ?? 45));
  const weekdays = listWeekdayDates(startDate, days);
  const fetchImpl = options?.fetchImpl ?? fetch;
  const allowed = new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean));
  const warnings: string[] = [];
  const bySymbol: Record<string, EarningsCalendarEvent> = {};

  let nextIdx = 0;
  let failedDays = 0;
  let succeededDays = 0;
  let abortedUpstream = false;

  // Fast reachability probe on the first weekday (avoids 30s 504 if upstream tarpits serverless IPs)
  if (weekdays.length > 0 && !options?.fetchImpl) {
    try {
      const firstDt = weekdays[0];
      nextIdx = 1;
      const rows = await fetchNasdaqDay(firstDt, fetchImpl);
      succeededDays += 1;
      for (const ev of parseNasdaqCalendarRows(rows, firstDt, allowed, retrievedAt)) {
        bySymbol[ev.symbol] = ev;
      }
    } catch {
      failedDays += 1;
      abortedUpstream = true;
    }
  }

  async function worker() {
    while (!abortedUpstream && nextIdx < weekdays.length) {
      const idx = nextIdx++;
      const dt = weekdays[idx];
      try {
        const rows = await fetchNasdaqDay(dt, fetchImpl);
        succeededDays += 1;
        const matched = parseNasdaqCalendarRows(rows, dt, allowed, retrievedAt);
        for (const ev of matched) {
          const existing = bySymbol[ev.symbol];
          if (!existing || ev.earningsDate < existing.earningsDate) {
            bySymbol[ev.symbol] = ev;
          }
        }
      } catch {
        failedDays += 1;
        if (succeededDays === 0 && failedDays >= 2) {
          abortedUpstream = true;
        }
      }
    }
  }

  if (!abortedUpstream) {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(0, weekdays.length - nextIdx)) }, () => worker()));
  }

  if (abortedUpstream) {
    warnings.push('Live Nasdaq endpoint timed out from this server region; using synced fallback snapshot if available.');
  } else if (failedDays > 0) {
    warnings.push(`${failedDays} of ${weekdays.length} calendar days could not be fetched from Nasdaq.`);
  }

  const events = Object.values(bySymbol).sort((a, b) =>
    a.earningsDate !== b.earningsDate ? a.earningsDate.localeCompare(b.earningsDate) : a.symbol.localeCompare(b.symbol)
  );

  return {
    generatedAt: retrievedAt,
    windowStart: weekdays[0] || startDate,
    windowEnd: weekdays[weekdays.length - 1] || startDate,
    daysScanned: weekdays.length,
    matchedCount: events.length,
    source: 'Nasdaq Earnings Calendar',
    events,
    bySymbol,
    warnings
  };
}
