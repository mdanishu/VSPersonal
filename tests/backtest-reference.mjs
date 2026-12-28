/**
 * Independent Reference Backtester (Priority 1 Quantitative Validation)
 *
 * Completely independent from-scratch implementation of the Viden Capital
 * causal strategy backtester using an explicit share-lot and cash-dollar ledger.
 * Shares ZERO code or helper imports with `public/capital/quant.js`.
 */

const EPS = 1e-9;

function isNum(x) {
  return typeof x === 'number' && Number.isFinite(x);
}

function isPos(x) {
  return isNum(x) && x > 0;
}

function roundTo(v, digits = 2) {
  if (!isNum(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function clampVal(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function avg(arr) {
  if (!arr.length) return null;
  let sum = 0;
  for (let i = 0; i < arr.length; i += 1) sum += arr[i];
  return sum / arr.length;
}

function sampleStd(arr) {
  if (arr.length < 2) return null;
  const m = avg(arr);
  let acc = 0;
  for (let i = 0; i < arr.length; i += 1) {
    const d = arr[i] - m;
    acc += d * d;
  }
  return Math.sqrt(acc / (arr.length - 1));
}

function validDateStr(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function refNormalizeBasis(raw) {
  const b = String(raw || '').toLowerCase().trim();
  if (!b) return 'unknown';
  if (b.includes('synthetic')) return 'adjusted-synthetic';
  if (b === 'adjclose' || b.includes('total-return') || b.includes('total_return') || b.includes('dividend')) {
    return 'total-return-adjusted';
  }
  if (b.includes('raw') || b.includes('unadjusted')) return 'raw';
  if (b.includes('split')) return 'split-adjusted-close';
  return 'unknown';
}

function refExtractSeries(item, requiredBasis) {
  if (!item) return { ok: false, basis: 'unknown' };
  if (Array.isArray(item)) {
    if (requiredBasis && requiredBasis !== 'split-adjusted-close') return { ok: false, basis: 'split-adjusted-close' };
    const priceByDate = new Map();
    for (const b of item) {
      if (Array.isArray(b) && validDateStr(b[0]) && isPos(Number(b[4]))) priceByDate.set(b[0], Number(b[4]));
    }
    const dates = Array.from(priceByDate.keys()).sort();
    return { ok: dates.length >= 2, basis: 'split-adjusted-close', dates, priceByDate };
  }

  const pb = refNormalizeBasis(item.priceBasis);
  const ab = refNormalizeBasis(item.adjustedBasis);
  const hasAdj = Array.isArray(item.adjSeries) && item.adjSeries.length >= 2;
  const hasOhlcv = Array.isArray(item.ohlcv) && item.ohlcv.length >= 2;
  if (pb === 'raw' && !hasAdj) return { ok: false, basis: 'raw' };

  let arr = null;
  let idx = 4;
  let basis = null;

  if (requiredBasis === 'total-return-adjusted') {
    if (hasAdj && (ab === 'total-return-adjusted' || ab === 'unknown')) {
      arr = item.adjSeries;
      idx = 1;
      basis = 'total-return-adjusted';
    } else if (hasOhlcv && pb === 'total-return-adjusted') {
      arr = item.ohlcv;
      idx = 4;
      basis = 'total-return-adjusted';
    } else {
      return { ok: false, basis: pb || ab };
    }
  } else if (requiredBasis === 'adjusted-synthetic') {
    if (pb === 'raw') return { ok: false, basis: 'raw' };
    if (hasAdj && (ab === 'adjusted-synthetic' || pb === 'adjusted-synthetic')) {
      arr = item.adjSeries;
      idx = 1;
      basis = 'adjusted-synthetic';
    } else if (hasOhlcv && (pb === 'adjusted-synthetic' || ab === 'adjusted-synthetic')) {
      arr = item.ohlcv;
      idx = 4;
      basis = 'adjusted-synthetic';
    } else {
      return { ok: false, basis: pb || ab };
    }
  } else if (requiredBasis === 'split-adjusted-close') {
    if (pb === 'raw') return { ok: false, basis: 'raw' };
    if (hasOhlcv && (pb === 'unknown' || pb === 'split-adjusted-close')) {
      arr = item.ohlcv;
      idx = 4;
      basis = 'split-adjusted-close';
    } else {
      return { ok: false, basis: pb || ab };
    }
  } else {
    if (hasAdj && (ab === 'total-return-adjusted' || ab === 'adjusted-synthetic' || ab === 'unknown')) {
      arr = item.adjSeries;
      idx = 1;
      basis = ab === 'unknown' ? 'total-return-adjusted' : ab;
    } else if (hasOhlcv) {
      arr = item.ohlcv;
      idx = 4;
      basis = pb === 'unknown' ? 'split-adjusted-close' : pb;
    } else {
      return { ok: false, basis: pb };
    }
  }

  const priceByDate = new Map();
  for (let i = 0; i < arr.length; i += 1) {
    const b = arr[i];
    if (!Array.isArray(b) || b.length <= idx) continue;
    if (validDateStr(b[0]) && isPos(Number(b[idx]))) priceByDate.set(b[0], Number(b[idx]));
  }
  const dates = Array.from(priceByDate.keys()).sort();
  if (dates.length < 2) return { ok: false, basis };
  return { ok: true, basis, dates, priceByDate };
}

function refResolveBasis(rows, bench, basisMode) {
  const hasBench = Boolean(bench);
  const can = (x, b) => refExtractSeries(x, b).ok;

  const synthCount = rows.filter((r) => can(r, 'adjusted-synthetic')).length;
  const nonRawCount = rows.filter((r) => refNormalizeBasis(r.priceBasis) !== 'raw').length;
  if (synthCount >= 2 && synthCount === nonRawCount && (!hasBench || can(bench, 'adjusted-synthetic'))) {
    return 'adjusted-synthetic';
  }
  if (basisMode === 'total-return') return 'total-return-adjusted';

  const trCount = rows.filter((r) => can(r, 'total-return-adjusted')).length;
  const spCount = rows.filter((r) => can(r, 'split-adjusted-close')).length;
  const bTr = !hasBench || can(bench, 'total-return-adjusted');
  const bSp = !hasBench || can(bench, 'split-adjusted-close');

  if (trCount >= 2 && trCount >= spCount && bTr) return 'total-return-adjusted';
  if (spCount >= 2 && bSp) return 'split-adjusted-close';
  if (trCount >= 2 && bTr) return 'total-return-adjusted';
  return 'split-adjusted-close';
}

function refPitEps(row, asOfDate) {
  const sec = row && row.sec;
  if (!sec || !sec.available) return null;
  const cands = [];
  if (Array.isArray(sec.quarterlyTtmHistory)) {
    for (const q of sec.quarterlyTtmHistory) {
      if (q && validDateStr(q.filed) && q.filed <= asOfDate && isNum(q.ttmEps)) {
        cands.push({ filed: q.filed, eps: q.ttmEps, prio: 2 });
      }
    }
  }
  if (Array.isArray(sec.annualHistory)) {
    for (const a of sec.annualHistory) {
      if (a && validDateStr(a.filed) && a.filed <= asOfDate && isNum(a.epsDiluted)) {
        cands.push({ filed: a.filed, eps: a.epsDiluted, prio: 1 });
      }
    }
  }
  if (!cands.length) return null;
  cands.sort((a, b) => (a.filed !== b.filed ? b.filed.localeCompare(a.filed) : b.prio - a.prio));
  return cands[0];
}

function refWilderRsi(closes, endIdx, period = 14) {
  if (endIdx < period) return null;
  const start = Math.max(1, endIdx - Math.max(period * 4, 60));
  if (endIdx - start + 1 < period) return null;
  let gSum = 0;
  let lSum = 0;
  for (let i = start; i < start + period; i += 1) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gSum += d;
    else lSum += -d;
  }
  let avgG = gSum / period;
  let avgL = lSum / period;
  for (let i = start + period; i <= endIdx; i += 1) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (period - 1) + (d > 0 ? d : 0)) / period;
    avgL = (avgL * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (avgL <= EPS) return 100;
  return roundTo(100 - 100 / (1 + avgG / avgL), 2);
}

function refCausalSignal(row, series, asOfDate) {
  const idx = series.dates.indexOf(asOfDate);
  if (idx < 0) return null;
  const closes = [];
  for (let i = 0; i <= idx; i += 1) closes.push(series.priceByDate.get(series.dates[i]));
  const px = closes[idx];
  if (!isPos(px)) return null;

  let mom60Skip5Pct = null;
  if (idx >= 65) mom60Skip5Pct = roundTo((closes[idx - 5] / closes[idx - 65] - 1) * 100, 2);
  else if (idx >= 22) mom60Skip5Pct = roundTo((closes[idx - 2] / closes[idx - 22] - 1) * 100, 2);

  const rsi14 = refWilderRsi(closes, idx, 14);

  let sma50 = null;
  if (idx >= 49) {
    let s = 0;
    for (let i = idx - 49; i <= idx; i += 1) s += closes[i];
    sma50 = s / 50;
  }
  let sma200 = null;
  if (idx >= 199) {
    let s = 0;
    for (let i = idx - 199; i <= idx; i += 1) s += closes[i];
    sma200 = s / 200;
  }
  const ma = sma200 || sma50;
  const gapToMaPct = ma ? roundTo((px / ma - 1) * 100, 2) : null;

  let vol60AnnPct = null;
  const vw = Math.min(60, idx);
  if (vw >= 20) {
    const rs = [];
    for (let i = idx - vw + 1; i <= idx; i += 1) rs.push(closes[i] / closes[i - 1] - 1);
    const sd = sampleStd(rs);
    if (sd !== null) vol60AnnPct = roundTo(sd * Math.sqrt(252) * 100, 2);
  }

  const pit = refPitEps(row, asOfDate);
  const pitEarningsYieldPct = pit && pit.eps > 0 ? roundTo((pit.eps / px) * 100, 2) : null;

  return {
    symbol: row.symbol,
    asOfDate,
    price: px,
    mom60Skip5Pct,
    rsi14,
    gapToMaPct,
    vol60AnnPct,
    pitEarningsYieldPct
  };
}

function refMetrics(periods, dailySlice) {
  if (!periods.length) return null;
  let nav = 1;
  let peak = 1;
  let worstDd = 0;
  let bNav = 1;
  let bCnt = 0;
  let wins = 0;
  let turnSum = 0;
  let costSum = 0;
  let daysSum = 0;
  let incCnt = 0;
  let rawSum = 0;
  const normR = [];
  const negNormR = [];

  for (const p of periods) {
    const r = p.netReturnFrac;
    const h = Math.max(1, p.holdingSessions);
    nav *= 1 + r;
    if (nav > peak) peak = nav;
    const dd = nav / peak - 1;
    if (dd < worstDd) worstDd = dd;
    const sc = r / Math.sqrt(h);
    normR.push(sc);
    if (r < 0) negNormR.push(sc);
    rawSum += r;
    daysSum += h;
    if (r > 0) wins += 1;
    turnSum += p.turnoverFrac;
    costSum += p.costDragFrac;
    if (p.incomplete) incCnt += 1;
    if (isNum(p.benchReturnFrac)) {
      bNav *= 1 + p.benchReturnFrac;
      bCnt += 1;
    }
  }

  if (Array.isArray(dailySlice) && dailySlice.length >= 2) {
    let dp = dailySlice[0].strategy;
    let dWorst = 0;
    for (const pt of dailySlice) {
      if (pt.strategy > dp) dp = pt.strategy;
      if (dp > EPS) {
        const dd = pt.strategy / dp - 1;
        if (dd < dWorst) dWorst = dd;
      }
    }
    if (dWorst < worstDd) worstDd = dWorst;
  }

  const totalReturnPct = roundTo((nav - 1) * 100, 2);
  const yrs = daysSum / 252;
  const cagrPct = yrs >= 1 / 12 && nav > 0 ? roundTo((nav ** (1 / yrs) - 1) * 100, 2) : null;
  const sdNorm = sampleStd(normR);
  const annVolPct = sdNorm !== null ? roundTo(sdNorm * Math.sqrt(252) * 100, 2) : null;
  const meanDaily = daysSum > 0 ? rawSum / daysSum : 0;
  const sharpe = sdNorm && sdNorm > EPS ? roundTo((meanDaily * 252) / (sdNorm * Math.sqrt(252)), 2) : null;
  let sortino = null;
  if (negNormR.length >= 2) {
    const downDev = Math.sqrt(negNormR.reduce((s, x) => s + x * x, 0) / normR.length);
    if (downDev > EPS) sortino = roundTo((meanDaily * 252) / (downDev * Math.sqrt(252)), 2);
  }
  const maxDrawdownPct = roundTo(worstDd * 100, 2);
  const calmar = cagrPct !== null && maxDrawdownPct < -0.5 ? roundTo(cagrPct / Math.abs(maxDrawdownPct), 2) : null;
  const benchTotalReturnPct = bCnt === periods.length ? roundTo((bNav - 1) * 100, 2) : null;
  const excessTotalReturnPct =
    benchTotalReturnPct !== null && totalReturnPct !== null ? roundTo(totalReturnPct - benchTotalReturnPct, 2) : null;

  return {
    periods: periods.length,
    tradingDays: daysSum,
    startDate: periods[0].execDate,
    endDate: periods[periods.length - 1].endDate,
    totalReturnPct,
    cagrPct,
    annVolPct,
    sharpe,
    sortino,
    maxDrawdownPct,
    calmar,
    benchTotalReturnPct,
    excessTotalReturnPct,
    hitRatePct: roundTo((wins / periods.length) * 100, 1),
    avgTurnoverPct: roundTo((turnSum / periods.length) * 100, 1),
    totalCostDragPct: roundTo(costSum * 100, 2),
    incompletePeriods: incCnt
  };
}

/**
 * Reference Backtester Entry Point
 */
export function runReferenceBacktest(rows, benchmarkInput, opts = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const validStrats = new Set(['momentum_60_5', 'mean_reversion_rsi', 'pit_value_ey', 'pit_multifactor']);
  const strategy = validStrats.has(opts.strategy) ? opts.strategy : 'momentum_60_5';
  const topK = Math.max(1, Math.min(25, Math.round(Number(opts.topK) || 3)));
  const rebalanceDays = [5, 10, 21, 63].includes(Number(opts.rebalanceDays)) ? Number(opts.rebalanceDays) : 21;
  const executionLag = opts.executionLag === 0 ? 0 : 1;
  const costBps = clampVal(Number.isFinite(Number(opts.costBps)) ? Number(opts.costBps) : 10, 0, 200);
  const oosSplitPct = clampVal(Number.isFinite(Number(opts.oosSplitPct)) ? Number(opts.oosSplitPct) : 40, 20, 60);
  const basisMode = opts.basisMode === 'total-return' ? 'total-return' : 'auto';
  const missingEndPolicy = opts.missingEndPolicy === 'writeoff' ? 'writeoff' : 'freeze_last_known';
  const missingReturnFrac = clampVal(
    Number.isFinite(Number(opts.missingReturnFrac)) ? Number(opts.missingReturnFrac) : -1.0,
    -1.0,
    0
  );
  const customSignalFn = typeof opts.customSignalFn === 'function' ? opts.customSignalFn : null;
  const warmupOverride = Number.isInteger(opts.warmupBars) && opts.warmupBars >= 1 ? opts.warmupBars : null;

  if (list.length < 2) return { valid: false, comparisonBasis: null };

  const comparisonBasis = refResolveBasis(list, benchmarkInput, basisMode);
  const seriesMap = new Map();
  const rowMap = new Map();
  const dateFreq = new Map();
  let pitCount = 0;

  for (const r of list) {
    const s = refExtractSeries(r, comparisonBasis);
    if (!s.ok) continue;
    seriesMap.set(r.symbol, s);
    rowMap.set(r.symbol, r);
    for (const d of s.dates) dateFreq.set(d, (dateFreq.get(d) || 0) + 1);
    if (
      r.sec &&
      r.sec.available &&
      ((Array.isArray(r.sec.quarterlyTtmHistory) && r.sec.quarterlyTtmHistory.length > 0) ||
        (Array.isArray(r.sec.annualHistory) && r.sec.annualHistory.length > 0))
    ) {
      pitCount += 1;
    }
  }
  if (seriesMap.size < 2) return { valid: false, comparisonBasis: null };

  let benchSeries = null;
  if (benchmarkInput) {
    const b = refExtractSeries(benchmarkInput, comparisonBasis);
    if (b.ok) benchSeries = b;
  }

  const calendar = Array.from(dateFreq.entries())
    .filter(([d, c]) => c >= 2 && (!benchSeries || benchSeries.priceByDate.has(d)))
    .map(([d]) => d)
    .sort();

  const warmup = warmupOverride !== null ? warmupOverride : strategy === 'pit_value_ey' ? 20 : 66;
  if (calendar.length < warmup + executionLag + rebalanceDays + 1) return { valid: false, comparisonBasis: null };
  if (strategy === 'pit_value_ey' && !customSignalFn && pitCount < 2) return { valid: false, comparisonBasis: null };

  const sigIndices = [];
  for (let i = warmup; i + executionLag < calendar.length - 1; i += rebalanceDays) {
    sigIndices.push(i);
  }
  if (sigIndices.length < 2) return { valid: false, comparisonBasis: null };

  // Explicit dollar & share-lot ledger starting with $100 cash
  let ledgerCash = 100.0;
  let ledgerShares = {}; // sym -> shares
  const lastPx = {}; // sym -> last seen close <= current date
  const lastDt = {}; // sym -> date of last seen close
  let benchNav = 100.0;

  const dailyCurve = [{ date: calendar[sigIndices[0] + executionLag], strategy: 100, benchmark: benchSeries ? 100 : null }];
  const rebalances = [];

  for (let step = 0; step < sigIndices.length; step += 1) {
    const sigIdx = sigIndices[step];
    const execIdx = sigIdx + executionLag;
    const nextExecIdx = step + 1 < sigIndices.length ? sigIndices[step + 1] + executionLag : calendar.length - 1;

    const signalDate = calendar[sigIdx];
    const execDate = calendar[execIdx];
    const endDate = calendar[nextExecIdx];
    const holdingSessions = nextExecIdx - execIdx;

    // 1. Score securities strictly on signalDate
    const scored = [];
    for (const [sym, s] of seriesMap.entries()) {
      if (!s.priceByDate.has(signalDate)) continue;
      const r = rowMap.get(sym);
      const sig = refCausalSignal(r, s, signalDate);
      if (!sig) continue;
      let val = null;
      if (customSignalFn) {
        val = customSignalFn(r, sig, signalDate);
      } else if (strategy === 'momentum_60_5') {
        val = sig.mom60Skip5Pct;
      } else if (strategy === 'mean_reversion_rsi') {
        if (sig.rsi14 !== null) {
          const bonus = sig.gapToMaPct !== null && sig.gapToMaPct < 0 ? Math.min(25, -sig.gapToMaPct) : 0;
          val = (100 - sig.rsi14) + bonus * 0.5;
        }
      } else if (strategy === 'pit_value_ey') {
        val = sig.pitEarningsYieldPct;
      } else if (strategy === 'pit_multifactor') {
        const parts = [];
        if (sig.pitEarningsYieldPct !== null) parts.push(clampVal(sig.pitEarningsYieldPct * 12, -50, 120));
        if (sig.mom60Skip5Pct !== null) parts.push(clampVal(sig.mom60Skip5Pct, -50, 120));
        if (sig.vol60AnnPct !== null) parts.push(clampVal(45 - sig.vol60AnnPct, -50, 45));
        if (parts.length >= 2) val = avg(parts);
      }
      if (isNum(val)) scored.push({ sym, val, s });
    }

    scored.sort((a, b) => b.val - a.val || a.sym.localeCompare(b.sym));
    const picks = scored.slice(0, Math.min(topK, scored.length));

    // 2. Mark pre-rebalance ledger at execDate (using lastPx for halted holdings)
    let equityBefore = ledgerCash;
    const prevValBySym = {};
    const lockedSet = new Set();
    for (const [sym, sh] of Object.entries(ledgerShares)) {
      if (!(sh > EPS)) continue;
      const s = seriesMap.get(sym);
      if (s && s.priceByDate.has(execDate)) {
        const px = s.priceByDate.get(execDate);
        lastPx[sym] = px;
        lastDt[sym] = execDate;
        prevValBySym[sym] = sh * px;
      } else {
        lockedSet.add(sym);
        prevValBySym[sym] = sh * lastPx[sym];
      }
      equityBefore += prevValBySym[sym];
    }

    const prevW = {};
    let lockedTotalW = 0;
    for (const [sym, val] of Object.entries(prevValBySym)) {
      const w = equityBefore > EPS ? val / equityBefore : 0;
      if (w > EPS) {
        prevW[sym] = w;
        if (lockedSet.has(sym)) lockedTotalW += w;
      }
    }
    prevW.__CASH__ = equityBefore > EPS ? Math.max(0, ledgerCash / equityBefore) : 1.0;

    // 3. Build target weights strictly from execDate availability
    const freeW = Math.max(0, 1 - lockedTotalW);
    const targetW = {};
    for (const sym of lockedSet) {
      if (prevW[sym] > EPS) targetW[sym] = prevW[sym];
    }
    const nonLockedPicks = picks.filter((p) => !lockedSet.has(p.sym));
    const slotW = nonLockedPicks.length > 0 ? freeW / nonLockedPicks.length : 0;
    let unfilledCount = 0;

    for (const p of nonLockedPicks) {
      if (p.s.priceByDate.has(execDate)) {
        targetW[p.sym] = slotW;
        lastPx[p.sym] = p.s.priceByDate.get(execDate);
        lastDt[p.sym] = execDate;
      } else {
        unfilledCount += 1;
      }
    }

    let eqWSum = 0;
    for (const [k, w] of Object.entries(targetW)) {
      if (k !== '__CASH__' && w > 0) eqWSum += w;
    }
    targetW.__CASH__ = Math.max(0, 1 - eqWSum);

    // 4. Cash-inclusive turnover & equity-side transaction costs
    const assetKeys = new Set([...Object.keys(prevW), ...Object.keys(targetW), '__CASH__']);
    let absAll = 0;
    let tradedEq = 0;
    for (const k of assetKeys) {
      const d = Math.abs((targetW[k] || 0) - (prevW[k] || 0));
      absAll += d;
      if (k !== '__CASH__') tradedEq += d;
    }
    const turnoverFrac = absAll / 2;
    const costDragFrac = tradedEq * (costBps / 10000);
    const costDollars = equityBefore * costDragFrac;

    // 5. Execute trades on dollar/share ledger (locked shares remain physically frozen)
    const newShares = {};
    const entryPx = {};
    let lockedDollars = 0;
    for (const sym of lockedSet) {
      if (ledgerShares[sym] > EPS) {
        newShares[sym] = ledgerShares[sym];
        entryPx[sym] = lastPx[sym];
        lockedDollars += newShares[sym] * lastPx[sym];
      }
    }
    const freeDollars = Math.max(0, equityBefore - lockedDollars);
    const tradableNetDollars = Math.max(0, freeDollars - costDollars);
    let cashDollars = freeW > EPS ? tradableNetDollars * (targetW.__CASH__ / freeW) : 0;

    for (const [sym, w] of Object.entries(targetW)) {
      if (sym === '__CASH__' || !(w > EPS) || lockedSet.has(sym)) continue;
      const px = seriesMap.get(sym).priceByDate.get(execDate);
      const alloc = freeW > EPS ? tradableNetDollars * (w / freeW) : 0;
      newShares[sym] = alloc / px;
      entryPx[sym] = px;
      lastPx[sym] = px;
      lastDt[sym] = execDate;
    }

    // 6. Daily mark-to-market walk across [execIdx + 1 .. nextExecIdx]
    let dayNav = Math.max(0, equityBefore - costDollars);
    const endVals = {};
    for (let dIdx = execIdx + 1; dIdx <= nextExecIdx; dIdx += 1) {
      const dStr = calendar[dIdx];
      let navDay = cashDollars;
      for (const [sym, sh] of Object.entries(newShares)) {
        const s = seriesMap.get(sym);
        if (s.priceByDate.has(dStr)) {
          const px = s.priceByDate.get(dStr);
          lastPx[sym] = px;
          lastDt[sym] = dStr;
          endVals[sym] = sh * px;
        } else if (dIdx === nextExecIdx && missingEndPolicy === 'writeoff') {
          endVals[sym] = sh * Math.max(0, entryPx[sym] * (1 + missingReturnFrac));
        } else {
          endVals[sym] = sh * lastPx[sym];
        }
        navDay += endVals[sym];
      }
      dayNav = navDay;
      dailyCurve.push({
        date: dStr,
        strategy: roundTo(dayNav, 4),
        benchmark:
          benchSeries && benchSeries.priceByDate.has(execDate) && benchSeries.priceByDate.has(dStr)
            ? roundTo(benchNav * (benchSeries.priceByDate.get(dStr) / benchSeries.priceByDate.get(execDate)), 2)
            : null
      });
    }

    // 7. Carry shares and cash into next period (with writeoff removal if configured)
    let missingEndCount = 0;
    const carriedShares = {};
    for (const [sym, sh] of Object.entries(newShares)) {
      const hasEnd = seriesMap.get(sym).priceByDate.has(endDate);
      if (!hasEnd) {
        missingEndCount += 1;
        if (missingEndPolicy === 'writeoff') {
          cashDollars += endVals[sym] || 0;
          continue;
        }
      }
      if (dayNav > EPS && (endVals[sym] || 0) > EPS) {
        carriedShares[sym] = sh;
      }
    }
    ledgerShares = carriedShares;
    ledgerCash = cashDollars;

    const netReturnFrac = equityBefore > EPS ? dayNav / equityBefore - 1 : 0;
    let benchReturnFrac = null;
    if (benchSeries && benchSeries.priceByDate.has(execDate) && benchSeries.priceByDate.has(endDate)) {
      benchReturnFrac = benchSeries.priceByDate.get(endDate) / benchSeries.priceByDate.get(execDate) - 1;
      benchNav *= 1 + benchReturnFrac;
    }

    const holdings = Object.keys(targetW)
      .filter((k) => k !== '__CASH__' && targetW[k] > EPS)
      .sort();
    const initialWeights = {};
    for (const [k, v] of Object.entries(targetW)) {
      if (v > EPS) initialWeights[k] = roundTo(v, 6);
    }

    rebalances.push({
      signalDate,
      execDate,
      endDate,
      holdingSessions,
      holdings,
      initialWeights,
      cashWeight: roundTo(targetW.__CASH__, 6),
      turnoverFrac,
      tradedEquityFrac: tradedEq,
      costDragFrac,
      netReturnFrac,
      benchReturnFrac,
      incomplete: missingEndCount > 0 || unfilledCount > 0
    });
  }

  const totalPeriods = rebalances.length;
  const oosCount = Math.max(1, Math.round((totalPeriods * oosSplitPct) / 100));
  const isCount = Math.max(1, totalPeriods - oosCount);
  const isRows = rebalances.slice(0, isCount);
  const oosRows = rebalances.slice(isCount);
  const splitDate = oosRows.length ? oosRows[0].execDate : null;
  const isDaily = splitDate ? dailyCurve.filter((p) => p.date <= splitDate) : dailyCurve;
  const oosDaily = splitDate ? dailyCurve.filter((p) => p.date >= splitDate) : [];

  return {
    valid: true,
    comparisonBasis,
    splitDate,
    full: refMetrics(rebalances, dailyCurve),
    inSample: refMetrics(isRows, isDaily),
    outOfSample: refMetrics(oosRows, oosDaily),
    dailyEquityCurve: dailyCurve,
    rebalances
  };
}
