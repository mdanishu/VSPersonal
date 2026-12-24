/* global module */
/**
 * Viden Capital — Pure Financial Calculations, Screening, Scoring & Scenario Engine
 * Zero external dependencies. Runs identically in the browser (window.VidenMath)
 * and Node.js test suites (node:vm / CommonJS).
 *
 * Units convention:
 * - Percentages returned by *Pct functions are in percentage points (e.g., -50 means -50%).
 * - Multiples (P/E, P/S, EV/EBITDA, PEG, Debt/EBITDA) are unitless ratios (x).
 * - Money fields preserve the instrument's local currency unless explicitly converted with FX.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.VidenMath = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const EPSILON = 1e-6;

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function isPos(v) {
    return isFiniteNum(v) && v > EPSILON;
  }

  function round(v, digits = 2) {
    if (!isFiniteNum(v)) return null;
    const f = Math.pow(10, digits);
    return Math.round(v * f) / f;
  }

  // -------------------------------------------------------------------------
  // 1. Core Valuation, Drawdown & Safe Ratio Functions
  // -------------------------------------------------------------------------

  /** Signed drawdown = price / ATH - 1 (fraction). Returns null if invalid. */
  function signedDrawdown(price, ath) {
    if (!isPos(price) || !isPos(ath)) return null;
    return price / ath - 1;
  }

  /** Signed drawdown in percentage points (e.g., -50 for 50% off ATH). */
  function signedDrawdownPct(price, ath) {
    const d = signedDrawdown(price, ath);
    return d === null ? null : round(d * 100, 2);
  }

  /** Recovery required to reach ATH = ATH / price - 1 (fraction). 50% drawdown => 100% recovery. */
  function recoveryUpside(price, ath) {
    if (!isPos(price) || !isPos(ath)) return null;
    return ath / price - 1;
  }

  function recoveryUpsidePct(price, ath) {
    const u = recoveryUpside(price, ath);
    return u === null ? null : round(u * 100, 2);
  }

  /**
   * Validates imported ATH against observed price & 52-week high.
   * Never manufactures an ATH from a 2-year high.
   */
  function validateAth(ath, price, high52) {
    if (!isPos(ath)) return { validAth: null, invalidated: false, reason: 'No verified lifetime ATH imported' };
    if ((isPos(price) && price > ath * 1.0001) || (isPos(high52) && high52 > ath * 1.0001)) {
      return {
        validAth: null,
        invalidated: true,
        reason: 'Observed price or 52-week high exceeded imported ATH; re-verify split-adjusted lifetime high'
      };
    }
    return { validAth: ath, invalidated: false, reason: null };
  }

  /**
   * P/E discount = 1 - current trailing P/E / positive 5Y average P/E (in %).
   * Suppresses negative P/E or near-zero denominators.
   */
  function peDiscountPct(pe, pe5) {
    if (!isPos(pe) || !isPos(pe5)) return null;
    return round((1 - pe / pe5) * 100, 2);
  }

  /** Safe division suppressing near-zero denominators and optional negative multiples. */
  function safeRatio(numerator, denominator, opts) {
    const o = opts || {};
    const minDen = isPos(o.minDen) ? o.minDen : EPSILON;
    const allowNegative = Boolean(o.allowNegative);
    if (!isFiniteNum(numerator) || !isFiniteNum(denominator)) return null;
    if (Math.abs(denominator) < minDen) return null;
    if (!allowNegative && (numerator < 0 || denominator <= 0)) return null;
    const val = numerator / denominator;
    return isFiniteNum(val) ? round(val, o.digits !== undefined ? o.digits : 2) : null;
  }

  function computeMarketCap(price, dilutedShares) {
    if (!isPos(price) || !isPos(dilutedShares)) return null;
    return Math.round(price * dilutedShares);
  }

  function computeRange52wPositionPct(price, low52, high52) {
    if (!isPos(price) || !isPos(low52) || !isPos(high52) || high52 <= low52 + EPSILON) return null;
    return round(((price - low52) / (high52 - low52)) * 100, 1);
  }

  /**
   * Computes point-in-time historical P/E stats (average, median, ±1σ) from
   * quarterly rolling 10-Q TTM EPS (preferred when >=4 overlapping quarters exist)
   * or annual 10-K filing-aligned EPS, strictly using closes on or after filing date
   * (zero look-ahead bias) and disclosing coverage & excluded loss periods.
   */
  function computeHistoricalPeStats(annualHistory, ohlcvBars, quarterlyTtmHistory) {
    if (!Array.isArray(ohlcvBars) || !ohlcvBars.length) {
      return {
        averagePe: null,
        medianPe: null,
        stdDevPe: null,
        minus1SigmaPe: null,
        plus1SigmaPe: null,
        sampleCount: 0,
        lossPeriods: 0,
        frequency: 'annual-filing-aligned',
        points: [],
        note: 'Insufficient split-consistent price and EPS history.'
      };
    }

    const sortedBars = ohlcvBars
      .filter((b) => Array.isArray(b) && b.length >= 5 && isPos(b[4]))
      .slice()
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

    if (!sortedBars.length) {
      return {
        averagePe: null,
        medianPe: null,
        stdDevPe: null,
        minus1SigmaPe: null,
        plus1SigmaPe: null,
        sampleCount: 0,
        lossPeriods: 0,
        frequency: 'annual-filing-aligned',
        points: [],
        note: 'No valid positive daily closes available.'
      };
    }

    function collectPoints(items, getEps, getLabel, getPeriodEnd) {
      const pts = [];
      let losses = 0;
      for (const item of items || []) {
        const eps = getEps(item);
        if (!isFiniteNum(eps)) continue;
        if (eps <= EPSILON) {
          losses += 1;
          continue;
        }
        const refDate = item.filed || getPeriodEnd(item);
        if (!refDate) continue;
        const matchedBar = sortedBars.find((b) => b[0] >= refDate);
        if (!matchedBar) continue;
        const pe = matchedBar[4] / eps;
        if (pe > 0 && pe < 500) {
          pts.push({
            label: getLabel(item),
            fiscalYear: item.fiscalYear || Number(String(getPeriodEnd(item) || refDate).slice(0, 4)),
            periodEnd: getPeriodEnd(item) || refDate,
            filedDate: refDate,
            priceDate: matchedBar[0],
            price: matchedBar[4],
            eps: round(eps, 3),
            pe: round(pe, 2)
          });
        }
      }
      return { pts, losses };
    }

    const qRes = collectPoints(
      Array.isArray(quarterlyTtmHistory) ? quarterlyTtmHistory : [],
      (q) => q && q.ttmEps,
      (q) => String(q.periodEnd || q.filed || '').slice(0, 7),
      (q) => q && q.periodEnd
    );

    const useQuarterly = qRes.pts.length >= 4;
    const chosen = useQuarterly
      ? { ...qRes, frequency: 'quarterly-rolling-ttm' }
      : {
          ...collectPoints(
            Array.isArray(annualHistory) ? annualHistory : [],
            (fy) => fy && fy.epsDiluted,
            (fy) => `FY${fy.fiscalYear}`,
            (fy) => fy && fy.periodEnd
          ),
          frequency: 'annual-filing-aligned'
        };

    const points = chosen.pts;
    const lossPeriods = chosen.losses;

    if (!points.length) {
      return {
        averagePe: null,
        medianPe: null,
        stdDevPe: null,
        minus1SigmaPe: null,
        plus1SigmaPe: null,
        sampleCount: 0,
        lossPeriods,
        frequency: chosen.frequency,
        points: [],
        note: lossPeriods > 0
          ? `Excluded ${lossPeriods} loss period(s); no positive point-in-time P/E samples.`
          : 'Price history does not overlap SEC filing dates (click Refresh Quote 5Y).'
      };
    }

    const pes = points.map((p) => p.pe).sort((a, b) => a - b);
    const avg = pes.reduce((s, v) => s + v, 0) / pes.length;
    const mid = Math.floor(pes.length / 2);
    const med = pes.length % 2 === 1 ? pes[mid] : (pes[mid - 1] + pes[mid]) / 2;
    const variance = pes.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / pes.length;
    const stdDev = Math.sqrt(variance);

    return {
      averagePe: round(avg, 2),
      medianPe: round(med, 2),
      stdDevPe: round(stdDev, 2),
      minus1SigmaPe: round(Math.max(1, med - stdDev), 2),
      plus1SigmaPe: round(med + stdDev, 2),
      minPe: round(pes[0], 2),
      maxPe: round(pes[pes.length - 1], 2),
      sampleCount: points.length,
      lossPeriods,
      frequency: chosen.frequency,
      points,
      note:
        `${points.length} positive ${useQuarterly ? 'quarterly rolling 10-Q TTM' : 'annual 10-K filing-aligned'} sample(s)` +
        (lossPeriods > 0 ? `, ${lossPeriods} loss period(s) excluded` : '')
    };
  }

  // -------------------------------------------------------------------------
  // 2. Technical Indicators (SMA, EMA, Wilder RSI-14, MACD, Bollinger, Vol, Returns)
  // -------------------------------------------------------------------------

  function sma(values, period) {
    if (!Array.isArray(values) || values.length < period || period < 1) return null;
    let sum = 0;
    for (let i = values.length - period; i < values.length; i += 1) {
      if (!isFiniteNum(values[i])) return null;
      sum += values[i];
    }
    return round(sum / period, 4);
  }

  function emaSeries(values, period) {
    if (!Array.isArray(values) || values.length < period || period < 1) return [];
    const k = 2 / (period + 1);
    let seed = 0;
    for (let i = 0; i < period; i += 1) {
      if (!isFiniteNum(values[i])) return [];
      seed += values[i];
    }
    let cur = seed / period;
    const out = [cur];
    for (let i = period; i < values.length; i += 1) {
      if (!isFiniteNum(values[i])) return [];
      cur = values[i] * k + cur * (1 - k);
      out.push(cur);
    }
    return out;
  }

  /** Wilder smoothed RSI-14. */
  function wilderRsi(closes, period = 14) {
    if (!Array.isArray(closes) || closes.length < period + 1) return null;
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i += 1) {
      if (!isFiniteNum(closes[i]) || !isFiniteNum(closes[i - 1])) return null;
      const d = closes[i] - closes[i - 1];
      if (d >= 0) gains += d;
      else losses += -d;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    for (let i = period + 1; i < closes.length; i += 1) {
      if (!isFiniteNum(closes[i]) || !isFiniteNum(closes[i - 1])) return null;
      const d = closes[i] - closes[i - 1];
      avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
      avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
    }
    if (avgLoss <= EPSILON) return avgGain <= EPSILON ? 50 : 100;
    const rs = avgGain / avgLoss;
    return round(100 - 100 / (1 + rs), 2);
  }

  /** Standard MACD (12, 26, 9). */
  function macd(closes, fast = 12, slow = 26, signal = 9) {
    if (!Array.isArray(closes) || closes.length < slow + signal) return null;
    const emaFast = emaSeries(closes, fast);
    const emaSlow = emaSeries(closes, slow);
    const offset = slow - fast;
    const macdLineSeries = [];
    for (let i = 0; i < emaSlow.length; i += 1) {
      macdLineSeries.push(emaFast[i + offset] - emaSlow[i]);
    }
    const signalSeries = emaSeries(macdLineSeries, signal);
    if (!signalSeries.length) return null;
    const latestMacd = macdLineSeries[macdLineSeries.length - 1];
    const latestSignal = signalSeries[signalSeries.length - 1];
    return {
      macdLine: round(latestMacd, 4),
      signalLine: round(latestSignal, 4),
      histogram: round(latestMacd - latestSignal, 4)
    };
  }

  /** Bollinger Bands (20-period, 2 standard deviations). */
  function bollingerBands(closes, period = 20, mult = 2) {
    if (!Array.isArray(closes) || closes.length < period) return null;
    const slice = closes.slice(-period);
    if (slice.some((v) => !isFiniteNum(v))) return null;
    const mean = slice.reduce((s, v) => s + v, 0) / period;
    const variance = slice.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / period;
    const std = Math.sqrt(variance);
    const upper = mean + mult * std;
    const lower = mean - mult * std;
    const last = slice[slice.length - 1];
    const bandwidthPct = mean > EPSILON ? round(((upper - lower) / mean) * 100, 2) : null;
    const percentB = upper > lower + EPSILON ? round(((last - lower) / (upper - lower)) * 100, 1) : null;
    return {
      middle: round(mean, 4),
      upper: round(upper, 4),
      lower: round(lower, 4),
      bandwidthPct,
      percentB
    };
  }

  /** Relative Volume = latest volume / average of prior N sessions. */
  function relativeVolume(volumes, period = 20) {
    if (!Array.isArray(volumes) || volumes.length < period + 1) return null;
    const latest = volumes[volumes.length - 1];
    if (!isFiniteNum(latest) || latest < 0) return null;
    const prev = volumes.slice(-(period + 1), -1).filter((v) => isFiniteNum(v) && v >= 0);
    if (prev.length < Math.floor(period * 0.75)) return null;
    const avg = prev.reduce((s, v) => s + v, 0) / prev.length;
    if (avg <= EPSILON) return null;
    return round(latest / avg, 2);
  }

  /** Max peak-to-trough drawdown over supplied close array (in %, <= 0). */
  function maxDrawdownPct(closes) {
    if (!Array.isArray(closes) || closes.length < 2) return null;
    let peak = closes[0];
    let worst = 0;
    for (let i = 1; i < closes.length; i += 1) {
      const v = closes[i];
      if (!isPos(v)) continue;
      if (v > peak) peak = v;
      const dd = v / peak - 1;
      if (dd < worst) worst = dd;
    }
    return round(worst * 100, 2);
  }

  /** Period returns (%) from OHLCV array [[date, o, h, l, close, vol], ...]. */
  function computePeriodReturns(ohlcv) {
    if (!Array.isArray(ohlcv) || ohlcv.length < 2) {
      return { d1: null, w1: null, m1: null, m3: null, m6: null, y1: null, ytd: null };
    }
    const lastIdx = ohlcv.length - 1;
    const lastClose = ohlcv[lastIdx][4];
    const lastDate = String(ohlcv[lastIdx][0] || '');
    if (!isPos(lastClose)) {
      return { d1: null, w1: null, m1: null, m3: null, m6: null, y1: null, ytd: null };
    }
    const pctFromOffset = (tradingDays) => {
      const idx = lastIdx - tradingDays;
      if (idx < 0) return null;
      const base = ohlcv[idx][4];
      return isPos(base) ? round((lastClose / base - 1) * 100, 2) : null;
    };
    let ytd = null;
    if (/^\d{4}-/.test(lastDate)) {
      const curYear = lastDate.slice(0, 4);
      // Use last bar of prior year if present, else first bar of current year
      let baseBar = null;
      for (let i = lastIdx; i >= 0; i -= 1) {
        if (String(ohlcv[i][0]).slice(0, 4) < curYear) {
          baseBar = ohlcv[i];
          break;
        }
      }
      if (baseBar && isPos(baseBar[4])) {
        ytd = round((lastClose / baseBar[4] - 1) * 100, 2);
      }
    }
    return {
      d1: pctFromOffset(1),
      w1: pctFromOffset(5),
      m1: pctFromOffset(21),
      m3: pctFromOffset(63),
      m6: pctFromOffset(126),
      y1: pctFromOffset(252),
      ytd
    };
  }

  function computeTechnicalSnapshot(ohlcv) {
    if (!Array.isArray(ohlcv) || !ohlcv.length) return null;
    const closes = ohlcv.map((b) => b[4]).filter(isPos);
    if (!closes.length) return null;
    const yearSlice = ohlcv.slice(-252);
    const low52 = Math.min(...yearSlice.map((b) => (isPos(b[3]) ? b[3] : b[4])));
    const high52 = Math.max(...yearSlice.map((b) => (isPos(b[2]) ? b[2] : b[4])));
    const volumes = ohlcv.map((b) => b[5]);
    return {
      close: closes[closes.length - 1],
      previousClose: closes.length >= 2 ? closes[closes.length - 2] : null,
      date: ohlcv[ohlcv.length - 1][0],
      previousDate: ohlcv.length >= 2 ? ohlcv[ohlcv.length - 2][0] : null,
      barCount: closes.length,
      low52: round(low52, 4),
      high52: round(high52, 4),
      ma20: sma(closes, 20),
      ma50: sma(closes, 50),
      ma100: sma(closes, 100),
      ma200: sma(closes, 200),
      rsi14: wilderRsi(closes, 14),
      macd: macd(closes),
      bollinger: bollingerBands(closes),
      relativeVolume: relativeVolume(volumes, 20),
      returns: computePeriodReturns(ohlcv),
      windowMaxDrawdownPct: maxDrawdownPct(closes)
    };
  }

  // -------------------------------------------------------------------------
  // 3. Workbook Buy-Zone Engine & Fixed-Band Crossing Alerts
  // -------------------------------------------------------------------------

  /** Parse an imported zone string like "$118.40 - $123.20 (200D MA)" into bounds. */
  function parseZoneText(text) {
    if (!text || typeof text !== 'string') return null;
    if (/n\/a|none|no valid/i.test(text)) return null;
    const beforeParen = text.split('(')[0];
    const nums = beforeParen.match(/\d+(?:,\d{3})*(?:\.\d+)?/g);
    if (!nums || nums.length < 2) return null;
    const low = Number(nums[0].replace(/,/g, ''));
    const high = Number(nums[1].replace(/,/g, ''));
    if (!isPos(low) || !isPos(high) || low > high) return null;
    const anchorMatch = text.match(/\(([^)]+)\)/);
    return {
      low: round(low, 2),
      high: round(high, 2),
      anchorLabel: anchorMatch ? anchorMatch[1].trim() : 'Snapshot',
      raw: text
    };
  }

  /**
   * Reproduces documented workbook entry-zone rules using available verified anchors:
   * - 200D SMA
   * - 52-week low
   * - Trailing EPS * 5Y avg P/E (from SEC TTM EPS or snapshot-consistent basePrice * pe5 / pe)
   *
   * Rules:
   * 1. Anchor eligible if anchor > 0 and anchor <= price * 1.03.
   * 2. Sort descending, deduplicate anchors within 3% (keep higher if prev / next <= 1.03).
   * 3. Band is [anchor * 0.98, min(price, anchor * 1.02)]. Reject inverted bands (low > high).
   * 4. Up to 2 bands: Initial (highest) and Aggressive (second).
   */
  function computeReferenceZones(record) {
    const price = record && record.price;
    const missing = [];
    if (!isPos(price)) {
      return { zones: [], initial: null, aggressive: null, missing: ['Current price'], candidates: [] };
    }

    const candidates = [];
    if (isPos(record.ma200)) {
      candidates.push({
        anchor: record.ma200,
        key: 'ma200',
        label: '200D SMA',
        asOf: record.date || null
      });
    } else {
      missing.push('200-day SMA');
    }

    if (isPos(record.low52)) {
      candidates.push({
        anchor: record.low52,
        key: 'low52',
        label: '52w low',
        asOf: record.date || null
      });
    } else {
      missing.push('52-week low (refresh daily history)');
    }

    // Historical P/E anchor: trailing EPS * 5Y avg P/E
    let peAnchor = null;
    let peAnchorNote = null;
    let peAnchorDate = null;
    if (isPos(record.pe5)) {
      if (isPos(record.ttmEps)) {
        peAnchor = record.ttmEps * record.pe5;
        peAnchorNote = 'SEC TTM EPS × 5Y avg P/E';
        peAnchorDate = record.asOf || null;
      } else if (
        isPos(record.pe) &&
        record.research &&
        isPos(record.research.base) &&
        record.asOf &&
        record.asOf === record.research.date
      ) {
        peAnchor = (record.research.base / record.pe) * record.pe5;
        peAnchorNote = 'Snapshot EPS × 5Y avg P/E';
        peAnchorDate = record.asOf;
      }
    }
    if (isPos(peAnchor)) {
      candidates.push({
        anchor: peAnchor,
        key: 'pe5',
        label: '5Y avg P/E',
        asOf: peAnchorDate,
        note: peAnchorNote
      });
    } else {
      missing.push('Trailing EPS × 5Y P/E anchor');
    }

    const sorted = candidates.slice().sort((a, b) => b.anchor - a.anchor);
    const selected = [];
    const rejected = [];

    for (const c of sorted) {
      if (c.anchor > price * 1.03) {
        rejected.push({ ...c, reason: 'Above 103% of current price' });
        continue;
      }
      const rawLow = c.anchor * 0.98;
      const rawHigh = c.anchor * 1.02;
      const cappedHigh = Math.min(price, rawHigh);
      if (rawLow > cappedHigh + EPSILON) {
        rejected.push({ ...c, reason: 'Inverted band after price cap (low > price)' });
        continue;
      }
      const tooClose = selected.some((s) => s.anchor / c.anchor <= 1.03);
      if (tooClose) {
        rejected.push({ ...c, reason: 'Within 3% of higher anchor (deduplicated)' });
        continue;
      }
      selected.push({
        ...c,
        anchor: round(c.anchor, 2),
        low: round(rawLow, 2),
        high: round(cappedHigh, 2),
        uncappedHigh: round(rawHigh, 2),
        cappedAtPrice: rawHigh > price,
        inZone: price >= rawLow - EPSILON && price <= cappedHigh + EPSILON,
        distanceToHighPct: round((price / cappedHigh - 1) * 100, 2)
      });
      if (selected.length === 2) break;
    }

    return {
      zones: selected,
      initial: selected[0] || null,
      aggressive: selected[1] || null,
      rejected,
      missing,
      candidates
    };
  }

  /**
   * Detects crossings ONLY against FIXED prior bands (snapshot bands or prior-close bands),
   * never against freshly price-capped bands that would manufacture false signals!
   */
  function detectZoneCrossings(record) {
    const events = [];
    const price = record && record.price;
    const prev = record && record.previousClose;
    if (!isPos(price)) return events;

    const fixedBands = [];
    const snapInit = parseZoneText(record.research && record.research.initial);
    const snapAggr = parseZoneText(record.research && record.research.aggressive);
    if (snapInit) fixedBands.push({ kind: 'Initial (snapshot)', ...snapInit });
    if (snapAggr) fixedBands.push({ kind: 'Aggressive (snapshot)', ...snapAggr });
    if (isPos(record.target)) {
      fixedBands.push({ kind: 'Personal target', low: 0, high: record.target, anchorLabel: 'Manual target' });
    }

    for (const band of fixedBands) {
      const inBandNow = price <= band.high && price >= band.low;
      const belowBandNow = band.low > 0 && price < band.low;
      const wasAbove = isPos(prev) ? prev > band.high : false;

      if (inBandNow && wasAbove) {
        events.push({
          type: 'entered',
          kind: band.kind,
          anchorLabel: band.anchorLabel,
          low: band.low,
          high: band.high,
          price,
          previousClose: prev,
          summary: `Entered ${band.kind} (${band.low > 0 ? band.low + '–' : '≤ '}${band.high})`
        });
      } else if (belowBandNow && isPos(prev) && prev >= band.low) {
        events.push({
          type: 'breached_below',
          kind: band.kind,
          anchorLabel: band.anchorLabel,
          low: band.low,
          high: band.high,
          price,
          previousClose: prev,
          summary: `Moved below ${band.kind} floor (${band.low})`
        });
      }
    }
    return events;
  }

  // -------------------------------------------------------------------------
  // 4. Configurable 100-Point Viden Score (Transparent, Coverage-Gated, No Double Counting)
  // -------------------------------------------------------------------------

  const DEFAULT_SCORE_WEIGHTS = {
    valuation: 25,
    quality: 20,
    growth: 20,
    technicals: 15,
    historicalDiscount: 10,
    conviction: 10
  };

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  /** Linearly score metric where lower is better (e.g. P/E, Debt/EBITDA, RSI). */
  function scoreLowerBetter(val, best, worst) {
    if (!isFiniteNum(val)) return null;
    if (val <= best) return 100;
    if (val >= worst) return 0;
    return ((worst - val) / (worst - best)) * 100;
  }

  /** Linearly score metric where higher is better (e.g. growth, ROIC, discount). */
  function scoreHigherBetter(val, worst, best) {
    if (!isFiniteNum(val)) return null;
    if (val >= best) return 100;
    if (val <= worst) return 0;
    return ((val - worst) / (best - worst)) * 100;
  }

  function avgAvailable(items) {
    const valid = items.filter((x) => x && isFiniteNum(x.score));
    if (!valid.length) return { score: null, used: [] };
    const total = valid.reduce((s, x) => s + x.score, 0);
    return { score: round(total / valid.length, 1), used: valid };
  }

  function getSectorCalibration(themeOrSector) {
    const t = String(themeOrSector || '').toLowerCase();
    if (/utilit|power|grid|nuclear|ipp|energy/.test(t)) {
      return { sectorProfile: 'Utilities / Power', maxComfortDebt: 4.5, goodMargin: 18, lowPe: 14, highPe: 32 };
    }
    if (/semi|software|cloud|ai|tech|data/.test(t)) {
      return { sectorProfile: 'Tech / Semis', maxComfortDebt: 2.5, goodMargin: 30, lowPe: 18, highPe: 45 };
    }
    if (/industri|equip|infra|electr|manufactur/.test(t)) {
      return { sectorProfile: 'Industrials / Grid Equip', maxComfortDebt: 3.0, goodMargin: 20, lowPe: 15, highPe: 36 };
    }
    return { sectorProfile: 'General Equity', maxComfortDebt: 3.0, goodMargin: 22, lowPe: 15, highPe: 38 };
  }

  function computeVidenScore(row, customWeights) {
    const w = { ...DEFAULT_SCORE_WEIGHTS, ...(customWeights || {}) };
    const weightSum = Object.values(w).reduce((s, v) => s + (isFiniteNum(v) && v >= 0 ? v : 0), 0) || 100;
    const cal = getSectorCalibration(row.theme || row.sector);

    // Pillar 1: Valuation (forward P/E, PEG, FCF yield) — no overlap with historical P/E discount
    const valMetrics = [
      isPos(row.forward)
        ? { label: 'Forward P/E', value: row.forward, score: scoreLowerBetter(row.forward, cal.lowPe, cal.highPe) }
        : null,
      isPos(row.peg)
        ? { label: 'PEG', value: row.peg, score: scoreLowerBetter(row.peg, 1.0, 3.0) }
        : null,
      isFiniteNum(row.fcf)
        ? { label: 'FCF Yield %', value: row.fcf, score: scoreHigherBetter(row.fcf, 0, 6) }
        : null
    ];
    const pVal = avgAvailable(valMetrics);

    // Pillar 2: Quality (ROIC, Operating Margin, Debt/EBITDA)
    const qualMetrics = [
      isFiniteNum(row.roic)
        ? { label: 'ROIC %', value: row.roic, score: scoreHigherBetter(row.roic, 4, 22) }
        : null,
      isFiniteNum(row.margin)
        ? { label: 'Operating Margin %', value: row.margin, score: scoreHigherBetter(row.margin, 5, cal.goodMargin) }
        : null,
      isFiniteNum(row.debt) && row.debt >= 0
        ? { label: 'Debt/EBITDA', value: row.debt, score: scoreLowerBetter(row.debt, 0.5, cal.maxComfortDebt) }
        : null
    ];
    const pQual = avgAvailable(qualMetrics);

    // Pillar 3: Growth (Revenue YoY %, EPS YoY %)
    const growMetrics = [
      isFiniteNum(row.growth)
        ? { label: 'Revenue YoY %', value: row.growth, score: scoreHigherBetter(row.growth, 0, 25) }
        : null,
      isFiniteNum(row.epsGrowth)
        ? { label: 'EPS YoY %', value: row.epsGrowth, score: scoreHigherBetter(row.epsGrowth, 0, 30) }
        : null
    ];
    const pGrow = avgAvailable(growMetrics);

    // Pillar 4: Technicals (Wilder RSI-14 contrarian entry, % vs 200D SMA)
    const techMetrics = [
      isFiniteNum(row.rsi)
        ? { label: 'RSI-14', value: row.rsi, score: scoreLowerBetter(row.rsi, 32, 72) }
        : null,
      isFiniteNum(row.gap)
        ? { label: '% vs 200D SMA', value: row.gap, score: scoreLowerBetter(row.gap, -10, 25) }
        : null
    ];
    const pTech = avgAvailable(techMetrics);

    // Pillar 5: Historical Discount (P/E vs 5Y avg discount, Drawdown off ATH)
    const histMetrics = [
      isFiniteNum(row.discount)
        ? { label: 'P/E Discount %', value: row.discount, score: scoreHigherBetter(row.discount, -15, 35) }
        : null,
      isFiniteNum(row.off)
        ? { label: 'Drawdown off ATH %', value: row.off, score: scoreLowerBetter(row.off, -35, 0) }
        : null
    ];
    const pHist = avgAvailable(histMetrics);

    // Pillar 6: Personal Conviction (Manual conviction /10 or imported workbook rating /10)
    const convVal = isFiniteNum(row.personalConviction)
      ? row.personalConviction
      : isFiniteNum(row.rating)
        ? row.rating
        : null;
    const convMetrics = [
      convVal !== null
        ? { label: 'Conviction /10', value: convVal, score: clamp(convVal * 10, 0, 100) }
        : null
    ];
    const pConv = avgAvailable(convMetrics);

    const pillars = [
      { key: 'valuation', label: 'Valuation', weight: w.valuation, ...pVal },
      { key: 'quality', label: 'Quality', weight: w.quality, ...pQual },
      { key: 'growth', label: 'Growth', weight: w.growth, ...pGrow },
      { key: 'technicals', label: 'Technicals', weight: w.technicals, ...pTech },
      { key: 'historicalDiscount', label: 'Historical Discount', weight: w.historicalDiscount, ...pHist },
      { key: 'conviction', label: 'Personal Conviction', weight: w.conviction, ...pConv }
    ];

    let coveredWeight = 0;
    let weightedTotal = 0;
    const breakdown = pillars.map((p) => {
      const normWeight = (p.weight / weightSum) * 100;
      const available = p.score !== null;
      if (available) {
        coveredWeight += normWeight;
        weightedTotal += (p.score * normWeight) / 100;
      }
      return {
        key: p.key,
        label: p.label,
        weightPct: round(normWeight, 1),
        pillarScore: p.score,
        contribution: available ? round((p.score * normWeight) / 100, 1) : null,
        inputs: p.used
      };
    });

    const coveragePct = round(coveredWeight, 0);
    // Withhold score if material inputs are missing (< 50% weight coverage)
    const withheld = coveragePct < 50;
    const score = withheld ? null : round((weightedTotal / coveredWeight) * 100, 1);

    return {
      score,
      withheld,
      withheldReason: withheld ? `Withheld: only ${coveragePct}% weighted input coverage (need ≥50%).` : null,
      coveragePct,
      sectorProfile: cal.sectorProfile,
      breakdown
    };
  }

  // -------------------------------------------------------------------------
  // 5. "Why Did It Move?" — Price vs Earnings Decomposition
  // -------------------------------------------------------------------------

  function explainMoveAndValuation(row) {
    const dayMovePct =
      isPos(row.price) && isPos(row.previousClose)
        ? round((row.price / row.previousClose - 1) * 100, 2)
        : null;
    const sinceSnapPct =
      isPos(row.price) && row.research && isPos(row.research.base)
        ? round((row.price / row.research.base - 1) * 100, 2)
        : null;

    let valuationDriver = 'Insufficient price & earnings data to separate multiple compression from earnings growth.';
    let estimateSignal = 'neutral';
    let estimateNote = 'Forward vs trailing P/E comparison unavailable.';

    if (isPos(row.pe) && isPos(row.forward)) {
      const impliedEpsGrowthPct = round((row.pe / row.forward - 1) * 100, 1);
      if (impliedEpsGrowthPct >= 8) {
        estimateSignal = 'improving';
        estimateNote = `Forward P/E (${row.forward.toFixed(1)}x) is below trailing (${row.pe.toFixed(1)}x), implying +${impliedEpsGrowthPct}% forward EPS growth.`;
      } else if (impliedEpsGrowthPct <= -5) {
        estimateSignal = 'deteriorating';
        estimateNote = `Caution: Forward P/E (${row.forward.toFixed(1)}x) is HIGHER than trailing (${row.pe.toFixed(1)}x), implying ${impliedEpsGrowthPct}% earnings contraction.`;
      } else {
        estimateSignal = 'flat';
        estimateNote = `Forward P/E (${row.forward.toFixed(1)}x) is close to trailing (${row.pe.toFixed(1)}x), implying modest (${impliedEpsGrowthPct >= 0 ? '+' : ''}${impliedEpsGrowthPct}%) EPS change.`;
      }
    }

    if (isFiniteNum(row.discount) && row.discount > 0) {
      const priceDropped = isFiniteNum(row.off) && row.off <= -20;
      const epsGrowing = isFiniteNum(row.epsGrowth) && row.epsGrowth > 10;
      const epsFalling = isFiniteNum(row.epsGrowth) && row.epsGrowth < 0;
      if (priceDropped && epsGrowing) {
        valuationDriver = `Cheaper on BOTH price pullback (${row.off}% off ATH) and strong EPS growth (+${row.epsGrowth}% YoY).`;
      } else if (priceDropped && epsFalling) {
        valuationDriver = `Cheaper primarily because price fell (${row.off}% off ATH) while EPS contracted (${row.epsGrowth}% YoY)—value-trap check warranted.`;
      } else if (priceDropped) {
        valuationDriver = `Cheaper primarily because price pulled back (${row.off}% off ATH) rather than rapid earnings expansion.`;
      } else if (epsGrowing) {
        valuationDriver = `Cheaper vs 5Y P/E (${row.discount}% discount) largely because earnings grew (+${row.epsGrowth}% YoY) faster than price.`;
      } else {
        valuationDriver = `Trading at a ${row.discount}% discount to 5Y average P/E.`;
      }
    } else if (isFiniteNum(row.discount) && row.discount < 0) {
      valuationDriver = `Trading at a ${Math.abs(row.discount)}% premium to 5Y average P/E.`;
    }

    return {
      dayMovePct,
      sinceSnapPct,
      valuationDriver,
      estimateSignal,
      estimateNote
    };
  }

  // -------------------------------------------------------------------------
  // 6. Saved "Growth at a Discount" Screen (Unknown inputs NEVER pass silently!)
  // -------------------------------------------------------------------------

  function evaluateGrowthAtDiscount(row, fxRatesToUsd) {
    const fx = fxRatesToUsd || { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.72 };
    const ccy = String(row.currency || 'USD').toUpperCase();
    const rate = isPos(fx[ccy]) ? fx[ccy] : null;
    const mcapUsd =
      isPos(row.marketCapUsd)
        ? row.marketCapUsd
        : isPos(row.marketCap) && rate !== null
          ? row.marketCap * rate
          : null;

    const fcfPositive =
      isFiniteNum(row.fcfDollar)
        ? row.fcfDollar > 0
        : isFiniteNum(row.fcf)
          ? row.fcf > 0
          : null;

    const ebitdaKnownPositive =
      row.ebitda !== undefined && row.ebitda !== null
        ? isPos(row.ebitda)
        : isFiniteNum(row.debt) && row.debt >= 0; // positive Debt/EBITDA ratio implies positive EBITDA unless explicitly flagged <= 0

    const checks = [
      {
        key: 'marketCapUsd',
        label: 'Market cap > $10B USD',
        threshold: '> $10B',
        actual: mcapUsd !== null ? `$${round(mcapUsd / 1e9, 1)}B` : 'Unknown',
        status: mcapUsd === null ? 'unknown' : mcapUsd > 10e9 ? 'pass' : 'fail'
      },
      {
        key: 'drawdown',
        label: 'Drawdown > 25% off ATH',
        threshold: '≤ -25%',
        actual: isFiniteNum(row.off) ? `${row.off}%` : 'Unknown',
        status: !isFiniteNum(row.off) ? 'unknown' : row.off <= -25 ? 'pass' : 'fail'
      },
      {
        key: 'peDiscount',
        label: 'P/E discount > 20% vs 5Y avg',
        threshold: '> 20%',
        actual: isFiniteNum(row.discount) ? `${row.discount}%` : 'Unknown',
        status: !isFiniteNum(row.discount) ? 'unknown' : row.discount > 20 ? 'pass' : 'fail'
      },
      {
        key: 'forwardPe',
        label: 'Forward P/E positive & < 25x',
        threshold: '0 < x < 25',
        actual: isFiniteNum(row.forward) ? `${row.forward}x` : 'Unknown',
        status: !isFiniteNum(row.forward) ? 'unknown' : row.forward > 0 && row.forward < 25 ? 'pass' : 'fail'
      },
      {
        key: 'epsGrowth',
        label: 'Expected / YoY EPS growth > 15%',
        threshold: '> 15%',
        actual: isFiniteNum(row.epsGrowth) ? `${row.epsGrowth}%` : 'Unknown',
        status: !isFiniteNum(row.epsGrowth) ? 'unknown' : row.epsGrowth > 15 ? 'pass' : 'fail'
      },
      {
        key: 'fcf',
        label: 'Positive free cash flow',
        threshold: '> 0',
        actual:
          isFiniteNum(row.fcf)
            ? `${row.fcf}% yield`
            : isFiniteNum(row.fcfDollar)
              ? `$${round(row.fcfDollar / 1e9, 2)}B`
              : 'Unknown',
        status: fcfPositive === null ? 'unknown' : fcfPositive ? 'pass' : 'fail'
      },
      {
        key: 'debtEbitda',
        label: 'Debt/EBITDA < 3x (positive EBITDA)',
        threshold: '< 3.0x',
        actual:
          isFiniteNum(row.debt)
            ? ebitdaKnownPositive
              ? `${row.debt}x`
              : `${row.debt}x (neg EBITDA)`
            : 'Unknown',
        status:
          !isFiniteNum(row.debt)
            ? 'unknown'
            : ebitdaKnownPositive && row.debt >= 0 && row.debt < 3
              ? 'pass'
              : 'fail'
      },
      {
        key: 'rsi14',
        label: 'RSI-14 < 45',
        threshold: '< 45',
        actual: isFiniteNum(row.rsi) ? `${row.rsi}` : 'Unknown',
        status: !isFiniteNum(row.rsi) ? 'unknown' : row.rsi > 0 && row.rsi < 45 ? 'pass' : 'fail'
      }
    ];

    const passedCount = checks.filter((c) => c.status === 'pass').length;
    const failedCount = checks.filter((c) => c.status === 'fail').length;
    const unknownCount = checks.filter((c) => c.status === 'unknown').length;

    return {
      passed: passedCount === checks.length,
      passedCount,
      failedCount,
      unknownCount,
      totalChecks: checks.length,
      checks
    };
  }

  // -------------------------------------------------------------------------
  // 7. Scenario Lab, 2D Sensitivity, Probability-Weighted, DCF & Reverse DCF
  // -------------------------------------------------------------------------

  function runScenarioProjection(input) {
    const currentPrice = Number(input.currentPrice);
    const baseRevenueB = Number(input.baseRevenueB);
    const revenueCagrPct = Number(input.revenueCagrPct);
    const exitNetMarginPct = Number(input.exitNetMarginPct);
    const dilutedSharesM = Number(input.dilutedSharesM);
    const annualBuybackPct = isFiniteNum(Number(input.annualBuybackPct)) ? Number(input.annualBuybackPct) : 0;
    const exitPe = Number(input.exitPe);
    const horizonYears = Math.max(1, Math.min(20, Number(input.horizonYears) || 4));
    const investment = isPos(Number(input.investment)) ? Number(input.investment) : 10000;
    const annualDividendYieldPct = isFiniteNum(Number(input.annualDividendYieldPct))
      ? Math.max(0, Number(input.annualDividendYieldPct))
      : 0;
    const currency = String(input.currency || 'USD').toUpperCase();
    const fxToUsd = isPos(Number(input.fxToUsd)) ? Number(input.fxToUsd) : (currency === 'USD' ? 1 : null);

    if (!isPos(currentPrice) || !isPos(baseRevenueB) || !isPos(dilutedSharesM) || !isPos(exitPe)) {
      return { valid: false, error: 'Current price, base revenue, diluted shares, and exit P/E must be positive.' };
    }
    if (!isFiniteNum(revenueCagrPct) || revenueCagrPct <= -95) {
      return { valid: false, error: 'Revenue CAGR is out of valid bounds.' };
    }
    if (!isFiniteNum(exitNetMarginPct) || exitNetMarginPct <= 0) {
      return {
        valid: false,
        error: 'Exit net margin must be positive for an exit P/E valuation (use DCF or EV/Sales for loss-making cases).'
      };
    }
    if (annualBuybackPct >= 25 || annualBuybackPct <= -50) {
      return { valid: false, error: 'Annual share change must be between -50% (dilution) and +25% (buybacks).' };
    }

    const exitRevenueB = baseRevenueB * Math.pow(1 + revenueCagrPct / 100, horizonYears);
    const exitNetIncomeB = exitRevenueB * (exitNetMarginPct / 100);
    // Buyback reduces shares; negative buyback means dilution increases shares
    const exitSharesM = dilutedSharesM * Math.pow(1 - annualBuybackPct / 100, horizonYears);
    if (!isPos(exitSharesM)) {
      return { valid: false, error: 'Ending diluted share count became non-positive.' };
    }
    const exitEps = (exitNetIncomeB * 1000) / exitSharesM;
    const targetPrice = exitEps * exitPe;
    const priceMultiple = targetPrice / currentPrice;
    // Approximate cumulative dividends compounded conservatively on starting price + midpoint price
    const avgPrice = (currentPrice + targetPrice) / 2;
    const cumulativeDividendsPerShare = avgPrice * (annualDividendYieldPct / 100) * horizonYears;
    const totalValuePerShare = targetPrice + cumulativeDividendsPerShare;
    const totalMultiple = totalValuePerShare / currentPrice;
    const totalReturnPct = (totalMultiple - 1) * 100;
    const cagrPct = (Math.pow(totalMultiple, 1 / horizonYears) - 1) * 100;
    const endingInvestmentValue = investment * totalMultiple;

    return {
      valid: true,
      currency,
      fxToUsd,
      horizonYears,
      exitRevenueB: round(exitRevenueB, 2),
      exitNetIncomeB: round(exitNetIncomeB, 2),
      exitSharesM: round(exitSharesM, 1),
      exitEps: round(exitEps, 2),
      targetPrice: round(targetPrice, 2),
      usdTargetPrice: fxToUsd !== null ? round(targetPrice * fxToUsd, 2) : null,
      cumulativeDividendsPerShare: round(cumulativeDividendsPerShare, 2),
      priceReturnPct: round((priceMultiple - 1) * 100, 1),
      totalReturnPct: round(totalReturnPct, 1),
      cagrPct: round(cagrPct, 1),
      endingInvestmentValue: round(endingInvestmentValue, 0)
    };
  }

  function buildSensitivityMatrix(baseInput, growthSteps, exitPeSteps) {
    const gList = Array.isArray(growthSteps) ? growthSteps : [-4, -2, 0, 2, 4];
    const pList = Array.isArray(exitPeSteps) ? exitPeSteps : [-6, -3, 0, 3, 6];
    const baseG = Number(baseInput.revenueCagrPct) || 0;
    const baseP = Number(baseInput.exitPe) || 20;

    const colPe = pList.map((d) => round(Math.max(5, baseP + d), 1));
    const rows = gList.map((dg) => {
      const g = round(baseG + dg, 1);
      const cells = colPe.map((pe) => {
        const res = runScenarioProjection({ ...baseInput, revenueCagrPct: g, exitPe: pe });
        return res.valid
          ? { exitPe: pe, targetPrice: res.targetPrice, cagrPct: res.cagrPct }
          : { exitPe: pe, targetPrice: null, cagrPct: null };
      });
      return { revenueCagrPct: g, cells };
    });
    return { exitPes: colPe, rows };
  }

  function computeProbabilityWeighted(cases) {
    if (!Array.isArray(cases) || !cases.length) {
      return { valid: false, error: 'No scenarios supplied.' };
    }
    const validCases = cases.filter((c) => isPos(Number(c.targetPrice)) && isFiniteNum(Number(c.weightPct)) && Number(c.weightPct) >= 0);
    if (!validCases.length) {
      return { valid: false, error: 'No valid weighted scenarios.' };
    }
    const weightSum = validCases.reduce((s, c) => s + Number(c.weightPct), 0);
    if (!isPos(weightSum)) {
      return { valid: false, error: 'Scenario probabilities must sum to a positive total.' };
    }
    const weightedPrice = validCases.reduce((s, c) => s + Number(c.targetPrice) * (Number(c.weightPct) / weightSum), 0);
    const currentPrice = Number(cases[0].currentPrice);
    const horizonYears = Math.max(1, Number(cases[0].horizonYears) || 4);
    const expectedReturnPct = isPos(currentPrice) ? round((weightedPrice / currentPrice - 1) * 100, 1) : null;
    const expectedCagrPct = isPos(currentPrice) ? round((Math.pow(weightedPrice / currentPrice, 1 / horizonYears) - 1) * 100, 1) : null;
    return {
      valid: true,
      weightSum: round(weightSum, 1),
      normalizedWarning: Math.abs(weightSum - 100) > 0.5 ? `Weights summed to ${round(weightSum, 1)}% and were normalized to 100%.` : null,
      expectedTargetPrice: round(weightedPrice, 2),
      expectedReturnPct,
      expectedCagrPct
    };
  }

  /**
   * Discounted Cash Flow (FCFF -> Enterprise Value -> Equity Value -> Per Share).
   * Explicitly separates Enterprise Value vs Equity Value and enforces g < r.
   */
  function runDcf(input) {
    const baseFcfM = Number(input.baseFcfM);
    const growthPct = Number(input.fcfGrowthPct);
    const discountRatePct = Number(input.discountRatePct);
    const terminalGrowthPct = Number(input.terminalGrowthPct);
    const years = Math.max(1, Math.min(15, Number(input.years) || 5));
    const cashM = isFiniteNum(Number(input.cashM)) ? Number(input.cashM) : 0;
    const debtM = isFiniteNum(Number(input.debtM)) ? Number(input.debtM) : 0;
    const dilutedSharesM = Number(input.dilutedSharesM);
    const currentPrice = isPos(Number(input.currentPrice)) ? Number(input.currentPrice) : null;

    if (!isFiniteNum(baseFcfM) || baseFcfM <= 0) {
      return {
        valid: false,
        error: 'Base free cash flow is non-positive; standard positive-FCF DCF has no valid solution.'
      };
    }
    if (!isPos(dilutedSharesM)) {
      return { valid: false, error: 'Diluted share count must be positive.' };
    }
    if (!isFiniteNum(discountRatePct) || !isFiniteNum(terminalGrowthPct) || discountRatePct <= 0) {
      return { valid: false, error: 'Discount rate must be positive.' };
    }
    if (terminalGrowthPct >= discountRatePct - 0.1) {
      return {
        valid: false,
        error: 'Terminal growth rate must be strictly below the discount rate (g < r).'
      };
    }
    if (!isFiniteNum(growthPct) || growthPct <= -80 || growthPct > 100) {
      return { valid: false, error: 'Explicit FCF growth rate must be between -80% and +100%.' };
    }

    const r = discountRatePct / 100;
    const g = growthPct / 100;
    const tg = terminalGrowthPct / 100;

    let pvCashFlowsM = 0;
    let fcf = baseFcfM;
    const schedule = [];
    for (let yr = 1; yr <= years; yr += 1) {
      fcf = fcf * (1 + g);
      const pv = fcf / Math.pow(1 + r, yr);
      pvCashFlowsM += pv;
      schedule.push({ year: yr, fcfM: round(fcf, 1), pvM: round(pv, 1) });
    }
    const terminalFcfM = fcf * (1 + tg);
    const terminalValueM = terminalFcfM / (r - tg);
    const pvTerminalValueM = terminalValueM / Math.pow(1 + r, years);

    const enterpriseValueM = pvCashFlowsM + pvTerminalValueM;
    const netDebtM = debtM - cashM;
    const equityValueM = enterpriseValueM - netDebtM;
    if (equityValueM <= 0) {
      return {
        valid: false,
        error: 'Implied Equity Value is non-positive after subtracting net debt from Enterprise Value.',
        enterpriseValueM: round(enterpriseValueM, 1),
        netDebtM: round(netDebtM, 1)
      };
    }

    const intrinsicPerShare = equityValueM / dilutedSharesM;
    const marginOfSafetyPct =
      currentPrice !== null ? round((1 - currentPrice / intrinsicPerShare) * 100, 1) : null;

    return {
      valid: true,
      pvCashFlowsM: round(pvCashFlowsM, 1),
      pvTerminalValueM: round(pvTerminalValueM, 1),
      terminalShareOfEvPct: round((pvTerminalValueM / enterpriseValueM) * 100, 1),
      enterpriseValueM: round(enterpriseValueM, 1),
      netDebtM: round(netDebtM, 1),
      equityValueM: round(equityValueM, 1),
      intrinsicPerShare: round(intrinsicPerShare, 2),
      marginOfSafetyPct,
      schedule
    };
  }

  /**
   * Reverse DCF: solves for the implied explicit-period FCF CAGR (%) required
   * to justify currentPrice (using Enterprise Value = Market Cap + Debt - Cash).
   */
  function runReverseDcf(input) {
    const currentPrice = Number(input.currentPrice);
    const dilutedSharesM = Number(input.dilutedSharesM);
    const baseFcfM = Number(input.baseFcfM);
    const discountRatePct = Number(input.discountRatePct);
    const terminalGrowthPct = Number(input.terminalGrowthPct);
    const years = Math.max(1, Math.min(15, Number(input.years) || 5));
    const cashM = isFiniteNum(Number(input.cashM)) ? Number(input.cashM) : 0;
    const debtM = isFiniteNum(Number(input.debtM)) ? Number(input.debtM) : 0;

    if (!isPos(currentPrice) || !isPos(dilutedSharesM)) {
      return { valid: false, error: 'Current price and diluted shares must be positive.' };
    }
    if (!isFiniteNum(baseFcfM) || baseFcfM <= 0) {
      return { valid: false, error: 'Base FCF is non-positive; reverse DCF cannot solve an implied FCF growth rate.' };
    }
    if (terminalGrowthPct >= discountRatePct - 0.1) {
      return { valid: false, error: 'Terminal growth must be strictly below discount rate (g < r).' };
    }

    const marketCapM = currentPrice * dilutedSharesM;
    const targetEvM = marketCapM + debtM - cashM;
    if (targetEvM <= 0) {
      return { valid: false, error: 'Implied Enterprise Value (Market Cap + Debt - Cash) is non-positive.' };
    }

    const evalEv = (gPct) => {
      const res = runDcf({
        baseFcfM,
        fcfGrowthPct: gPct,
        discountRatePct,
        terminalGrowthPct,
        years,
        cashM: 0,
        debtM: 0,
        dilutedSharesM
      });
      return res.valid ? res.enterpriseValueM : null;
    };

    let lo = -30;
    let hi = 80;
    const evLo = evalEv(lo);
    const evHi = evalEv(hi);
    if (evLo === null || evHi === null) {
      return { valid: false, error: 'Unable to bracket valid DCF bounds.' };
    }
    if (targetEvM < evLo) {
      return {
        valid: false,
        error: `Market EV ($${round(targetEvM, 0)}M) implies FCF contraction steeper than -30%/yr.`,
        targetEvM: round(targetEvM, 1)
      };
    }
    if (targetEvM > evHi) {
      return {
        valid: false,
        error: `Market EV ($${round(targetEvM, 0)}M) requires FCF growth above +80%/yr.`,
        targetEvM: round(targetEvM, 1)
      };
    }

    for (let iter = 0; iter < 50; iter += 1) {
      const mid = (lo + hi) / 2;
      const evMid = evalEv(mid);
      if (evMid < targetEvM) lo = mid;
      else hi = mid;
    }

    const impliedFcfCagrPct = round((lo + hi) / 2, 2);
    return {
      valid: true,
      marketCapM: round(marketCapM, 1),
      targetEvM: round(targetEvM, 1),
      impliedFcfCagrPct,
      years,
      discountRatePct,
      terminalGrowthPct,
      summary: `At ${currentPrice.toFixed(2)}, the market implies ${impliedFcfCagrPct}% annual FCF growth over ${years} years (at ${discountRatePct}% discount, ${terminalGrowthPct}% terminal growth).`
    };
  }

  // -------------------------------------------------------------------------
  // 8. Zero-Cost Deterministic Company Research Summary (No LLM)
  // -------------------------------------------------------------------------

  function generateDeterministicSummary(row) {
    const parts = [];
    const ccy = row.currency || 'USD';
    if (isPos(row.price)) {
      let line = `${row.name || row.symbol} (${row.symbol}) last closed at ${ccy} ${row.price.toFixed(2)}`;
      if (row.date) line += ` (${row.date})`;
      if (isFiniteNum(row.off)) line += `, ${Math.abs(row.off).toFixed(1)}% ${row.off <= 0 ? 'below' : 'above'} verified ATH`;
      parts.push(line + '.');
    } else {
      parts.push(`${row.name || row.symbol} (${row.symbol}) has no current price loaded.`);
    }

    const valBits = [];
    if (isPos(row.pe)) valBits.push(`trailing P/E ${row.pe.toFixed(1)}x`);
    if (isPos(row.forward)) valBits.push(`forward P/E ${row.forward.toFixed(1)}x`);
    if (isFiniteNum(row.discount)) {
      valBits.push(`${Math.abs(row.discount).toFixed(1)}% ${row.discount >= 0 ? 'discount' : 'premium'} vs 5Y avg P/E`);
    }
    if (valBits.length) parts.push(`Valuation: ${valBits.join(', ')}.`);

    const qualBits = [];
    if (isFiniteNum(row.growth)) qualBits.push(`revenue ${row.growth >= 0 ? '+' : ''}${row.growth.toFixed(1)}% YoY`);
    if (isFiniteNum(row.epsGrowth)) qualBits.push(`EPS ${row.epsGrowth >= 0 ? '+' : ''}${row.epsGrowth.toFixed(1)}% YoY`);
    if (isFiniteNum(row.fcf)) qualBits.push(`FCF yield ${row.fcf.toFixed(1)}%`);
    if (isFiniteNum(row.debt)) qualBits.push(`Debt/EBITDA ${row.debt.toFixed(1)}x`);
    if (qualBits.length) parts.push(`Fundamentals: ${qualBits.join(', ')}.`);

    const techBits = [];
    if (isFiniteNum(row.rsi)) {
      const tag = row.rsi < 30 ? 'oversold' : row.rsi > 70 ? 'overbought' : 'neutral';
      techBits.push(`RSI-14 ${row.rsi.toFixed(1)} (${tag})`);
    }
    if (isFiniteNum(row.gap)) {
      techBits.push(`${row.gap >= 0 ? '+' : ''}${row.gap.toFixed(1)}% vs 200D SMA`);
    }
    if (techBits.length) parts.push(`Technicals: ${techBits.join(', ')}.`);

    if (row.research && row.research.date) {
      parts.push(
        `Imported snapshot (${row.research.date}): ${[row.research.signal, row.research.verdict, row.research.risk]
          .filter(Boolean)
          .join(' · ') || 'recorded'}.`
      );
    }

    return parts.join(' ');
  }

  /**
   * Computes Price / Free Cash Flow safely (suppressing negative or near-zero FCF).
   * Uses marketCap / fcfDollar when both are positive, otherwise 100 / fcfYieldPct.
   */
  function computePriceToFcf(row) {
    if (!row || typeof row !== 'object') return null;
    if (isPos(row.marketCap) && isPos(row.fcfDollar)) {
      return safeRatio(row.marketCap, row.fcfDollar, { minDen: 1e5, digits: 1 });
    }
    if (isPos(row.fcf) && row.fcf >= 0.05) {
      return round(100 / row.fcf, 1);
    }
    return null;
  }

  /**
   * Detects rating moves, meaningful forward P/E estimate shifts (>=10%), and score shifts
   * strictly across distinct snapshot dates.
   */
  function detectResearchChanges(row) {
    const events = [];
    if (!row || typeof row !== 'object') return events;
    const q = row.research || {};

    if (
      isFiniteNum(row.previousRating) &&
      isFiniteNum(q.rating) &&
      row.previousRatingDate &&
      q.date &&
      row.previousRatingDate !== q.date &&
      Math.abs(q.rating - row.previousRating) >= 0.3
    ) {
      const diff = round(q.rating - row.previousRating, 1);
      events.push({
        type: 'rating_change',
        severity: diff > 0 ? 'good' : 'warn',
        date: q.date,
        delta: diff,
        summary: `Conviction rating moved ${row.previousRating.toFixed(1)} → ${q.rating.toFixed(1)} (${diff > 0 ? '+' : ''}${diff})`
      });
    }

    if (
      isPos(row.previousForward) &&
      isPos(row.forward) &&
      row.previousForwardDate &&
      row.asOf &&
      row.previousForwardDate !== row.asOf
    ) {
      const pctChange = round((row.forward / row.previousForward - 1) * 100, 1);
      if (Math.abs(pctChange) >= 10) {
        events.push({
          type: 'estimate_shift',
          severity: pctChange > 0 ? 'warn' : 'good',
          date: row.asOf,
          deltaPct: pctChange,
          summary: `Forward P/E shifted ${row.previousForward.toFixed(1)}x → ${row.forward.toFixed(1)}x (${pctChange > 0 ? '+' : ''}${pctChange}%)`
        });
      }
    }

    if (
      isFiniteNum(row.previousVidenScore) &&
      isFiniteNum(row.videnScore) &&
      row.previousScoreDate &&
      row.date &&
      row.previousScoreDate !== row.date
    ) {
      const diff = round(row.videnScore - row.previousVidenScore, 1);
      if (Math.abs(diff) >= 4) {
        events.push({
          type: 'score_change',
          severity: diff > 0 ? 'good' : 'warn',
          date: row.date,
          delta: diff,
          summary: `Viden Score changed ${row.previousVidenScore.toFixed(0)} → ${row.videnScore.toFixed(0)} (${diff > 0 ? '+' : ''}${diff})`
        });
      }
    }

    return events;
  }

  /**
   * Assigns sensible transparent default probability weights for either 6-case workbook models
   * or 3-case Bear/Base/Bull models (sums to 100%).
   */
  function suggestScenarioWeights(scenarios) {
    if (!Array.isArray(scenarios) || !scenarios.length) return [];
    const n = scenarios.length;
    if (n === 6) {
      return [5, 15, 25, 30, 20, 5];
    }
    if (n === 3) {
      return [25, 50, 25];
    }
    const raw = scenarios.map((sc) => {
      const name = String(Array.isArray(sc) ? sc[0] : (sc && sc.name) || '').toLowerCase();
      if (/severe|extreme|hyper|tail/.test(name)) return 10;
      if (/base|central/.test(name)) return 40;
      return 25;
    });
    const sum = raw.reduce((a, b) => a + b, 0) || 1;
    return raw.map((w) => round((w / sum) * 100, 1));
  }

  // -------------------------------------------------------------------------
  // 9. Peak-Cycle Normalized-Margin P/E Check (#1) & SEC Forensics Quality (#2)
  // -------------------------------------------------------------------------

  function computePeakCycleCheck(row) {
    if (!row || !row.sec || !row.sec.available) {
      return { available: false, status: 'unavailable', summary: 'Fetch SEC EDGAR facts to run 5-year normalized-margin cycle check.' };
    }
    const ttm = row.sec.ttm || {};
    const f = row.sec.forensics || {};
    const rev = ttm.revenue;
    const curMargin = ttm.netMarginPct;
    const avgMargin = f.avgNetMargin5yPct;
    const mcap = isPos(row.marketCap)
      ? row.marketCap
      : isPos(row.price) && isPos(row.sec.balanceSheet?.dilutedShares)
        ? row.price * row.sec.balanceSheet.dilutedShares
        : null;

    if (!isPos(rev) || !isFiniteNum(curMargin) || !isFiniteNum(avgMargin) || avgMargin <= 0.5 || !isPos(mcap)) {
      return {
        available: false,
        status: 'unavailable',
        summary: 'Insufficient positive 5-year net margin history or market cap for normalized-margin P/E.'
      };
    }

    const normalizedNetIncome = rev * (avgMargin / 100);
    const normalizedPe = round(mcap / normalizedNetIncome, 1);
    const headlinePe = isPos(row.pe)
      ? row.pe
      : isPos(ttm.netIncome)
        ? round(mcap / ttm.netIncome, 1)
        : null;
    const marginSpreadPts = round(curMargin - avgMargin, 1);

    let status = 'mid-cycle';
    let label = 'Mid-Cycle Margin';
    let summary = `TTM net margin (${curMargin.toFixed(1)}%) is close to 5Y average (${avgMargin.toFixed(1)}%); normalized P/E is ${normalizedPe}x.`;

    if (marginSpreadPts >= 4.5 && headlinePe !== null && normalizedPe > headlinePe * 1.2) {
      status = 'peak-caution';
      label = 'Peak-Cycle Caution';
      summary = `TTM net margin (${curMargin.toFixed(1)}%) sits +${marginSpreadPts}pp above 5Y avg (${avgMargin.toFixed(1)}%). At 5Y average margins, normalized P/E rises from ${headlinePe.toFixed(1)}x to ${normalizedPe}x.`;
    } else if (marginSpreadPts <= -4.5 && headlinePe !== null && headlinePe > normalizedPe * 1.2) {
      status = 'trough-opportunity';
      label = 'Below-Cycle Margin';
      summary = `TTM net margin (${curMargin.toFixed(1)}%) is ${marginSpreadPts}pp below 5Y avg (${avgMargin.toFixed(1)}%). At 5Y average margins, normalized P/E compresses from ${headlinePe.toFixed(1)}x to ${normalizedPe}x.`;
    }

    return {
      available: true,
      status,
      label,
      currentNetMarginPct: curMargin,
      avgNetMargin5yPct: avgMargin,
      marginSpreadPts,
      headlinePe,
      normalizedPe,
      summary
    };
  }

  function computeForensicsQuality(row) {
    if (!row || !row.sec || !row.sec.available) {
      return { available: false, flags: [], summary: 'Fetch SEC EDGAR facts to inspect earnings quality, SBC drag, and dilution.' };
    }
    const ttm = row.sec.ttm || {};
    const bs = row.sec.balanceSheet || {};
    const f = row.sec.forensics || {};
    const mcap = isPos(row.marketCap)
      ? row.marketCap
      : isPos(row.price) && isPos(bs.dilutedShares)
        ? row.price * bs.dilutedShares
        : null;

    const trueFcfYieldPct =
      isFiniteNum(f.trueFcfExSbc) && isPos(mcap)
        ? round((f.trueFcfExSbc / mcap) * 100, 2)
        : null;
    const netDebt =
      isFiniteNum(bs.totalDebt) && isFiniteNum(bs.cashAndEquivalents)
        ? bs.totalDebt - bs.cashAndEquivalents
        : null;

    const flags = [];
    if (isFiniteNum(f.fcfConversionPct)) {
      if (f.fcfConversionPct >= 95) {
        flags.push({ severity: 'good', label: `Strong Cash Conversion (${f.fcfConversionPct}% FCF/NI)` });
      } else if (f.fcfConversionPct < 70) {
        flags.push({ severity: 'warn', label: `Low Cash Conversion (${f.fcfConversionPct}% FCF/NI — accruals check)` });
      }
    }
    if (isFiniteNum(f.sbcPctFcf)) {
      if (f.sbcPctFcf > 35) {
        flags.push({ severity: 'bad', label: `Heavy SBC Drag (${f.sbcPctFcf}% of FCF)` });
      } else if (f.sbcPctFcf > 20) {
        flags.push({ severity: 'warn', label: `Moderate SBC Drag (${f.sbcPctFcf}% of FCF)` });
      } else {
        flags.push({ severity: 'good', label: `Low SBC Drag (${f.sbcPctFcf}% of FCF)` });
      }
    } else if (isFiniteNum(f.sbcPctRevenue) && f.sbcPctRevenue > 8) {
      flags.push({ severity: 'warn', label: `Elevated SBC (${f.sbcPctRevenue}% of Revenue)` });
    }
    if (isFiniteNum(f.shareCountCagrPct)) {
      if (f.shareCountCagrPct >= 2.5) {
        flags.push({ severity: 'bad', label: `Share Dilution (+${f.shareCountCagrPct}%/yr over ${f.shareCountSpanYears || 3}Y)` });
      } else if (f.shareCountCagrPct <= -1.0) {
        flags.push({ severity: 'good', label: `Net Buybacks (${f.shareCountCagrPct}%/yr shares)` });
      }
    }
    if (isFiniteNum(bs.interestCoverage)) {
      if (bs.interestCoverage < 3) {
        flags.push({ severity: 'bad', label: `Tight Interest Coverage (${bs.interestCoverage}x)` });
      } else if (bs.interestCoverage >= 10) {
        flags.push({ severity: 'good', label: `Fortress Interest Coverage (${bs.interestCoverage}x)` });
      }
    }
    if (netDebt !== null && netDebt < 0) {
      flags.push({ severity: 'good', label: 'Net Cash Balance Sheet' });
    }

    return {
      available: true,
      fcfConversionPct: f.fcfConversionPct ?? null,
      sbcTtm: ttm.sbc ?? null,
      sbcPctRevenue: f.sbcPctRevenue ?? null,
      sbcPctFcf: f.sbcPctFcf ?? null,
      trueFcfExSbc: f.trueFcfExSbc ?? null,
      trueFcfYieldPct,
      shareCountChangePct: f.shareCountChangePct ?? null,
      shareCountCagrPct: f.shareCountCagrPct ?? null,
      shareCountSpanYears: f.shareCountSpanYears ?? null,
      grossMarginPct: ttm.grossMarginPct ?? null,
      operatingMarginPct: ttm.operatingMarginPct ?? null,
      netMarginPct: ttm.netMarginPct ?? null,
      avgGrossMargin5yPct: f.avgGrossMargin5yPct ?? null,
      avgOpMargin5yPct: f.avgOpMargin5yPct ?? null,
      avgNetMargin5yPct: f.avgNetMargin5yPct ?? null,
      interestCoverage: bs.interestCoverage ?? null,
      netDebt,
      flags
    };
  }

  // -------------------------------------------------------------------------
  // 10. Relative Strength, Beta, Volatility & Pairwise Correlation Matrix (#3)
  // -------------------------------------------------------------------------

  function pickSectorBenchmark(themeOrSector) {
    const t = String(themeOrSector || '').toLowerCase();
    if (/utilit|power|nuclear|ipp|energy|generation/.test(t)) return 'XLU';
    if (/semi|chip|ai|compute|software|cloud|data/.test(t)) return 'SMH';
    if (/industri|grid|equip|infra|electr|manufactur|cooling|transformer|transmission/.test(t)) return 'XLI';
    return 'SPY';
  }

  function computeRelativeStrengthAndRisk(ohlcv, benchOhlcv, benchSymbol) {
    if (!Array.isArray(ohlcv) || ohlcv.length < 15 || !Array.isArray(benchOhlcv) || benchOhlcv.length < 15) {
      return {
        available: false,
        benchmark: benchSymbol || 'SPY',
        overlapDays: 0,
        note: 'Load daily history for both stock and benchmark to compute alpha, beta, and correlation.'
      };
    }

    const benchMap = new Map();
    for (const b of benchOhlcv) {
      if (Array.isArray(b) && b.length >= 5 && isPos(b[4])) {
        benchMap.set(String(b[0]), b[4]);
      }
    }

    const aligned = [];
    for (const s of ohlcv) {
      if (!Array.isArray(s) || s.length < 5 || !isPos(s[4])) continue;
      const dt = String(s[0]);
      const bc = benchMap.get(dt);
      if (isPos(bc)) aligned.push({ date: dt, sc: s[4], bc });
    }
    aligned.sort((a, b) => a.date.localeCompare(b.date));

    if (aligned.length < 22) {
      return {
        available: false,
        benchmark: benchSymbol || 'SPY',
        overlapDays: aligned.length,
        note: `Only ${aligned.length} overlapping trading days (need ≥22).`
      };
    }

    const lastIdx = aligned.length - 1;
    const calcHorizon = (days) => {
      const i = lastIdx - days;
      if (i < 0) return null;
      const sRet = (aligned[lastIdx].sc / aligned[i].sc - 1) * 100;
      const bRet = (aligned[lastIdx].bc / aligned[i].bc - 1) * 100;
      return {
        stockRetPct: round(sRet, 1),
        benchRetPct: round(bRet, 1),
        alphaPct: round(sRet - bRet, 1)
      };
    };

    // Daily simple returns on overlapping trading sessions (up to last 252 days)
    const slice = aligned.slice(-253);
    const sRets = [];
    const bRets = [];
    for (let i = 1; i < slice.length; i += 1) {
      sRets.push(slice[i].sc / slice[i - 1].sc - 1);
      bRets.push(slice[i].bc / slice[i - 1].bc - 1);
    }

    const n = sRets.length;
    const meanS = sRets.reduce((a, v) => a + v, 0) / n;
    const meanB = bRets.reduce((a, v) => a + v, 0) / n;
    let varS = 0;
    let varB = 0;
    let cov = 0;
    for (let i = 0; i < n; i += 1) {
      const ds = sRets[i] - meanS;
      const db = bRets[i] - meanB;
      varS += ds * ds;
      varB += db * db;
      cov += ds * db;
    }
    varS /= Math.max(1, n - 1);
    varB /= Math.max(1, n - 1);
    cov /= Math.max(1, n - 1);

    const volatilityPct = round(Math.sqrt(varS * 252) * 100, 1);
    const beta = varB > 1e-10 ? round(cov / varB, 2) : null;
    const denom = Math.sqrt(varS * varB);
    const correlation = denom > 1e-10 ? round(cov / denom, 2) : null;

    const horizons = {
      m1: calcHorizon(21),
      m3: calcHorizon(63),
      m6: calcHorizon(126),
      y1: calcHorizon(252)
    };

    const ref = horizons.m3 || horizons.m1;
    let diagnostic = 'Tracking benchmark closely.';
    let tone = 'neutral';
    if (ref) {
      if (ref.alphaPct <= -8 && ref.stockRetPct < 0) {
        diagnostic = `Company-specific weakness: lagged ${benchSymbol || 'SPY'} by ${Math.abs(ref.alphaPct).toFixed(1)}% over recent window.`;
        tone = 'warn';
      } else if (ref.stockRetPct < -5 && ref.benchRetPct < -4 && Math.abs(ref.alphaPct) < 6) {
        diagnostic = `Broad market/sector pullback: fell alongside ${benchSymbol || 'SPY'} (${ref.benchRetPct}%), not isolated deterioration.`;
        tone = 'neutral';
      } else if (ref.alphaPct >= 8) {
        diagnostic = `Relative strength leader: outperformed ${benchSymbol || 'SPY'} by +${ref.alphaPct.toFixed(1)}%.`;
        tone = 'good';
      }
    }

    return {
      available: true,
      benchmark: benchSymbol || 'SPY',
      overlapDays: aligned.length,
      volatilityPct,
      beta,
      correlation,
      horizons,
      diagnostic,
      tone
    };
  }

  function computeCorrelationMatrix(seriesList, minOverlap = 30) {
    if (!Array.isArray(seriesList) || seriesList.length < 2) {
      return { symbols: [], matrix: [], highPairs: [], minOverlap };
    }
    const items = seriesList.slice(0, 10).map((item) => {
      const map = new Map();
      const sorted = (Array.isArray(item.ohlcv) ? item.ohlcv : [])
        .filter((b) => Array.isArray(b) && b.length >= 5 && isPos(b[4]))
        .slice()
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
        .slice(-253);
      for (let i = 1; i < sorted.length; i += 1) {
        map.set(String(sorted[i][0]), sorted[i][4] / sorted[i - 1][4] - 1);
      }
      return { symbol: item.symbol, retMap: map };
    });

    const n = items.length;
    const matrix = Array.from({ length: n }, () => new Array(n).fill(null));
    const highPairs = [];

    for (let i = 0; i < n; i += 1) {
      matrix[i][i] = 1;
      for (let j = i + 1; j < n; j += 1) {
        const xs = [];
        const ys = [];
        for (const [dt, r1] of items[i].retMap.entries()) {
          const r2 = items[j].retMap.get(dt);
          if (r2 !== undefined) {
            xs.push(r1);
            ys.push(r2);
          }
        }
        if (xs.length < minOverlap) {
          matrix[i][j] = null;
          matrix[j][i] = null;
          continue;
        }
        const mX = xs.reduce((a, v) => a + v, 0) / xs.length;
        const mY = ys.reduce((a, v) => a + v, 0) / ys.length;
        let num = 0;
        let dX = 0;
        let dY = 0;
        for (let k = 0; k < xs.length; k += 1) {
          const a = xs[k] - mX;
          const b = ys[k] - mY;
          num += a * b;
          dX += a * a;
          dY += b * b;
        }
        const denom = Math.sqrt(dX * dY);
        const corr = denom > 1e-10 ? round(num / denom, 2) : null;
        matrix[i][j] = corr;
        matrix[j][i] = corr;
        if (corr !== null && corr >= 0.75) {
          highPairs.push({ a: items[i].symbol, b: items[j].symbol, r: corr, overlap: xs.length });
        }
      }
    }

    highPairs.sort((a, b) => b.r - a.r);
    return {
      symbols: items.map((x) => x.symbol),
      matrix,
      highPairs,
      minOverlap
    };
  }

  // -------------------------------------------------------------------------
  // 11. Watchlist Exposure & Hidden-Factor X-Ray + Correlation Clusters
  // -------------------------------------------------------------------------
  const MACRO_FACTOR_RULES = [
    {
      id: 'ai-datacenter',
      label: 'Hyperscaler AI & Data Center Capex',
      re: /\b(ai|artificial intelligence|gpu|hbm|asic|xpu|data[- ]?center|hyperscal|liquid cooling|cdu|cloud|inference|llm|blackwell|foundry|trainium|tpu)\b/i
    },
    {
      id: 'us-grid',
      label: 'Grid Transmission, Switchgear & Electrification Gear',
      re: /\b(grid|transformer|switchgear|hvdc|substation|busway|transmission|cable|interconnect|power control|linemen|electrical distribution|wiring)\b/i
    },
    {
      id: 'power-gen',
      label: 'Baseload Power Generation & Nuclear',
      re: /\b(nuclear|uranium|reactor|smr|baseload|ercot|pjm|gas turbine|gtcc|utility|power generation|ppa|hydroelectric|geothermal)\b/i
    },
    {
      id: 'metals-mining',
      label: 'Electrification Metals, Steel & Mining',
      re: /\b(copper|lithium|aluminum|alumina|iron ore|gold|zinc|rebar|steel|eaf|mining|smelter|molybdenum|potash)\b/i
    },
    {
      id: 'solar-storage',
      label: 'Utility Solar, Microinverters & Battery Storage',
      re: /\b(solar|tracker|cdte|photovoltaic|microinverter|megapack|bess|battery storage|fuel cell|electrolyzer|renewable)\b/i
    },
    {
      id: 'oil-gas-lng',
      label: 'Natural Gas, Oil & Global LNG',
      re: /\b(natural gas|marcellus|permian|lng|crude|refin|oil|upstream|midstream|pipeline|petrochemical|hydrocarbon)\b/i
    },
    {
      id: 'industrial-gases-health-aero',
      label: 'Industrial Gases, Aerospace & MedTech',
      re: /\b(industrial gas|cryogenic|jet engine|aerospace|defense|imaging|ultrasound|radiopharmaceutical|medical|orbital launch|starlink|satellite)\b/i
    }
  ];

  function classifyHqRegion(hqRaw) {
    const s = String(hqRaw || '').trim();
    if (!s) return 'Other / Unspecified';
    if (/\b(Canada|ON|BC|SK|QC|AB)\b/i.test(s)) return 'Canada';
    if (/\b(Germany|France|UK|Ireland|Switzerland|Finland|Europe|London|Munich|Paris|Dublin|Woking)\b/i.test(s)) return 'Europe & UK';
    if (/\b(Taiwan|Japan|Australia|Israel|Asia|Tokyo|Melbourne|Hsinchu|Herzliya)\b/i.test(s)) return 'Asia-Pacific & Middle East';
    if (/,\s*[A-Z]{2}\b/.test(s) || /\b(USA|United States)\b/i.test(s)) return 'United States';
    return 'Other / Unspecified';
  }

  function computeWatchlistExposureXray(rows, profilesBySymbol, customWeights, options) {
    const list = Array.isArray(rows) ? rows : [];
    const profiles = profilesBySymbol || {};
    const weightsMap = customWeights && typeof customWeights === 'object' ? customWeights : {};
    const opts = options || {};
    const clusterThreshold = typeof opts.clusterThreshold === 'number' ? opts.clusterThreshold : 0.72;

    if (!list.length) {
      return {
        mode: 'equal',
        count: 0,
        rawWeightSum: 0,
        effectiveN: 0,
        themeBreakdown: [],
        macroFactorBreakdown: [],
        currencyBreakdown: [],
        hqRegionBreakdown: [],
        valuationBuckets: [],
        correlationClusters: [],
        topCorrelatedPairs: [],
        weightedStats: {}
      };
    }

    // Determine equal-weight vs custom-weight mode
    let rawWeightSum = 0;
    for (const r of list) {
      const w = Number(weightsMap[r.symbol]);
      if (Number.isFinite(w) && w > 0) rawWeightSum += w;
    }
    const useCustom = rawWeightSum > 0;
    const weights = {};
    for (const r of list) {
      if (useCustom) {
        const w = Number(weightsMap[r.symbol]);
        weights[r.symbol] = Number.isFinite(w) && w > 0 ? (w / rawWeightSum) * 100 : 0;
      } else {
        weights[r.symbol] = 100 / list.length;
      }
    }

    const activeRows = list.filter((r) => weights[r.symbol] > 0);
    const hhi = activeRows.reduce((s, r) => s + Math.pow(weights[r.symbol] / 100, 2), 0);
    const effectiveN = hhi > 0 ? round(1 / hhi, 1) : 0;

    function aggregateMap(buckets) {
      return Object.values(buckets)
        .map((b) => ({
          label: b.label,
          id: b.id || b.label,
          weightPct: round(b.weightPct, 1),
          count: b.symbols.length,
          symbols: b.symbols
        }))
        .sort((a, b) => b.weightPct - a.weightPct || b.count - a.count);
    }

    const themeMap = {};
    const ccyMap = {};
    const regionMap = {};
    const factorMap = {};
    const valMap = {
      inZone: { id: 'inZone', label: 'In Initial / Aggressive Buy Zone', weightPct: 0, symbols: [] },
      discounted: { id: 'discounted', label: 'Discounted vs 5Y P/E (≥20%)', weightPct: 0, symbols: [] },
      gad: { id: 'gad', label: 'Passes Growth at a Discount', weightPct: 0, symbols: [] },
      elevated: { id: 'elevated', label: 'Elevated Valuation (Fwd P/E > 30x)', weightPct: 0, symbols: [] },
      privateOrPreRev: { id: 'privateOrPreRev', label: 'Private / Pre-Revenue', weightPct: 0, symbols: [] }
    };

    let fwdPeSum = 0;
    let fwdPeW = 0;
    let offAthSum = 0;
    let offAthW = 0;
    let scoreSum = 0;
    let scoreW = 0;

    for (const r of activeRows) {
      const w = weights[r.symbol];
      const bp = profiles[r.symbol] || null;

      // Theme
      const theme = r.theme || 'Uncategorized';
      if (!themeMap[theme]) themeMap[theme] = { label: theme, weightPct: 0, symbols: [] };
      themeMap[theme].weightPct += w;
      themeMap[theme].symbols.push(r.symbol);

      // Currency
      const ccy = r.currency || 'USD';
      if (!ccyMap[ccy]) ccyMap[ccy] = { label: ccy, weightPct: 0, symbols: [] };
      ccyMap[ccy].weightPct += w;
      ccyMap[ccy].symbols.push(r.symbol);

      // HQ Region
      const reg = classifyHqRegion(bp && bp.hq);
      if (!regionMap[reg]) regionMap[reg] = { label: reg, weightPct: 0, symbols: [] };
      regionMap[reg].weightPct += w;
      regionMap[reg].symbols.push(r.symbol);

      // Hidden End-Market Macro Factors (multi-label look-through!)
      const hay = [
        r.theme,
        r.sector,
        bp && bp.overview,
        bp && bp.thesisRole,
        ...((bp && bp.verticals) || []),
        ...((bp && bp.segments ? bp.segments.map((s) => s.name) : []))
      ]
        .filter(Boolean)
        .join(' ');
      for (const rule of MACRO_FACTOR_RULES) {
        if (rule.re.test(hay)) {
          if (!factorMap[rule.id]) factorMap[rule.id] = { id: rule.id, label: rule.label, weightPct: 0, symbols: [] };
          factorMap[rule.id].weightPct += w;
          factorMap[rule.id].symbols.push(r.symbol);
        }
      }

      // Valuation buckets
      const snapZone = parseZoneText(r.initial);
      const inSnap = Boolean(snapZone && r.price > 0 && r.price >= snapZone.low && r.price <= snapZone.high);
      const inLive = Boolean(r.zonesInfo && r.zonesInfo.initial && r.zonesInfo.initial.inZone);
      if (inSnap || inLive) {
        valMap.inZone.weightPct += w;
        valMap.inZone.symbols.push(r.symbol);
      }
      if (typeof r.discount === 'number' && r.discount >= 20) {
        valMap.discounted.weightPct += w;
        valMap.discounted.symbols.push(r.symbol);
      }
      if (r.gadInfo && r.gadInfo.passed) {
        valMap.gad.weightPct += w;
        valMap.gad.symbols.push(r.symbol);
      }
      if (typeof r.forward === 'number' && r.forward > 30) {
        valMap.elevated.weightPct += w;
        valMap.elevated.symbols.push(r.symbol);
      }
      const isPrivOrPre =
        (bp && /Private|Pre-Revenue/i.test(bp.basis || '')) ||
        (r.pe == null && r.forward == null && (r.symbol === 'SPCX' || r.symbol === 'ANT' || r.symbol === 'OKLO'));
      if (isPrivOrPre) {
        valMap.privateOrPreRev.weightPct += w;
        valMap.privateOrPreRev.symbols.push(r.symbol);
      }

      // Weighted averages
      if (typeof r.forward === 'number' && r.forward > 0 && r.forward < 250) {
        fwdPeSum += r.forward * w;
        fwdPeW += w;
      }
      if (typeof r.off === 'number' && Number.isFinite(r.off)) {
        offAthSum += r.off * w;
        offAthW += w;
      }
      if (typeof r.videnScore === 'number' && Number.isFinite(r.videnScore)) {
        scoreSum += r.videnScore * w;
        scoreW += w;
      }
    }

    // Correlation Clusters (r >= clusterThreshold) across symbols with OHLCV
    const ohlcvItems = activeRows
      .filter((r) => Array.isArray(r.ohlcv) && r.ohlcv.length >= 45)
      .slice(0, 60)
      .map((r) => ({ symbol: r.symbol, ohlcv: r.ohlcv }));

    const corr = computeCorrelationMatrix(ohlcvItems, { minOverlap: 40 });
    const adj = {};
    const pairList = [];
    for (let i = 0; i < corr.symbols.length; i += 1) {
      for (let j = i + 1; j < corr.symbols.length; j += 1) {
        const val = corr.matrix[i][j];
        if (val !== null && val >= 0.65) {
          const a = corr.symbols[i];
          const b = corr.symbols[j];
          pairList.push({ a, b, r: val });
          if (val >= clusterThreshold) {
            if (!adj[a]) adj[a] = [];
            if (!adj[b]) adj[b] = [];
            adj[a].push({ to: b, r: val });
            adj[b].push({ to: a, r: val });
          }
        }
      }
    }
    pairList.sort((x, y) => y.r - x.r);

    // Connected components on high-correlation graph (r >= clusterThreshold)
    const visited = new Set();
    const correlationClusters = [];
    for (const sym of Object.keys(adj)) {
      if (visited.has(sym)) continue;
      const comp = [];
      const queue = [sym];
      visited.add(sym);
      while (queue.length) {
        const cur = queue.shift();
        comp.push(cur);
        for (const edge of adj[cur] || []) {
          if (!visited.has(edge.to)) {
            visited.add(edge.to);
            queue.push(edge.to);
          }
        }
      }
      if (comp.length >= 2) {
        comp.sort();
        const edgeVals = [];
        const compSet = new Set(comp);
        for (const p of pairList) {
          if (compSet.has(p.a) && compSet.has(p.b) && p.r >= clusterThreshold) edgeVals.push(p.r);
        }
        const avgR = edgeVals.length ? round(edgeVals.reduce((s, v) => s + v, 0) / edgeVals.length, 2) : clusterThreshold;
        const combinedWeightPct = round(comp.reduce((s, x) => s + (weights[x] || 0), 0), 1);
        // Pick dominant theme label for the cluster
        const tCounts = {};
        for (const x of comp) {
          const rObj = activeRows.find((it) => it.symbol === x);
          const t = (rObj && rObj.theme) || 'Cluster';
          tCounts[t] = (tCounts[t] || 0) + 1;
        }
        const domTheme = Object.entries(tCounts).sort((a, b) => b[1] - a[1])[0][0];
        correlationClusters.push({
          label: domTheme,
          symbols: comp,
          avgR,
          combinedWeightPct
        });
      }
    }
    correlationClusters.sort((a, b) => b.combinedWeightPct - a.combinedWeightPct || b.avgR - a.avgR);

    return {
      mode: useCustom ? 'custom' : 'equal',
      count: activeRows.length,
      totalListCount: list.length,
      rawWeightSum: round(rawWeightSum, 1),
      effectiveN,
      weights,
      themeBreakdown: aggregateMap(themeMap),
      macroFactorBreakdown: aggregateMap(factorMap),
      currencyBreakdown: aggregateMap(ccyMap),
      hqRegionBreakdown: aggregateMap(regionMap),
      valuationBuckets: Object.values(valMap).map((b) => ({
        id: b.id,
        label: b.label,
        weightPct: round(b.weightPct, 1),
        count: b.symbols.length,
        symbols: b.symbols
      })),
      correlationClusters,
      topCorrelatedPairs: pairList.slice(0, 12),
      weightedStats: {
        avgFwdPe: fwdPeW > 0 ? round(fwdPeSum / fwdPeW, 1) : null,
        avgOffAth: offAthW > 0 ? round(offAthSum / offAthW, 1) : null,
        avgScore: scoreW > 0 ? round(scoreSum / scoreW, 1) : null,
        inZoneWeightPct: round(valMap.inZone.weightPct, 1)
      }
    };
  }

  // -------------------------------------------------------------------------
  // 12. Today's Action Queue (Deterministic Daily Triage Ranking)
  // -------------------------------------------------------------------------
  function buildActionQueue(rows, todayIso) {
    const list = Array.isArray(rows) ? rows : [];
    const today = todayIso && /^\d{4}-\d{2}-\d{2}$/.test(todayIso) ? todayIso : new Date().toISOString().slice(0, 10);
    const todayMs = new Date(`${today}T12:00:00Z`).getTime();
    const out = [];

    for (const r of list) {
      let urgency = 0;
      const reasons = [];

      if (Array.isArray(r.crossings) && r.crossings.length > 0) {
        urgency += 40;
        reasons.push({ tag: 'Zone Crossing', tone: 'good' });
      } else {
        const snapZone = parseZoneText(r.initial);
        const inSnap = Boolean(snapZone && r.price > 0 && r.price >= snapZone.low && r.price <= snapZone.high);
        const inLive = Boolean(r.zonesInfo && r.zonesInfo.initial && r.zonesInfo.initial.inZone);
        if (inSnap || inLive) {
          urgency += 28;
          reasons.push({ tag: 'In Buy Zone', tone: 'good' });
        }
      }

      if (typeof r.distance === 'number' && r.distance <= 0) {
        urgency += 30;
        reasons.push({ tag: 'At/Below Target', tone: 'good' });
      }

      if (r.earningsDate && /^\d{4}-\d{2}-\d{2}$/.test(r.earningsDate) && r.earningsDate >= today) {
        const dLeft = Math.round((new Date(`${r.earningsDate}T12:00:00Z`).getTime() - todayMs) / 86400000);
        if (dLeft <= 14) {
          urgency += 26;
          reasons.push({ tag: dLeft === 0 ? 'Earnings TODAY' : `Earnings ${dLeft}d`, tone: 'warn' });
        } else if (dLeft <= 30) {
          urgency += 8;
          reasons.push({ tag: `Earnings ${dLeft}d`, tone: 'neutral' });
        }
      }

      if (r.gadInfo && r.gadInfo.passed) {
        urgency += 20;
        reasons.push({ tag: 'G@D Pass', tone: 'good' });
      }

      if (typeof r.dayMove === 'number' && Math.abs(r.dayMove) >= 4.0) {
        urgency += 14;
        reasons.push({ tag: `${r.dayMove > 0 ? '+' : ''}${r.dayMove.toFixed(1)}% 1D`, tone: r.dayMove < 0 ? 'bad' : 'good' });
      }

      if (r.moveInfo && r.moveInfo.estimateSignal === 'deteriorating') {
        urgency += 12;
        reasons.push({ tag: 'Est Watch', tone: 'warn' });
      }

      if (urgency >= 14) {
        const tieBreak = (typeof r.videnScore === 'number' ? r.videnScore / 10 : 5) + (r.pinned ? 5 : 0);
        out.push({
          symbol: r.symbol,
          name: r.name,
          price: r.price,
          currency: r.currency || 'USD',
          urgency: round(urgency + tieBreak * 0.1, 2),
          reasons: reasons.slice(0, 2)
        });
      }
    }

    out.sort((a, b) => b.urgency - a.urgency || a.symbol.localeCompare(b.symbol));
    return out;
  }

  return {
    version: 4,
    DEFAULT_SCORE_WEIGHTS,
    signedDrawdown,
    signedDrawdownPct,
    recoveryUpside,
    recoveryUpsidePct,
    validateAth,
    peDiscountPct,
    safeRatio,
    computeMarketCap,
    computePriceToFcf,
    computeRange52wPositionPct,
    computeHistoricalPeStats,
    computePeakCycleCheck,
    computeForensicsQuality,
    pickSectorBenchmark,
    computeRelativeStrengthAndRisk,
    computeCorrelationMatrix,
    computeWatchlistExposureXray,
    buildActionQueue,
    sma,
    emaSeries,
    wilderRsi,
    macd,
    bollingerBands,
    relativeVolume,
    maxDrawdownPct,
    computePeriodReturns,
    computeTechnicalSnapshot,
    parseZoneText,
    computeReferenceZones,
    detectZoneCrossings,
    detectResearchChanges,
    computeVidenScore,
    explainMoveAndValuation,
    evaluateGrowthAtDiscount,
    runScenarioProjection,
    buildSensitivityMatrix,
    computeProbabilityWeighted,
    suggestScenarioWeights,
    runDcf,
    runReverseDcf,
    generateDeterministicSummary
  };
});
