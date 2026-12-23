import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../public/capital/math.js');
const T = require('../public/capital/thesis.js');

test('drawdown, recovery upside, and ATH validation rules', () => {
  assert.equal(M.signedDrawdownPct(10, 20), -50);
  assert.equal(M.recoveryUpsidePct(10, 20), 100);
  assert.equal(M.signedDrawdownPct(10, 0), null);
  assert.equal(M.recoveryUpsidePct(0, 20), null);

  // Valid ATH
  assert.equal(M.validateAth(200, 150, 180).validAth, 200);
  // Price exceeding ATH invalidates imported ATH (never fabricates from 2Y high)
  const inv = M.validateAth(200, 205, 205);
  assert.equal(inv.validAth, null);
  assert.equal(inv.invalidated, true);
});

test('P/E discount and safe ratio suppress negative and near-zero denominators', () => {
  assert.equal(M.peDiscountPct(15, 20), 25);
  assert.equal(M.peDiscountPct(25, 20), -25);
  assert.equal(M.peDiscountPct(-12, 20), null);
  assert.equal(M.peDiscountPct(15, -20), null);
  assert.equal(M.peDiscountPct(15, 0), null);
  assert.equal(M.safeRatio(100, 0), null);
  assert.equal(M.safeRatio(100, 1e-9), null);
  assert.equal(M.safeRatio(-50, 10), null);
  assert.equal(M.safeRatio(-50, 10, { allowNegative: true }), -5);
});

test('technical indicators: SMA, Wilder RSI-14, MACD, Bollinger, relative volume, max drawdown', () => {
  // Strictly ascending 40-day closes -> RSI = 100, SMA20 exact, MACD positive, %B > 50
  const up = Array.from({ length: 45 }, (_, i) => 100 + i * 2);
  assert.equal(M.sma(up, 20), 169);
  assert.equal(M.wilderRsi(up, 14), 100);
  const macdUp = M.macd(up);
  assert.ok(macdUp && macdUp.macdLine > 0);
  const bb = M.bollingerBands(up, 20, 2);
  assert.ok(bb && bb.upper > bb.middle && bb.middle > bb.lower);
  assert.equal(M.maxDrawdownPct(up), 0);

  // Known peak-to-trough drawdown: 100 -> 120 -> 60 -> 90 => -50%
  assert.equal(M.maxDrawdownPct([100, 120, 60, 90]), -50);

  // Relative volume
  const vols = Array.from({ length: 20 }, () => 1000).concat([2500]);
  assert.equal(M.relativeVolume(vols, 20), 2.5);
});

test('workbook entry-zone rules: 103% eligibility, 3% dedup, ±2% band capped at price, reject inverted', () => {
  const res = M.computeReferenceZones({
    price: 100,
    date: '2026-12-21',
    asOf: '2026-12-21',
    ma200: 102,      // eligible (<= 103), band [99.96, min(100, 104.04)=100]
    low52: 80,       // eligible, > 3% below 102, band [78.40, 81.60]
    pe: 20,
    pe5: 20.1,       // anchor = 100.5 -> within 3% of 102 (102/100.5 = 1.0149 <= 1.03) -> deduplicated!
    research: { date: '2026-12-21', base: 100 }
  });
  assert.equal(res.zones.length, 2);
  assert.equal(res.initial.label, '200D SMA');
  assert.equal(res.initial.low, 99.96);
  assert.equal(res.initial.high, 100);
  assert.equal(res.initial.cappedAtPrice, true);
  assert.equal(res.aggressive.label, '52w low');
  assert.equal(res.aggressive.low, 78.4);
  assert.equal(res.aggressive.high, 81.6);

  // Inverted band rejected: anchor = 102.5 -> rawLow = 100.45 > price (100)
  const inv = M.computeReferenceZones({
    price: 100,
    date: '2026-12-21',
    ma200: 102.5
  });
  assert.equal(inv.zones.length, 0);
  assert.ok(inv.rejected.some((r) => /inverted/i.test(r.reason)));
});

test('zone crossing alerts use fixed prior bands and never fabricate from recapped bands', () => {
  const crossed = M.detectZoneCrossings({
    price: 99,
    previousClose: 105,
    research: { initial: '$96.00 - $100.00 (200D MA)' }
  });
  assert.equal(crossed.length, 1);
  assert.equal(crossed[0].type, 'entered');

  // Already inside band yesterday -> not a new crossing
  const alreadyIn = M.detectZoneCrossings({
    price: 98,
    previousClose: 99,
    research: { initial: '$96.00 - $100.00 (200D MA)' }
  });
  assert.equal(alreadyIn.length, 0);
});

test('Viden 100-point score withholds when coverage < 50% and computes full breakdown when sufficient', () => {
  const sparse = M.computeVidenScore({ symbol: 'SYN_SPARSE', rsi: 40 });
  assert.equal(sparse.withheld, true);
  assert.equal(sparse.score, null);
  assert.ok(sparse.coveragePct < 50);

  const rich = M.computeVidenScore({
    symbol: 'SYN_RICH',
    theme: 'Grid Equipment',
    forward: 16,
    peg: 1.1,
    fcf: 5.5,
    roic: 18,
    margin: 21,
    debt: 1.2,
    growth: 18,
    epsGrowth: 24,
    rsi: 38,
    gap: -4,
    discount: 28,
    off: -26,
    rating: 8.5
  });
  assert.equal(rich.withheld, false);
  assert.ok(rich.score >= 75 && rich.score <= 100);
  assert.equal(rich.coveragePct, 100);
  assert.equal(rich.breakdown.length, 6);
});

test('Growth at a Discount screen never allows unknown inputs to pass silently', () => {
  const passing = M.evaluateGrowthAtDiscount({
    currency: 'USD',
    marketCapUsd: 25e9,
    off: -32,
    discount: 25,
    forward: 19,
    epsGrowth: 22,
    fcf: 4.2,
    debt: 1.8,
    rsi: 39
  });
  assert.equal(passing.passed, true);
  assert.equal(passing.unknownCount, 0);

  // Missing marketCapUsd -> unknown -> MUST fail!
  const missingCap = M.evaluateGrowthAtDiscount({
    currency: 'USD',
    off: -32,
    discount: 25,
    forward: 19,
    epsGrowth: 22,
    fcf: 4.2,
    debt: 1.8,
    rsi: 39
  });
  assert.equal(missingCap.passed, false);
  assert.equal(missingCap.unknownCount, 1);

  // Negative EBITDA with low ratio -> MUST fail!
  const negEbitda = M.evaluateGrowthAtDiscount({
    currency: 'USD',
    marketCapUsd: 25e9,
    off: -32,
    discount: 25,
    forward: 19,
    epsGrowth: 22,
    fcf: 4.2,
    debt: 1.0,
    ebitda: -50e6,
    rsi: 39
  });
  assert.equal(negEbitda.passed, false);
});

test('Scenario projection, DCF, Reverse DCF enforce g < r, EV vs Equity, and handle negative cash flow', () => {
  const scen = M.runScenarioProjection({
    currentPrice: 100,
    baseRevenueB: 10,
    revenueCagrPct: 12,
    exitNetMarginPct: 20,
    dilutedSharesM: 500,
    annualBuybackPct: 2,
    exitPe: 22,
    horizonYears: 4,
    investment: 10000,
    annualDividendYieldPct: 1,
    currency: 'EUR',
    fxToUsd: 1.1
  });
  assert.equal(scen.valid, true);
  assert.ok(scen.targetPrice > 100);
  assert.ok(Math.abs(scen.usdTargetPrice - scen.targetPrice * 1.1) <= 0.02);

  // DCF rejects g >= r
  const badDcf = M.runDcf({
    baseFcfM: 1000,
    fcfGrowthPct: 10,
    discountRatePct: 8,
    terminalGrowthPct: 8.5,
    years: 5,
    cashM: 500,
    debtM: 1000,
    dilutedSharesM: 100
  });
  assert.equal(badDcf.valid, false);
  assert.match(badDcf.error, /strictly below/i);

  // DCF rejects negative base FCF
  const negDcf = M.runDcf({
    baseFcfM: -200,
    fcfGrowthPct: 10,
    discountRatePct: 10,
    terminalGrowthPct: 3,
    years: 5,
    dilutedSharesM: 100
  });
  assert.equal(negDcf.valid, false);

  // Valid DCF + Reverse DCF round-trip consistency!
  const dcf = M.runDcf({
    baseFcfM: 1000,
    fcfGrowthPct: 12,
    discountRatePct: 10,
    terminalGrowthPct: 3,
    years: 5,
    cashM: 2000,
    debtM: 5000,
    dilutedSharesM: 200
  });
  assert.equal(dcf.valid, true);
  assert.equal(dcf.netDebtM, 3000);
  assert.ok(Math.abs(dcf.equityValueM - (dcf.enterpriseValueM - 3000)) < 0.2);

  const rev = M.runReverseDcf({
    currentPrice: dcf.intrinsicPerShare,
    dilutedSharesM: 200,
    baseFcfM: 1000,
    discountRatePct: 10,
    terminalGrowthPct: 3,
    years: 5,
    cashM: 2000,
    debtM: 5000
  });
  assert.equal(rev.valid, true);
  assert.ok(Math.abs(rev.impliedFcfCagrPct - 12) < 0.15, `Expected ~12%, got ${rev.impliedFcfCagrPct}`);
});

test('Electricity thesis separates units, evaluates doubling stress test, and parses local EIA CSV import', () => {
  const dbl = T.projectTrajectory(T.DEFAULT_EIA_DATA.annualSeries, 'double-2030');
  assert.equal(dbl.baseYear, 2024);
  assert.ok(dbl.multipleVsBase >= 1.98 && dbl.multipleVsBase <= 2.02);
  assert.ok(dbl.neededRemainingCagrPct > 13, 'Remaining CAGR to double by 2030 should exceed 13%');
  assert.ok(dbl.trackingGapTWh < 0, '2025 estimate trails a linear doubling path');

  const csv = 'year,status,generationTWh,installedSummerCapacityGW,nonCoincidentPeakGW,utilityBatteryStorageGW,utilityBatteryStorageGWh,plannedAdditionsGW\n2026,reported,4580,1340,830,58,155,75';
  const imported = T.parseEiaImport(csv, 'eia-2026.csv');
  const yr2026 = imported.annualSeries.find((r) => r.year === 2026);
  assert.ok(yr2026);
  assert.equal(yr2026.generationTWh, 4580);
  assert.equal(yr2026.utilityBatteryStorageGW, 58);
  assert.equal(yr2026.utilityBatteryStorageGWh, 155);
});

test('Price/FCF, distinct-snapshot change alerts, and 6-case scenario weight helper', () => {
  assert.equal(M.computePriceToFcf({ fcf: 5 }), 20);
  assert.equal(M.computePriceToFcf({ marketCap: 20e9, fcfDollar: 1e9 }), 20);
  assert.equal(M.computePriceToFcf({ fcf: -3 }), null);

  const changes = M.detectResearchChanges({
    date: '2026-12-21',
    asOf: '2026-12-21',
    previousRating: 7.5,
    previousRatingDate: '2026-12-14',
    previousForward: 20,
    previousForwardDate: '2026-12-14',
    forward: 24,
    previousVidenScore: 68,
    previousScoreDate: '2026-12-18',
    videnScore: 76,
    research: { date: '2026-12-21', rating: 8.5 }
  });
  assert.equal(changes.length, 3);

  // Same date must NOT trigger false change alerts
  const sameDate = M.detectResearchChanges({
    date: '2026-12-21',
    asOf: '2026-12-21',
    previousRating: 7.5,
    previousRatingDate: '2026-12-21',
    previousForward: 20,
    previousForwardDate: '2026-12-21',
    forward: 24,
    research: { date: '2026-12-21', rating: 8.5 }
  });
  assert.equal(sameDate.length, 0);

  const w6 = M.suggestScenarioWeights([['Severe Bear'], ['Bear'], ['Cons Base'], ['Base'], ['Bull'], ['Hyper Bull']]);
  assert.equal(w6.length, 6);
  assert.equal(w6.reduce((a, b) => a + b, 0), 100);
});

test('Quarterly rolling 10-Q TTM P/E bands compute median and ±1σ without look-ahead bias', () => {
  const ohlcv = [
    ['2025-02-20', 90, 92, 88, 90, 1000],
    ['2025-05-06', 100, 102, 98, 100, 1000],
    ['2025-08-05', 110, 112, 108, 110, 1000],
    ['2025-11-04', 120, 122, 118, 120, 1000],
    ['2026-02-19', 105, 107, 103, 105, 1000]
  ];
  const quarterly = [
    { periodEnd: '2024-12-31', filed: '2025-02-20', form: '10-K', ttmEps: 4.5 },  // P/E 20.0
    { periodEnd: '2025-03-31', filed: '2025-05-06', form: '10-Q', ttmEps: 5.0 },  // P/E 20.0
    { periodEnd: '2025-06-30', filed: '2025-08-05', form: '10-Q', ttmEps: 4.4 },  // P/E 25.0
    { periodEnd: '2025-09-30', filed: '2025-11-04', form: '10-Q', ttmEps: 4.0 },  // P/E 30.0
    { periodEnd: '2025-12-31', filed: '2026-02-19', form: '10-K', ttmEps: -1.0 }  // Loss excluded!
  ];
  const stats = M.computeHistoricalPeStats([], ohlcv, quarterly);
  assert.equal(stats.frequency, 'quarterly-rolling-ttm');
  assert.equal(stats.sampleCount, 4);
  assert.equal(stats.lossPeriods, 1);
  assert.equal(stats.medianPe, 22.5);
  assert.equal(stats.averagePe, 23.75);
  assert.ok(stats.plus1SigmaPe > stats.medianPe && stats.minus1SigmaPe < stats.medianPe);
});

test('Peak-Cycle normalized-margin P/E check flags peak-caution and trough-opportunity accurately', () => {
  const peak = M.computePeakCycleCheck({
    marketCap: 20e9,
    pe: 12.5,
    sec: {
      available: true,
      ttm: { revenue: 10e9, netIncome: 1.6e9, netMarginPct: 16.0 },
      forensics: { avgNetMargin5yPct: 10.0 }
    }
  });
  assert.equal(peak.available, true);
  assert.equal(peak.status, 'peak-caution');
  assert.equal(peak.normalizedPe, 20);

  const trough = M.computePeakCycleCheck({
    marketCap: 20e9,
    pe: 40.0,
    sec: {
      available: true,
      ttm: { revenue: 10e9, netIncome: 0.5e9, netMarginPct: 5.0 },
      forensics: { avgNetMargin5yPct: 12.0 }
    }
  });
  assert.equal(trough.available, true);
  assert.equal(trough.status, 'trough-opportunity');
  assert.ok(trough.normalizedPe < 20);
});

test('SEC Forensics quality check computes True FCF ex-SBC yield and flags SBC/dilution/cash conversion', () => {
  const fq = M.computeForensicsQuality({
    marketCap: 20e9,
    sec: {
      available: true,
      ttm: { revenue: 6e9, grossMarginPct: 44, operatingMarginPct: 20, netMarginPct: 16, sbc: 0.35e9 },
      balanceSheet: { cashAndEquivalents: 1e9, totalDebt: 2.5e9, interestCoverage: 2.4 },
      forensics: {
        fcfConversionPct: 62,
        sbcPctRevenue: 5.8,
        sbcPctFcf: 43.8,
        trueFcfExSbc: 0.45e9,
        shareCountCagrPct: 3.1,
        shareCountSpanYears: 4
      }
    }
  });
  assert.equal(fq.available, true);
  assert.equal(fq.trueFcfYieldPct, 2.25);
  assert.equal(fq.netDebt, 1.5e9);
  assert.ok(fq.flags.some((f) => /Low Cash Conversion/i.test(f.label)));
  assert.ok(fq.flags.some((f) => /Heavy SBC Drag/i.test(f.label)));
  assert.ok(fq.flags.some((f) => /Share Dilution/i.test(f.label)));
  assert.ok(fq.flags.some((f) => /Tight Interest Coverage/i.test(f.label)));
});

test('Relative strength, beta, volatility, and pairwise correlation align strictly on overlapping dates', () => {
  // Build 80 trading days where stock = 2x benchmark daily move (beta ~ 2.0, r ~ 1.0)
  // and inject an unmatched holiday date in stock to prove strict date alignment
  const bench = [];
  const stock = [];
  const inverse = [];
  let bp = 100;
  let sp = 100;
  let ip = 100;
  const start = new Date('2026-01-02T12:00:00Z');
  let cur = new Date(start.getTime());
  let idx = 0;
  while (bench.length < 80) {
    const dow = cur.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      const dt = cur.toISOString().slice(0, 10);
      const r = ((idx % 5) - 2) * 0.008 + 0.001;
      bp = bp * (1 + r);
      sp = sp * (1 + 2 * r);
      ip = ip * (1 - r);
      bench.push([dt, bp, bp, bp, Number(bp.toFixed(4)), 1000]);
      stock.push([dt, sp, sp, sp, Number(sp.toFixed(4)), 1000]);
      inverse.push([dt, ip, ip, ip, Number(ip.toFixed(4)), 1000]);
      idx += 1;
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  // Inject unmatched foreign-holiday bar into stock only
  stock.push(['2025-12-26', 99, 99, 99, 99, 100]);

  const rs = M.computeRelativeStrengthAndRisk(stock, bench, 'SPY');
  assert.equal(rs.available, true);
  assert.equal(rs.overlapDays, 80);
  assert.ok(Math.abs(rs.beta - 2.0) < 0.05, `Expected beta ~2.0, got ${rs.beta}`);
  assert.ok(rs.correlation >= 0.99);
  assert.ok(rs.volatilityPct > 0);
  assert.ok(rs.horizons.m3 && typeof rs.horizons.m3.alphaPct === 'number');

  const corr = M.computeCorrelationMatrix([
    { symbol: 'SYN_A', ohlcv: stock },
    { symbol: 'SYN_B', ohlcv: bench },
    { symbol: 'SYN_INV', ohlcv: inverse },
    { symbol: 'SYN_SHORT', ohlcv: stock.slice(-10) }
  ], 30);
  assert.equal(corr.matrix[0][0], 1);
  assert.ok(corr.matrix[0][1] >= 0.99);
  assert.ok(corr.matrix[0][2] <= -0.99);
  assert.equal(corr.matrix[0][3], null); // <30 overlapping sessions -> null!
  assert.equal(corr.highPairs.length, 1);
  assert.equal(corr.highPairs[0].a, 'SYN_A');
  assert.equal(corr.highPairs[0].b, 'SYN_B');
  assert.equal(M.pickSectorBenchmark('Nuclear & Independent Power'), 'XLU');
  assert.equal(M.pickSectorBenchmark('AI Semiconductors'), 'SMH');
  assert.equal(M.pickSectorBenchmark('Grid Equipment & Transformers'), 'XLI');
});

