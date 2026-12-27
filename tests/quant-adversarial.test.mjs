import test from 'node:test';
import assert from 'node:assert/strict';
import quant from '../public/capital/quant.js';
import storage from '../public/capital/storage.js';

function makeCalendar(count, startIso = '2025-01-02') {
  const out = [];
  const d = new Date(`${startIso}T12:00:00Z`);
  while (out.length < count) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function makeStock(symbol, dates, priceFn, extra = {}) {
  const ohlcv = [];
  for (let i = 0; i < dates.length; i += 1) {
    const px = priceFn(i, dates[i]);
    if (px === null || px === undefined) continue;
    ohlcv.push([dates[i], px, px * 1.01, px * 0.99, Number(px.toFixed(6)), 1000000]);
  }
  return {
    symbol,
    currency: 'USD',
    priceBasis: extra.priceBasis || 'adjusted-synthetic',
    adjustedBasis: extra.adjustedBasis !== undefined ? extra.adjustedBasis : 'adjusted-synthetic',
    ohlcv,
    adjSeries: extra.adjSeries !== undefined ? extra.adjSeries : ohlcv.map((b) => [b[0], b[4]]),
    ...extra
  };
}

test('ADVERSARIAL 1: Future data deletion cannot change past selections, weights, turnover, or returns', () => {
  const demo = storage.buildSyntheticDemoPayload();
  const spy = {
    symbol: 'SPY',
    currency: 'USD',
    priceBasis: 'adjusted-synthetic',
    adjustedBasis: 'adjusted-synthetic',
    ohlcv: storage.buildSyntheticBenchmarkOhlcv('SPY'),
    adjSeries: storage.buildSyntheticBenchmarkOhlcv('SPY').map((b) => [b[0], b[4]])
  };

  const fullBt = quant.runHistoricalBacktest(demo.records, spy, {
    strategy: 'momentum_60_5',
    topK: 3,
    rebalanceDays: 21,
    costBps: 10
  });
  assert.equal(fullBt.valid, true);
  assert.ok(fullBt.rebalances.length >= 10);

  // Pick a historical cutoff right after rebalance #5 completes
  const cutoffDate = fullBt.rebalances[4].endDate;
  const truncatedRecords = demo.records.map((r) => ({
    ...r,
    ohlcv: r.ohlcv.filter((b) => b[0] <= cutoffDate),
    adjSeries: r.adjSeries.filter((b) => b[0] <= cutoffDate)
  }));
  const truncatedSpy = {
    ...spy,
    ohlcv: spy.ohlcv.filter((b) => b[0] <= cutoffDate),
    adjSeries: spy.adjSeries.filter((b) => b[0] <= cutoffDate)
  };

  const truncBt = quant.runHistoricalBacktest(truncatedRecords, truncatedSpy, {
    strategy: 'momentum_60_5',
    topK: 3,
    rebalanceDays: 21,
    costBps: 10
  });
  assert.equal(truncBt.valid, true);
  assert.equal(truncBt.rebalances.length, 5);

  for (let i = 0; i < 5; i += 1) {
    const a = fullBt.rebalances[i];
    const b = truncBt.rebalances[i];
    assert.equal(b.signalDate, a.signalDate);
    assert.equal(b.execDate, a.execDate);
    assert.equal(b.endDate, a.endDate);
    assert.deepEqual(b.selectedBySignal, a.selectedBySignal);
    assert.deepEqual(b.holdings, a.holdings);
    assert.deepEqual(b.initialWeights, a.initialWeights);
    assert.ok(Math.abs(b.turnoverFrac - a.turnoverFrac) < 1e-12);
    assert.ok(Math.abs(b.costDragFrac - a.costDragFrac) < 1e-12);
    assert.ok(Math.abs(b.netReturnFrac - a.netReturnFrac) < 1e-12);
  }
});

test('ADVERSARIAL 2: Future price mutations cannot change historical signals or initial weights', () => {
  const dates = makeCalendar(160);
  const baseStocks = [
    makeStock('AAA', dates, (i) => 100 * Math.pow(1.003, i)),
    makeStock('BBB', dates, (i) => 100 * Math.pow(1.001, i)),
    makeStock('CCC', dates, (i) => 100 * Math.pow(0.999, i))
  ];
  const baseBt = quant.runHistoricalBacktest(baseStocks, null, {
    strategy: 'momentum_60_5',
    topK: 2,
    rebalanceDays: 21,
    costBps: 10
  });
  assert.equal(baseBt.valid, true);

  const firstExec = baseBt.rebalances[0].execDate;
  const firstSig = baseBt.rebalances[0].signalDate;
  assert.ok(firstExec > firstSig, 'Default executionLag must execute after signalDate');

  // Wildly mutate all prices strictly AFTER firstExec
  const mutatedStocks = baseStocks.map((s) => {
    const mult = s.symbol === 'CCC' ? 10 : 0.1;
    const ohlcv = s.ohlcv.map((b) => (b[0] > firstExec ? [b[0], b[1] * mult, b[2] * mult, b[3] * mult, b[4] * mult, b[5]] : b));
    return { ...s, ohlcv, adjSeries: ohlcv.map((b) => [b[0], b[4]]) };
  });

  const mutBt = quant.runHistoricalBacktest(mutatedStocks, null, {
    strategy: 'momentum_60_5',
    topK: 2,
    rebalanceDays: 21,
    costBps: 10
  });
  assert.equal(mutBt.valid, true);
  assert.deepEqual(mutBt.rebalances[0].selectedBySignal, baseBt.rebalances[0].selectedBySignal);
  assert.deepEqual(mutBt.rebalances[0].holdings, baseBt.rebalances[0].holdings);
  assert.deepEqual(mutBt.rebalances[0].initialWeights, baseBt.rebalances[0].initialWeights);
});

test('ADVERSARIAL 3: Missing end-period prices cannot change initial weights (zero retroactive redistribution)', () => {
  const dates = makeCalendar(140);
  const stocksFull = [
    makeStock('WIN1', dates, (i) => 100 * Math.pow(1.004, i)),
    makeStock('WIN2', dates, (i) => 100 * Math.pow(1.003, i)),
    makeStock('LAG3', dates, (i) => 100 * Math.pow(0.998, i))
  ];
  const btFull = quant.runHistoricalBacktest(stocksFull, null, {
    strategy: 'momentum_60_5',
    topK: 2,
    rebalanceDays: 21,
    costBps: 10
  });
  assert.equal(btFull.valid, true);
  const r0 = btFull.rebalances[0];
  assert.deepEqual(r0.holdings, ['WIN1', 'WIN2']);
  assert.equal(r0.initialWeights.WIN1, 0.5);
  assert.equal(r0.initialWeights.WIN2, 0.5);

  // Now delete WIN1's exact endDate price (and all subsequent bars to simulate delisting/halt!)
  const missingStocks = stocksFull.map((s) => {
    if (s.symbol !== 'WIN1') return s;
    const ohlcv = s.ohlcv.filter((b) => b[0] < r0.endDate);
    return { ...s, ohlcv, adjSeries: ohlcv.map((b) => [b[0], b[4]]) };
  });

  const btFreeze = quant.runHistoricalBacktest(missingStocks, null, {
    strategy: 'momentum_60_5',
    topK: 2,
    rebalanceDays: 21,
    costBps: 10,
    missingEndPolicy: 'freeze_last_known'
  });
  assert.equal(btFreeze.valid, true);
  const m0 = btFreeze.rebalances[0];
  // CRITICAL: initialWeights MUST remain 50% WIN1 / 50% WIN2 — NEVER 100% WIN2!
  assert.deepEqual(m0.holdings, ['WIN1', 'WIN2']);
  assert.equal(m0.initialWeights.WIN1, 0.5);
  assert.equal(m0.initialWeights.WIN2, 0.5);
  assert.equal(m0.incomplete, true);
  assert.equal(m0.missingEndPositions.length, 1);
  assert.equal(m0.missingEndPositions[0].symbol, 'WIN1');
  assert.ok(btFreeze.warnings.some((w) => w.code === 'INCOMPLETE_PERIODS'));

  // Test explicit delisting writeoff policy (-100% loss on missing end price)
  const btWriteoff = quant.runHistoricalBacktest(missingStocks, null, {
    strategy: 'momentum_60_5',
    topK: 2,
    rebalanceDays: 21,
    costBps: 10,
    missingEndPolicy: 'writeoff',
    missingReturnFrac: -1.0
  });
  assert.equal(btWriteoff.valid, true);
  assert.equal(btWriteoff.rebalances[0].initialWeights.WIN1, 0.5);
  assert.ok(btWriteoff.rebalances[0].netReturnFrac < -0.4, 'Writeoff must reflect -100% loss on 50% weight');
});

test('ADVERSARIAL 4: SEC filings cannot influence decisions before their exact filed date', () => {
  const dates = makeCalendar(100, '2025-01-02');
  const sigDate0 = dates[20]; // warmupBars = 20 for pit_value_ey
  const dayAfterSig0 = dates[21];

  const stockA = makeStock('STKA', dates, () => 100, {
    sec: {
      available: true,
      quarterlyTtmHistory: [{ periodEnd: '2024-12-31', filed: dates[5], form: '10-K', ttmEps: 5.0 }] // 5% EY
    }
  });
  const stockB = makeStock('STKB', dates, () => 100, {
    sec: {
      available: true,
      quarterlyTtmHistory: [
        { periodEnd: '2024-09-30', filed: dates[5], form: '10-Q', ttmEps: 2.0 }, // 2% EY
        // Massive EPS jump for Q4 ended 2024-12-31, NOT filed until 1 day AFTER sigDate0!
        { periodEnd: '2024-12-31', filed: dayAfterSig0, form: '10-K', ttmEps: 20.0 } // 20% EY
      ]
    }
  });

  const bt = quant.runHistoricalBacktest([stockA, stockB], null, {
    strategy: 'pit_value_ey',
    topK: 1,
    rebalanceDays: 21,
    costBps: 0
  });
  assert.equal(bt.valid, true);
  // At sigDate0, STKB's 20.0 EPS was NOT filed yet -> STKA (5% EY > 2% EY) MUST be picked!
  assert.deepEqual(bt.rebalances[0].selectedBySignal, ['STKA']);
  // At rebalance #1 (21 sessions later), STKB's filing IS observable -> STKB (20% EY > 5% EY) MUST be picked!
  assert.deepEqual(bt.rebalances[1].selectedBySignal, ['STKB']);
});

test('ADVERSARIAL 5: Hand-calculated turnover (including cash) and exact transaction costs for deployment, swap, and liquidation', () => {
  const dates = makeCalendar(80, '2025-01-02');
  // Flat prices = 100 for A and B on every date so gross return = 0 and net return equals -costDragFrac EXACTLY!
  const stockA = makeStock('A', dates, () => 100);
  const stockB = makeStock('B', dates, () => 100);

  // Period 0: Initial deployment 100% Cash -> 100% A
  // Period 1: Full rotation 100% A -> 100% B (sell 100% A + buy 100% B)
  // Period 2: Complete liquidation 100% B -> 100% Cash (return null signal for both!)
  let callCount = 0;
  const phaseByDate = new Map();
  const sig0 = dates[10];
  const sig1 = dates[20];
  const sig2 = dates[30];
  phaseByDate.set(sig0, 'deploy_A');
  phaseByDate.set(sig1, 'swap_B');
  phaseByDate.set(sig2, 'liquidate');

  const bt = quant.runHistoricalBacktest([stockA, stockB], null, {
    strategy: 'momentum_60_5',
    topK: 1,
    rebalanceDays: 10,
    warmupBars: 10,
    executionLag: 1,
    costBps: 20, // 20 bps = 0.0020 per traded equity side
    customSignalFn: (r, _sig, d) => {
      callCount += 1;
      const phase = phaseByDate.get(d);
      if (phase === 'deploy_A') return r.symbol === 'A' ? 10 : 1;
      if (phase === 'swap_B') return r.symbol === 'B' ? 10 : 1;
      return null; // Complete liquidation to 100% cash!
    }
  });

  assert.equal(bt.valid, true);
  assert.ok(callCount > 0);

  // Period 0: Initial deployment (100% Cash -> 100% A)
  const p0 = bt.rebalances[0];
  assert.deepEqual(p0.holdings, ['A']);
  assert.equal(p0.cashWeight, 0);
  assert.ok(Math.abs(p0.turnoverFrac - 1.0) < 1e-12, `Expected 1.0 initial deployment turnover, got ${p0.turnoverFrac}`);
  assert.ok(Math.abs(p0.tradedEquityFrac - 1.0) < 1e-12);
  assert.ok(Math.abs(p0.costDragFrac - 0.002) < 1e-12);
  assert.ok(Math.abs(p0.netReturnFrac - -0.002) < 1e-12);

  // Period 1: Full stock-to-stock swap (100% A -> 100% B = 200% equity traded = 40 bps round-trip!)
  const p1 = bt.rebalances[1];
  assert.deepEqual(p1.holdings, ['B']);
  assert.ok(Math.abs(p1.turnoverFrac - 1.0) < 1e-12);
  assert.ok(Math.abs(p1.tradedEquityFrac - 2.0) < 1e-12);
  assert.ok(Math.abs(p1.costDragFrac - 0.004) < 1e-12);
  assert.ok(Math.abs(p1.netReturnFrac - -0.004) < 1e-12);

  // Period 2: Complete liquidation (100% B -> 100% Cash = 100% turnover, 100% equity sold = 20 bps!)
  const p2 = bt.rebalances[2];
  assert.deepEqual(p2.holdings, []);
  assert.equal(p2.cashWeight, 1);
  assert.ok(Math.abs(p2.turnoverFrac - 1.0) < 1e-12);
  assert.ok(Math.abs(p2.tradedEquityFrac - 1.0) < 1e-12);
  assert.ok(Math.abs(p2.costDragFrac - 0.002) < 1e-12);
  assert.ok(Math.abs(p2.netReturnFrac - -0.002) < 1e-12);

  // Hand-calculated ending equity after 3 periods: 100 * 0.998 * 0.996 * 0.998 = 99.2023984
  const expectedEq = 100 * (1 - 0.002) * (1 - 0.004) * (1 - 0.002);
  const actualEq = bt.equityCurve[3].strategy;
  assert.ok(Math.abs(actualEq - Number(expectedEq.toFixed(2))) <= 0.01);
});

test('ADVERSARIAL 6: Partial-period annualization uses exact trading days & drawdown captures intra-period crashes', () => {
  // 10 warmup + 1 exec lag + 21 (p0) + 21 (p1) + 5 (partial p2) = 58 dates total (47 holding trading days!)
  const dates = makeCalendar(58, '2025-01-02');
  // Constant +0.1% daily compound growth on A, except an intra-period -30% crash on day 20 that recovers by day 25!
  const stockA = makeStock('A', dates, (i) => {
    const base = 100 * Math.pow(1.001, i);
    if (i === 20) return base * 0.7; // -30% intra-period flash crash between execIdx=11 and nextExecIdx=32!
    return base;
  });
  const stockB = makeStock('B', dates, (i) => 100 * Math.pow(1.0002, i));

  const bt = quant.runHistoricalBacktest([stockA, stockB], null, {
    strategy: 'momentum_60_5',
    topK: 1,
    rebalanceDays: 21,
    warmupBars: 10,
    executionLag: 1,
    costBps: 0,
    customSignalFn: (r) => (r.symbol === 'A' ? 10 : 1)
  });

  assert.equal(bt.valid, true);
  assert.equal(bt.rebalances.length, 3);
  assert.equal(bt.rebalances[0].holdingSessions, 21);
  assert.equal(bt.rebalances[1].holdingSessions, 21);
  assert.equal(bt.rebalances[2].holdingSessions, 4); // Partial final period!
  assert.equal(bt.rebalances[2].isPartialPeriod, true);
  assert.equal(bt.full.tradingDays, 46);

  // Exact hand-calculated annualized CAGR for 46 trading days at +0.1%/day = (1.001^252 - 1)*100 = +28.64%
  const expectedCagr = (Math.pow(1.001, 252) - 1) * 100;
  assert.ok(
    Math.abs(bt.full.cagrPct - expectedCagr) < 0.2,
    `Expected exact partial-period CAGR ~${expectedCagr.toFixed(2)}%, got ${bt.full.cagrPct}%`
  );

  // Intra-period -30% crash on day 20 MUST be captured in maxDrawdownPct (endpoint return was positive!)
  assert.ok(
    bt.full.maxDrawdownPct <= -29.5,
    `Expected intra-period drawdown <= -29.5%, got ${bt.full.maxDrawdownPct}%`
  );
});

test('ADVERSARIAL 7: Unified price basis prevents silently mixing total-return benchmark with split-only stocks', () => {
  const dates = makeCalendar(120);
  const splitStock1 = makeStock('S1', dates, (i) => 100 + i * 0.5, {
    priceBasis: 'split-adjusted-close',
    adjustedBasis: null,
    adjSeries: []
  });
  const splitStock2 = makeStock('S2', dates, (i) => 100 + i * 0.2, {
    priceBasis: 'split-adjusted-close',
    adjustedBasis: null,
    adjSeries: []
  });
  // Benchmark ONLY has total-return-adjusted series (no split-adjusted-close)
  const trOnlyBench = {
    symbol: 'SPY',
    currency: 'USD',
    priceBasis: 'total-return-adjusted',
    adjustedBasis: 'total-return-adjusted',
    ohlcv: dates.map((d, i) => [d, 500 + i, 501 + i, 499 + i, 500 + i, 1e6]),
    adjSeries: dates.map((d, i) => [d, 500 + i])
  };

  const bt = quant.runHistoricalBacktest([splitStock1, splitStock2], trOnlyBench, {
    strategy: 'momentum_60_5',
    topK: 1,
    rebalanceDays: 21,
    costBps: 0
  });
  assert.equal(bt.valid, true);
  assert.equal(bt.comparisonBasis, 'split-adjusted-close');
  assert.equal(bt.full.benchTotalReturnPct, null, 'Mismatched total-return-only benchmark must NOT be mixed into split-only backtest');
  assert.ok(bt.warnings.some((w) => w.code === 'BENCHMARK_BASIS_MISMATCH'));
});
