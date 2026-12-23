#!/usr/bin/env node
/**
 * Viden Capital — Local Closed-Browser Daily Refresh Job
 *
 * Runs on a trusted local machine outside Git so daily closes update even when
 * the browser is closed. Writes idempotent daily snapshots + atomic `latest.json`
 * that can be imported directly into `/capital` or synced via the File System
 * Access API ("Open Local Sync File").
 *
 * Usage:
 *   node scripts/capital/daily-refresh.mjs --in ~/viden-private/watchlist.json --out-dir ~/viden-private/daily [--dry-run] [--max-concurrency 3]
 *   node scripts/capital/daily-refresh.mjs --print-schedule --in ~/viden-private/watchlist.json --out-dir ~/viden-private/daily
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import os from 'node:os';

const SYMBOL_RE = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;
const ALLOWED_HOSTS = new Set(['query1.finance.yahoo.com', 'stooq.com']);
const TIMEOUT_MS = 8000;

function parseArgs(argv) {
  const args = {
    dryRun: false,
    printSchedule: false,
    maxConcurrency: 3,
    range: '2y'
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--in') args.inPath = argv[++i];
    else if (a === '--out-dir') args.outDir = argv[++i];
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--print-schedule') args.printSchedule = true;
    else if (a === '--max-concurrency') args.maxConcurrency = Math.max(1, Math.min(6, Number(argv[++i]) || 3));
    else if (a === '--range') args.range = argv[++i] === '5y' ? '5y' : '2y';
  }
  return args;
}

function nyDateNow(nowMs = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(nowMs));
}

function formatDateInTz(epochSec, tz) {
  try {
    const s = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date(epochSec * 1000));
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  } catch {}
  return new Date(epochSec * 1000).toISOString().slice(0, 10);
}

async function safeFetch(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error('Disallowed upstream host');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        'User-Agent': 'VidenStrategy-CapitalLocalRefresh/1.0',
        Accept: 'application/json,text/csv,*/*'
      }
    });
  } finally {
    clearTimeout(timer);
  }
}

function computeSma(values, period) {
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i += 1) sum += values[i];
  return Number((sum / period).toFixed(4));
}

function computeWilderRsi(closes, period = 14) {
  if (closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gain += diff;
    else loss += -diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

export async function fetchSymbolDaily(symbol, range = '2y', nowMs = Date.now()) {
  const clean = String(symbol || '').trim().toUpperCase();
  if (!SYMBOL_RE.test(clean)) throw new Error('Invalid symbol');

  // 1. Yahoo primary
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      clean
    )}?range=${range}&interval=1d&events=splits`;
    const res = await safeFetch(url);
    if (res.ok) {
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      const meta = result?.meta;
      const ts = result?.timestamp || [];
      const q = result?.indicators?.quote?.[0];
      if (meta && String(meta.symbol || '').toUpperCase() === clean && meta.currency && ts.length && q?.close) {
        const tz = meta.exchangeTimezoneName || 'America/New_York';
        const nowSec = Math.floor(nowMs / 1000);
        const reg = meta.currentTradingPeriod?.regular;
        const inProgress = Boolean(reg && nowSec >= reg.start && nowSec < reg.end);
        const inProgressDay = inProgress ? formatDateInTz(reg.start, tz) : null;
        const byDay = new Map();
        for (let i = 0; i < ts.length; i += 1) {
          const t = ts[i];
          const close = q.close[i];
          if (!Number.isFinite(t) || t > nowSec + 60 || !(close > 0)) continue;
          const d = formatDateInTz(t, tz);
          if (inProgressDay && d === inProgressDay) continue;
          const high = q.high?.[i] > 0 ? Math.max(q.high[i], close) : close;
          const low = q.low?.[i] > 0 ? Math.min(q.low[i], close) : close;
          const open = q.open?.[i] > 0 ? q.open[i] : null;
          const vol = Number.isFinite(q.volume?.[i]) ? Math.round(q.volume[i]) : null;
          byDay.set(d, { date: d, open, high, low, close, volume: vol });
        }
        const bars = Array.from(byDay.values()).sort((a, b) => a.date.localeCompare(b.date));
        if (bars.length) {
          const splits = Object.values(result?.events?.splits || {})
            .filter((s) => Number.isFinite(s?.date))
            .map((s) => formatDateInTz(s.date, tz))
            .sort();
          return {
            symbol: clean,
            currency: String(meta.currency).toUpperCase(),
            provider: 'Yahoo Finance Chart v8',
            bars,
            splits,
            isPartialSession: inProgress
          };
        }
      }
    }
  } catch {
    // Fall through to Stooq
  }

  // 2. Stooq fallback
  let stooqSym = null;
  let stooqCcy = 'USD';
  if (/^[A-Z0-9-]+$/.test(clean)) {
    stooqSym = `${clean.toLowerCase()}.us`;
    stooqCcy = 'USD';
  } else if (clean.endsWith('.DE')) {
    stooqSym = clean.toLowerCase();
    stooqCcy = 'EUR';
  } else if (clean.endsWith('.PA')) {
    stooqSym = `${clean.slice(0, -3).toLowerCase()}.fr`;
    stooqCcy = 'EUR';
  } else if (clean.endsWith('.L')) {
    stooqSym = `${clean.slice(0, -2).toLowerCase()}.uk`;
    stooqCcy = 'GBP';
  } else if (clean.endsWith('.TO')) {
    stooqSym = `${clean.slice(0, -3).toLowerCase()}.ca`;
    stooqCcy = 'CAD';
  } else if (clean.endsWith('.T')) {
    stooqSym = `${clean.slice(0, -2).toLowerCase()}.jp`;
    stooqCcy = 'JPY';
  }
  if (!stooqSym) throw new Error('Yahoo unavailable and Stooq suffix unsupported');

  const res = await safeFetch(`https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSym)}&i=d`);
  if (!res.ok) throw new Error(`Stooq HTTP ${res.status}`);
  const lines = (await res.text()).trim().split(/\r?\n/);
  if (lines.length < 2 || !/^date,open,high,low,close/i.test(lines[0])) {
    throw new Error('Malformed Stooq CSV');
  }
  const cutoff = new Date(nowMs);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - (range === '5y' ? 5 : 2));
  const cutoffIso = cutoff.toISOString().slice(0, 10);
  const bars = [];
  for (let i = 1; i < lines.length; i += 1) {
    const c = lines[i].split(',');
    if (c.length < 5 || c[0] < cutoffIso) continue;
    const close = Number(c[4]);
    if (!(close > 0)) continue;
    bars.push({
      date: c[0],
      open: Number(c[1]) > 0 ? Number(c[1]) : null,
      high: Number(c[2]) > 0 ? Math.max(Number(c[2]), close) : close,
      low: Number(c[3]) > 0 ? Math.min(Number(c[3]), close) : close,
      close,
      volume: Number.isFinite(Number(c[5])) ? Math.round(Number(c[5])) : null
    });
  }
  bars.sort((a, b) => a.date.localeCompare(b.date));
  if (!bars.length) throw new Error('No Stooq bars');
  return {
    symbol: clean,
    currency: stooqCcy,
    provider: 'Stooq Daily CSV',
    bars,
    splits: [],
    isPartialSession: false
  };
}

function mergeQuoteIntoRecord(existingRecord, quote, retrievedAt) {
  const next = { ...existingRecord };
  const last = quote.bars[quote.bars.length - 1];
  const prev = quote.bars.length >= 2 ? quote.bars[quote.bars.length - 2] : null;

  // Guard currency mismatch
  if (existingRecord.currency && existingRecord.currency !== quote.currency) {
    return {
      record: existingRecord,
      warning: `Currency mismatch (expected ${existingRecord.currency}, got ${quote.currency}); preserved previous snapshot.`
    };
  }

  // Guard unreviewed split after last price date
  const prevDate = existingRecord.date || '';
  const newSplits = quote.splits.filter((sd) => prevDate && sd > prevDate);
  if (newSplits.length) {
    return {
      record: {
        ...existingRecord,
        splitWarning: `Split detected on ${newSplits.join(', ')}; review ATH and historical EPS before accepting.`
      },
      warning: `Split detected on ${newSplits.join(', ')}; preserved previous snapshot for manual review.`
    };
  }

  // Only advance forward on newer or equal market date
  if (prevDate && last.date < prevDate) {
    return {
      record: existingRecord,
      warning: `Provider close (${last.date}) is older than local snapshot (${prevDate}); preserved previous snapshot.`
    };
  }

  const closes = quote.bars.map((b) => b.close);
  const yearBars = quote.bars.slice(-252);
  const low52 = Math.min(...yearBars.map((b) => b.low));
  const high52 = Math.max(...yearBars.map((b) => b.high));

  next.symbol = quote.symbol;
  next.currency = quote.currency;
  next.previousClose = prev ? prev.close : existingRecord.price ?? null;
  next.previousDate = prev ? prev.date : existingRecord.date ?? null;
  next.price = Number(last.close.toFixed(4));
  next.date = last.date;
  next.priceSource = quote.provider;
  next.retrievedAt = retrievedAt;
  next.low52 = Number(low52.toFixed(4));
  next.high52 = Number(high52.toFixed(4));
  next.ma20 = computeSma(closes, 20);
  next.ma50 = computeSma(closes, 50);
  next.ma100 = computeSma(closes, 100);
  next.ma200 = computeSma(closes, 200);
  next.rsi = computeWilderRsi(closes, 14);
  next.series = closes.slice(-252);
  next.ohlcv = quote.bars.slice(-252).map((b) => [b.date, b.open, b.high, b.low, b.close, b.volume]);
  if (next.ath && (next.price > next.ath || next.high52 > next.ath)) {
    next.athInvalidatedReason = 'Observed price exceeded imported ATH; re-verify lifetime intraday high.';
    delete next.ath;
  }
  next.provenance = {
    ...(existingRecord.provenance || {}),
    price: {
      source: quote.provider,
      origin: 'reported',
      marketDate: last.date,
      retrievedAt
    }
  };
  return { record: next, warning: null };
}

function writeAtomicJson(targetPath, obj) {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmpPath, targetPath);
}

function printScheduleInstructions(inPath, outDir) {
  const platform = os.platform();
  const scriptPath = resolve('scripts/capital/daily-refresh.mjs');
  const nodeBin = process.execPath;
  const cmd = `${nodeBin} "${scriptPath}" --in "${inPath}" --out-dir "${outDir}"`;

  console.log(`Detected OS: ${platform}\n`);
  console.log('=== Manual Run ===');
  console.log(`${cmd}\n`);
  console.log('=== Dry Run (no files written) ===');
  console.log(`${cmd} --dry-run\n`);

  console.log('=== Linux / macOS crontab (weekdays 4:35 PM America/New_York) ===');
  console.log(`CRON_TZ=America/New_York`);
  console.log(`35 16 * * 1-5 ${cmd} >> "${join(outDir, 'refresh.log')}" 2>&1\n`);

  console.log('=== macOS LaunchAgent (~Library/LaunchAgents/com.videnstrategy.capital-refresh.plist) ===');
  console.log(`Set StartCalendarInterval Weekday 1..5 Hour 16 Minute 35 with ProgramArguments:`);
  console.log(`  [${nodeBin}, ${scriptPath}, --in, ${inPath}, --out-dir, ${outDir}]\n`);

  console.log('=== Windows Task Scheduler ===');
  console.log(`schtasks /Create /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST 16:35 /TN "VidenCapitalDailyRefresh" /TR "${cmd}"\n`);

  console.log('=== Browser Handoff ===');
  console.log(`Open /capital and click "Import data" (or "Sync local file" in Chrome/Edge) and select:`);
  console.log(`  ${join(outDir, 'latest.json')}`);
}

export async function runDailyRefresh({ inPath, outDir, dryRun = false, maxConcurrency = 3, range = '2y', fetchFn = fetchSymbolDaily }) {
  const absIn = resolve(inPath);
  const absOutDir = resolve(outDir);
  if (!existsSync(absIn)) {
    throw new Error(`Input file not found: ${absIn}`);
  }
  const sourceJson = JSON.parse(readFileSync(absIn, 'utf8'));
  const rawRecords = Array.isArray(sourceJson) ? sourceJson : sourceJson.records || [];
  const lists = Array.isArray(sourceJson.lists)
    ? sourceJson.lists
    : [{ name: 'Watchlist', symbols: rawRecords.map((r) => r.symbol).filter(Boolean) }];

  const bySymbol = new Map();
  for (const r of rawRecords) {
    if (r && r.symbol) bySymbol.set(String(r.symbol).toUpperCase(), r);
  }
  for (const l of lists) {
    for (const s of l.symbols || []) {
      const clean = String(s || '').toUpperCase();
      if (clean && !bySymbol.has(clean)) bySymbol.set(clean, { symbol: clean });
    }
  }

  const symbols = Array.from(bySymbol.keys());
  const retrievedAt = new Date().toISOString();
  const runDateNy = nyDateNow();

  const updatedBySymbol = new Map(bySymbol);
  const summary = {
    runDateNy,
    retrievedAt,
    dryRun,
    totalSymbols: symbols.length,
    updatedCount: 0,
    preservedOnFailureCount: 0,
    warningCount: 0,
    failures: [],
    warnings: []
  };

  let cursor = 0;
  async function worker() {
    while (cursor < symbols.length) {
      const idx = cursor;
      cursor += 1;
      const sym = symbols[idx];
      const prev = bySymbol.get(sym) || { symbol: sym };
      try {
        const quote = await fetchFn(sym, range);
        const { record, warning } = mergeQuoteIntoRecord(prev, quote, retrievedAt);
        updatedBySymbol.set(sym, record);
        if (warning) {
          summary.warningCount += 1;
          summary.warnings.push({ index: idx, reason: warning });
        } else {
          summary.updatedCount += 1;
        }
      } catch (err) {
        summary.preservedOnFailureCount += 1;
        summary.failures.push({
          index: idx,
          reason: err && err.message ? err.message : 'Fetch error'
        });
      }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(maxConcurrency, symbols.length); i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);

  const outputPayload = {
    ...(Array.isArray(sourceJson) ? {} : sourceJson),
    schemaVersion: 2,
    exportedAt: retrievedAt,
    lastRefreshRunDate: runDateNy,
    lists,
    records: symbols.map((s) => updatedBySymbol.get(s)),
    refreshSummary: summary
  };

  if (!dryRun) {
    const snapPath = join(absOutDir, 'snapshots', `${runDateNy}.json`);
    const latestPath = join(absOutDir, 'latest.json');
    const summaryPath = join(absOutDir, 'last-run-summary.json');
    writeAtomicJson(snapPath, outputPayload);
    writeAtomicJson(latestPath, outputPayload);
    writeAtomicJson(summaryPath, summary);
  }

  return { summary, outputPayload };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  if (args.printSchedule) {
    printScheduleInstructions(
      args.inPath || join(os.homedir(), 'viden-private', 'viden-research-import.json'),
      args.outDir || join(os.homedir(), 'viden-private', 'daily')
    );
    process.exit(0);
  }
  if (!args.inPath || !args.outDir) {
    console.error(
      'Usage: node scripts/capital/daily-refresh.mjs --in <private-watchlist.json> --out-dir <daily-dir> [--dry-run] [--print-schedule]'
    );
    process.exit(1);
  }
  runDailyRefresh(args)
    .then(({ summary }) => {
      // Output strictly aggregate counts & generic reasons (never print private tickers)
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error('Daily refresh failed:', err && err.message ? err.message : err);
      process.exit(1);
    });
}
