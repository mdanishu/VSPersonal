import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { runReferenceBacktest } from './backtest-reference.mjs';

const ROOT = process.cwd();

function loadQuant() {
  const ctx = {
    window: {},
    Math,
    Date,
    Number,
    Array,
    Object,
    Set,
    Map,
    String,
    Boolean,
    JSON,
    Infinity,
    NaN,
    isFinite
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'public/capital/quant.js'), 'utf8'), ctx, {
    filename: 'quant.js'
  });
  return ctx.VidenQuant || ctx.window.VidenQuant;
}

// Fast deterministic PRNG (Mulberry32)
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeTradingDates(n, startIso = '2024-01-02') {
  const out = [];
  const dt = new Date(`${startIso}T12:00:00Z`);
  while (out.length < n) {
    const day = dt.getUTCDay();
    if (day !== 0 && day !== 6) out.push(dt.toISOString().slice(0, 10));
    dt.setUTCDate(dt.getUTCDate() + 1);
  }
  return out;
}

function approxEq(a, b, tol = 1e-4) {
  if (a === null && b === null) return true;
  if (a === undefined && b === undefined) return true;
  if (typeof a !== 'number' || typeof b !== 'number') return false;
  return Math.abs(a - b) <= tol;
}

function generateRandomScenario(seed) {
  const rng = makeRng(seed);
  const strategies = ['momentum_60_5', 'mean_reversion_rsi', 'pit_value_ey', 'pit_multifactor'];
  const strat = strategies[Math.floor(rng() * strategies.length)];
  const rebChoices = [5, 10, 21, 63];
  const rebalanceDays = rebChoices[Math.floor(rng() * rebChoices.length)];
  const executionLag = rng() < 0.75 ? 1 : 0;
  const costChoices = [0, 5, 10, 25, 50];
  const costBps = costChoices[Math.floor(rng() * costChoices.length)];
  const missingEndPolicy = rng() < 0.65 ? 'freeze_last_known' : 'writeoff';
  const missingReturnFrac = missingEndPolicy === 'writeoff' ? (rng() < 0.5 ? -1.0 : -0.5) : -1.0;
  const oosSplitPct = [20, 30, 40, 50, 60][Math.floor(rng() * 5)];
  const nStocks = 2 + Math.floor(rng() * 8); // 2..9 securities
  const topK = 1 + Math.floor(rng() * Math.min(5, nStocks));
  const useTotalReturn = rng() < 0.55;
  const includeBench = rng() < 0.8;
  const mismatchBench = includeBench && rng() < 0.1;

  // Ensure enough sessions for >= 2 rebalances + random trailing partial period
  const warmup = strat === 'pit_value_ey' ? 20 : 66;
  const extraSessions = rebalanceDays * (2 + Math.floor(rng() * 3)) + 1 + Math.floor(rng() * rebalanceDays);
  const nDates = warmup + executionLag + extraSessions;
  const dates = makeTradingDates(nDates);

  // Inject occasional random trading halts, delistings, and PIT SEC filings
  const injectGaps = rng() < 0.45;
  const injectDelist = rng() < 0.25 && nStocks >= 3;
  const useLiquidationCustom = rng() < 0.1;

  const rows = [];
  for (let s = 0; s < nStocks; s += 1) {
    const sym = `S${String(s + 1).padStart(2, '0')}`;
    const drift = (rng() - 0.45) * 0.0025;
    const vol = 0.008 + rng() * 0.025;
    let px = 15 + rng() * 200;
    let adjRatio = 1.0;
    const divYieldDaily = useTotalReturn ? (rng() * 0.0002) : 0;

    // Optional early delisting for last stock
    const delistIdx =
      injectDelist && s === nStocks - 1
        ? warmup + executionLag + 1 + Math.floor(rng() * Math.max(2, nDates - warmup - executionLag - 2))
        : nDates;

    const ohlcv = [];
    const adjSeries = [];
    for (let i = 0; i < nDates; i += 1) {
      if (i >= delistIdx) break;
      // Random 1-3 day trading halt with low probability (never drop first 25 bars for stability)
      if (injectGaps && i > warmup && s > 0 && rng() < 0.025) {
        continue;
      }
      const z = (rng() + rng() + rng() - 1.5) * 2; // approx N(0,1)
      const ret = Math.max(-0.22, Math.min(0.25, drift + vol * z));
      px = Math.max(0.5, px * (1 + ret));
      adjRatio *= 1 + divYieldDaily;
      const close = Math.round(px * 1000) / 1000;
      const adj = Math.round(px * adjRatio * 1000) / 1000;
      ohlcv.push([dates[i], close, close * 1.01, close * 0.99, close, 100000]);
      if (useTotalReturn) adjSeries.push([dates[i], adj]);
    }

    // Generate staggered PIT SEC filings across the calendar
    const quarterlyTtmHistory = [];
    const annualHistory = [];
    const hasSec = strat === 'pit_value_ey' ? true : rng() < 0.7;
    if (hasSec) {
      let eps = 0.5 + rng() * 12;
      for (let q = 0; q < 4; q += 1) {
        const idx = Math.min(dates.length - 1, Math.floor((q * dates.length) / 4) + Math.floor(rng() * 10));
        eps = Math.max(-2, eps * (0.85 + rng() * 0.35));
        quarterlyTtmHistory.push({
          filed: dates[idx],
          periodEnd: dates[Math.max(0, idx - 15)],
          ttmEps: Math.round(eps * 100) / 100
        });
      }
      annualHistory.push({
        filed: dates[Math.min(dates.length - 1, 5)],
        periodEnd: dates[0],
        epsDiluted: Math.round((1 + rng() * 8) * 100) / 100
      });
    }

    rows.push({
      symbol: sym,
      currency: 'USD',
      priceBasis: 'split-adjusted-close',
      adjustedBasis: useTotalReturn ? 'total-return-adjusted' : null,
      ohlcv,
      adjSeries: useTotalReturn ? adjSeries : [],
      sec: hasSec ? { available: true, quarterlyTtmHistory, annualHistory } : { available: false }
    });
  }

  let bench = null;
  if (includeBench) {
    let bPx = 100;
    const bBars = [];
    const bAdj = [];
    for (const d of dates) {
      const r = (rng() - 0.47) * 0.015;
      bPx = Math.max(10, bPx * (1 + r));
      const c = Math.round(bPx * 1000) / 1000;
      bBars.push([d, c, c * 1.005, c * 0.995, c, 1000000]);
      if ((useTotalReturn && !mismatchBench) || (!useTotalReturn && mismatchBench)) {
        bAdj.push([d, Math.round(c * 1.01 * 1000) / 1000]);
      }
    }
    const benchHasTr = bAdj.length > 0;
    bench = {
      symbol: 'SPY',
      priceBasis: benchHasTr && mismatchBench && !useTotalReturn ? 'total-return-adjusted' : 'split-adjusted-close',
      adjustedBasis: benchHasTr ? 'total-return-adjusted' : null,
      ohlcv: bBars,
      adjSeries: bAdj
    };
  }

  // Optional custom signal that triggers full liquidation to 100% cash on middle rebalance
  let customSignalFn = null;
  if (useLiquidationCustom) {
    const midDate = dates[Math.floor(dates.length * 0.55)];
    customSignalFn = (row, _sig, date) => {
      if (date >= midDate && date <= dates[Math.min(dates.length - 1, Math.floor(dates.length * 0.72))]) {
        return null; // 100% cash liquidation!
      }
      return Number(row.symbol.slice(1));
    };
  }

  const opts = {
    strategy: strat,
    topK,
    rebalanceDays,
    executionLag,
    costBps,
    oosSplitPct,
    basisMode: useTotalReturn && mismatchBench ? 'total-return' : 'auto',
    missingEndPolicy,
    missingReturnFrac,
    customSignalFn
  };

  return { rows, bench, opts, seed };
}

test('PRIORITY 1 VALIDATION: Production backtester matches independent reference across 1,000 randomized scenarios', () => {
  const VidenQuant = loadQuant();
  const TOTAL_SCENARIOS = 1000;
  let validCount = 0;
  let invalidCount = 0;
  let totalRebalancesChecked = 0;
  let incompleteRebalancesChecked = 0;
  let partialPeriodsChecked = 0;
  let cashLiquidationsChecked = 0;
  const discrepancies = [];

  for (let i = 1; i <= TOTAL_SCENARIOS; i += 1) {
    const { rows, bench, opts, seed } = generateRandomScenario(20261227 + i * 7919);
    const prod = VidenQuant.runHistoricalBacktest(rows, bench, opts);
    const ref = runReferenceBacktest(rows, bench, opts);

    if (prod.valid !== ref.valid) {
      discrepancies.push(`Seed ${seed}: valid mismatch prod=${prod.valid} ref=${ref.valid}`);
      continue;
    }
    if (!prod.valid) {
      invalidCount += 1;
      continue;
    }
    validCount += 1;

    if (prod.comparisonBasis !== ref.comparisonBasis) {
      discrepancies.push(`Seed ${seed}: basis mismatch prod=${prod.comparisonBasis} ref=${ref.comparisonBasis}`);
      continue;
    }
    if (prod.rebalances.length !== ref.rebalances.length) {
      discrepancies.push(`Seed ${seed}: rebalance count mismatch prod=${prod.rebalances.length} ref=${ref.rebalances.length}`);
      continue;
    }

    // Compare every rebalance period & verify core financial invariants
    for (let k = 0; k < prod.rebalances.length; k += 1) {
      const pr = prod.rebalances[k];
      const rr = ref.rebalances[k];
      totalRebalancesChecked += 1;
      if (pr.incomplete) incompleteRebalancesChecked += 1;
      if (pr.isPartialPeriod) partialPeriodsChecked += 1;
      if (pr.holdings.length === 0 && pr.cashWeight > 0.999) cashLiquidationsChecked += 1;

      if (pr.signalDate !== rr.signalDate || pr.execDate !== rr.execDate || pr.endDate !== rr.endDate) {
        discrepancies.push(`Seed ${seed} step ${k}: date mismatch`);
        break;
      }
      if (pr.holdingSessions !== rr.holdingSessions) {
        discrepancies.push(`Seed ${seed} step ${k}: holdingSessions mismatch`);
        break;
      }
      if (JSON.stringify(pr.holdings) !== JSON.stringify(rr.holdings)) {
        discrepancies.push(`Seed ${seed} step ${k}: holdings mismatch prod=${pr.holdings} ref=${rr.holdings}`);
        break;
      }

      // Check weight sum invariant (equities + cash = 1.0)
      const wSum = Object.values(pr.initialWeights).reduce((s, v) => s + v, 0);
      if (Math.abs(wSum - 1.0) > 1e-4) {
        discrepancies.push(`Seed ${seed} step ${k}: initialWeights sum=${wSum} != 1`);
        break;
      }

      // Check every individual weight matches reference
      const wKeys = new Set([...Object.keys(pr.initialWeights), ...Object.keys(rr.initialWeights)]);
      let weightBad = false;
      for (const wk of wKeys) {
        if (!approxEq(pr.initialWeights[wk] || 0, rr.initialWeights[wk] || 0, 1e-4)) {
          discrepancies.push(`Seed ${seed} step ${k}: weight[${wk}] prod=${pr.initialWeights[wk]} ref=${rr.initialWeights[wk]}`);
          weightBad = true;
          break;
        }
      }
      if (weightBad) break;

      // Check turnover, traded equity, cost drag, net return
      if (!approxEq(pr.turnoverFrac, rr.turnoverFrac, 1e-6)) {
        discrepancies.push(`Seed ${seed} step ${k}: turnover mismatch prod=${pr.turnoverFrac} ref=${rr.turnoverFrac}`);
        break;
      }
      if (!approxEq(pr.tradedEquityFrac, rr.tradedEquityFrac, 1e-6)) {
        discrepancies.push(`Seed ${seed} step ${k}: tradedEquityFrac mismatch prod=${pr.tradedEquityFrac} ref=${rr.tradedEquityFrac}`);
        break;
      }
      if (!approxEq(pr.costDragFrac, rr.costDragFrac, 1e-6)) {
        discrepancies.push(`Seed ${seed} step ${k}: costDragFrac mismatch prod=${pr.costDragFrac} ref=${rr.costDragFrac}`);
        break;
      }
      if (!approxEq(pr.netReturnFrac, rr.netReturnFrac, 1e-6)) {
        discrepancies.push(`Seed ${seed} step ${k}: netReturnFrac mismatch prod=${pr.netReturnFrac} ref=${rr.netReturnFrac}`);
        break;
      }
      // Invariant: 0 <= turnoverFrac <= 1 + eps
      if (pr.turnoverFrac < -1e-9 || pr.turnoverFrac > 1 + 1e-6) {
        discrepancies.push(`Seed ${seed} step ${k}: turnover out of [0,1]: ${pr.turnoverFrac}`);
        break;
      }
      // Invariant: exact cost formula
      const expectedCost = pr.tradedEquityFrac * (opts.costBps / 10000);
      if (Math.abs(pr.costDragFrac - expectedCost) > 1e-9) {
        discrepancies.push(`Seed ${seed} step ${k}: cost formula violation`);
        break;
      }
    }

    // Compare Full, In-Sample, Out-of-Sample summary metrics
    for (const bucket of ['full', 'inSample', 'outOfSample']) {
      const pm = prod[bucket];
      const rm = ref[bucket];
      for (const field of [
        'periods',
        'tradingDays',
        'totalReturnPct',
        'cagrPct',
        'annVolPct',
        'sharpe',
        'sortino',
        'maxDrawdownPct',
        'calmar',
        'benchTotalReturnPct',
        'excessTotalReturnPct',
        'hitRatePct',
        'avgTurnoverPct',
        'totalCostDragPct',
        'incompletePeriods'
      ]) {
        if (!approxEq(pm[field], rm[field], 0.02)) {
          discrepancies.push(`Seed ${seed} ${bucket}.${field}: prod=${pm[field]} ref=${rm[field]}`);
          break;
        }
      }
    }

    // Compare daily equity curve length & terminal value
    if (prod.dailyEquityCurve.length !== ref.dailyEquityCurve.length) {
      discrepancies.push(
        `Seed ${seed}: dailyCurve len prod=${prod.dailyEquityCurve.length} ref=${ref.dailyEquityCurve.length}`
      );
    } else if (prod.dailyEquityCurve.length > 0) {
      const pLast = prod.dailyEquityCurve[prod.dailyEquityCurve.length - 1];
      const rLast = ref.dailyEquityCurve[ref.dailyEquityCurve.length - 1];
      if (pLast.date !== rLast.date || !approxEq(pLast.strategy, rLast.strategy, 0.01)) {
        discrepancies.push(`Seed ${seed}: final daily equity prod=${pLast.strategy} ref=${rLast.strategy}`);
      }
    }
  }

  assert.equal(
    discrepancies.length,
    0,
    `Found ${discrepancies.length} discrepancies across ${TOTAL_SCENARIOS} scenarios:\n${discrepancies.slice(0, 10).join('\n')}`
  );
  assert.ok(validCount >= 950, `Expected >= 950 valid scenarios out of ${TOTAL_SCENARIOS}, got ${validCount} (invalid=${invalidCount})`);
  assert.ok(totalRebalancesChecked >= 3000, `Expected >= 3,000 rebalances verified, got ${totalRebalancesChecked}`);
  assert.ok(incompleteRebalancesChecked >= 50, `Expected >= 50 incomplete/halt/delist rebalances tested, got ${incompleteRebalancesChecked}`);
  assert.ok(partialPeriodsChecked >= 500, `Expected >= 500 partial trailing periods tested, got ${partialPeriodsChecked}`);
  assert.ok(cashLiquidationsChecked >= 20, `Expected >= 20 full cash liquidation periods tested, got ${cashLiquidationsChecked}`);

  console.log(
    `[Priority 1 Validation] 1,000 scenarios compared (valid=${validCount}, invalid=${invalidCount}, rebalances=${totalRebalancesChecked}, incomplete=${incompleteRebalancesChecked}, partialPeriods=${partialPeriodsChecked}, cashLiquidations=${cashLiquidationsChecked}, discrepancies=0)`
  );
});

test('PRIORITY 1 INVARIANT: Randomized causal prefix invariance across 100 random truncations', () => {
  const VidenQuant = loadQuant();
  for (let i = 1; i <= 100; i += 1) {
    const { rows, bench, opts } = generateRandomScenario(999900 + i * 3571);
    const full = VidenQuant.runHistoricalBacktest(rows, bench, opts);
    if (!full.valid || full.rebalances.length < 3) continue;

    // Truncate everything after rebalance 1's endDate
    const cutDate = full.rebalances[1].endDate;
    const truncRows = rows.map((r) => ({
      ...r,
      ohlcv: r.ohlcv.filter((b) => b[0] <= cutDate),
      adjSeries: Array.isArray(r.adjSeries) ? r.adjSeries.filter((b) => b[0] <= cutDate) : []
    }));
    const truncBench = bench
      ? {
          ...bench,
          ohlcv: bench.ohlcv.filter((b) => b[0] <= cutDate),
          adjSeries: Array.isArray(bench.adjSeries) ? bench.adjSeries.filter((b) => b[0] <= cutDate) : []
        }
      : null;

    const trunc = VidenQuant.runHistoricalBacktest(truncRows, truncBench, opts);
    assert.equal(trunc.valid, true, `Seed ${i}: truncated run should remain valid`);
    for (let k = 0; k < 2; k += 1) {
      assert.deepEqual(trunc.rebalances[k].holdings, full.rebalances[k].holdings, `Seed ${i} step ${k} holdings must be invariant`);
      assert.deepEqual(
        trunc.rebalances[k].initialWeights,
        full.rebalances[k].initialWeights,
        `Seed ${i} step ${k} initialWeights must be invariant`
      );
      assert.ok(
        approxEq(trunc.rebalances[k].netReturnFrac, full.rebalances[k].netReturnFrac, 1e-9),
        `Seed ${i} step ${k} netReturnFrac must be invariant`
      );
    }
  }
});
