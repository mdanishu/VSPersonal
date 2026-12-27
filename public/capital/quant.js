/* global module */
/**
 * Viden Capital — Quantitative Research Engine (Zero External Dependencies)
 * Runs identically in browser (window.VidenQuant) and Node.js test suites.
 *
 * Design principles adopted from institutional quant architectures:
 * - Point72/csp: Single-source-of-truth causal signal functions shared across
 *   historical simulation (backtesting) and live daily signal monitoring.
 * - ArcticDB: Strict bi-temporal / point-in-time discipline (SEC filed <= asOfDate,
 *   explicit priceBasis verification, never substituting raw for adjusted prices).
 * - gs-quant: Covariance-based MCTR risk attribution, systematic vs idiosyncratic
 *   variance decomposition (R^2), VaR/CVaR, Sharpe/Sortino/Calmar, stress regimes.
 * - Perspective / D-Tale: Transparent coverage counts, winsorized dispersion, and
 *   explicit missing-data reasons without bundling heavy WASM or Python servers.
 *
 * Financial integrity: Never fabricates prices, fundamentals, or benchmark bars.
 * No brokerage execution or automatic trading.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.VidenQuant = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const EPS = 1e-9;

  const DEFAULT_FACTOR_WEIGHTS = {
    value: 25,
    quality: 25,
    growth: 20,
    momentum: 15,
    lowVol: 15
  };

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function isPos(v) {
    return isFiniteNum(v) && v > EPS;
  }

  function round(v, digits = 2) {
    if (!isFiniteNum(v)) return null;
    const f = Math.pow(10, digits);
    return Math.round(v * f) / f;
  }

  function dateOK(s) {
    return (
      typeof s === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().startsWith(s)
    );
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function mean(arr) {
    if (!arr.length) return null;
    return arr.reduce((s, x) => s + x, 0) / arr.length;
  }

  function median(arr) {
    if (!arr.length) return null;
    const s = arr.slice().sort((a, b) => a - b);
    const n = s.length;
    return (s[Math.floor(n / 2)] + s[Math.floor((n - 1) / 2)]) / 2;
  }

  function stdDevSample(arr) {
    if (arr.length < 2) return null;
    const m = mean(arr);
    const v = arr.reduce((s, x) => s + Math.pow(x - m, 2), 0) / (arr.length - 1);
    return Math.sqrt(Math.max(0, v));
  }

  function normalizeBasis(raw) {
    const b = String(raw || '').trim().toLowerCase();
    if (!b) return null;
    if (b === 'raw' || b === 'unadjusted' || b === 'unadjusted-close') return 'raw';
    if (b === 'total-return-adjusted' || b === 'split-and-dividend-adjusted' || b === 'adjclose') {
      return 'total-return-adjusted';
    }
    if (b === 'adjusted-synthetic' || b === 'synthetic') return 'adjusted-synthetic';
    if (b === 'split-adjusted-close' || b === 'split-adjusted') return 'split-adjusted-close';
    return b;
  }

  /**
   * Resolves a validated, sorted [date, price] series for a stock or benchmark.
   * Refuses raw/unadjusted histories when adjusted histories are required.
   */
  function extractCleanPriceSeries(item, opts) {
    const o = opts || {};
    const allowSplitAdjusted = o.allowSplitAdjusted !== false;
    if (!item) return { ok: false, basis: null, reason: 'Missing series', map: new Map(), dates: [] };

    if (Array.isArray(item)) {
      const map = new Map();
      for (const bar of item) {
        if (!Array.isArray(bar) || bar.length < 2) continue;
        const idx = bar.length >= 5 ? 4 : 1;
        const d = bar[0];
        const p = Number(bar[idx]);
        if (dateOK(d) && isPos(p)) map.set(d, p);
      }
      const dates = Array.from(map.keys()).sort();
      return { ok: dates.length >= 2, basis: 'split-adjusted-close', reason: dates.length >= 2 ? null : 'Insufficient history', map, dates };
    }

    const pb = normalizeBasis(item.priceBasis);
    const ab = normalizeBasis(item.adjustedBasis);
    const hasAdj = Array.isArray(item.adjSeries) && item.adjSeries.length >= 2;
    const hasOhlcv = Array.isArray(item.ohlcv) && item.ohlcv.length >= 2;

    if (pb === 'raw' && !hasAdj) {
      return { ok: false, basis: 'raw', reason: 'Unadjusted raw price history excluded', map: new Map(), dates: [] };
    }

    let rawArr = null;
    let valIdx = 4;
    let basis = 'split-adjusted-close';

    if (hasAdj && (ab === 'total-return-adjusted' || ab === 'adjusted-synthetic' || !ab)) {
      rawArr = item.adjSeries;
      valIdx = 1;
      basis = ab || 'total-return-adjusted';
    } else if (hasOhlcv && (allowSplitAdjusted || pb === 'total-return-adjusted' || pb === 'adjusted-synthetic')) {
      rawArr = item.ohlcv;
      valIdx = 4;
      basis = pb || 'split-adjusted-close';
    } else {
      return { ok: false, basis: pb, reason: hasOhlcv ? 'Missing total-return adjusted series' : 'No price history', map: new Map(), dates: [] };
    }

    const map = new Map();
    for (const bar of rawArr) {
      if (!Array.isArray(bar) || bar.length <= valIdx) continue;
      const d = bar[0];
      const p = Number(bar[valIdx]);
      if (dateOK(d) && isPos(p)) map.set(d, p);
    }
    const dates = Array.from(map.keys()).sort();
    return {
      ok: dates.length >= 2,
      basis,
      reason: dates.length >= 2 ? null : 'Insufficient completed daily bars',
      map,
      dates
    };
  }

  // -------------------------------------------------------------------------
  // Shared Causal Signal Helpers (Point72/csp simulation <-> live parity!)
  // Strictly consume ONLY bars & SEC filings observable on or before asOfDate.
  // -------------------------------------------------------------------------

  /**
   * Returns most recent publicly filed TTM/annual EPS strictly satisfying filed <= asOfDate.
   * Zero look-ahead: ignores periodEnd when filed date is missing or after asOfDate.
   */
  function getPointInTimeEps(row, asOfDate) {
    if (!row || !row.sec || !row.sec.available || !dateOK(asOfDate)) return null;
    const candidates = [];
    const qHist = Array.isArray(row.sec.quarterlyTtmHistory) ? row.sec.quarterlyTtmHistory : [];
    for (const q of qHist) {
      if (q && dateOK(q.filed) && q.filed <= asOfDate && isFiniteNum(q.ttmEps)) {
        candidates.push({
          eps: q.ttmEps,
          filed: q.filed,
          periodEnd: q.periodEnd || q.filed,
          form: q.form || '10-Q',
          priority: 2
        });
      }
    }
    const aHist = Array.isArray(row.sec.annualHistory) ? row.sec.annualHistory : [];
    for (const a of aHist) {
      if (a && dateOK(a.filed) && a.filed <= asOfDate && isFiniteNum(a.epsDiluted)) {
        candidates.push({
          eps: a.epsDiluted,
          filed: a.filed,
          periodEnd: a.periodEnd || a.filed,
          form: '10-K',
          priority: 1
        });
      }
    }
    if (!candidates.length) return null;
    candidates.sort((x, y) => {
      if (x.filed !== y.filed) return y.filed.localeCompare(x.filed);
      return y.priority - x.priority;
    });
    return candidates[0];
  }

  /**
   * Causal Wilder RSI-14 computed strictly on closes ending at index `endIdx`.
   */
  function causalWilderRsiAt(closes, endIdx, period = 14) {
    if (!Array.isArray(closes) || endIdx < period) return null;
    const start = Math.max(1, endIdx - Math.max(period * 4, 60));
    if (endIdx - start + 1 < period) return null;
    let avgGain = 0;
    let avgLoss = 0;
    for (let i = start; i < start + period; i += 1) {
      const diff = closes[i] - closes[i - 1];
      if (diff > 0) avgGain += diff;
      else avgLoss += -diff;
    }
    avgGain /= period;
    avgLoss /= period;
    for (let i = start + period; i <= endIdx; i += 1) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }
    if (avgLoss <= EPS) return 100;
    const rs = avgGain / avgLoss;
    return round(100 - 100 / (1 + rs), 2);
  }

  /**
   * Computes causal technical & PIT signals for a single security strictly as of `asOfDate`.
   * Used identically by both the Historical Backtester and the Daily Signal Monitor!
   */
  function evaluateCausalSignalsAtDate(row, seriesInfo, asOfDate) {
    if (!seriesInfo || !seriesInfo.ok || !dateOK(asOfDate)) return null;
    const idx = seriesInfo.dates.indexOf(asOfDate);
    if (idx < 0) return null;
    const closes = seriesInfo.dates.slice(0, idx + 1).map((d) => seriesInfo.map.get(d));
    const price = closes[idx];
    if (!isPos(price)) return null;

    // 60D-skip-5D momentum (or 20D-skip-2D fallback when <66 bars exist)
    let mom60Skip5Pct = null;
    if (idx >= 65) {
      mom60Skip5Pct = round((closes[idx - 5] / closes[idx - 65] - 1) * 100, 2);
    } else if (idx >= 22) {
      mom60Skip5Pct = round((closes[idx - 2] / closes[idx - 22] - 1) * 100, 2);
    }

    const ret20dPct = idx >= 20 ? round((price / closes[idx - 20] - 1) * 100, 2) : null;
    const rsi14 = causalWilderRsiAt(closes, idx, 14);

    // Causal SMA-50 and SMA-200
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
    const refMa = sma200 || sma50;
    const gapToMaPct = refMa ? round((price / refMa - 1) * 100, 2) : null;

    // Causal 60-day realized annualized volatility
    let vol60AnnPct = null;
    const volWin = Math.min(60, idx);
    if (volWin >= 20) {
      const rets = [];
      for (let i = idx - volWin + 1; i <= idx; i += 1) {
        rets.push(closes[i] / closes[i - 1] - 1);
      }
      const sd = stdDevSample(rets);
      if (sd !== null) vol60AnnPct = round(sd * Math.sqrt(252) * 100, 2);
    }

    // Strict Point-in-Time SEC Earnings Yield (filed <= asOfDate)
    const pit = getPointInTimeEps(row, asOfDate);
    const pitEarningsYieldPct = pit && pit.eps > 0 ? round((pit.eps / price) * 100, 2) : null;
    const pitPe = pit && pit.eps > 0 ? round(price / pit.eps, 2) : null;

    return {
      symbol: row.symbol,
      asOfDate,
      price,
      mom60Skip5Pct,
      ret20dPct,
      rsi14,
      sma50: sma50 ? round(sma50, 2) : null,
      sma200: sma200 ? round(sma200, 2) : null,
      gapToMaPct,
      vol60AnnPct,
      pitEps: pit ? pit.eps : null,
      pitFiled: pit ? pit.filed : null,
      pitEarningsYieldPct,
      pitPe
    };
  }

  // -------------------------------------------------------------------------
  // Priority 2: Cross-Sectional Factor Ranking with Configurable Weights
  // -------------------------------------------------------------------------

  function computeZScoreMap(items, extractor, opts) {
    const o = opts || {};
    const sectorNeutral = Boolean(o.sectorNeutral);
    const winsorCap = isPos(o.winsorCap) ? o.winsorCap : 2.5;
    const out = new Map();

    const vals = [];
    for (const item of items) {
      const v = extractor(item);
      if (isFiniteNum(v)) vals.push({ item, v });
    }
    if (vals.length < 2) {
      for (const { item } of vals) out.set(item.symbol, 0);
      return out;
    }

    function zScoreSubset(subset) {
      const rawNums = subset.map((x) => x.v);
      const m = mean(rawNums);
      const sd = stdDevSample(rawNums);
      const res = new Map();
      if (!sd || sd <= EPS) {
        for (const x of subset) res.set(x.item.symbol, 0);
        return res;
      }
      for (const x of subset) {
        res.set(x.item.symbol, clamp((x.v - m) / sd, -winsorCap, winsorCap));
      }
      return res;
    }

    const globalZ = zScoreSubset(vals);
    if (!sectorNeutral) return globalZ;

    const byGroup = new Map();
    for (const entry of vals) {
      const g = String(entry.item.sector || entry.item.theme || 'Unclassified').trim() || 'Unclassified';
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push(entry);
    }

    for (const subset of byGroup.values()) {
      if (subset.length >= 3) {
        const localZ = zScoreSubset(subset);
        for (const [sym, z] of localZ.entries()) out.set(sym, z);
      } else {
        for (const entry of subset) out.set(entry.item.symbol, globalZ.get(entry.item.symbol));
      }
    }
    return out;
  }

  function deriveRowMomentumAndVol(row) {
    let mom60 = null;
    let volAnn = isPos(row.volAnn) ? row.volAnn : null;
    let maxDd = isFiniteNum(row.maxDd) ? row.maxDd : null;

    if (Array.isArray(row.ohlcv) && row.ohlcv.length >= 22) {
      const closes = row.ohlcv
        .map((b) => (Array.isArray(b) ? Number(b[4]) : NaN))
        .filter((v) => isPos(v));
      const n = closes.length;
      if (n >= 66) {
        mom60 = (closes[n - 6] / closes[n - 66] - 1) * 100;
      } else if (n >= 22) {
        mom60 = (closes[n - 1] / closes[n - 21] - 1) * 100;
      }
      if (volAnn === null && n >= 21) {
        const slice = closes.slice(-Math.min(61, n));
        const rets = [];
        for (let i = 1; i < slice.length; i += 1) rets.push(slice[i] / slice[i - 1] - 1);
        const sd = stdDevSample(rets);
        if (sd !== null) volAnn = sd * Math.sqrt(252) * 100;
      }
      if (maxDd === null && n >= 20) {
        let peak = closes[0];
        let worst = 0;
        for (const c of closes) {
          if (c > peak) peak = c;
          const dd = (c / peak - 1) * 100;
          if (dd < worst) worst = dd;
        }
        maxDd = worst;
      }
    }
    if (mom60 === null && isFiniteNum(row.m1Return)) mom60 = row.m1Return;
    return { mom60, volAnn, maxDd };
  }

  /**
   * Ranks the filtered universe cross-sectionally across 5 configurable factor sleeves:
   * Value, Quality, Growth, Momentum, Low Volatility.
   * Uses winsorized z-scores (±2.5σ) and percentile ranks (0–100); withholds stocks below minCoveragePct.
   */
  function computeCrossSectionalFactorRanks(rows, opts) {
    const o = opts || {};
    const list = Array.isArray(rows) ? rows : [];
    const sectorNeutral = Boolean(o.sectorNeutral);
    const minCoveragePct = isFiniteNum(o.minCoveragePct) ? clamp(o.minCoveragePct, 10, 100) : 40;

    const rawW = { ...DEFAULT_FACTOR_WEIGHTS, ...(o.weights || {}) };
    const sleeveKeys = ['value', 'quality', 'growth', 'momentum', 'lowVol'];
    const cleanW = {};
    let totalW = 0;
    for (const k of sleeveKeys) {
      const v = Number(rawW[k]);
      cleanW[k] = Number.isFinite(v) && v >= 0 ? v : 0;
      totalW += cleanW[k];
    }
    if (totalW <= EPS) {
      for (const k of sleeveKeys) cleanW[k] = DEFAULT_FACTOR_WEIGHTS[k];
      totalW = 100;
    }
    const normW = {};
    for (const k of sleeveKeys) normW[k] = (cleanW[k] / totalW) * 100;

    if (!list.length) {
      return {
        count: 0,
        rankedCount: 0,
        withheldCount: 0,
        sectorNeutral,
        minCoveragePct,
        weights: normW,
        sleeveCoverage: { value: 0, quality: 0, growth: 0, momentum: 0, lowVol: 0 },
        rows: []
      };
    }

    const enriched = list.map((r) => {
      const derived = deriveRowMomentumAndVol(r);
      const secFq = r.sec && r.sec.available && r.sec.forensics ? r.sec.forensics : null;
      return {
        raw: r,
        symbol: r.symbol,
        name: r.name || r.symbol,
        sector: r.sector || '',
        theme: r.theme || '',
        currency: r.currency || 'USD',
        price: r.price,
        // Value sub-signals (higher = cheaper)
        earningsYield: isPos(r.pe) && r.pe < 300 ? 100 / r.pe : null,
        fwdEarningsYield: isPos(r.forward) && r.forward < 300 ? 100 / r.forward : null,
        peDiscount: isFiniteNum(r.discount) ? clamp(r.discount, -150, 95) : null,
        fcfYield: isFiniteNum(r.fcf) ? clamp(r.fcf, -30, 30) : null,
        // Quality sub-signals (higher = stronger)
        opMargin: isFiniteNum(r.margin) ? clamp(r.margin, -50, 80) : null,
        roic: isFiniteNum(r.roic) ? clamp(r.roic, -30, 80) : null,
        lowLeverage: isFiniteNum(r.debt) && r.debt >= 0 ? -clamp(r.debt, 0, 12) : null,
        cashConv: secFq && isFiniteNum(secFq.fcfConversionPct) ? clamp(secFq.fcfConversionPct, -50, 150) : null,
        // Growth sub-signals
        revGrowth: isFiniteNum(r.growth) ? clamp(r.growth, -50, 150) : null,
        epsGrowth: isFiniteNum(r.epsGrowth) ? clamp(r.epsGrowth, -80, 150) : null,
        // Momentum sub-signals
        mom60: isFiniteNum(derived.mom60) ? clamp(derived.mom60, -70, 200) : null,
        gap200: isFiniteNum(r.gap) ? clamp(r.gap, -60, 120) : null,
        // Low Volatility sub-signals (higher = lower risk)
        invVol: isPos(derived.volAnn) ? -clamp(derived.volAnn, 5, 150) : null,
        invMaxDd: isFiniteNum(derived.maxDd) ? clamp(derived.maxDd, -90, 0) : null
      };
    });

    const zOpts = { sectorNeutral, winsorCap: 2.5 };
    const subZ = {
      earningsYield: computeZScoreMap(enriched, (x) => x.earningsYield, zOpts),
      fwdEarningsYield: computeZScoreMap(enriched, (x) => x.fwdEarningsYield, zOpts),
      peDiscount: computeZScoreMap(enriched, (x) => x.peDiscount, zOpts),
      fcfYield: computeZScoreMap(enriched, (x) => x.fcfYield, zOpts),
      opMargin: computeZScoreMap(enriched, (x) => x.opMargin, zOpts),
      roic: computeZScoreMap(enriched, (x) => x.roic, zOpts),
      lowLeverage: computeZScoreMap(enriched, (x) => x.lowLeverage, zOpts),
      cashConv: computeZScoreMap(enriched, (x) => x.cashConv, zOpts),
      revGrowth: computeZScoreMap(enriched, (x) => x.revGrowth, zOpts),
      epsGrowth: computeZScoreMap(enriched, (x) => x.epsGrowth, zOpts),
      mom60: computeZScoreMap(enriched, (x) => x.mom60, zOpts),
      gap200: computeZScoreMap(enriched, (x) => x.gap200, zOpts),
      invVol: computeZScoreMap(enriched, (x) => x.invVol, zOpts),
      invMaxDd: computeZScoreMap(enriched, (x) => x.invMaxDd, zOpts)
    };

    const sleeveSpec = {
      value: ['earningsYield', 'fwdEarningsYield', 'peDiscount', 'fcfYield'],
      quality: ['opMargin', 'roic', 'lowLeverage', 'cashConv'],
      growth: ['revGrowth', 'epsGrowth'],
      momentum: ['mom60', 'gap200'],
      lowVol: ['invVol', 'invMaxDd']
    };

    const sleeveCoverage = { value: 0, quality: 0, growth: 0, momentum: 0, lowVol: 0 };

    const scored = enriched.map((e) => {
      const factors = {};
      const missingSleeves = [];
      let weightedSum = 0;
      let coveredWeight = 0;
      let availableSleeves = 0;

      for (const sk of sleeveKeys) {
        const subVals = [];
        for (const subK of sleeveSpec[sk]) {
          const z = subZ[subK].get(e.symbol);
          if (isFiniteNum(z)) subVals.push(z);
        }
        if (subVals.length) {
          const zAvg = mean(subVals);
          factors[sk] = round(zAvg, 2);
          sleeveCoverage[sk] += 1;
          availableSleeves += 1;
          if (normW[sk] > 0) {
            weightedSum += zAvg * (normW[sk] / 100);
            coveredWeight += normW[sk];
          }
        } else {
          factors[sk] = null;
          if (normW[sk] > 0) missingSleeves.push(sk);
        }
      }

      const coveragePct = round(coveredWeight, 0);
      const withheld = coveragePct < minCoveragePct;
      const compositeZ = withheld || coveredWeight <= EPS ? null : round(weightedSum / (coveredWeight / 100), 3);

      // Identify strongest and weakest contributing sleeves
      const contribPairs = sleeveKeys
        .filter((k) => factors[k] !== null && normW[k] > 0)
        .map((k) => ({ key: k, z: factors[k], contrib: factors[k] * (normW[k] / 100) }))
        .sort((a, b) => b.contrib - a.contrib);

      return {
        symbol: e.symbol,
        name: e.name,
        sector: e.sector,
        theme: e.theme,
        currency: e.currency,
        price: e.price,
        factors,
        compositeZ,
        percentile: null,
        rank: null,
        withheld,
        withheldReason: withheld ? `Withheld: ${coveragePct}% factor weight coverage (need ≥${minCoveragePct}%).` : null,
        coveragePct,
        availableSleeves,
        missingSleeves,
        topDriver: contribPairs.length ? contribPairs[0].key : null,
        topDrag: contribPairs.length ? contribPairs[contribPairs.length - 1].key : null
      };
    });

    const eligible = scored
      .filter((x) => !x.withheld && isFiniteNum(x.compositeZ))
      .sort((a, b) => b.compositeZ - a.compositeZ || a.symbol.localeCompare(b.symbol));

    const nElig = eligible.length;
    eligible.forEach((item, idx) => {
      item.rank = idx + 1;
      item.percentile = nElig > 1 ? round(((nElig - 1 - idx) / (nElig - 1)) * 100, 1) : 100;
    });

    const withheldItems = scored
      .filter((x) => x.withheld || !isFiniteNum(x.compositeZ))
      .sort((a, b) => a.symbol.localeCompare(b.symbol));

    return {
      count: list.length,
      rankedCount: eligible.length,
      withheldCount: withheldItems.length,
      sectorNeutral,
      minCoveragePct,
      weights: normW,
      sleeveCoverage,
      rows: [...eligible, ...withheldItems]
    };
  }

  // -------------------------------------------------------------------------
  // Priority 3: Historical Strategy Backtesting
  // Causal rebalancing, transaction costs, PIT SEC fundamentals,
  // survivorship & price-basis warnings, benchmark alignment, OOS testing.
  // -------------------------------------------------------------------------

  const BACKTEST_STRATEGIES = {
    momentum_60_5: {
      id: 'momentum_60_5',
      label: 'Momentum (60D skip-5D)',
      description: 'Ranks eligible stocks by trailing 60-session return skipping the most recent 5 sessions; holds Top K equal-weight.'
    },
    mean_reversion_rsi: {
      id: 'mean_reversion_rsi',
      label: 'Pullback / Mean Reversion (RSI-14 & 200D)',
      description: 'Selects the most oversold stocks (lowest causal Wilder RSI-14 and pullback below moving average); holds Top K equal-weight.'
    },
    pit_value_ey: {
      id: 'pit_value_ey',
      label: 'Point-in-Time Value (SEC Earnings Yield)',
      description: 'Strictly uses SEC 10-K/10-Q EPS with filed <= rebalanceDate divided by rebalance close; holds Top K highest positive earnings yield. Never uses current snapshot P/E backward in time.'
    },
    pit_multifactor: {
      id: 'pit_multifactor',
      label: 'Multi-Factor Causal (PIT Value + Mom + Low-Vol)',
      description: 'Combines causal PIT SEC earnings yield (when filed <= date), 60D-skip-5D momentum, and inverse 60D realized volatility; holds Top K equal-weight.'
    }
  };

  function computePeriodMetrics(periodRows, periodsPerYear) {
    if (!periodRows.length) {
      return {
        periods: 0,
        startDate: null,
        endDate: null,
        totalReturnPct: null,
        cagrPct: null,
        annVolPct: null,
        sharpe: null,
        sortino: null,
        maxDrawdownPct: null,
        calmar: null,
        benchTotalReturnPct: null,
        excessTotalReturnPct: null,
        hitRatePct: null,
        avgTurnoverPct: null,
        totalCostDragPct: null
      };
    }

    let eq = 1;
    let peak = 1;
    let maxDd = 0;
    let benchEq = 1;
    let benchValidCount = 0;
    let wins = 0;
    let totalTurnover = 0;
    let totalCost = 0;
    const netRets = [];
    const negRets = [];

    for (const p of periodRows) {
      const r = p.netReturnFrac;
      eq *= 1 + r;
      if (eq > peak) peak = eq;
      const dd = eq / peak - 1;
      if (dd < maxDd) maxDd = dd;
      netRets.push(r);
      if (r < 0) negRets.push(r);
      if (r > 0) wins += 1;
      totalTurnover += p.turnoverFrac;
      totalCost += p.costDragFrac;
      if (isFiniteNum(p.benchReturnFrac)) {
        benchEq *= 1 + p.benchReturnFrac;
        benchValidCount += 1;
      }
    }

    const totalReturnPct = round((eq - 1) * 100, 2);
    const years = periodRows.length / periodsPerYear;
    const cagrPct = years > 0.15 && eq > 0 ? round((Math.pow(eq, 1 / years) - 1) * 100, 2) : null;
    const sd = stdDevSample(netRets);
    const annVolPct = sd !== null ? round(sd * Math.sqrt(periodsPerYear) * 100, 2) : null;
    const mRet = mean(netRets);
    const sharpe = sd && sd > EPS ? round((mRet / sd) * Math.sqrt(periodsPerYear), 2) : null;

    let sortino = null;
    if (negRets.length >= 2) {
      const downDev = Math.sqrt(negRets.reduce((s, r) => s + r * r, 0) / netRets.length);
      if (downDev > EPS) sortino = round((mRet / downDev) * Math.sqrt(periodsPerYear), 2);
    }

    const maxDrawdownPct = round(maxDd * 100, 2);
    const calmar = cagrPct !== null && maxDrawdownPct < -0.5 ? round(cagrPct / Math.abs(maxDrawdownPct), 2) : null;
    const benchTotalReturnPct = benchValidCount === periodRows.length ? round((benchEq - 1) * 100, 2) : null;
    const excessTotalReturnPct =
      benchTotalReturnPct !== null && totalReturnPct !== null ? round(totalReturnPct - benchTotalReturnPct, 2) : null;

    return {
      periods: periodRows.length,
      startDate: periodRows[0].startDate,
      endDate: periodRows[periodRows.length - 1].endDate,
      totalReturnPct,
      cagrPct,
      annVolPct,
      sharpe,
      sortino,
      maxDrawdownPct,
      calmar,
      benchTotalReturnPct,
      excessTotalReturnPct,
      hitRatePct: round((wins / periodRows.length) * 100, 1),
      avgTurnoverPct: round((totalTurnover / periodRows.length) * 100, 1),
      totalCostDragPct: round(totalCost * 100, 2)
    };
  }

  function runHistoricalBacktest(rows, benchmarkInput, opts) {
    const o = opts || {};
    const list = Array.isArray(rows) ? rows : [];
    const strategyId = BACKTEST_STRATEGIES[o.strategy] ? o.strategy : 'momentum_60_5';
    const topK = Math.max(1, Math.min(25, Math.round(Number(o.topK) || 3)));
    const rebalanceDays = [10, 21, 63].includes(Number(o.rebalanceDays)) ? Number(o.rebalanceDays) : 21;
    const costBps = clamp(Number.isFinite(Number(o.costBps)) ? Number(o.costBps) : 10, 0, 200);
    const oosSplitPct = clamp(Number.isFinite(Number(o.oosSplitPct)) ? Number(o.oosSplitPct) : 40, 20, 60);
    const benchSymbol = (benchmarkInput && !Array.isArray(benchmarkInput) && benchmarkInput.symbol) || o.benchmarkSymbol || 'SPY';

    const emptyErr = (reason) => ({
      valid: false,
      reason,
      strategy: BACKTEST_STRATEGIES[strategyId],
      warnings: [],
      full: null,
      inSample: null,
      outOfSample: null,
      equityCurve: [],
      rebalances: []
    });

    if (list.length < 2) {
      return emptyErr('At least 2 securities with price history are required to run a cross-sectional strategy backtest.');
    }

    // Extract clean comparable price histories (rejecting raw/unadjusted)
    const seriesBySymbol = new Map();
    const rowBySymbol = new Map();
    const dateCounts = new Map();
    const currencies = new Set();
    const bases = new Set();
    let excludedRawCount = 0;
    let pitSecSymbols = 0;

    for (const r of list) {
      const s = extractCleanPriceSeries(r, { allowSplitAdjusted: true });
      if (!s.ok) {
        if (s.basis === 'raw') excludedRawCount += 1;
        continue;
      }
      seriesBySymbol.set(r.symbol, s);
      rowBySymbol.set(r.symbol, r);
      currencies.add(String(r.currency || 'USD').toUpperCase());
      bases.add(s.basis);
      for (const d of s.dates) dateCounts.set(d, (dateCounts.get(d) || 0) + 1);
      if (
        r.sec &&
        r.sec.available &&
        ((Array.isArray(r.sec.quarterlyTtmHistory) && r.sec.quarterlyTtmHistory.length > 0) ||
          (Array.isArray(r.sec.annualHistory) && r.sec.annualHistory.length > 0))
      ) {
        pitSecSymbols += 1;
      }
    }

    if (seriesBySymbol.size < 2) {
      return emptyErr('Insufficient securities with valid comparable adjusted daily price histories (need ≥2).');
    }

    const benchSeries = benchmarkInput ? extractCleanPriceSeries(benchmarkInput, { allowSplitAdjusted: true }) : null;

    // Master trading calendar = dates with at least 2 securities priced (and matching benchmark if provided)
    const masterDates = Array.from(dateCounts.entries())
      .filter(([d, cnt]) => cnt >= 2 && (!benchSeries || !benchSeries.ok || benchSeries.map.has(d)))
      .map(([d]) => d)
      .sort();

    const warmupBars = strategyId === 'pit_value_ey' ? 20 : 66;
    if (masterDates.length < warmupBars + rebalanceDays * 2) {
      return emptyErr(
        `Insufficient aligned price history (${masterDates.length} common sessions; need at least ${warmupBars + rebalanceDays * 2} sessions for ${BACKTEST_STRATEGIES[strategyId].label}). Refresh 2Y/5Y quotes or load Synthetic Demo.`
      );
    }

    // Mandatory financial integrity warnings
    const warnings = [
      {
        severity: 'warn',
        code: 'SURVIVORSHIP_BIAS',
        text: 'Survivorship & Selection Bias: Current watchlist constituents were selected with hindsight; delisted, acquired, or failed peers are absent. Treat results as historical hypothesis testing, not live alpha.'
      },
      {
        severity: bases.has('split-adjusted-close') ? 'warn' : 'info',
        code: 'PRICE_BASIS',
        text: bases.has('split-adjusted-close')
          ? 'Price Basis: Includes split-adjusted closes (excluding cash dividends). Refresh quotes with Yahoo adjclose for total-return comparisons.'
          : `Price Basis: ${Array.from(bases).join(', ')}.`
      }
    ];
    if (currencies.size > 1) {
      warnings.push({
        severity: 'warn',
        code: 'CURRENCY_MIX',
        text: `Multi-Currency Universe (${Array.from(currencies).join(', ')}): Returns are computed in each security's local currency without daily FX hedging.`
      });
    }
    if (excludedRawCount > 0) {
      warnings.push({
        severity: 'warn',
        code: 'RAW_EXCLUDED',
        text: `Excluded ${excludedRawCount} security(s) with unadjusted/raw price history (never silently substituted for adjusted closes).`
      });
    }
    if (strategyId === 'pit_value_ey' || strategyId === 'pit_multifactor') {
      warnings.push({
        severity: pitSecSymbols < 2 ? 'bad' : 'info',
        code: 'PIT_FUNDAMENTALS',
        text: `Point-in-Time SEC Fundamentals: ${pitSecSymbols}/${seriesBySymbol.size} securities have dated SEC filing histories (strictly enforcing filed <= rebalanceDate; snapshot P/E is never leaked backward).`
      });
    }

    if (strategyId === 'pit_value_ey' && pitSecSymbols < 2) {
      return {
        ...emptyErr(
          `Point-in-Time SEC Value requires at least 2 securities with dated SEC filing history (currently ${pitSecSymbols}). Run Data & Sync → Refresh SEC or load Synthetic Demo.`
        ),
        warnings
      };
    }

    // Rebalance schedule
    const rebIndices = [];
    for (let idx = warmupBars; idx < masterDates.length - 1; idx += rebalanceDays) {
      rebIndices.push(idx);
    }
    if (rebIndices[rebIndices.length - 1] !== masterDates.length - 1) {
      rebIndices.push(masterDates.length - 1);
    }
    if (rebIndices.length < 3) {
      return emptyErr('Too few rebalance intervals to compute In-Sample and Out-of-Sample splits.');
    }

    let prevWeights = {}; // symbol -> end-of-period drifted weight
    let equity = 100;
    let benchEquity = 100;
    let peakEq = 100;
    const equityCurve = [{ date: masterDates[rebIndices[0]], strategy: 100, benchmark: benchSeries && benchSeries.ok ? 100 : null, drawdownPct: 0 }];
    const rebalances = [];

    for (let step = 0; step < rebIndices.length - 1; step += 1) {
      const startDate = masterDates[rebIndices[step]];
      const endDate = masterDates[rebIndices[step + 1]];

      // Evaluate causal signals strictly as of startDate!
      const scored = [];
      for (const [sym, sInfo] of seriesBySymbol.entries()) {
        // Must have a valid close on startDate (observable at decision time)
        if (!sInfo.map.has(startDate)) continue;
        const r = rowBySymbol.get(sym);
        const sig = evaluateCausalSignalsAtDate(r, sInfo, startDate);
        if (!sig) continue;

        let signalVal = null;
        if (strategyId === 'momentum_60_5') {
          signalVal = sig.mom60Skip5Pct;
        } else if (strategyId === 'mean_reversion_rsi') {
          // Higher score = more oversold (lower RSI + pullback below MA)
          if (sig.rsi14 !== null) {
            const maBonus = sig.gapToMaPct !== null && sig.gapToMaPct < 0 ? Math.min(25, -sig.gapToMaPct) : 0;
            signalVal = (100 - sig.rsi14) + maBonus * 0.5;
          }
        } else if (strategyId === 'pit_value_ey') {
          signalVal = sig.pitEarningsYieldPct;
        } else if (strategyId === 'pit_multifactor') {
          const parts = [];
          if (sig.pitEarningsYieldPct !== null) parts.push(clamp(sig.pitEarningsYieldPct * 12, -50, 120));
          if (sig.mom60Skip5Pct !== null) parts.push(clamp(sig.mom60Skip5Pct, -50, 120));
          if (sig.vol60AnnPct !== null) parts.push(clamp(45 - sig.vol60AnnPct, -50, 45));
          if (parts.length >= 2) signalVal = mean(parts);
        }

        if (isFiniteNum(signalVal)) {
          scored.push({ sym, signalVal, sig, sInfo });
        }
      }

      scored.sort((a, b) => b.signalVal - a.signalVal || a.sym.localeCompare(b.sym));
      const picks = scored.slice(0, Math.min(topK, scored.length));

      // Compute equal-weight target allocation among picks that also have valid endDate close
      // (Note: if a picked stock is missing endDate close, we exclude it transparently rather than fabricating 0%)
      const tradablePicks = picks.filter((p) => p.sInfo.map.has(endDate));
      const targetWeights = {};
      if (tradablePicks.length > 0) {
        const w = 1 / tradablePicks.length;
        for (const p of tradablePicks) targetWeights[p.sym] = w;
      }

      // Compute one-way turnover vs drifted previous weights
      const allSyms = new Set([...Object.keys(prevWeights), ...Object.keys(targetWeights)]);
      let absDeltaSum = 0;
      for (const s of allSyms) {
        absDeltaSum += Math.abs((targetWeights[s] || 0) - (prevWeights[s] || 0));
      }
      const turnoverFrac = absDeltaSum / 2;
      const costDragFrac = turnoverFrac * (costBps / 10000);

      // Compute gross portfolio return over [startDate -> endDate] & drifted ending weights
      let grossReturnFrac = 0;
      const nextDrifted = {};
      if (tradablePicks.length > 0) {
        let endTotalVal = 0;
        const endVals = {};
        for (const p of tradablePicks) {
          const p0 = p.sInfo.map.get(startDate);
          const p1 = p.sInfo.map.get(endDate);
          const rStock = p1 / p0 - 1;
          const w = targetWeights[p.sym];
          grossReturnFrac += w * rStock;
          endVals[p.sym] = w * (1 + rStock);
          endTotalVal += endVals[p.sym];
        }
        if (endTotalVal > EPS) {
          for (const sym of Object.keys(endVals)) nextDrifted[sym] = endVals[sym] / endTotalVal;
        }
      }
      prevWeights = nextDrifted;

      const netReturnFrac = (1 + grossReturnFrac) * (1 - costDragFrac) - 1;
      equity *= 1 + netReturnFrac;
      if (equity > peakEq) peakEq = equity;
      const drawdownPct = round((equity / peakEq - 1) * 100, 2);

      let benchReturnFrac = null;
      if (benchSeries && benchSeries.ok && benchSeries.map.has(startDate) && benchSeries.map.has(endDate)) {
        benchReturnFrac = benchSeries.map.get(endDate) / benchSeries.map.get(startDate) - 1;
        benchEquity *= 1 + benchReturnFrac;
      }

      rebalances.push({
        startDate,
        endDate,
        holdings: tradablePicks.map((p) => p.sym),
        eligibleCount: scored.length,
        grossReturnFrac,
        costDragFrac,
        netReturnFrac,
        turnoverFrac,
        benchReturnFrac
      });

      equityCurve.push({
        date: endDate,
        strategy: round(equity, 2),
        benchmark: benchReturnFrac !== null ? round(benchEquity, 2) : null,
        drawdownPct
      });
    }

    const periodsPerYear = 252 / rebalanceDays;
    const totalPeriods = rebalances.length;
    const oosCount = Math.max(1, Math.round((totalPeriods * oosSplitPct) / 100));
    const isCount = Math.max(1, totalPeriods - oosCount);
    const isRows = rebalances.slice(0, isCount);
    const oosRows = rebalances.slice(isCount);

    return {
      valid: true,
      strategy: BACKTEST_STRATEGIES[strategyId],
      params: { topK, rebalanceDays, costBps, oosSplitPct, benchmarkSymbol: benchSymbol },
      universeCount: seriesBySymbol.size,
      pitSecSymbols,
      splitDate: oosRows.length ? oosRows[0].startDate : null,
      warnings,
      full: computePeriodMetrics(rebalances, periodsPerYear),
      inSample: computePeriodMetrics(isRows, periodsPerYear),
      outOfSample: computePeriodMetrics(oosRows, periodsPerYear),
      equityCurve,
      rebalances
    };
  }

  // -------------------------------------------------------------------------
  // Priority 4: Portfolio Risk Analytics, Covariance MCTR & Stress Testing
  // -------------------------------------------------------------------------

  const STRESS_SCENARIOS = [
    {
      id: 'equity_selloff_20',
      name: 'Broad Equity Selloff (-20% Market)',
      marketShockPct: -20,
      themeMultipliers: {},
      usdShockPct: 0,
      description: 'Beta-scaled drawdown assuming a -20% S&P 500 equity shock.'
    },
    {
      id: 'ai_valuation_reset',
      name: 'AI & Semis De-Rating (-30% AI/Semi, -10% Mkt)',
      marketShockPct: -10,
      themeMultipliers: { ai_semis: -22, dc_thermal: -15, power_nuclear: -10 },
      usdShockPct: 0,
      description: 'Hyperscaler capex pause compressing AI compute and thermal multiples.'
    },
    {
      id: 'rates_up_150bps',
      name: 'Rates +150 bps / Multiple Compression',
      marketShockPct: -12,
      themeMultipliers: { high_multiple: -10, utilities_power: -8 },
      usdShockPct: 4,
      description: 'Higher real yields compressing long-duration growth multiples and utilities.'
    },
    {
      id: 'grid_capex_digestion',
      name: 'Grid Capex Digestion (-25% Grid/Power)',
      marketShockPct: -5,
      themeMultipliers: { grid_equip: -22, power_nuclear: -18, dc_thermal: -16 },
      usdShockPct: 0,
      description: 'Interconnection delays and phantom-load cancellations slowing order books.'
    },
    {
      id: 'usd_surge_10',
      name: 'USD Surge +10% (Unhedged FX Shock)',
      marketShockPct: -4,
      themeMultipliers: {},
      usdShockPct: 10,
      description: 'Unhedged FX translation headwind on non-USD listings plus modest equity drag.'
    }
  ];

  function classifyStressTags(row) {
    const hay = [row.theme, row.sector, row.name].filter(Boolean).join(' ');
    const tags = new Set();
    if (/semi|chip|gpu|ai|memory|hbm|foundry|software|cloud|compute/i.test(hay)) tags.add('ai_semis');
    if (/cooling|thermal|data center|ups|power mgmt|vertiv/i.test(hay)) tags.add('dc_thermal');
    if (/grid|transformer|switchgear|hvdc|transmission|turbine|electrical|electrif/i.test(hay)) tags.add('grid_equip');
    if (/nuclear|uranium|utility|power|independent power|ipp|baseload/i.test(hay)) tags.add('power_nuclear');
    if (/utility|power|nuclear|grid/i.test(hay)) tags.add('utilities_power');
    if (isPos(row.forward) && row.forward > 30) tags.add('high_multiple');
    return tags;
  }

  function computePortfolioRiskAnalytics(rows, benchmarkInput, opts) {
    const o = opts || {};
    const list = Array.isArray(rows) ? rows : [];
    const weightsMap = o.weightsMap || {};
    const minOverlap = Math.max(20, Number(o.minOverlap) || 30);

    if (!list.length) {
      return { available: false, reason: 'No holdings in active watchlist.' };
    }

    // Normalize equal vs custom weights
    let rawSum = 0;
    for (const r of list) {
      const w = Number(weightsMap[r.symbol]);
      if (isPos(w)) rawSum += w;
    }
    const useCustom = rawSum > 0;
    const weights = {};
    for (const r of list) {
      weights[r.symbol] = useCustom
        ? isPos(Number(weightsMap[r.symbol]))
          ? Number(weightsMap[r.symbol]) / rawSum
          : 0
        : 1 / list.length;
    }

    const active = list.filter((r) => weights[r.symbol] > 0);
    const weightArr = active.map((r) => weights[r.symbol]).sort((a, b) => b - a);
    const hhi = weightArr.reduce((s, w) => s + w * w, 0);
    const effectiveN = hhi > 0 ? round(1 / hhi, 1) : 0;
    const top3WeightPct = round(weightArr.slice(0, 3).reduce((s, w) => s + w, 0) * 100, 1);
    const top5WeightPct = round(weightArr.slice(0, 5).reduce((s, w) => s + w, 0) * 100, 1);

    // Theme & currency concentration HHI
    const themeW = {};
    const ccyW = {};
    for (const r of active) {
      const t = r.theme || 'Uncategorized';
      const c = String(r.currency || 'USD').toUpperCase();
      themeW[t] = (themeW[t] || 0) + weights[r.symbol];
      ccyW[c] = (ccyW[c] || 0) + weights[r.symbol];
    }
    const themeHhi = round(Object.values(themeW).reduce((s, w) => s + w * w, 0), 3);
    const ccyHhi = round(Object.values(ccyW).reduce((s, w) => s + w * w, 0), 3);

    // Align daily returns across holdings with valid price series
    const seriesList = [];
    for (const r of active) {
      const s = extractCleanPriceSeries(r, { allowSplitAdjusted: true });
      if (s.ok && s.dates.length >= minOverlap + 1) {
        seriesList.push({ row: r, symbol: r.symbol, weight: weights[r.symbol], s });
      }
    }

    const benchSeries = benchmarkInput ? extractCleanPriceSeries(benchmarkInput, { allowSplitAdjusted: true }) : null;

    // Build per-symbol daily return map (only consecutive dates in that symbol's own series)
    const retMaps = new Map();
    const dateFreq = new Map();
    for (const item of seriesList) {
      const rm = new Map();
      for (let i = 1; i < item.s.dates.length; i += 1) {
        const d0 = item.s.dates[i - 1];
        const d1 = item.s.dates[i];
        const ret = item.s.map.get(d1) / item.s.map.get(d0) - 1;
        if (isFiniteNum(ret)) {
          rm.set(d1, ret);
          dateFreq.set(d1, (dateFreq.get(d1) || 0) + 1);
        }
      }
      retMaps.set(item.symbol, rm);
    }

    const benchRetMap = new Map();
    if (benchSeries && benchSeries.ok) {
      for (let i = 1; i < benchSeries.dates.length; i += 1) {
        const ret = benchSeries.map.get(benchSeries.dates[i]) / benchSeries.map.get(benchSeries.dates[i - 1]) - 1;
        if (isFiniteNum(ret)) benchRetMap.set(benchSeries.dates[i], ret);
      }
    }

    // Strict common dates across all priced holdings (if strict intersection < minOverlap, keep dates where >= 80% of weight is priced!)
    let commonDates = Array.from(dateFreq.entries())
      .filter(([, cnt]) => cnt === seriesList.length)
      .map(([d]) => d)
      .sort();

    let alignmentMode = 'strict-all-holdings';
    if (commonDates.length < minOverlap && seriesList.length >= 2) {
      const minWFrac = 0.8;
      commonDates = Array.from(dateFreq.keys())
        .filter((d) => {
          let wCov = 0;
          for (const it of seriesList) if (retMaps.get(it.symbol).has(d)) wCov += it.weight;
          return wCov >= minWFrac * seriesList.reduce((s, x) => s + x.weight, 0);
        })
        .sort();
      alignmentMode = 'high-weight-coverage';
    }

    // Re-normalize weights among priced holdings
    const pricedWeightSum = seriesList.reduce((s, x) => s + x.weight, 0);
    const pWeights = seriesList.map((x) => (pricedWeightSum > EPS ? x.weight / pricedWeightSum : 0));

    let annVolPct = null;
    let portfolioBeta = null;
    let rSquared = null;
    let systematicVarPct = null;
    let idiosyncraticVarPct = null;
    let var95DailyPct = null;
    let cvar95DailyPct = null;
    let historicalMaxDdPct = null;
    let avgPairwiseCorr = null;
    const riskContributions = [];
    const symbolBetas = {};

    if (seriesList.length >= 1 && commonDates.length >= minOverlap) {
      const m = seriesList.length;
      const T = commonDates.length;

      // Portfolio daily return series on commonDates
      const portRets = [];
      for (const d of commonDates) {
        let num = 0;
        let den = 0;
        for (let i = 0; i < m; i += 1) {
          const rVal = retMaps.get(seriesList[i].symbol).get(d);
          if (isFiniteNum(rVal)) {
            num += pWeights[i] * rVal;
            den += pWeights[i];
          }
        }
        if (den > EPS) portRets.push({ date: d, ret: num / den });
      }

      const rawPort = portRets.map((x) => x.ret);
      const sdPort = stdDevSample(rawPort);
      if (sdPort !== null) annVolPct = round(sdPort * Math.sqrt(252) * 100, 2);

      // Historical 95% 1-day VaR & CVaR (Expected Shortfall)
      if (rawPort.length >= 20) {
        const sortedRets = rawPort.slice().sort((a, b) => a - b);
        const varIdx = Math.max(0, Math.floor(0.05 * sortedRets.length) - 1);
        var95DailyPct = round(sortedRets[varIdx] * 100, 2);
        const tail = sortedRets.slice(0, varIdx + 1);
        cvar95DailyPct = round(mean(tail) * 100, 2);

        let eq = 1;
        let pk = 1;
        let worst = 0;
        for (const r of rawPort) {
          eq *= 1 + r;
          if (eq > pk) pk = eq;
          const dd = eq / pk - 1;
          if (dd < worst) worst = dd;
        }
        historicalMaxDdPct = round(worst * 100, 2);
      }

      // Portfolio Beta & Systematic/Idiosyncratic Variance vs Benchmark
      if (benchRetMap.size >= minOverlap) {
        const alignedP = [];
        const alignedB = [];
        for (const pt of portRets) {
          const b = benchRetMap.get(pt.date);
          if (isFiniteNum(b)) {
            alignedP.push(pt.ret);
            alignedB.push(b);
          }
        }
        if (alignedP.length >= minOverlap) {
          const mp = mean(alignedP);
          const mb = mean(alignedB);
          let cov = 0;
          let varB = 0;
          let varP = 0;
          for (let i = 0; i < alignedP.length; i += 1) {
            const dp = alignedP[i] - mp;
            const db = alignedB[i] - mb;
            cov += dp * db;
            varB += db * db;
            varP += dp * dp;
          }
          if (varB > EPS && varP > EPS) {
            portfolioBeta = round(cov / varB, 2);
            const corr = cov / Math.sqrt(varB * varP);
            rSquared = round(corr * corr, 3);
            systematicVarPct = round(rSquared * 100, 1);
            idiosyncraticVarPct = round((1 - rSquared) * 100, 1);
          }
        }
      }

      // Sample Covariance Matrix + Marginal Contribution to Risk (MCTR)
      const covMat = Array.from({ length: m }, () => new Array(m).fill(0));
      let corrSum = 0;
      let corrPairs = 0;

      for (let i = 0; i < m; i += 1) {
        const mapI = retMaps.get(seriesList[i].symbol);
        // Also estimate individual beta vs benchmark for stress tests
        if (benchRetMap.size >= minOverlap) {
          const xi = [];
          const yb = [];
          for (const d of commonDates) {
            const rv = mapI.get(d);
            const bv = benchRetMap.get(d);
            if (isFiniteNum(rv) && isFiniteNum(bv)) {
              xi.push(rv);
              yb.push(bv);
            }
          }
          if (xi.length >= minOverlap) {
            const mx = mean(xi);
            const my = mean(yb);
            let c = 0;
            let vb = 0;
            for (let k = 0; k < xi.length; k += 1) {
              c += (xi[k] - mx) * (yb[k] - my);
              vb += (yb[k] - my) * (yb[k] - my);
            }
            if (vb > EPS) symbolBetas[seriesList[i].symbol] = clamp(c / vb, -1, 3.5);
          }
        }

        for (let j = i; j < m; j += 1) {
          const mapJ = retMaps.get(seriesList[j].symbol);
          const xs = [];
          const ys = [];
          for (const d of commonDates) {
            const ri = mapI.get(d);
            const rj = mapJ.get(d);
            if (isFiniteNum(ri) && isFiniteNum(rj)) {
              xs.push(ri);
              ys.push(rj);
            }
          }
          if (xs.length >= 20) {
            const mx = mean(xs);
            const my = mean(ys);
            let c = 0;
            let vx = 0;
            let vy = 0;
            for (let k = 0; k < xs.length; k += 1) {
              const dx = xs[k] - mx;
              const dy = ys[k] - my;
              c += dx * dy;
              vx += dx * dx;
              vy += dy * dy;
            }
            const covVal = c / (xs.length - 1);
            covMat[i][j] = covVal;
            covMat[j][i] = covVal;
            if (i !== j && vx > EPS && vy > EPS) {
              corrSum += c / Math.sqrt(vx * vy);
              corrPairs += 1;
            }
          }
        }
      }

      if (corrPairs > 0) avgPairwiseCorr = round(corrSum / corrPairs, 2);

      // Compute w^T * Sigma * w and per-holding % variance contribution
      const sigmaW = new Array(m).fill(0);
      let portVar = 0;
      for (let i = 0; i < m; i += 1) {
        let s = 0;
        for (let j = 0; j < m; j += 1) s += covMat[i][j] * pWeights[j];
        sigmaW[i] = s;
        portVar += pWeights[i] * s;
      }

      if (portVar > EPS) {
        for (let i = 0; i < m; i += 1) {
          const sym = seriesList[i].symbol;
          const volI = Math.sqrt(Math.max(0, covMat[i][i]) * 252) * 100;
          const pctVar = ((pWeights[i] * sigmaW[i]) / portVar) * 100;
          riskContributions.push({
            symbol: sym,
            weightPct: round(pWeights[i] * 100, 1),
            annVolPct: round(volI, 1),
            beta: symbolBetas[sym] !== undefined ? round(symbolBetas[sym], 2) : null,
            riskSharePct: round(pctVar, 1),
            riskRatio: pWeights[i] > EPS ? round((pctVar / 100) / pWeights[i], 2) : null
          });
        }
        riskContributions.sort((a, b) => b.riskSharePct - a.riskSharePct || a.symbol.localeCompare(b.symbol));
      }
    }

    // Deterministic Scenario Stress Testing (Model-Based Estimates, Clearly Labeled)
    const stressResults = STRESS_SCENARIOS.map((sc) => {
      let portImpactPct = 0;
      const holdingImpacts = [];
      for (const r of active) {
        const w = weights[r.symbol];
        const beta = symbolBetas[r.symbol] !== undefined
          ? symbolBetas[r.symbol]
          : isFiniteNum(r.beta)
            ? r.beta
            : 1.0;
        const tags = classifyStressTags(r);
        let shock = sc.marketShockPct * beta;
        for (const [tagKey, extraPct] of Object.entries(sc.themeMultipliers || {})) {
          if (tags.has(tagKey)) shock += extraPct;
        }
        const ccy = String(r.currency || 'USD').toUpperCase();
        if (sc.usdShockPct && ccy !== 'USD') {
          shock -= sc.usdShockPct;
        }
        shock = clamp(shock, -85, 60);
        portImpactPct += w * shock;
        holdingImpacts.push({ symbol: r.symbol, weightPct: round(w * 100, 1), impactPct: round(shock, 1) });
      }
      holdingImpacts.sort((a, b) => a.impactPct - b.impactPct);
      return {
        id: sc.id,
        name: sc.name,
        description: sc.description,
        portfolioImpactPct: round(portImpactPct, 1),
        worstHoldings: holdingImpacts.slice(0, 3),
        mostResilient: holdingImpacts.slice(-2).reverse()
      };
    });

    return {
      available: true,
      mode: useCustom ? 'custom' : 'equal',
      totalHoldings: active.length,
      pricedHoldings: seriesList.length,
      overlapDays: commonDates.length,
      alignmentMode,
      dateRange: commonDates.length ? { start: commonDates[0], end: commonDates[commonDates.length - 1] } : null,
      concentration: {
        hhi: round(hhi, 3),
        effectiveN,
        top3WeightPct,
        top5WeightPct,
        themeHhi,
        ccyHhi
      },
      portfolio: {
        annVolPct,
        beta: portfolioBeta,
        rSquared,
        systematicVarPct,
        idiosyncraticVarPct,
        var95DailyPct,
        cvar95DailyPct,
        historicalMaxDdPct,
        avgPairwiseCorr
      },
      riskContributions,
      stressResults
    };
  }

  // -------------------------------------------------------------------------
  // Priority 5: Macro Scenarios Tied to the Existing Electricity Thesis
  // -------------------------------------------------------------------------

  const ELECTRICITY_BUCKETS = [
    {
      id: 'grid_equipment',
      label: 'Grid Equipment, HVDC & Switchgear',
      re: /grid|transformer|switchgear|hvdc|transmission|substation|electrical equipment|ge vernova|eaton|hubbell|quanta|siemens energy|schneider|abb/i
    },
    {
      id: 'power_gen_nuclear',
      label: 'Power Generation, Nuclear & Utilities',
      re: /nuclear|uranium|utility|independent power|baseload|constellation|vistra|targa|cameco|oklo|talen|nrg|nextera/i
    },
    {
      id: 'dc_thermal_power',
      label: 'Data Center Cooling & Backup Power',
      re: /cooling|thermal|liquid cool|chiller|ups|backup power|vertiv|modine|nvent|trane|carrier|generac/i
    },
    {
      id: 'ai_compute_load',
      label: 'AI Compute, Semis & Hyperscale Load',
      re: /semiconductor|gpu|hbm|foundry|hyperscaler|cloud|ai compute|nvidia|broadcom|tsm|micron|amd|arista|marvell|microsoft|alphabet|amazon|meta/i
    },
    {
      id: 'natgas_fuel',
      label: 'Natural Gas, Pipelines & Fuel Supply',
      re: /natural gas|pipeline|lng|midstream|eqt|cheniere|williams|kinder|antero|expand energy|copper|freeport|southern copper|teck/i
    }
  ];

  // Transparent, user-auditable scenario sensitivity multipliers (modeled EPS/revenue-run-rate tilt %, NOT price forecasts)
  const ELECTRICITY_MACRO_REGIMES = [
    {
      id: 'phantom-load-airpocket',
      pathId: 'eia-base',
      label: 'Challenge Case: "Phantom Load" Digestion (~1.2% TWh CAGR)',
      cagrPct: 1.2,
      narrative: '40–60% of speculative interconnection queues cancel or defer; utility capex normalizes and AI power-efficiency gains curb TWh surge.',
      bucketTiltPct: {
        grid_equipment: -18,
        power_gen_nuclear: -15,
        dc_thermal_power: -22,
        ai_compute_load: -16,
        natgas_fuel: -10,
        broad_non_grid: -3
      }
    },
    {
      id: 'eia-base',
      pathId: 'eia-base',
      label: 'EIA Baseline Grid Modernization (~2.2% TWh CAGR)',
      cagrPct: 2.2,
      narrative: 'Steady transformer replacement cycle and modest industrial/EV growth without extreme grid shortages.',
      bucketTiltPct: {
        grid_equipment: 4,
        power_gen_nuclear: 3,
        dc_thermal_power: 5,
        ai_compute_load: 4,
        natgas_fuel: 2,
        broad_non_grid: 2
      }
    },
    {
      id: 'ai-electrification',
      pathId: 'ai-electrification',
      label: 'AI + Electrification Baseline (~4.5% TWh CAGR)',
      cagrPct: 4.5,
      narrative: 'Sustained hyperscale PPA signings, multi-year transformer backlogs, and rising utility capacity pricing.',
      bucketTiltPct: {
        grid_equipment: 18,
        power_gen_nuclear: 16,
        dc_thermal_power: 22,
        ai_compute_load: 15,
        natgas_fuel: 11,
        broad_non_grid: 4
      }
    },
    {
      id: 'accelerated-grid',
      pathId: 'accelerated-grid',
      label: 'Accelerated Buildout + Bottleneck Pricing (~7.5% TWh CAGR)',
      cagrPct: 7.5,
      narrative: 'Severe transformer/turbine scarcity drives multi-year margin expansion across grid equipment, nuclear restarts, and gas dispatch.',
      bucketTiltPct: {
        grid_equipment: 32,
        power_gen_nuclear: 30,
        dc_thermal_power: 35,
        ai_compute_load: 24,
        natgas_fuel: 20,
        broad_non_grid: 6
      }
    },
    {
      id: 'double-2030',
      pathId: 'double-2030',
      label: 'Doubling by 2030 Stress Test (~12.2% TWh CAGR)',
      cagrPct: 12.25,
      narrative: 'Extreme demand stress test (~8,608 TWh by 2030); physical supply bottlenecks create super-cycle pricing for constrained bottlenecks while risking regulatory/ratepayer pushback.',
      bucketTiltPct: {
        grid_equipment: 45,
        power_gen_nuclear: 42,
        dc_thermal_power: 48,
        ai_compute_load: 34,
        natgas_fuel: 28,
        broad_non_grid: 8
      }
    }
  ];

  function classifyElectricityBucket(row, bp) {
    const hay = [
      row.symbol,
      row.name,
      row.theme,
      row.sector,
      bp && bp.overview,
      bp && bp.thesisRole,
      ...((bp && bp.verticals) || []),
      ...((bp && bp.segments ? bp.segments.map((s) => s.name) : []))
    ]
      .filter(Boolean)
      .join(' ');
    for (const b of ELECTRICITY_BUCKETS) {
      if (b.re.test(hay)) return b.id;
    }
    return 'broad_non_grid';
  }

  function evaluateElectricityMacroScenarios(rows, profilesMap, thesisSeries, opts) {
    const o = opts || {};
    const list = Array.isArray(rows) ? rows : [];
    const profiles = profilesMap || {};
    const weightsMap = o.weightsMap || {};

    let rawSum = 0;
    for (const r of list) {
      const w = Number(weightsMap[r.symbol]);
      if (isPos(w)) rawSum += w;
    }
    const useCustom = rawSum > 0;
    const weights = {};
    for (const r of list) {
      weights[r.symbol] = useCustom
        ? isPos(Number(weightsMap[r.symbol]))
          ? Number(weightsMap[r.symbol]) / rawSum
          : 0
        : list.length
          ? 1 / list.length
          : 0;
    }

    const bucketMap = {};
    for (const b of [...ELECTRICITY_BUCKETS, { id: 'broad_non_grid', label: 'Broad / Non-Electricity Exposure' }]) {
      bucketMap[b.id] = { id: b.id, label: b.label, weightPct: 0, symbols: [] };
    }

    const classified = [];
    for (const r of list) {
      const w = weights[r.symbol];
      if (w <= 0) continue;
      const bId = classifyElectricityBucket(r, profiles[r.symbol]);
      bucketMap[bId].weightPct += w * 100;
      bucketMap[bId].symbols.push(r.symbol);
      classified.push({ symbol: r.symbol, name: r.name || r.symbol, bucketId: bId, weight: w });
    }

    const base2024 =
      Array.isArray(thesisSeries) && thesisSeries.length
        ? (thesisSeries.find((p) => p.year === 2024) || thesisSeries[thesisSeries.length - 1]).generationTWh
        : 4304;

    const regimes = ELECTRICITY_MACRO_REGIMES.map((reg) => {
      const target2030TWh = Math.round(base2024 * Math.pow(1 + reg.cagrPct / 100, 6));
      let weightedSensitivityPct = 0;
      for (const c of classified) {
        weightedSensitivityPct += c.weight * (reg.bucketTiltPct[c.bucketId] ?? 0);
      }
      return {
        ...reg,
        target2030TWh,
        multipleVs2024: round(target2030TWh / base2024, 2),
        portfolioSensitivityPct: round(weightedSensitivityPct, 1)
      };
    });

    const buckets = Object.values(bucketMap)
      .map((b) => ({ ...b, weightPct: round(b.weightPct, 1), count: b.symbols.length }))
      .filter((b) => b.count > 0)
      .sort((a, b) => b.weightPct - a.weightPct);

    const directThesisWeightPct = round(
      buckets.filter((b) => b.id !== 'broad_non_grid').reduce((s, b) => s + b.weightPct, 0),
      1
    );

    return {
      mode: useCustom ? 'custom' : 'equal',
      totalHoldings: classified.length,
      directThesisWeightPct,
      buckets,
      regimes,
      disclaimer:
        'Scenario sensitivity bands are transparent, deterministic assumptions tied to U.S. EIA 2030 TWh trajectories to stress-test thesis exposure — not return forecasts.'
    };
  }

  // -------------------------------------------------------------------------
  // Priority 6: Daily Signal Monitoring & Deterministic Research Brief
  // Uses the exact same causal signal evaluators as the Historical Backtester!
  // -------------------------------------------------------------------------

  function computeDailySignalMonitor(rows, opts) {
    const o = opts || {};
    const list = Array.isArray(rows) ? rows : [];
    const todayIso = dateOK(o.todayIso) ? o.todayIso : new Date().toISOString().slice(0, 10);
    const todayMs = new Date(`${todayIso}T12:00:00Z`).getTime();
    const factorResult = o.factorResult || computeCrossSectionalFactorRanks(list, o.factorOpts || {});
    const factorBySym = Object.fromEntries((factorResult.rows || []).map((x) => [x.symbol, x]));

    const signals = [];
    const pricedDates = [];
    let advancers = 0;
    let decliners = 0;
    let inBuyZone = 0;
    let deterioratingEst = 0;

    for (const r of list) {
      if (dateOK(r.date)) pricedDates.push(r.date);
      if (isFiniteNum(r.dayMove)) {
        if (r.dayMove > 0) advancers += 1;
        else if (r.dayMove < 0) decliners += 1;
      }

      const sInfo = extractCleanPriceSeries(r, { allowSplitAdjusted: true });
      const latestBarDate = sInfo.ok ? sInfo.dates[sInfo.dates.length - 1] : null;
      const causal = latestBarDate ? evaluateCausalSignalsAtDate(r, sInfo, latestBarDate) : null;
      const fac = factorBySym[r.symbol] || null;

      const triggers = [];
      let priority = 0;

      // 1. New zone crossings & buy-zone entry
      if (Array.isArray(r.crossings) && r.crossings.length) {
        triggers.push({ category: 'entry', tone: 'good', label: r.crossings[0].summary });
        priority += 40;
      }
      const inZone = Boolean(
        (r.zonesInfo && r.zonesInfo.initial && r.zonesInfo.initial.inZone) ||
          (isFiniteNum(r.distance) && r.distance <= 0)
      );
      if (inZone) {
        inBuyZone += 1;
        if (!Array.isArray(r.crossings) || !r.crossings.length) {
          triggers.push({
            category: 'entry',
            tone: 'good',
            label: isFiniteNum(r.distance) && r.distance <= 0 ? `At/below target (${r.distance}%)` : 'In verified buy zone'
          });
          priority += 26;
        }
      }

      // 2. Causal Quant Signals (parity with Backtest Engine!)
      if (causal && causal.rsi14 !== null && causal.rsi14 < 38) {
        triggers.push({
          category: 'quant',
          tone: 'good',
          label: `Causal RSI-14 oversold (${causal.rsi14})` + (causal.gapToMaPct !== null && causal.gapToMaPct < 0 ? ` · ${causal.gapToMaPct}% vs MA` : '')
        });
        priority += 20;
      }
      if (causal && causal.mom60Skip5Pct !== null && causal.mom60Skip5Pct >= 20) {
        triggers.push({ category: 'quant', tone: 'good', label: `Strong 60D-skip-5D momentum (+${causal.mom60Skip5Pct}%)` });
        priority += 10;
      }
      if (fac && !fac.withheld && fac.percentile !== null && fac.percentile >= 85) {
        triggers.push({ category: 'factor', tone: 'good', label: `Top factor decile (#${fac.rank} · P${fac.percentile})` });
        priority += 14;
      }

      // 3. Estimate & Risk Watch
      if (r.moveInfo && r.moveInfo.estimateSignal === 'deteriorating') {
        deterioratingEst += 1;
        triggers.push({ category: 'risk', tone: 'warn', label: `Deteriorating forward P/E (${r.forward}x > ${r.pe}x)` });
        priority += 18;
      }
      if (isFiniteNum(r.dayMove) && Math.abs(r.dayMove) >= 4.0) {
        triggers.push({
          category: 'move',
          tone: r.dayMove < 0 ? 'bad' : 'good',
          label: `Large 1D move (${r.dayMove > 0 ? '+' : ''}${r.dayMove.toFixed(1)}%)`
        });
        priority += 16;
      }

      // 4. Imminent Earnings Catalyst
      if (dateOK(r.earningsDate) && r.earningsDate >= todayIso) {
        const dLeft = Math.round((new Date(`${r.earningsDate}T12:00:00Z`).getTime() - todayMs) / 86400000);
        if (dLeft <= 14) {
          triggers.push({
            category: 'catalyst',
            tone: 'warn',
            label: dLeft === 0 ? 'Earnings TODAY' : `Earnings in ${dLeft}d (${r.earningsDate})`
          });
          priority += 22;
        }
      }

      if (triggers.length) {
        signals.push({
          symbol: r.symbol,
          name: r.name || r.symbol,
          price: r.price,
          currency: r.currency || 'USD',
          date: r.date || latestBarDate,
          dayMove: r.dayMove,
          factorRank: fac && !fac.withheld ? fac.rank : null,
          factorPct: fac && !fac.withheld ? fac.percentile : null,
          priority,
          triggers
        });
      }
    }

    signals.sort((a, b) => b.priority - a.priority || a.symbol.localeCompare(b.symbol));
    pricedDates.sort();
    const latestCloseDate = pricedDates.length ? pricedDates[pricedDates.length - 1] : 'n/a';
    const topFactorLeaders = (factorResult.rows || []).filter((x) => !x.withheld).slice(0, 5);

    // Deterministic, Zero-Cost Markdown Investment Research Summary
    const lines = [
      `# Viden Capital Daily Research Brief (${latestCloseDate})`,
      '',
      `- **Universe:** ${list.length} filtered stocks | **Breadth:** ${advancers} up / ${decliners} down | **In Buy Zone:** ${inBuyZone} | **Estimate Watch:** ${deterioratingEst}`,
      `- **Factor Coverage:** ${factorResult.rankedCount}/${factorResult.count} ranked (min coverage ≥${factorResult.minCoveragePct}%)`,
      ''
    ];
    if (signals.length) {
      lines.push('## Top Actionable Daily Signals');
      for (const s of signals.slice(0, 8)) {
        const px = isPos(s.price) ? `${s.currency} ${s.price.toFixed(2)}` : '—';
        const mv = isFiniteNum(s.dayMove) ? ` (${s.dayMove > 0 ? '+' : ''}${s.dayMove.toFixed(1)}% 1D)` : '';
        lines.push(`- **${s.symbol}** (${px}${mv}): ${s.triggers.map((t) => t.label).join('; ')}`);
      }
      lines.push('');
    }
    if (topFactorLeaders.length) {
      lines.push('## Cross-Sectional Factor Leaders');
      for (const f of topFactorLeaders) {
        lines.push(
          `- **#${f.rank} ${f.symbol}** (P${f.percentile} · z=${f.compositeZ >= 0 ? '+' : ''}${f.compositeZ} · cov ${f.coveragePct}% · top driver: ${f.topDriver || 'n/a'})`
        );
      }
      lines.push('');
    }
    lines.push('_Deterministic local summary generated from cached closes and imported research — no LLM, no fabricated metrics, not investment advice._');

    return {
      latestCloseDate,
      universeCount: list.length,
      advancers,
      decliners,
      inBuyZone,
      deterioratingEst,
      signals,
      topFactorLeaders,
      markdownBrief: lines.join('\n')
    };
  }

  return {
    version: 1,
    DEFAULT_FACTOR_WEIGHTS,
    BACKTEST_STRATEGIES,
    STRESS_SCENARIOS,
    ELECTRICITY_MACRO_REGIMES,
    extractCleanPriceSeries,
    getPointInTimeEps,
    evaluateCausalSignalsAtDate,
    computeCrossSectionalFactorRanks,
    runHistoricalBacktest,
    computePortfolioRiskAnalytics,
    evaluateElectricityMacroScenarios,
    computeDailySignalMonitor
  };
});
