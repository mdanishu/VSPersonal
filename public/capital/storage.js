/* global module, indexedDB */
/**
 * Viden Capital — Local Storage, v1->v2 Migration, IndexedDB History,
 * Merge Preview, Synthetic Public Demo & Private Offline HTML Export.
 *
 * Privacy guarantee:
 * - All watchlists, notes, targets, and imports remain strictly on-device.
 * - Preview and production origins maintain separate browser storage.
 * - Zero remote storage, zero telemetry, zero real/private tickers in demo fixtures.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.VidenStorage = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root) {
  'use strict';

  const V1_KEY = 'viden.capital.v1';
  const V2_KEY = 'viden.capital.v2';
  const BACKUP_PREFIX = 'viden.capital.v1.backup.';
  const IDB_NAME = 'viden-capital-db';
  const IDB_VERSION = 1;
  const IDB_STORE = 'history';
  const SYMBOL_RE = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;

  const DEFAULT_SETTINGS = {
    darkMode: false,
    offlineMode: false,
    autoRefreshWeekday: false,
    compactMobileCards: true,
    fxRates: { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.72, CHF: 1.13, JPY: 0.0067 },
    scoreWeights: {
      valuation: 25,
      quality: 20,
      growth: 20,
      technicals: 15,
      historicalDiscount: 10,
      conviction: 10
    }
  };

  function defaultState() {
    return {
      schemaVersion: 2,
      lists: [{ id: 'list-default', name: 'My Watchlist', symbols: [] }],
      activeListIndex: 0,
      data: {},
      alerts: [],
      savedViews: [],
      customColumns: {},
      settings: structuredCloneSafe(DEFAULT_SETTINGS),
      lastSnapshotMeta: null
    };
  }

  function structuredCloneSafe(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function normalizeSymbol(raw) {
    const s = String(raw || '').trim().toUpperCase();
    const aliasMatch = s.match(/\(([^)]+)\)/);
    const candidate = aliasMatch ? aliasMatch[1].trim().toUpperCase() : s;
    if (!SYMBOL_RE.test(candidate)) {
      throw new Error('Invalid ticker symbol: ' + s);
    }
    return {
      symbol: candidate,
      historicalAlias: aliasMatch ? s.slice(0, s.indexOf('(')).trim().toUpperCase() || null : null
    };
  }

  function isIsoDate(d) {
    return (
      typeof d === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(d) &&
      Number.isFinite(Date.parse(d)) &&
      new Date(d).toISOString().slice(0, 10) === d
    );
  }

  // -------------------------------------------------------------------------
  // 1. Safe v1 -> v2 Migration (with pre-migration backup, preserves unknown fields!)
  // -------------------------------------------------------------------------

  function loadAndMigrateState(storage) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) {
      return { state: defaultState(), migratedFromV1: false, backupKey: null, storageUnavailable: true };
    }

    try {
      const rawV2 = store.getItem(V2_KEY);
      if (rawV2) {
        const parsed = JSON.parse(rawV2);
        return {
          state: normalizeV2State(parsed),
          migratedFromV1: false,
          backupKey: null,
          storageUnavailable: false
        };
      }

      const rawV1 = store.getItem(V1_KEY);
      if (rawV1) {
        // Backup v1 payload BEFORE migration!
        const backupKey = BACKUP_PREFIX + new Date().toISOString().slice(0, 10);
        try {
          if (!store.getItem(backupKey)) {
            store.setItem(backupKey, rawV1);
          }
        } catch {
          // Ignore quota failure on backup copy; never discard v1 key
        }
        const v1 = JSON.parse(rawV1);
        const migrated = migrateV1Payload(v1);
        try {
          store.setItem(V2_KEY, JSON.stringify(migrated));
        } catch {
          // Keep in memory if quota full
        }
        return {
          state: migrated,
          migratedFromV1: true,
          backupKey,
          storageUnavailable: false
        };
      }
    } catch {
      return { state: defaultState(), migratedFromV1: false, backupKey: null, storageUnavailable: false };
    }

    return { state: defaultState(), migratedFromV1: false, backupKey: null, storageUnavailable: false };
  }

  function migrateV1Payload(v1) {
    const base = defaultState();
    if (!v1 || typeof v1 !== 'object') return base;
    // Preserve any unknown top-level fields from v1
    const unknownTop = {};
    for (const k of Object.keys(v1)) {
      if (!['lists', 'data', 'index', 'auto'].includes(k)) {
        unknownTop[k] = v1[k];
      }
    }
    const lists = Array.isArray(v1.lists) && v1.lists.length
      ? v1.lists.map((l, i) => ({
          ...l,
          id: l.id || 'list-' + i + '-' + Date.now(),
          name: String(l.name || 'Watchlist ' + (i + 1)),
          symbols: Array.isArray(l.symbols) ? Array.from(new Set(l.symbols)) : []
        }))
      : base.lists;

    const data = {};
    if (v1.data && typeof v1.data === 'object') {
      for (const [sym, rec] of Object.entries(v1.data)) {
        if (!rec || typeof rec !== 'object') continue;
        // Preserve ALL existing & unknown fields on every record
        data[sym] = {
          ...rec,
          symbol: sym,
          userEdits: {
            target: rec.target !== undefined ? rec.target : null,
            note: typeof rec.note === 'string' ? rec.note : '',
            tags: Array.isArray(rec.tags) ? rec.tags : [],
            pinned: Boolean(rec.pinned),
            personalConviction: rec.personalConviction !== undefined ? rec.personalConviction : null
          }
        };
      }
    }

    return {
      ...base,
      ...unknownTop,
      schemaVersion: 2,
      lists,
      activeListIndex: Number.isInteger(v1.index) && v1.index >= 0 && v1.index < lists.length ? v1.index : 0,
      data,
      settings: {
        ...base.settings,
        autoRefreshWeekday: Boolean(v1.auto)
      }
    };
  }

  function normalizeV2State(parsed) {
    const base = defaultState();
    if (!parsed || typeof parsed !== 'object') return base;
    const lists = Array.isArray(parsed.lists) && parsed.lists.length
      ? parsed.lists.map((l, i) => ({
          ...l,
          id: l.id || 'list-' + i,
          name: String(l.name || 'Watchlist ' + (i + 1)),
          symbols: Array.isArray(l.symbols) ? Array.from(new Set(l.symbols)) : []
        }))
      : base.lists;
    const activeListIndex =
      Number.isInteger(parsed.activeListIndex) && parsed.activeListIndex >= 0 && parsed.activeListIndex < lists.length
        ? parsed.activeListIndex
        : 0;
    return {
      ...base,
      ...parsed,
      schemaVersion: 2,
      lists,
      activeListIndex,
      data: parsed.data && typeof parsed.data === 'object' ? parsed.data : {},
      alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
      savedViews: Array.isArray(parsed.savedViews) ? parsed.savedViews : [],
      customColumns: parsed.customColumns && typeof parsed.customColumns === 'object' ? parsed.customColumns : {},
      settings: {
        ...base.settings,
        ...(parsed.settings || {}),
        fxRates: { ...base.settings.fxRates, ...((parsed.settings && parsed.settings.fxRates) || {}) },
        scoreWeights: { ...base.settings.scoreWeights, ...((parsed.settings && parsed.settings.scoreWeights) || {}) }
      }
    };
  }

  function saveState(state, storage) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return { ok: false, reason: 'Local storage unavailable' };
    try {
      // Strip bulky OHLCV arrays before persisting to localStorage (OHLCV lives in IndexedDB)
      const compact = structuredCloneSafe(state);
      for (const sym of Object.keys(compact.data || {})) {
        const rec = compact.data[sym];
        if (rec && Array.isArray(rec.ohlcv) && rec.ohlcv.length > 90) {
          rec.ohlcv = rec.ohlcv.slice(-90);
        }
        if (rec && Array.isArray(rec.series) && rec.series.length > 90) {
          rec.series = rec.series.slice(-90);
        }
        if (rec && Array.isArray(rec.adjSeries) && rec.adjSeries.length > 90) {
          rec.adjSeries = rec.adjSeries.slice(-90);
        }
      }
      store.setItem(V2_KEY, JSON.stringify(compact));
      return { ok: true };
    } catch {
      return { ok: false, reason: 'Browser storage full or blocked (private mode). Export JSON to keep changes.' };
    }
  }

  // -------------------------------------------------------------------------
  // 2. IndexedDB History Store (OHLCV + SEC EDGAR Filings)
  // -------------------------------------------------------------------------

  function openHistoryDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'symbol' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    });
  }

  async function saveHistoryEntry(symbol, patch) {
    try {
      const db = await openHistoryDb();
      const existing = await getHistoryEntry(symbol);
      const merged = { ...(existing || {}), ...patch, symbol, updatedAt: new Date().toISOString() };
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(merged);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return true;
    } catch {
      return false;
    }
  }

  async function getHistoryEntry(symbol) {
    try {
      const db = await openHistoryDb();
      const result = await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(symbol);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return result;
    } catch {
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // 3. Quoted CSV Parser (31-column All Data tab + generic ticker CSV)
  // -------------------------------------------------------------------------

  function parseCsvRows(raw) {
    const rows = [];
    let line = [];
    let cell = '';
    let quoted = false;
    const text = String(raw || '').replace(/^\uFEFF/, '');
    for (let i = 0; i <= text.length; i += 1) {
      const c = text[i] !== undefined ? text[i] : '\n';
      if (c === '"') {
        if (quoted && text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = !quoted;
        }
      } else if (!quoted && (c === ',' || c === '\n')) {
        line.push(cell.trim());
        cell = '';
        if (c === '\n') {
          if (line.some(Boolean)) rows.push(line);
          line = [];
        }
      } else if (c !== '\r') {
        cell += c;
      }
    }
    if (quoted) throw new Error('Malformed CSV: unclosed quote.');
    return rows;
  }

  function parseCsvToImportPayload(rawCsv, snapshotDate) {
    if (!isIsoDate(snapshotDate)) {
      throw new Error('Supply a valid ISO close date (YYYY-MM-DD) for CSV import.');
    }
    const rows = parseCsvRows(rawCsv);
    if (rows.length < 2) throw new Error('CSV contains no data rows.');

    const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim());
    const col = (aliases) => {
      for (const a of aliases) {
        const idx = headers.indexOf(a);
        if (idx >= 0) return idx;
      }
      return -1;
    };

    const idxTicker = col(['ticker', 'symbol']);
    if (idxTicker < 0) throw new Error('CSV must contain a Ticker or Symbol column.');

    const num = (v, isPct) => {
      if (v === undefined || v === null) return undefined;
      const s = String(v).trim();
      if (!s || /^(n\/a|na|none|—|-|--)$/i.test(s)) return undefined;
      const hasPct = s.includes('%');
      const cleaned = s.replace(/[$€£¥,%]/g, '').replace(/,/g, '').trim();
      const n = Number(cleaned);
      if (!Number.isFinite(n)) return undefined;
      if (isPct && !hasPct && Math.abs(n) <= 2.5) return Number((n * 100).toFixed(2));
      return n;
    };

    const records = [];
    const warnings = [];
    const seen = new Set();

    for (let i = 1; i < rows.length; i += 1) {
      const r = rows[i];
      const rawTicker = r[idxTicker];
      if (!rawTicker) continue;
      let inst;
      try {
        inst = normalizeSymbol(rawTicker);
      } catch {
        warnings.push('Skipped invalid ticker row #' + (i + 1));
        continue;
      }
      if (seen.has(inst.symbol)) {
        warnings.push('Duplicate symbol ' + inst.symbol + ' skipped on row #' + (i + 1));
        continue;
      }
      seen.add(inst.symbol);

      const get = (aliases) => {
        const idx = col(aliases);
        return idx >= 0 ? r[idx] : '';
      };

      const rec = {
        symbol: inst.symbol,
        ...(inst.historicalAlias ? { historicalAlias: inst.historicalAlias } : {}),
        currency: (get(['currency', 'ccy']) || 'USD').toUpperCase(),
        date: snapshotDate,
        asOf: snapshotDate,
        priceSource: 'All Data CSV',
        source: 'All Data CSV',
        price: num(get(['price'])),
        ath: num(get(['ath'])),
        pe: num(get(['p e ttm', 'pe', 'trailing p e'])),
        pe5: num(get(['5y avg p e', '5y avg pe', 'pe5'])),
        forward: num(get(['forward p e', 'fwd p e', 'forward'])),
        peg: num(get(['peg'])),
        growth: num(get(['revenue yoy %', 'revenue yoy', 'growth']), true),
        epsGrowth: num(get(['eps yoy %', 'eps yoy']), true),
        fcf: num(get(['fcf yield %', 'fcf yield']), true),
        debt: num(get(['debt ebitda', 'debt/ebitda'])),
        rsi: num(get(['rsi 14', 'rsi'])),
        ma50: num(get(['50d ma', 'ma50'])),
        ma200: num(get(['200d ma', 'ma200'])),
        research: {
          date: snapshotDate,
          base: num(get(['price'])),
          rank: num(get(['rank'])),
          name: get(['stock', 'company', 'name']),
          theme: get(['theme', 'sector']),
          currency: (get(['currency', 'ccy']) || 'USD').toUpperCase(),
          rating: num(get(['conviction rating 1 10', 'rating'])),
          signal: get(['signal flag', 'signal']),
          verdict: get(['verdict']),
          assessment: get(['technical assessment', 'assessment']),
          initial: get(['initial buy zone with anchor', 'initial buy zone', 'initial']),
          aggressive: get(['aggressive buy zone with anchor', 'aggressive buy zone', 'aggressive']),
          risk: get(['risk level', 'risk'])
        }
      };
      records.push(rec);
    }

    return {
      schemaVersion: 2,
      marketDate: snapshotDate,
      sourceLabel: 'CSV Import',
      records,
      warnings
    };
  }

  // -------------------------------------------------------------------------
  // 4. Merge Preview & Non-Destructive Record Merge
  // -------------------------------------------------------------------------

  const TECHNICAL_KEYS = ['low52', 'high52', 'price', 'previousClose', 'previousDate', 'rsi', 'ma20', 'ma50', 'ma100', 'ma200', 'macd', 'bollinger', 'relativeVolume', 'returns', 'windowMaxDrawdownPct'];
  const METRIC_KEYS = ['pe', 'pe5', 'forward', 'peg', 'ps', 'ev', 'growth', 'epsGrowth', 'fcf', 'fcfDollar', 'debt', 'ebitda', 'margin', 'netMargin', 'grossMargin', 'roic', 'interestCoverage', 'marketCap', 'marketCapUsd', 'dilutedShares', 'cash', 'totalDebt', 'ttmEps', 'dividendYield', 'dilutionPct', 'sector', 'industry', 'earningsDate'];

  /**
   * Normalizes abbreviated `snapshot.json` format (`{ asOf, stocks: [{ sym, p, ath, pe, ... }] }`)
   * defined in the Field Guide into standard Viden Capital v2 import records.
   */
  function normalizeSnapshotJsonPayload(obj) {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.stocks) || !obj.stocks.length) {
      return null;
    }
    const isoMatch = String(obj.asOf || '').match(/\b(\d{4}-\d{2}-\d{2})\b/);
    const marketDate = isoMatch ? isoMatch[1] : null;
    const records = [];
    const top20List = [];
    const warnings = [];
    const seen = new Set();

    const numVal = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

    for (const s of obj.stocks) {
      if (!s || !s.sym) continue;
      let inst;
      try {
        inst = normalizeSymbol(s.sym);
      } catch {
        warnings.push('Skipped invalid ticker in snapshot.json: ' + String(s.sym));
        continue;
      }
      if (seen.has(inst.symbol)) {
        warnings.push('Duplicate symbol skipped in snapshot.json: ' + inst.symbol);
        continue;
      }
      seen.add(inst.symbol);

      const ccy = String(s.cur || 'USD').toUpperCase();
      const rec = {
        symbol: inst.symbol,
        ...(inst.historicalAlias ? { historicalAlias: inst.historicalAlias } : {}),
        currency: ccy,
        date: marketDate,
        asOf: marketDate,
        priceSource: 'Snapshot JSON',
        source: 'Snapshot JSON',
        price: numVal(s.p),
        ath: numVal(s.ath),
        ...(numVal(s.ath) !== undefined ? { athDate: marketDate } : {}),
        ...(typeof s.hs === 'string' && s.hs ? { historySince: s.hs } : {}),
        pe: numVal(s.pe),
        pe5: numVal(s.pe5),
        forward: numVal(s.fpe),
        peg: numVal(s.peg),
        growth: numVal(s.rg),
        epsGrowth: numVal(s.eg),
        fcf: numVal(s.fcf),
        debt: numVal(s.deb),
        rsi: numVal(s.rsi),
        ma50: numVal(s.m50),
        ma200: numVal(s.m200),
        provenance: {
          price: { kind: 'reported', date: marketDate, source: 'Snapshot JSON' },
          fundamentals: { kind: 'reported', date: marketDate, source: 'Snapshot JSON' },
          estimates: { kind: 'estimated', date: marketDate, source: 'Snapshot JSON' }
        },
        research: {
          date: marketDate,
          base: numVal(s.p),
          rank: numVal(s.rk),
          ...(numVal(s.t20) !== undefined ? { top20: numVal(s.t20) } : {}),
          name: typeof s.name === 'string' ? s.name : inst.symbol,
          theme: typeof s.theme === 'string' ? s.theme : '',
          currency: ccy,
          rating: numVal(s.rat),
          signal: typeof s.flg === 'string' ? s.flg : '',
          verdict: typeof s.vrd === 'string' ? s.vrd : '',
          assessment: typeof s.ta === 'string' ? s.ta : '',
          initial: typeof s.bi === 'string' ? s.bi : 'n/a',
          aggressive: typeof s.ba === 'string' ? s.ba : 'n/a',
          risk: typeof s.rsk === 'string' ? s.rsk : '',
          ...(inst.historicalAlias ? { historicalAlias: inst.historicalAlias } : {})
        }
      };
      records.push(rec);
      if (numVal(s.t20) !== undefined) {
        top20List.push({ sym: inst.symbol, pos: numVal(s.t20) });
      }
    }

    const lists = [{ name: 'Snapshot Watchlist', symbols: records.map((r) => r.symbol) }];
    if (top20List.length) {
      top20List.sort((a, b) => a.pos - b.pos);
      lists.push({ name: 'Top Priorities', symbols: top20List.map((x) => x.sym) });
    }

    return {
      schemaVersion: 2,
      marketDate,
      sourceLabel: 'Snapshot JSON (' + (obj.asOf || 'dated') + ')',
      lists,
      records,
      warnings
    };
  }

  function mergeRecordInto(existing, incoming, options) {
    const opts = options || {};
    const preserveUserEdits = opts.overwriteUserEdits !== true;
    const inst = normalizeSymbol(incoming.symbol);
    const id = inst.symbol;
    const prev = existing ? structuredCloneSafe(existing) : {};
    const warnings = [];

    // Currency mismatch guard
    const inCcy = incoming.currency ? String(incoming.currency).toUpperCase() : null;
    if (prev.currency && inCcy && prev.currency !== inCcy) {
      warnings.push(`${id}: Currency mismatch (existing ${prev.currency} vs incoming ${inCcy}); skipped price overwrite.`);
      return { symbol: id, record: prev, status: 'currency-mismatch', warnings };
    }

    const next = { ...prev, symbol: id };
    if (inCcy) next.currency = inCcy;
    if (inst.historicalAlias || incoming.historicalAlias) {
      next.historicalAlias = incoming.historicalAlias || inst.historicalAlias;
    }

    const inDate = incoming.date;
    const inAsOf = incoming.asOf || inDate;
    let priceUpdated = false;
    let metricsUpdated = false;
    let researchUpdated = false;

    // 1. Technical / Price group — never overwrite newer price with older partial file
    if (TECHNICAL_KEYS.some((k) => incoming[k] !== undefined && incoming[k] !== null)) {
      if (!isIsoDate(inDate)) {
        warnings.push(`${id}: Skipped price update because ISO market date is missing.`);
      } else if (!next.date || inDate >= next.date) {
        if (next.date && next.date !== inDate) {
          // Preserve prior close only across distinct market dates
          if (next.price > 0 && incoming.previousClose === undefined) {
            next.previousClose = next.price;
            next.previousDate = next.date;
          }
          if (typeof next.lastComputedScore === 'number') {
            next.previousVidenScore = next.lastComputedScore;
            next.previousScoreDate = next.date;
          }
        }
        next.date = inDate;
        next.priceSource = String(incoming.priceSource || incoming.source || 'Import').slice(0, 80);
        for (const k of TECHNICAL_KEYS) {
          if (incoming[k] !== undefined && incoming[k] !== null) next[k] = incoming[k];
        }
        if (Array.isArray(incoming.series)) next.series = incoming.series.filter(Number.isFinite).slice(-252);
        if (Array.isArray(incoming.ohlcv)) next.ohlcv = incoming.ohlcv.slice(-520);
        priceUpdated = true;
      }
    }

    // 2. Fundamentals / Metrics group — preserve newer complete data & track estimate shifts
    if (METRIC_KEYS.some((k) => incoming[k] !== undefined && incoming[k] !== null)) {
      if (!isIsoDate(inAsOf)) {
        warnings.push(`${id}: Skipped fundamentals update because asOf ISO date is missing.`);
      } else if (!next.asOf || inAsOf >= next.asOf) {
        if (next.asOf && next.asOf !== inAsOf && typeof next.forward === 'number' && next.forward > 0 && typeof incoming.forward === 'number') {
          next.previousForward = next.forward;
          next.previousForwardDate = next.asOf;
        }
        next.asOf = inAsOf;
        next.source = String(incoming.source || 'Import').slice(0, 80);
        for (const k of METRIC_KEYS) {
          if (incoming[k] !== undefined && incoming[k] !== null) next[k] = incoming[k];
        }
        metricsUpdated = true;
      }
    }

    // 3. ATH (never invent from 2Y high; invalidate if exceeded by observed price/52w high)
    if (typeof incoming.ath === 'number' && Number.isFinite(incoming.ath) && incoming.ath > 0) {
      const inAthDate = incoming.athDate || inDate;
      if (!next.athDate || (inAthDate && inAthDate >= next.athDate)) {
        next.ath = incoming.ath;
        next.athDate = inAthDate || next.athDate;
      }
    }
    if (incoming.historySince && !next.historySince) {
      next.historySince = incoming.historySince;
    }
    if (next.ath && ((next.price > next.ath * 1.0001) || (next.high52 > next.ath * 1.0001))) {
      next.athInvalidatedReason = 'Observed price exceeded imported ATH; verify split-adjusted lifetime high.';
      delete next.ath;
    }

    // 4. Research snapshot — preserve historical ratings & deep dives on quote-only imports!
    if (incoming.research && typeof incoming.research === 'object') {
      const prevRes = next.research || {};
      const inResDate = incoming.research.date || inDate || '';
      if (!prevRes.date || !inResDate || inResDate >= prevRes.date) {
        if (
          prevRes.date &&
          inResDate &&
          inResDate !== prevRes.date &&
          typeof prevRes.rating === 'number' &&
          typeof incoming.research.rating === 'number' &&
          prevRes.rating !== incoming.research.rating
        ) {
          next.previousRating = prevRes.rating;
          next.previousRatingDate = prevRes.date;
        }
        next.research = {
          ...prevRes,
          ...incoming.research,
          // Never erase deep dives, scorecards, or scenarios on a partial CSV import!
          dive: incoming.research.dive || prevRes.dive,
          scores: incoming.research.scores || prevRes.scores,
          scorecardSummary: incoming.research.scorecardSummary || prevRes.scorecardSummary,
          scenarios: incoming.research.scenarios || prevRes.scenarios,
          scenarioDetails: incoming.research.scenarioDetails || prevRes.scenarioDetails,
          detailDate: incoming.research.detailDate || (incoming.research.dive ? inResDate : prevRes.detailDate)
        };
        researchUpdated = true;
      }
    }

    // 4b. SEC EDGAR reported facts & filings (preserve newer or richer SEC snapshots)
    if (incoming.sec && typeof incoming.sec === 'object') {
      if (!next.sec || !next.sec.available || incoming.sec.available) {
        next.sec = incoming.sec;
      }
    }

    // 5. Provenance metadata
    if (incoming.provenance && typeof incoming.provenance === 'object') {
      next.provenance = { ...(next.provenance || {}), ...incoming.provenance };
    }

    // 6. User edits kept strictly separate from imported fields
    const prevEdits = prev.userEdits || {
      target: prev.target !== undefined ? prev.target : null,
      note: typeof prev.note === 'string' ? prev.note : '',
      tags: Array.isArray(prev.tags) ? prev.tags : [],
      pinned: Boolean(prev.pinned),
      personalConviction: prev.personalConviction !== undefined ? prev.personalConviction : null,
      earningsDate: typeof prev.earningsDate === 'string' ? prev.earningsDate : '',
      customScenarios: prev.customScenarios || []
    };

    const inEdits = incoming.userEdits || {
      target: incoming.target,
      note: incoming.note,
      tags: incoming.tags,
      pinned: incoming.pinned,
      personalConviction: incoming.personalConviction,
      earningsDate: incoming.earningsDate,
      customScenarios: incoming.customScenarios
    };

    const mergedEdits = { ...prevEdits };
    if (!preserveUserEdits || mergedEdits.target == null) {
      if (typeof inEdits.target === 'number' && Number.isFinite(inEdits.target) && inEdits.target > 0) {
        mergedEdits.target = inEdits.target;
      }
    }
    if (!preserveUserEdits || !mergedEdits.note) {
      if (typeof inEdits.note === 'string' && inEdits.note.trim()) {
        mergedEdits.note = inEdits.note.slice(0, 5000);
      }
    }
    if (Array.isArray(inEdits.tags) && inEdits.tags.length) {
      mergedEdits.tags = Array.from(new Set([...(mergedEdits.tags || []), ...inEdits.tags]));
    }
    if (typeof inEdits.pinned === 'boolean' && (!preserveUserEdits || !mergedEdits.pinned)) {
      mergedEdits.pinned = inEdits.pinned;
    }
    if (typeof inEdits.personalConviction === 'number' && (!preserveUserEdits || mergedEdits.personalConviction == null)) {
      mergedEdits.personalConviction = inEdits.personalConviction;
    }
    if (typeof inEdits.earningsDate === 'string' && isIsoDate(inEdits.earningsDate) && (!preserveUserEdits || !mergedEdits.earningsDate)) {
      mergedEdits.earningsDate = inEdits.earningsDate;
    }
    if (Array.isArray(inEdits.customScenarios) && inEdits.customScenarios.length) {
      mergedEdits.customScenarios = preserveUserEdits && mergedEdits.customScenarios?.length
        ? mergedEdits.customScenarios
        : inEdits.customScenarios;
    }
    if (Array.isArray(inEdits.personalScorecard) && inEdits.personalScorecard.length) {
      mergedEdits.personalScorecard = preserveUserEdits && mergedEdits.personalScorecard?.length
        ? mergedEdits.personalScorecard
        : inEdits.personalScorecard;
    }
    if (Array.isArray(inEdits.personalDive) && inEdits.personalDive.length) {
      mergedEdits.personalDive = preserveUserEdits && mergedEdits.personalDive?.length
        ? mergedEdits.personalDive
        : inEdits.personalDive;
    }
    if (typeof inEdits.personalThesisUpdatedAt === 'string' && (!preserveUserEdits || !mergedEdits.personalThesisUpdatedAt)) {
      mergedEdits.personalThesisUpdatedAt = inEdits.personalThesisUpdatedAt;
    }
    if (Array.isArray(inEdits.journal) && inEdits.journal.length) {
      const existingJ = Array.isArray(mergedEdits.journal) ? mergedEdits.journal : [];
      const byId = new Map();
      for (const item of [...existingJ, ...inEdits.journal]) {
        if (item && item.id) byId.set(item.id, item);
      }
      mergedEdits.journal = Array.from(byId.values()).sort((a, b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || '')));
    }

    next.userEdits = mergedEdits;
    // Sync legacy convenience mirrors
    next.target = mergedEdits.target;
    next.note = mergedEdits.note;
    next.tags = mergedEdits.tags;
    next.pinned = mergedEdits.pinned;
    next.personalConviction = mergedEdits.personalConviction;
    if (mergedEdits.earningsDate) next.earningsDate = mergedEdits.earningsDate;
    next.customScenarios = mergedEdits.customScenarios || [];
    next.journal = mergedEdits.journal || [];

    return {
      symbol: id,
      record: next,
      status: existing ? (priceUpdated || metricsUpdated || researchUpdated ? 'updated' : 'preserved') : 'added',
      priceUpdated,
      metricsUpdated,
      researchUpdated,
      warnings
    };
  }

  function unwrapIncomingPayload(incomingObj) {
    if (incomingObj && typeof incomingObj === 'object' && !Array.isArray(incomingObj) && Array.isArray(incomingObj.stocks)) {
      const normalized = normalizeSnapshotJsonPayload(incomingObj);
      if (normalized) return normalized;
    }
    return incomingObj;
  }

  function previewImportMerge(currentState, rawIncomingObj, options) {
    const incomingObj = unwrapIncomingPayload(rawIncomingObj);
    const records = Array.isArray(incomingObj)
      ? incomingObj
      : Array.isArray(incomingObj && incomingObj.records)
        ? incomingObj.records
        : incomingObj && incomingObj.data && typeof incomingObj.data === 'object'
          ? Object.entries(incomingObj.data).map(([symbol, r]) => ({ symbol, ...r }))
          : null;
    if (!records || !records.length) {
      throw new Error('No valid records found in import file.');
    }

    const summary = {
      totalIncoming: records.length,
      added: 0,
      updated: 0,
      preservedOlder: 0,
      currencyMismatches: 0,
      deepDivesIncluded: 0,
      scenariosIncluded: 0,
      listsIncoming: Array.isArray(incomingObj && incomingObj.lists) ? incomingObj.lists.length : 0,
      savedViewsIncoming: Array.isArray(incomingObj && incomingObj.savedViews) ? incomingObj.savedViews.length : 0,
      warnings: Array.isArray(incomingObj && incomingObj.warnings) ? incomingObj.warnings.slice(0, 20) : [],
      nextData: structuredCloneSafe(currentState.data),
      importedSymbols: [],
      normalizedPayload: incomingObj
    };

    for (const rawRec of records) {
      if (!rawRec || !rawRec.symbol) continue;
      const res = mergeRecordInto(summary.nextData[normalizeSymbol(rawRec.symbol).symbol], rawRec, options);
      summary.nextData[res.symbol] = res.record;
      summary.importedSymbols.push(res.symbol);
      if (res.status === 'added') summary.added += 1;
      else if (res.status === 'updated') summary.updated += 1;
      else if (res.status === 'currency-mismatch') summary.currencyMismatches += 1;
      else summary.preservedOlder += 1;
      if (rawRec.research && rawRec.research.dive) summary.deepDivesIncluded += 1;
      if (rawRec.research && Array.isArray(rawRec.research.scenarios) && rawRec.research.scenarios.length) {
        summary.scenariosIncluded += rawRec.research.scenarios.length;
      }
      for (const w of res.warnings) summary.warnings.push(w);
    }

    return summary;
  }

  function applyImportMerge(currentState, rawIncomingObj, options) {
    const preview = previewImportMerge(currentState, rawIncomingObj, options);
    const incomingObj = preview.normalizedPayload;
    const nextState = structuredCloneSafe(currentState);
    nextState.data = preview.nextData;

    if (Array.isArray(incomingObj && incomingObj.lists) && incomingObj.lists.length) {
      for (const inList of incomingObj.lists) {
        if (!inList || typeof inList.name !== 'string' || !inList.name.trim()) continue;
        const cleanSyms = (inList.symbols || [])
          .map((s) => {
            try {
              return normalizeSymbol(s).symbol;
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        let dest = nextState.lists.find((l) => l.name === inList.name.trim());
        if (!dest) {
          dest = { id: 'list-' + Date.now() + '-' + nextState.lists.length, name: inList.name.trim(), symbols: [] };
          nextState.lists.push(dest);
        }
        dest.symbols = Array.from(new Set([...dest.symbols, ...cleanSyms]));
      }
      // Switch to first imported list if current list was empty
      if (!nextState.lists[nextState.activeListIndex].symbols.length && nextState.lists.length > 1) {
        nextState.activeListIndex = nextState.lists.findIndex((l) => l.symbols.length > 0);
        if (nextState.activeListIndex < 0) nextState.activeListIndex = 0;
      }
    } else {
      const cur = nextState.lists[nextState.activeListIndex];
      cur.symbols = Array.from(new Set([...cur.symbols, ...preview.importedSymbols]));
    }

    // Restore saved views, custom columns, and score/FX settings when restoring a Viden v2 backup
    if (Array.isArray(incomingObj && incomingObj.savedViews) && incomingObj.savedViews.length) {
      const existingNames = new Set((nextState.savedViews || []).map((v) => v.name));
      for (const sv of incomingObj.savedViews) {
        if (sv && sv.name && !existingNames.has(sv.name)) {
          nextState.savedViews.push(sv);
          existingNames.add(sv.name);
        }
      }
    }
    if (incomingObj && incomingObj.customColumns && typeof incomingObj.customColumns === 'object') {
      nextState.customColumns = { ...(nextState.customColumns || {}), ...incomingObj.customColumns };
    }
    if (incomingObj && incomingObj.settings && typeof incomingObj.settings === 'object') {
      if (incomingObj.settings.scoreWeights && typeof incomingObj.settings.scoreWeights === 'object') {
        nextState.settings.scoreWeights = { ...nextState.settings.scoreWeights, ...incomingObj.settings.scoreWeights };
      }
      if (incomingObj.settings.fxRates && typeof incomingObj.settings.fxRates === 'object') {
        nextState.settings.fxRates = { ...nextState.settings.fxRates, ...incomingObj.settings.fxRates };
      }
    }

    nextState.lastSnapshotMeta = {
      importedAt: new Date().toISOString(),
      marketDate: (incomingObj && incomingObj.marketDate) || null,
      sourceLabel: (incomingObj && (incomingObj.sourceWorkbook || incomingObj.sourceLabel)) || 'Local Import',
      recordCount: preview.importedSymbols.length
    };

    return { state: nextState, preview };
  }

  // -------------------------------------------------------------------------
  // 5. Private Self-Contained Offline HTML Export (Zero Network Requests!)
  // -------------------------------------------------------------------------

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function buildOfflineHtmlExport(state, MathLib) {
    const M = MathLib || root.VidenMath;
    const exportedAt = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    const symbols = Array.from(new Set(state.lists.flatMap((l) => l.symbols)));
    const rowsHtml = symbols
      .map((sym) => {
        const r = state.data[sym] || { symbol: sym };
        const q = r.research || {};
        const off = M ? M.signedDrawdownPct(r.price, r.ath) : null;
        const disc = M ? M.peDiscountPct(r.pe, r.pe5) : null;
        return `<tr>
          <td><strong>${escapeHtml(sym)}</strong><br><small>${escapeHtml(q.name || '')}</small></td>
          <td>${escapeHtml(r.currency || 'USD')}</td>
          <td>${typeof r.price === 'number' ? r.price.toFixed(2) : '—'}</td>
          <td>${off !== null ? off.toFixed(1) + '%' : '—'}</td>
          <td>${typeof r.pe === 'number' ? r.pe.toFixed(1) : '—'}</td>
          <td>${disc !== null ? disc.toFixed(1) + '%' : '—'}</td>
          <td>${typeof r.forward === 'number' ? r.forward.toFixed(1) : '—'}</td>
          <td>${typeof r.rsi === 'number' ? r.rsi.toFixed(1) : '—'}</td>
          <td>${escapeHtml(q.initial || '—')}</td>
          <td>${typeof r.target === 'number' ? r.target.toFixed(2) : '—'}</td>
          <td>${escapeHtml(r.date || '—')}</td>
        </tr>`;
      })
      .join('\n');

    const detailsHtml = symbols
      .map((sym) => {
        const r = state.data[sym] || { symbol: sym };
        const q = r.research || {};
        const diveHtml = Array.isArray(q.dive) && q.dive.length
          ? '<h4>Imported Deep Dive (' + escapeHtml(q.detailDate || q.date || '') + ' · Imported Judgment)</h4>' +
            q.dive.map(([k, v]) => `<p><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</p>`).join('')
          : '';
        const scoreHtml = Array.isArray(q.scores) && q.scores.length
          ? '<h4>Imported Scorecard (1–10 Judgment Scale)</h4><div class="score-grid">' +
            q.scores.map(([k, v]) => `<div><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}/10</strong></div>`).join('') +
            '</div>'
          : '';
        const scenHtml = Array.isArray(q.scenarios) && q.scenarios.length
          ? '<h4>Imported FY2030 Scenario Models</h4><table><thead><tr><th>Case</th><th>Rev ($B)</th><th>Net Margin</th><th>EPS</th><th>Exit P/E</th><th>Target</th></tr></thead><tbody>' +
            q.scenarios
              .map(
                ([name, rev, margin, eps, pe, target]) =>
                  `<tr><td>${escapeHtml(name)}</td><td>${rev != null ? Number(rev).toFixed(1) : '—'}</td><td>${margin != null ? (Number(margin) * 100).toFixed(1) + '%' : '—'}</td><td>${eps != null ? Number(eps).toFixed(2) : '—'}</td><td>${pe != null ? Number(pe).toFixed(1) + 'x' : '—'}</td><td>${target != null ? Number(target).toFixed(2) : '—'}</td></tr>`
              )
              .join('') +
            '</tbody></table>'
          : '';
        const customScen = Array.isArray(r.customScenarios) && r.customScenarios.length
          ? '<h4>Personal Saved Scenarios</h4><table><thead><tr><th>Case</th><th>Rev CAGR</th><th>Exit Margin</th><th>Exit P/E</th><th>Horizon</th><th>Target</th><th>CAGR</th></tr></thead><tbody>' +
            r.customScenarios
              .map(
                (cs) =>
                  `<tr><td>${escapeHtml(cs.name)}</td><td>${escapeHtml(cs.revenueCagrPct)}%</td><td>${escapeHtml(cs.exitNetMarginPct)}%</td><td>${escapeHtml(cs.exitPe)}x</td><td>${escapeHtml(cs.horizonYears)}y</td><td>${cs.targetPrice != null ? Number(cs.targetPrice).toFixed(2) : '—'}</td><td>${cs.cagrPct != null ? Number(cs.cagrPct).toFixed(1) + '%' : '—'}</td></tr>`
              )
              .join('') +
            '</tbody></table>'
          : '';
        const noteHtml = r.note ? `<p><strong>Personal Note:</strong> ${escapeHtml(r.note)}</p>` : '';
        if (!diveHtml && !scoreHtml && !scenHtml && !customScen && !noteHtml && !q.verdict) return '';
        return `<article class="card"><h3>${escapeHtml(sym)} — ${escapeHtml(q.name || sym)}</h3>
          <p class="meta">${escapeHtml([q.theme, q.signal, q.verdict, q.risk].filter(Boolean).join(' · '))}</p>
          ${noteHtml}${scoreHtml}${scenHtml}${customScen}${diveHtml}</article>`;
      })
      .filter(Boolean)
      .join('\n');

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>Viden Capital — Private Offline Research Export</title>
<style>
body{font:14px/1.55 system-ui,-apple-system,sans-serif;background:#f7f8f5;color:#102338;margin:0;padding:24px}
header{background:#0A192F;color:#fff;padding:20px 24px;border-radius:10px;margin-bottom:20px}
header h1{font:600 22px Georgia,serif;margin:0 0 6px}
header p{margin:0;color:#cbd8e6;font-size:13px}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #d6dfdf;font-variant-numeric:tabular-nums;font-size:13px;margin-bottom:18px}
th,td{padding:9px 10px;border-bottom:1px solid #e4ebeb;text-align:right}
th:first-child,td:first-child{text-align:left}
th{background:#edf2f2;color:#102338;font-size:12px}
.card{background:#fff;border:1px solid #d6dfdf;border-radius:10px;padding:18px;margin-bottom:14px}
.card h3{font:600 18px Georgia,serif;margin:0 0 6px;color:#0A192F}
.card h4{font:600 14px Georgia,serif;margin:14px 0 6px;color:#12655d}
.meta{color:#526477;font-size:13px;margin-top:0}
.score-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:6px 14px;margin-bottom:10px;font-size:13px}
.score-grid div{display:flex;justify-content:space-between;border-bottom:1px solid #edf2f2;padding:4px 0}
</style>
</head>
<body>
<header>
  <h1>Viden Capital — Private Offline Research Dossier</h1>
  <p>Exported ${escapeHtml(exportedAt)} · ${symbols.length} instruments across ${state.lists.length} list(s) · 100% offline static file (Content-Security-Policy blocks all network requests).</p>
</header>
<table>
  <thead><tr><th>Symbol</th><th>CCY</th><th>Price</th><th>Off ATH</th><th>P/E</th><th>P/E Disc</th><th>Fwd P/E</th><th>RSI</th><th>Initial Zone</th><th>Target</th><th>Date</th></tr></thead>
  <tbody>${rowsHtml}</tbody>
</table>
${detailsHtml}
</body>
</html>`;
  }

  // -------------------------------------------------------------------------
  // 6. Synthetic Public Demo Fixture (100% Fictional Companies — Zero Private Data!)
  // -------------------------------------------------------------------------

  function generateSyntheticMarketFactor(days) {
    const out = [];
    let x = 777123;
    const start = new Date('2025-01-02T12:00:00Z');
    const cur = new Date(start.getTime());
    while (out.length < days) {
      const dow = cur.getUTCDay();
      if (dow !== 0 && dow !== 6) {
        x = (x * 1664525 + 1013904223) % 4294967296;
        const r = (x / 4294967296 - 0.5) * 2;
        out.push({ date: cur.toISOString().slice(0, 10), ret: 0.00045 + r * 0.011 });
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return out;
  }

  const SYNTH_MARKET_504 = generateSyntheticMarketFactor(504);

  function generateSyntheticOhlcv(basePrice, days, drift, volatility, seed, marketBeta) {
    const out = [];
    const factorSlice = SYNTH_MARKET_504.slice(-days);
    const beta = typeof marketBeta === 'number' ? marketBeta : 0.45;
    let p = basePrice * (1 - drift * days * 0.4);
    let x = seed;
    for (let i = 0; i < factorSlice.length; i += 1) {
      x = (x * 1664525 + 1013904223) % 4294967296;
      const r = (x / 4294967296 - 0.5) * 2;
      const pct = drift + beta * factorSlice[i].ret + r * volatility;
      const open = p;
      const close = Math.max(2, p * (1 + pct));
      const high = Math.max(open, close) * (1 + Math.abs(r) * 0.012);
      const low = Math.min(open, close) * (1 - Math.abs(r) * 0.012);
      const vol = Math.round(900000 + Math.abs(r) * 600000);
      out.push([
        factorSlice[i].date,
        Number(open.toFixed(2)),
        Number(high.toFixed(2)),
        Number(low.toFixed(2)),
        Number(close.toFixed(2)),
        vol
      ]);
      p = close;
    }
    const scale = basePrice / out[out.length - 1][4];
    return out.map(([d, o, h, l, c, v]) => [
      d,
      Number((o * scale).toFixed(2)),
      Number((h * scale).toFixed(2)),
      Number((l * scale).toFixed(2)),
      Number((c * scale).toFixed(2)),
      v
    ]);
  }

  function buildSyntheticBenchmarkOhlcv(symbol) {
    const specs = {
      SPY: { price: 598.40, drift: 0.0001, vol: 0.002, seed: 901, beta: 1.0 },
      XLI: { price: 141.20, drift: 0.00015, vol: 0.005, seed: 902, beta: 1.05 },
      XLU: { price: 79.60, drift: 0.0001, vol: 0.006, seed: 903, beta: 0.55 },
      SMH: { price: 248.50, drift: 0.00025, vol: 0.009, seed: 904, beta: 1.35 }
    };
    const sp = specs[symbol] || specs.SPY;
    const bars = generateSyntheticOhlcv(sp.price, 504, sp.drift, sp.vol, sp.seed, sp.beta);
    if (bars.length >= 2) {
      bars[bars.length - 2][0] = '2026-12-18';
      bars[bars.length - 1][0] = '2026-12-21';
    }
    return bars;
  }

  function buildSyntheticDemoPayload() {
    const makeRec = (spec) => {
      const ohlcv = generateSyntheticOhlcv(
        spec.price,
        spec.historyDays || 504,
        spec.drift || 0.0003,
        spec.vol || 0.012,
        spec.seed,
        spec.marketBeta
      );
      if (spec.previousClose && ohlcv.length >= 2) {
        ohlcv[ohlcv.length - 2][0] = '2026-12-18';
        ohlcv[ohlcv.length - 2][4] = spec.previousClose;
      }
      ohlcv[ohlcv.length - 1][0] = '2026-12-21';
      ohlcv[ohlcv.length - 1][4] = spec.price;
      const closes = ohlcv.map((b) => b[4]);
      return {
        ...spec,
        date: '2026-12-21',
        previousDate: '2026-12-18',
        asOf: '2026-12-21',
        priceSource: 'Synthetic Demo Fixture',
        source: 'Synthetic Demo Fixture',
        priceBasis: 'adjusted-synthetic',
        adjustedBasis: 'adjusted-synthetic',
        series: closes.slice(-90),
        ohlcv,
        adjSeries: ohlcv.map((b) => [b[0], b[4]])
      };
    };

    const records = [
      makeRec({
        symbol: 'GRIDX',
        currency: 'USD',
        price: 98.40,
        previousClose: 103.80,
        ath: 142.00,
        athDate: '2026-06-12',
        marketCap: 28.4e9,
        marketCapUsd: 28.4e9,
        dilutedShares: 288.6e6,
        pe: 18.2,
        pe5: 25.0,
        forward: 15.1,
        peg: 0.92,
        ps: 2.8,
        ev: 12.6,
        growth: 19.4,
        epsGrowth: 24.5,
        fcf: 4.9,
        fcfDollar: 1.39e9,
        debt: 1.4,
        margin: 21.5,
        roic: 18.2,
        interestCoverage: 14.8,
        dilutionPct: -1.4,
        rsi: 36.4,
        ma20: 104.2,
        ma50: 108.5,
        ma200: 100.1,
        low52: 84.5,
        high52: 142.0,
        target: 99.00,
        seed: 101,
        vol: 0.008,
        marketBeta: 1.25,
        sec: {
          available: true,
          symbol: 'GRIDX',
          cik: '0009000101',
          entityName: 'Apex Grid Equipment (Synthetic)',
          asOfPeriod: '2026-09-30',
          latestFiledDate: '2026-11-05',
          currency: 'USD',
          ttm: {
            revenue: 10.1e9,
            revenueYoYPct: 19.4,
            grossProfit: 3.94e9,
            grossMarginPct: 39.0,
            operatingIncome: 2.17e9,
            operatingMarginPct: 21.5,
            netIncome: 1.56e9,
            netMarginPct: 15.4,
            epsDiluted: 5.41,
            epsYoYPct: 24.5,
            operatingCashFlow: 1.94e9,
            capex: 0.55e9,
            fcf: 1.39e9,
            sbc: 0.14e9,
            periodMethod: '10-Q TTM (Synthetic)'
          },
          balanceSheet: {
            cashAndEquivalents: 1.85e9,
            totalDebt: 3.20e9,
            equity: 7.40e9,
            dilutedShares: 288.6e6,
            interestExpense: 0.147e9,
            roicPct: 18.2,
            interestCoverage: 14.8
          },
          forensics: {
            fcfConversionPct: 89.1,
            sbcPctRevenue: 1.4,
            sbcPctFcf: 10.1,
            trueFcfExSbc: 1.25e9,
            shareCountChangePct: -5.5,
            shareCountCagrPct: -1.4,
            shareCountSpanYears: 4,
            avgGrossMargin5yPct: 37.4,
            avgOpMargin5yPct: 19.8,
            avgNetMargin5yPct: 14.2
          },
          annualHistory: [
            { fiscalYear: 2022, periodEnd: '2022-12-31', filed: '2023-02-22', revenue: 6.1e9, grossProfit: 2.18e9, operatingIncome: 1.07e9, netIncome: 0.77e9, epsDiluted: 2.52, fcf: 0.68e9, sbc: 0.09e9, dilutedShares: 305.4e6, grossMarginPct: 35.7, operatingMarginPct: 17.5, netMarginPct: 12.6 },
            { fiscalYear: 2023, periodEnd: '2023-12-31', filed: '2024-02-21', revenue: 7.2e9, grossProfit: 2.66e9, operatingIncome: 1.38e9, netIncome: 0.99e9, epsDiluted: 3.31, fcf: 0.89e9, sbc: 0.10e9, dilutedShares: 299.1e6, grossMarginPct: 36.9, operatingMarginPct: 19.2, netMarginPct: 13.8 },
            { fiscalYear: 2024, periodEnd: '2024-12-31', filed: '2025-02-20', revenue: 8.46e9, grossProfit: 3.21e9, operatingIncome: 1.72e9, netIncome: 1.25e9, epsDiluted: 4.26, fcf: 1.12e9, sbc: 0.12e9, dilutedShares: 293.4e6, grossMarginPct: 37.9, operatingMarginPct: 20.3, netMarginPct: 14.8 },
            { fiscalYear: 2025, periodEnd: '2025-12-31', filed: '2026-02-19', revenue: 9.65e9, grossProfit: 3.74e9, operatingIncome: 2.04e9, netIncome: 1.47e9, epsDiluted: 5.08, fcf: 1.32e9, sbc: 0.13e9, dilutedShares: 289.8e6, grossMarginPct: 38.8, operatingMarginPct: 21.1, netMarginPct: 15.2 }
          ],
          quarterlyTtmHistory: [
            { periodEnd: '2024-12-31', filed: '2025-02-20', form: '10-K', ttmEps: 4.26, ttmRevenue: 8.46e9 },
            { periodEnd: '2025-03-31', filed: '2025-05-06', form: '10-Q', ttmEps: 4.48, ttmRevenue: 8.75e9 },
            { periodEnd: '2025-06-30', filed: '2025-08-05', form: '10-Q', ttmEps: 4.70, ttmRevenue: 9.08e9 },
            { periodEnd: '2025-09-30', filed: '2025-11-04', form: '10-Q', ttmEps: 4.92, ttmRevenue: 9.38e9 },
            { periodEnd: '2025-12-31', filed: '2026-02-19', form: '10-K', ttmEps: 5.08, ttmRevenue: 9.65e9 },
            { periodEnd: '2026-03-31', filed: '2026-05-05', form: '10-Q', ttmEps: 5.21, ttmRevenue: 9.82e9 },
            { periodEnd: '2026-06-30', filed: '2026-08-04', form: '10-Q', ttmEps: 5.32, ttmRevenue: 9.96e9 },
            { periodEnd: '2026-09-30', filed: '2026-11-05', form: '10-Q', ttmEps: 5.41, ttmRevenue: 10.1e9 }
          ],
          filings: [
            { form: '10-Q', filed: '2026-11-05', periodEnd: '2026-09-30', accession: 'synthetic-001', url: 'https://www.sec.gov/edgar/searchedgar/companysearch' },
            { form: '10-K', filed: '2026-02-19', periodEnd: '2025-12-31', accession: 'synthetic-002', url: 'https://www.sec.gov/edgar/searchedgar/companysearch' }
          ],
          recentFilings: [
            { form: '8-K', filed: '2026-12-10', periodEnd: '2026-12-10', accession: 'synthetic-8k-1', items: ['2.02', '9.01'], url: 'https://www.sec.gov/edgar/searchedgar/companysearch' },
            { form: '10-Q', filed: '2026-11-24', periodEnd: '2026-09-30', accession: 'synthetic-10q-1', url: 'https://www.sec.gov/edgar/searchedgar/companysearch' }
          ]
        },
        research: {
          date: '2026-12-21',
          detailDate: '2026-12-21',
          base: 98.40,
          rank: 1,
          name: 'Apex Grid Equipment (Synthetic)',
          theme: 'Grid Equipment & Transformers',
          currency: 'USD',
          rating: 8.6,
          signal: 'Green — Entered Initial Zone',
          verdict: 'Strong backlog & FCF conversion',
          assessment: 'Pullback into 200D SMA support',
          initial: '$98.10 - $100.10 (200D MA)',
          aggressive: '$82.81 - $86.19 (52w low)',
          risk: 'Medium',
          dive: [
            ['Business Overview', 'Synthetic high-voltage transformer and switchgear manufacturer serving utility and data-center substations.'],
            ['Competitive Moat', 'Multi-year utility qualification barriers and 30-month domestic manufacturing backlog.'],
            ['Key Catalysts', 'Transmission upgrade cycle, substation capacity expansion in 2027.'],
            ['Opposing Thesis', 'Cyclical capex digestion if utility load forecasts moderate below 3% CAGR.']
          ],
          scores: [
            ['Moat & Pricing Power', 8.5],
            ['Balance Sheet Quality', 8.8],
            ['Capital Allocation', 8.4],
            ['Valuation Margin of Safety', 8.7]
          ],
          scenarios: [
            ['Bear', 11.2, 0.14, 5.45, 16, 87.20],
            ['Base', 14.5, 0.175, 8.80, 20, 176.00],
            ['Bull', 17.8, 0.20, 12.35, 23, 284.05]
          ]
        }
      }),
      makeRec({
        symbol: 'THERM',
        currency: 'USD',
        price: 74.20,
        previousClose: 76.90,
        ath: 112.00,
        athDate: '2026-04-08',
        marketCap: 19.6e9,
        marketCapUsd: 19.6e9,
        dilutedShares: 264.1e6,
        pe: 21.4,
        pe5: 29.0,
        forward: 17.6,
        peg: 1.05,
        ps: 3.1,
        ev: 14.2,
        growth: 22.8,
        epsGrowth: 26.2,
        fcf: 4.1,
        fcfDollar: 0.80e9,
        debt: 1.9,
        margin: 19.8,
        roic: 16.4,
        interestCoverage: 9.2,
        dilutionPct: 2.8,
        rsi: 41.2,
        ma20: 78.4,
        ma50: 82.1,
        ma200: 76.8,
        low52: 63.0,
        high52: 112.0,
        seed: 202,
        vol: 0.0085,
        marketBeta: 1.32,
        sec: {
          available: true,
          symbol: 'THERM',
          cik: '0009000202',
          entityName: 'ThermalCore Systems (Synthetic)',
          asOfPeriod: '2026-09-30',
          latestFiledDate: '2026-11-12',
          currency: 'USD',
          ttm: {
            revenue: 6.32e9,
            revenueYoYPct: 22.8,
            grossProfit: 2.78e9,
            grossMarginPct: 44.0,
            operatingIncome: 1.25e9,
            operatingMarginPct: 19.8,
            netIncome: 1.07e9,
            netMarginPct: 17.0,
            epsDiluted: 3.47,
            epsYoYPct: 26.2,
            operatingCashFlow: 1.05e9,
            capex: 0.25e9,
            fcf: 0.80e9,
            sbc: 0.31e9,
            periodMethod: '10-Q TTM (Synthetic)'
          },
          balanceSheet: {
            cashAndEquivalents: 0.92e9,
            totalDebt: 2.60e9,
            equity: 4.80e9,
            dilutedShares: 264.1e6,
            interestExpense: 0.136e9,
            roicPct: 16.4,
            interestCoverage: 9.2
          },
          forensics: {
            fcfConversionPct: 74.8,
            sbcPctRevenue: 4.9,
            sbcPctFcf: 38.8,
            trueFcfExSbc: 0.49e9,
            shareCountChangePct: 11.7,
            shareCountCagrPct: 2.8,
            shareCountSpanYears: 4,
            avgGrossMargin5yPct: 39.2,
            avgOpMargin5yPct: 14.5,
            avgNetMargin5yPct: 11.1
          },
          annualHistory: [
            { fiscalYear: 2022, periodEnd: '2022-12-31', filed: '2023-02-26', revenue: 3.2e9, grossProfit: 1.18e9, operatingIncome: 0.38e9, netIncome: 0.28e9, epsDiluted: 1.18, fcf: 0.22e9, sbc: 0.14e9, dilutedShares: 236.4e6, grossMarginPct: 36.9, operatingMarginPct: 11.9, netMarginPct: 8.8 },
            { fiscalYear: 2023, periodEnd: '2023-12-31', filed: '2024-02-24', revenue: 4.1e9, grossProfit: 1.56e9, operatingIncome: 0.56e9, netIncome: 0.42e9, epsDiluted: 1.71, fcf: 0.35e9, sbc: 0.18e9, dilutedShares: 245.6e6, grossMarginPct: 38.0, operatingMarginPct: 13.7, netMarginPct: 10.2 },
            { fiscalYear: 2024, periodEnd: '2024-12-31', filed: '2025-02-25', revenue: 5.15e9, grossProfit: 2.09e9, operatingIncome: 0.81e9, netIncome: 0.64e9, epsDiluted: 2.51, fcf: 0.52e9, sbc: 0.24e9, dilutedShares: 254.9e6, grossMarginPct: 40.6, operatingMarginPct: 15.7, netMarginPct: 12.4 },
            { fiscalYear: 2025, periodEnd: '2025-12-31', filed: '2026-02-24', revenue: 5.98e9, grossProfit: 2.55e9, operatingIncome: 1.12e9, netIncome: 0.94e9, epsDiluted: 3.18, fcf: 0.72e9, sbc: 0.29e9, dilutedShares: 261.2e6, grossMarginPct: 42.6, operatingMarginPct: 18.7, netMarginPct: 15.7 }
          ],
          quarterlyTtmHistory: [
            { periodEnd: '2024-12-31', filed: '2025-02-25', form: '10-K', ttmEps: 2.51, ttmRevenue: 5.15e9 },
            { periodEnd: '2025-03-31', filed: '2025-05-09', form: '10-Q', ttmEps: 2.68, ttmRevenue: 5.38e9 },
            { periodEnd: '2025-06-30', filed: '2025-08-08', form: '10-Q', ttmEps: 2.86, ttmRevenue: 5.60e9 },
            { periodEnd: '2025-09-30', filed: '2025-11-07', form: '10-Q', ttmEps: 3.04, ttmRevenue: 5.82e9 },
            { periodEnd: '2025-12-31', filed: '2026-02-24', form: '10-K', ttmEps: 3.18, ttmRevenue: 5.98e9 },
            { periodEnd: '2026-03-31', filed: '2026-05-08', form: '10-Q', ttmEps: 3.29, ttmRevenue: 6.10e9 },
            { periodEnd: '2026-06-30', filed: '2026-08-07', form: '10-Q', ttmEps: 3.38, ttmRevenue: 6.21e9 },
            { periodEnd: '2026-09-30', filed: '2026-11-12', form: '10-Q', ttmEps: 3.47, ttmRevenue: 6.32e9 }
          ],
          filings: [
            { form: '10-Q', filed: '2026-11-12', periodEnd: '2026-09-30', accession: 'synthetic-t-1', url: 'https://www.sec.gov/edgar/searchedgar/companysearch' }
          ],
          recentFilings: [
            { form: '8-K', filed: '2026-12-15', periodEnd: '2026-12-15', accession: 'synthetic-t-8k', items: ['2.02'], url: 'https://www.sec.gov/edgar/searchedgar/companysearch' }
          ]
        },
        research: {
          date: '2026-12-21',
          detailDate: '2026-12-21',
          base: 74.20,
          rank: 2,
          name: 'ThermalCore Systems (Synthetic)',
          theme: 'Data Center Cooling',
          currency: 'USD',
          rating: 8.2,
          signal: 'Green — Growth at Discount',
          verdict: 'Liquid cooling adoption tailwind',
          assessment: 'Oversold below 200D SMA',
          initial: '$74.00 - $76.80 (200D MA)',
          aggressive: '$61.74 - $64.26 (52w low)',
          risk: 'Medium-High',
          dive: [
            ['Business Overview', 'Synthetic manufacturer of direct-to-chip liquid cooling manifolds and chillers.'],
            ['Opposing Thesis', 'Commoditization risk as Asian thermal suppliers expand capacity.']
          ],
          scores: [['Moat & Pricing Power', 7.8], ['Balance Sheet Quality', 8.0], ['Growth Runway', 8.9]],
          scenarios: [
            ['Bear', 7.4, 0.13, 3.64, 15, 54.60],
            ['Base', 9.8, 0.165, 6.12, 20, 122.40],
            ['Bull', 12.1, 0.19, 8.70, 24, 208.80]
          ]
        }
      }),
      makeRec({
        symbol: 'PWRUS',
        currency: 'USD',
        price: 116.50,
        previousClose: 113.20,
        ath: 129.00,
        athDate: '2026-10-15',
        marketCap: 44.2e9,
        marketCapUsd: 44.2e9,
        dilutedShares: 379.4e6,
        pe: 22.8,
        pe5: 19.5,
        forward: 19.4,
        peg: 1.45,
        growth: 11.2,
        epsGrowth: 15.8,
        fcf: 3.6,
        debt: 3.2,
        margin: 24.5,
        roic: 10.8,
        rsi: 56.8,
        ma20: 114.1,
        ma50: 112.0,
        ma200: 104.5,
        low52: 88.0,
        high52: 129.0,
        seed: 303,
        vol: 0.011,
        marketBeta: 0.62,
        research: {
          date: '2026-12-21',
          base: 116.50,
          rank: 3,
          name: 'Baseload Power Holdings (Synthetic)',
          theme: 'Nuclear & Independent Power',
          currency: 'USD',
          rating: 7.6,
          signal: 'Yellow — Wait for Pullback',
          verdict: 'Contracted cash flows, full multiple',
          assessment: 'Above 200D SMA',
          initial: '$102.41 - $106.59 (200D MA)',
          aggressive: '$86.24 - $89.76 (52w low)',
          risk: 'Medium'
        }
      }),
      makeRec({
        symbol: 'EUGRID.DE',
        historicalAlias: 'EUGRY',
        currency: 'EUR',
        price: 42.80,
        previousClose: 43.95,
        ath: 56.00,
        athDate: '2026-05-19',
        rsi: 42.1,
        ma20: 44.1,
        ma50: 45.3,
        ma200: 43.2,
        low52: 34.5,
        high52: 56.0,
        seed: 404,
        vol: 0.014,
        marketBeta: 0.72,
        research: {
          date: '2026-12-21',
          base: 42.80,
          rank: 4,
          name: 'EuroGrid Turbines AG (Synthetic EUR)',
          theme: 'European Transmission (EUR)',
          currency: 'EUR',
          rating: 7.4,
          signal: 'Yellow — Foreign Listing',
          verdict: 'Price & technicals only; manual fundamentals needed',
          assessment: 'Testing 200D support',
          initial: '€42.34 - €42.80 (200D MA)',
          aggressive: '€33.81 - €35.19 (52w low)',
          risk: 'Medium-High'
        }
      }),
      makeRec({
        symbol: 'CHIPC',
        currency: 'USD',
        price: 158.00,
        previousClose: 162.40,
        ath: 185.00,
        athDate: '2026-11-02',
        marketCap: 120.0e9,
        marketCapUsd: 120.0e9,
        dilutedShares: 759.5e6,
        pe: 31.0,
        pe5: 34.0,
        forward: 36.2,
        peg: 2.3,
        growth: 9.4,
        epsGrowth: -6.5,
        fcf: 3.1,
        debt: 0.6,
        margin: 33.0,
        roic: 26.5,
        rsi: 44.5,
        ma20: 163.0,
        ma50: 167.2,
        ma200: 152.0,
        low52: 128.0,
        high52: 185.0,
        seed: 505,
        vol: 0.015,
        marketBeta: 1.45,
        sec: {
          available: true,
          symbol: 'CHIPC',
          cik: '0009000505',
          entityName: 'ComputeSilicon Corp (Synthetic)',
          asOfPeriod: '2026-09-30',
          latestFiledDate: '2026-11-18',
          currency: 'USD',
          ttm: {
            revenue: 22.4e9,
            revenueYoYPct: 9.4,
            grossProfit: 13.89e9,
            grossMarginPct: 62.0,
            operatingIncome: 7.39e9,
            operatingMarginPct: 33.0,
            netIncome: 3.88e9,
            netMarginPct: 17.3,
            epsDiluted: 5.10,
            epsYoYPct: -6.5,
            operatingCashFlow: 4.90e9,
            capex: 1.18e9,
            fcf: 3.72e9,
            sbc: 0.92e9,
            periodMethod: '10-Q TTM (Synthetic)'
          },
          balanceSheet: {
            cashAndEquivalents: 9.4e9,
            totalDebt: 4.8e9,
            equity: 24.0e9,
            dilutedShares: 759.5e6,
            interestExpense: 0.21e9,
            roicPct: 26.5,
            interestCoverage: 35.2
          },
          forensics: {
            fcfConversionPct: 95.9,
            sbcPctRevenue: 4.1,
            sbcPctFcf: 24.7,
            trueFcfExSbc: 2.80e9,
            shareCountChangePct: -4.2,
            shareCountCagrPct: -1.1,
            shareCountSpanYears: 4,
            avgGrossMargin5yPct: 63.4,
            avgOpMargin5yPct: 35.5,
            avgNetMargin5yPct: 24.8
          },
          annualHistory: [
            { fiscalYear: 2023, periodEnd: '2023-12-31', filed: '2024-02-20', revenue: 18.2e9, grossProfit: 11.6e9, operatingIncome: 6.7e9, netIncome: 4.7e9, epsDiluted: 6.01, fcf: 4.2e9, sbc: 0.78e9, dilutedShares: 782e6, grossMarginPct: 63.7, operatingMarginPct: 36.8, netMarginPct: 25.8 },
            { fiscalYear: 2024, periodEnd: '2024-12-31', filed: '2025-02-18', revenue: 20.5e9, grossProfit: 13.0e9, operatingIncome: 7.4e9, netIncome: 5.1e9, epsDiluted: 6.61, fcf: 4.6e9, sbc: 0.85e9, dilutedShares: 771e6, grossMarginPct: 63.4, operatingMarginPct: 36.1, netMarginPct: 24.9 },
            { fiscalYear: 2025, periodEnd: '2025-12-31', filed: '2026-02-19', revenue: 21.8e9, grossProfit: 13.6e9, operatingIncome: 7.5e9, netIncome: 4.6e9, epsDiluted: 6.02, fcf: 4.1e9, sbc: 0.89e9, dilutedShares: 764e6, grossMarginPct: 62.4, operatingMarginPct: 34.4, netMarginPct: 21.1 }
          ],
          quarterlyTtmHistory: [
            { periodEnd: '2024-12-31', filed: '2025-02-18', form: '10-K', ttmEps: 6.61, ttmRevenue: 20.5e9 },
            { periodEnd: '2025-03-31', filed: '2025-05-07', form: '10-Q', ttmEps: 6.45, ttmRevenue: 20.9e9 },
            { periodEnd: '2025-06-30', filed: '2025-08-06', form: '10-Q', ttmEps: 6.28, ttmRevenue: 21.3e9 },
            { periodEnd: '2025-09-30', filed: '2025-11-05', form: '10-Q', ttmEps: 6.14, ttmRevenue: 21.6e9 },
            { periodEnd: '2025-12-31', filed: '2026-02-19', form: '10-K', ttmEps: 6.02, ttmRevenue: 21.8e9 },
            { periodEnd: '2026-03-31', filed: '2026-05-06', form: '10-Q', ttmEps: 5.74, ttmRevenue: 22.0e9 },
            { periodEnd: '2026-06-30', filed: '2026-08-05', form: '10-Q', ttmEps: 5.42, ttmRevenue: 22.2e9 },
            { periodEnd: '2026-09-30', filed: '2026-11-18', form: '10-Q', ttmEps: 5.10, ttmRevenue: 22.4e9 }
          ],
          filings: [
            { form: '10-Q', filed: '2026-11-18', periodEnd: '2026-09-30', accession: 'synthetic-c-1', url: 'https://www.sec.gov/edgar/searchedgar/companysearch' }
          ],
          recentFilings: [
            { form: '10-Q', filed: '2026-12-04', periodEnd: '2026-09-30', accession: 'synthetic-c-10q', url: 'https://www.sec.gov/edgar/searchedgar/companysearch' }
          ]
        },
        research: {
          date: '2026-12-21',
          base: 158.00,
          rank: 5,
          name: 'ComputeSilicon Corp (Synthetic)',
          theme: 'AI Semiconductors',
          currency: 'USD',
          rating: 6.8,
          signal: 'Amber — Estimate Revision Watch',
          verdict: 'High ROIC, watch forward EPS contraction',
          assessment: 'Cooling above 200D SMA',
          initial: '$148.96 - $155.04 (200D MA)',
          aggressive: '$125.44 - $130.56 (52w low)',
          risk: 'Medium-High'
        }
      }),
      makeRec({
        symbol: 'CLNBIO',
        currency: 'USD',
        price: 19.40,
        previousClose: 18.85,
        ath: 48.00,
        athDate: '2025-09-14',
        marketCap: 2.1e9,
        marketCapUsd: 2.1e9,
        dilutedShares: 108.2e6,
        pe: null,
        pe5: null,
        forward: null,
        growth: 41.0,
        epsGrowth: null,
        fcf: -6.8,
        debt: null,
        ebitda: -85e6,
        margin: -18.5,
        rsi: 51.2,
        ma20: 18.9,
        ma50: 17.4,
        ma200: 21.5,
        low52: 14.2,
        high52: 34.0,
        seed: 606,
        vol: 0.025,
        marketBeta: 0.12,
        research: {
          date: '2026-12-21',
          base: 19.40,
          rank: 6,
          name: 'NextGen Battery Materials (Synthetic Unprofitable)',
          theme: 'Grid Storage Chemistry',
          currency: 'USD',
          rating: 5.8,
          signal: 'Watch — Pre-Profitability',
          verdict: 'Revenue scaling; negative FCF & P/E suppressed',
          assessment: 'Below 200D SMA',
          initial: '$13.92 - $14.48 (52w low)',
          aggressive: 'N/A',
          risk: 'High'
        }
      })
    ];

    return {
      schemaVersion: 2,
      marketDate: '2026-12-21',
      sourceLabel: 'Synthetic Public Demo (Fictional Companies)',
      lists: [
        {
          id: 'list-synthetic-demo',
          name: 'Synthetic Demo Watchlist',
          symbols: records.map((r) => r.symbol)
        }
      ],
      records
    };
  }

  // -------------------------------------------------------------------------
  // 10. Zero-Login AES-256-GCM Passphrase-Encrypted Personal Sync
  //     Extracts ONLY personal edits (lists, notes, targets, scorecards,
  //     journal entries, checklists, custom scenarios, portfolio weights)
  //     into a compact portable encrypted code (`VIDEN-SYNC-V1:...`).
  // -------------------------------------------------------------------------
  const SYNC_CODE_PREFIX = 'VIDEN-SYNC-V1:';

  function extractPersonalSyncDelta(state) {
    const editsBySymbol = {};
    let noteCount = 0;
    let targetCount = 0;
    let scorecardCount = 0;
    let journalCount = 0;
    let scenarioCount = 0;

    for (const [sym, rec] of Object.entries((state && state.data) || {})) {
      if (!rec || typeof rec !== 'object') continue;
      const ue = rec.userEdits && typeof rec.userEdits === 'object' ? rec.userEdits : {};
      const entry = {};
      if (ue.target != null) { entry.target = ue.target; targetCount += 1; }
      else if (rec.target != null) { entry.target = rec.target; targetCount += 1; }
      if (ue.note || rec.note) { entry.note = ue.note || rec.note; noteCount += 1; }
      if (ue.pinned || rec.pinned) entry.pinned = true;
      if (Array.isArray(ue.tags) && ue.tags.length) entry.tags = ue.tags.slice();
      if (ue.personalConviction != null) entry.personalConviction = ue.personalConviction;
      else if (ue.conviction != null) entry.personalConviction = ue.conviction;
      if (ue.earningsDate) entry.earningsDate = ue.earningsDate;
      if (Array.isArray(ue.customScenarios) && ue.customScenarios.length) {
        entry.customScenarios = ue.customScenarios;
        scenarioCount += ue.customScenarios.length;
      }
      if (Array.isArray(ue.personalScorecard) && ue.personalScorecard.length) {
        entry.personalScorecard = ue.personalScorecard;
        scorecardCount += 1;
      }
      if (Array.isArray(ue.personalDive) && ue.personalDive.length) {
        entry.personalDive = ue.personalDive;
      }
      if (ue.personalThesisUpdatedAt) entry.personalThesisUpdatedAt = ue.personalThesisUpdatedAt;
      const jList = Array.isArray(ue.journal) ? ue.journal : Array.isArray(rec.journal) ? rec.journal : [];
      if (jList.length) {
        entry.journal = jList;
        journalCount += jList.length;
      }
      if (Object.keys(entry).length > 0) {
        editsBySymbol[sym] = entry;
      }
    }

    const s = (state && state.settings) || {};
    const checklistCount = Object.values(s.earningsChecklist || {}).reduce(
      (sum, m) => sum + Object.values(m || {}).filter(Boolean).length,
      0
    );
    const weightCount = Object.values(s.portfolioWeights || {}).filter((v) => Number(v) > 0).length;

    return {
      syncSchema: 1,
      exportedAt: new Date().toISOString(),
      lists: Array.isArray(state && state.lists) ? state.lists : [],
      activeListIndex: typeof state?.activeListIndex === 'number' ? state.activeListIndex : 0,
      savedViews: Array.isArray(state && state.savedViews) ? state.savedViews : [],
      customColumns: (state && state.customColumns) || {},
      settings: {
        darkMode: Boolean(s.darkMode),
        offlineMode: Boolean(s.offlineMode),
        autoRefreshWeekday: Boolean(s.autoRefreshWeekday),
        compactMobileCards: s.compactMobileCards !== false,
        scoreWeights: s.scoreWeights || { ...DEFAULT_SETTINGS.scoreWeights },
        earningsChecklist: s.earningsChecklist || {},
        portfolioWeights: s.portfolioWeights || {}
      },
      editsBySymbol,
      stats: {
        lists: Array.isArray(state && state.lists) ? state.lists.length : 0,
        symbolsWithEdits: Object.keys(editsBySymbol).length,
        notes: noteCount,
        targets: targetCount,
        scorecards: scorecardCount,
        journalEntries: journalCount,
        customScenarios: scenarioCount,
        checklistItems: checklistCount,
        portfolioWeights: weightCount
      }
    };
  }

  function mergePersonalSyncDelta(currentState, delta) {
    if (!delta || delta.syncSchema !== 1 || typeof delta.editsBySymbol !== 'object') {
      throw new Error('Invalid Viden Capital sync payload.');
    }
    const next = JSON.parse(JSON.stringify(currentState || defaultState()));

    // Merge custom watchlists (preserve built-in lists, add/update custom lists by name)
    if (Array.isArray(delta.lists) && delta.lists.length) {
      const byName = new Map(next.lists.map((l) => [l.name, l]));
      for (const inc of delta.lists) {
        if (!inc || !inc.name || !Array.isArray(inc.symbols)) continue;
        if (byName.has(inc.name)) {
          const targetList = byName.get(inc.name);
          const mergedSyms = Array.from(new Set([...(targetList.symbols || []), ...inc.symbols]));
          targetList.symbols = mergedSyms;
        } else {
          next.lists.push({ id: inc.id || 'list-' + Date.now(), name: inc.name, symbols: inc.symbols.slice() });
        }
      }
    }

    // Merge saved views & custom columns
    if (Array.isArray(delta.savedViews) && delta.savedViews.length) {
      const seen = new Set((next.savedViews || []).map((v) => v.name));
      for (const sv of delta.savedViews) {
        if (sv && sv.name && !seen.has(sv.name)) {
          next.savedViews.push(sv);
          seen.add(sv.name);
        }
      }
    }
    if (delta.customColumns && typeof delta.customColumns === 'object') {
      next.customColumns = { ...(next.customColumns || {}), ...delta.customColumns };
    }

    // Merge settings (weights, checklists, score weights)
    if (delta.settings && typeof delta.settings === 'object') {
      next.settings = {
        ...next.settings,
        scoreWeights: delta.settings.scoreWeights || next.settings.scoreWeights,
        earningsChecklist: {
          ...(next.settings.earningsChecklist || {}),
          ...(delta.settings.earningsChecklist || {})
        },
        portfolioWeights: {
          ...(next.settings.portfolioWeights || {}),
          ...(delta.settings.portfolioWeights || {})
        }
      };
    }

    // Merge per-symbol personal edits without overwriting live market prices/OHLCV/SEC
    let mergedSymbols = 0;
    for (const [sym, inEdits] of Object.entries(delta.editsBySymbol || {})) {
      if (!inEdits || typeof inEdits !== 'object') continue;
      const existing = next.data[sym] || { symbol: sym };
      const curEdits = { ...(existing.userEdits || {}) };

      if (inEdits.target != null) { curEdits.target = inEdits.target; existing.target = inEdits.target; }
      if (inEdits.note) { curEdits.note = inEdits.note; existing.note = inEdits.note; }
      if (typeof inEdits.pinned === 'boolean') { curEdits.pinned = inEdits.pinned; existing.pinned = inEdits.pinned; }
      if (Array.isArray(inEdits.tags) && inEdits.tags.length) {
        curEdits.tags = Array.from(new Set([...(curEdits.tags || []), ...inEdits.tags]));
        existing.tags = curEdits.tags;
      }
      if (inEdits.personalConviction != null) {
        curEdits.personalConviction = inEdits.personalConviction;
        existing.personalConviction = inEdits.personalConviction;
        existing.conviction = inEdits.personalConviction;
      }
      if (inEdits.earningsDate) {
        curEdits.earningsDate = inEdits.earningsDate;
        existing.earningsDate = inEdits.earningsDate;
      }
      if (Array.isArray(inEdits.customScenarios) && inEdits.customScenarios.length) {
        const byName = new Map((curEdits.customScenarios || []).map((s) => [s.name, s]));
        for (const sc of inEdits.customScenarios) {
          if (sc && sc.name) byName.set(sc.name, sc);
        }
        curEdits.customScenarios = Array.from(byName.values());
        existing.customScenarios = curEdits.customScenarios;
      }
      if (Array.isArray(inEdits.personalScorecard) && inEdits.personalScorecard.length) {
        curEdits.personalScorecard = inEdits.personalScorecard;
      }
      if (Array.isArray(inEdits.personalDive) && inEdits.personalDive.length) {
        curEdits.personalDive = inEdits.personalDive;
      }
      if (inEdits.personalThesisUpdatedAt) {
        curEdits.personalThesisUpdatedAt = inEdits.personalThesisUpdatedAt;
      }
      if (Array.isArray(inEdits.journal) && inEdits.journal.length) {
        const byId = new Map();
        for (const item of [...(curEdits.journal || []), ...inEdits.journal]) {
          if (item && item.id) byId.set(item.id, item);
        }
        curEdits.journal = Array.from(byId.values()).sort((a, b) =>
          String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || ''))
        );
        existing.journal = curEdits.journal;
      }

      existing.userEdits = curEdits;
      next.data[sym] = existing;
      mergedSymbols += 1;
    }

    return { state: next, mergedSymbols, stats: delta.stats || {} };
  }

  function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('base64');
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(b64, 'base64'));
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function maybeCompressBytes(rawBytes) {
    if (typeof CompressionStream === 'function') {
      try {
        const cs = new CompressionStream('gzip');
        const writer = cs.writable.getWriter();
        writer.write(rawBytes);
        writer.close();
        const buf = await new Response(cs.readable).arrayBuffer();
        return { flags: 1, bytes: new Uint8Array(buf) };
      } catch {
        // fallback to uncompressed
      }
    }
    return { flags: 0, bytes: rawBytes };
  }

  async function maybeDecompressBytes(flags, payloadBytes) {
    if (flags === 1) {
      if (typeof DecompressionStream !== 'function') {
        throw new Error('This browser cannot decompress gzip sync payloads.');
      }
      const ds = new DecompressionStream('gzip');
      const writer = ds.writable.getWriter();
      writer.write(payloadBytes);
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(buf);
    }
    return payloadBytes;
  }

  async function deriveAesGcmKey(passphrase, salt) {
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) throw new Error('Web Crypto AES-GCM requires HTTPS or localhost.');
    const enc = new TextEncoder();
    const keyMat = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptSyncDelta(delta, passphrase) {
    const pass = String(passphrase || '');
    if (pass.length < 6) {
      throw new Error('Choose a passphrase of at least 6 characters.');
    }
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) throw new Error('Web Crypto AES-GCM is unavailable in this context.');

    const rawBytes = new TextEncoder().encode(JSON.stringify(delta));
    const { flags, bytes: plainBytes } = await maybeCompressBytes(rawBytes);
    const salt = new Uint8Array(16);
    const iv = new Uint8Array(12);
    globalThis.crypto.getRandomValues(salt);
    globalThis.crypto.getRandomValues(iv);

    const key = await deriveAesGcmKey(pass, salt);
    const cipherBuf = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
    const cipherBytes = new Uint8Array(cipherBuf);

    // Binary envelope: [1 byte flags][16 bytes salt][12 bytes iv][ciphertext + 16-byte GCM tag]
    const packed = new Uint8Array(1 + 16 + 12 + cipherBytes.length);
    packed[0] = flags;
    packed.set(salt, 1);
    packed.set(iv, 17);
    packed.set(cipherBytes, 29);
    return SYNC_CODE_PREFIX + bytesToBase64(packed);
  }

  async function decryptSyncDelta(syncCode, passphrase) {
    const pass = String(passphrase || '');
    if (!pass) throw new Error('Enter your passphrase to decrypt.');
    const trimmed = String(syncCode || '').trim().replace(/\s+/g, '');
    if (!trimmed.startsWith(SYNC_CODE_PREFIX)) {
      throw new Error('Invalid sync code format (expected VIDEN-SYNC-V1:...).');
    }
    const packed = base64ToBytes(trimmed.slice(SYNC_CODE_PREFIX.length));
    if (packed.length < 46) {
      throw new Error('Sync code is truncated or corrupted.');
    }
    const flags = packed[0];
    const salt = packed.slice(1, 17);
    const iv = packed.slice(17, 29);
    const cipherBytes = packed.slice(29);

    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    const key = await deriveAesGcmKey(pass, salt);
    let plainBuf;
    try {
      plainBuf = await subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    } catch {
      throw new Error('Wrong passphrase or corrupted sync code.');
    }
    const uncompressed = await maybeDecompressBytes(flags, new Uint8Array(plainBuf));
    const jsonText = new TextDecoder().decode(uncompressed);
    const parsed = JSON.parse(jsonText);
    if (!parsed || parsed.syncSchema !== 1) {
      throw new Error('Unsupported sync payload schema.');
    }
    return parsed;
  }

  return {
    V1_KEY,
    V2_KEY,
    SYNC_CODE_PREFIX,
    DEFAULT_SETTINGS,
    defaultState,
    normalizeSymbol,
    isIsoDate,
    loadAndMigrateState,
    migrateV1Payload,
    saveState,
    saveHistoryEntry,
    getHistoryEntry,
    parseCsvRows,
    parseCsvToImportPayload,
    normalizeSnapshotJsonPayload,
    mergeRecordInto,
    previewImportMerge,
    applyImportMerge,
    buildOfflineHtmlExport,
    buildSyntheticBenchmarkOhlcv,
    buildSyntheticDemoPayload,
    extractPersonalSyncDelta,
    mergePersonalSyncDelta,
    encryptSyncDelta,
    decryptSyncDelta
  };
});
