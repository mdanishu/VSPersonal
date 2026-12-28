import test from 'node:test';
import assert from 'node:assert/strict';
import peers from '../public/capital/peers.js';
import storage from '../public/capital/storage.js';
import math from '../public/capital/math.js';

const row = (symbol, dayMove, previousDate = '2026-12-22') => ({
  symbol,
  dayMove,
  previousDate,
  date: '2026-12-23'
});
const data = [row('A', -1), row('B', 0), row('C', 40), row('D', null), row('E', 2, '2026-12-21')];
const run = (rows, exclude = false, key) => peers.summarize(rows, 'sector', 'dayMove', exclude, key).results[0];

test('align both closes, retain zeros, separate mean and median', () => {
  const g = run(data);
  assert.deepEqual([g.name, g.n, g.positive, g.median, g.mean], ['Unclassified', 3, 1, 0, 13]);
  assert.equal(run(data, false, '2026-12-23 / 2026-12-21').mean, 2);
});

test('exclusion is per group, deterministic and non-mutating', () => {
  const g = run(data, true);
  assert.equal(g.removed.symbol, 'C');
  assert.equal(g.median, -0.5);
  assert.equal(run(data).n, 3);
  assert.equal(run([row('Z', 2), row('A', -2)], true).removed.symbol, 'A');
  assert.equal(run([row('A', 2)], true).mean, null);
});

test('reject bad periods and nonfinite values', () => {
  assert.equal(
    run([row('A', Infinity), row('B', 5, '2026-02-30'), row('C', 3, '2026-12-24'), row('D', 1, '2026-12-23')]).n,
    0
  );
});

test('Viden demo uses existing P/E math and reports missing coverage', () => {
  const rows = storage.buildSyntheticDemoPayload().records.map((r) => ({
    ...r,
    discount: math.peDiscountPct(r.pe, r.pe5)
  }));
  const g = peers.summarize(rows, 'all', 'discount', false).results[0];
  assert.deepEqual([g.n, g.members.length, g.positive], [4, 6, 3]);
  assert.equal(peers.summarize(rows, 'currency', 'discount', true).results.length, 2);
});

// Helper to synthesize exact weekday bars for deterministic 5D / 20D benchmark breadth tests
function makeBars(count, startClose, stepRatio, omitIndices = []) {
  const omit = new Set(omitIndices);
  const out = [];
  const d = new Date('2026-10-01T12:00:00Z');
  let i = 0;
  let px = startClose;
  while (i < count) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      const iso = d.toISOString().slice(0, 10);
      if (!omit.has(i)) {
        out.push([iso, px, px * 1.01, px * 0.99, Number(px.toFixed(4)), 1000000]);
      }
      px = px * stepRatio;
      i += 1;
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

test('5- and 20-session benchmark breadth enforces common endpoints, never forward-fills missing dates', () => {
  const benchBars = makeBars(25, 100, 1.002); // ~+1.0% over 5d, ~+4.08% over 20d
  const bench = { symbol: 'SPY', currency: 'USD', priceBasis: 'split-adjusted-close', ohlcv: benchBars };

  const winner = { symbol: 'WIN', sector: 'Grid', currency: 'USD', priceBasis: 'split-adjusted-close', ohlcv: makeBars(25, 100, 1.006) };
  const loser = { symbol: 'LOSE', sector: 'Grid', currency: 'USD', priceBasis: 'split-adjusted-close', ohlcv: makeBars(25, 100, 0.998) };
  // Missing exact start date for 5-session window (index 19 when end is index 24)
  const missingStart5 = { symbol: 'GAP5', sector: 'Grid', currency: 'USD', priceBasis: 'split-adjusted-close', ohlcv: makeBars(25, 100, 1.005, [19]) };
  // Missing exact end date (index 24)
  const missingEnd = { symbol: 'NOEND', sector: 'Grid', currency: 'USD', priceBasis: 'split-adjusted-close', ohlcv: makeBars(25, 100, 1.005, [24]) };

  const res5 = peers.summarizeBenchmarkBreadth([winner, loser, missingStart5, missingEnd], bench, {
    by: 'sector',
    windowSessions: 5
  });
  assert.equal(res5.available, true);
  assert.equal(res5.windowSessions, 5);
  assert.equal(res5.startDate, benchBars[19][0]);
  assert.equal(res5.endDate, benchBars[24][0]);
  assert.equal(res5.totalIncluded, 2);
  assert.equal(res5.totalBeating, 1);
  assert.equal(res5.overallBeatingPct, 50);

  const grp = res5.results[0];
  assert.equal(grp.excluded.length, 2);
  assert.match(grp.excluded.find((x) => x.row.symbol === 'GAP5').reason, /Missing start close/);
  assert.match(grp.excluded.find((x) => x.row.symbol === 'NOEND').reason, /Missing end close/);

  // 20-session window includes GAP5 (since index 4 and index 24 ARE present!) but still excludes NOEND
  const res20 = peers.summarizeBenchmarkBreadth([winner, loser, missingStart5, missingEnd], bench, {
    by: 'sector',
    windowSessions: 20
  });
  assert.equal(res20.startDate, benchBars[4][0]);
  assert.equal(res20.endDate, benchBars[24][0]);
  assert.equal(res20.totalIncluded, 3);
  assert.equal(res20.totalBeating, 2);
});

test('benchmark breadth refuses to substitute raw for adjusted prices and flags currency mismatches', () => {
  const benchBars = makeBars(25, 100, 1.001);
  const benchAdj = benchBars.map((b) => [b[0], b[4]]);
  const bench = {
    symbol: 'SPY',
    currency: 'USD',
    priceBasis: 'split-adjusted-close',
    adjustedBasis: 'total-return-adjusted',
    ohlcv: benchBars,
    adjSeries: benchAdj
  };

  const rawStock = { symbol: 'RAW1', currency: 'USD', priceBasis: 'raw', ohlcv: makeBars(25, 50, 1.01) };
  const splitOnly = { symbol: 'SPL1', currency: 'USD', priceBasis: 'split-adjusted-close', ohlcv: makeBars(25, 50, 1.005) };
  const eurAdj = {
    symbol: 'EUR1.DE',
    currency: 'EUR',
    priceBasis: 'split-adjusted-close',
    adjustedBasis: 'total-return-adjusted',
    ohlcv: makeBars(25, 40, 1.004),
    adjSeries: makeBars(25, 40, 1.004).map((b) => [b[0], b[4]])
  };

  const resStrict = peers.summarizeBenchmarkBreadth([rawStock, splitOnly, eurAdj], bench, {
    by: 'all',
    windowSessions: 5,
    basisMode: 'total-return'
  });
  assert.equal(resStrict.available, true);
  assert.equal(resStrict.comparisonBasis, 'total-return-adjusted');
  assert.equal(resStrict.totalIncluded, 1);
  assert.equal(resStrict.currencyMismatchCount, 1);
  assert.match(resStrict.limitationsNote, /Currency limitation/i);
  const g = resStrict.results[0];
  assert.match(g.excluded.find((x) => x.row.symbol === 'RAW1').reason, /Unadjusted raw/i);
  assert.match(g.excluded.find((x) => x.row.symbol === 'SPL1').reason, /Missing total-return adjusted/i);
});

test('benchmark breadth works on synthetic demo payload and supports outlier exclusion and date switching', () => {
  const demo = storage.buildSyntheticDemoPayload();
  const spyBars = storage.buildSyntheticBenchmarkOhlcv('SPY');
  const bench = {
    symbol: 'SPY',
    currency: 'USD',
    priceBasis: 'adjusted-synthetic',
    adjustedBasis: 'adjusted-synthetic',
    ohlcv: spyBars,
    adjSeries: spyBars.map((b) => [b[0], b[4]])
  };

  const res20 = peers.summarizeBenchmarkBreadth(demo.records, bench, {
    by: 'all',
    windowSessions: 20,
    exclude: false
  });
  assert.equal(res20.available, true);
  assert.equal(res20.totalIncluded, 6);
  assert.equal(res20.currencyMismatchCount, 1); // EUGRID.DE is EUR vs USD SPY
  assert.ok(res20.endDateChoices.length >= 2);

  // Switch to earlier end date
  const earlierDate = res20.endDateChoices[1];
  const resEarlier = peers.summarizeBenchmarkBreadth(demo.records, bench, {
    by: 'all',
    windowSessions: 20,
    selectedEndDate: earlierDate
  });
  assert.equal(resEarlier.endDate, earlierDate);
  assert.notEqual(resEarlier.startDate, res20.startDate);

  // Outlier exclusion drops exactly 1 holding per group deterministically
  const resEx = peers.summarizeBenchmarkBreadth(demo.records, bench, {
    by: 'all',
    windowSessions: 20,
    exclude: true
  });
  assert.equal(resEx.totalIncluded, 5);
  assert.ok(resEx.results[0].removed && resEx.results[0].removed.symbol);

  // Empty rows handled gracefully
  const resEmpty = peers.summarizeBenchmarkBreadth([], bench, { by: 'all', windowSessions: 5 });
  assert.equal(resEmpty.available, true);
  assert.equal(resEmpty.totalIncluded, 0);
});
