import test from 'node:test';
import assert from 'node:assert/strict';
import quant from '../public/capital/quant.js';
import storage from '../public/capital/storage.js';
import math from '../public/capital/math.js';
import thesis from '../public/capital/thesis.js';

function buildDemoRows() {
  const demo = storage.buildSyntheticDemoPayload();
  return demo.records.map((r) => {
    const q = r.research || {};
    const row = {
      ...r,
      name: q.name || r.symbol,
      theme: q.theme || '',
      sector: q.theme || '',
      discount: math.peDiscountPct(r.pe, r.pe5),
      gap: r.price > 0 && r.ma200 > 0 ? Number(((r.price / r.ma200 - 1) * 100).toFixed(2)) : null,
      dayMove: r.price > 0 && r.previousClose > 0 ? Number(((r.price / r.previousClose - 1) * 100).toFixed(2)) : null
    };
    row.zonesInfo = math.computeReferenceZones(row);
    row.moveInfo = math.explainMoveAndValuation(row);
    row.crossings = math.detectZoneCrossings(row);
    return row;
  });
}

function buildDemoBench(symbol = 'SPY') {
  const ohlcv = storage.buildSyntheticBenchmarkOhlcv(symbol);
  return {
    symbol,
    currency: 'USD',
    priceBasis: 'adjusted-synthetic',
    adjustedBasis: 'adjusted-synthetic',
    ohlcv,
    adjSeries: ohlcv.map((b) => [b[0], b[4]])
  };
}

test('Cross-sectional factor ranking respects configurable weights and withholds sparse records', () => {
  const rows = buildDemoRows();
  // Add an intentionally sparse record with missing fundamentals & history
  rows.push({ symbol: 'EMPTY', name: 'Sparse Co', currency: 'USD', price: 10 });

  const base = quant.computeCrossSectionalFactorRanks(rows, { minCoveragePct: 40 });
  assert.equal(base.count, 7);
  const emptyEntry = base.rows.find((r) => r.symbol === 'EMPTY');
  assert.equal(emptyEntry.withheld, true);
  assert.equal(emptyEntry.rank, null);

  const ranked = base.rows.filter((r) => !r.withheld);
  assert.ok(ranked.length >= 5);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].percentile, 100);

  // Pure Value weighting vs Pure Growth weighting changes composite scores deterministically
  const valHeavy = quant.computeCrossSectionalFactorRanks(rows, {
    weights: { value: 100, quality: 0, growth: 0, momentum: 0, lowVol: 0 },
    minCoveragePct: 50
  });
  const groHeavy = quant.computeCrossSectionalFactorRanks(rows, {
    weights: { value: 0, quality: 0, growth: 100, momentum: 0, lowVol: 0 },
    minCoveragePct: 50
  });
  // Unprofitable CLNBIO has no P/E/discount (value) except negative FCF yield, while it has +41% rev growth!
  const clnVal = valHeavy.rows.find((r) => r.symbol === 'CLNBIO');
  const clnGro = groHeavy.rows.find((r) => r.symbol === 'CLNBIO');
  assert.ok(clnGro.compositeZ > clnVal.compositeZ);
});

test('getPointInTimeEps strictly enforces filed <= asOfDate (zero look-ahead leakage)', () => {
  const rec = {
    symbol: 'TEST',
    sec: {
      available: true,
      quarterlyTtmHistory: [
        { periodEnd: '2025-12-31', filed: '2026-02-20', form: '10-K', ttmEps: 4.0 },
        { periodEnd: '2026-03-31', filed: '2026-05-06', form: '10-Q', ttmEps: 5.5 }
      ]
    }
  };
  // On 2026-04-15, Q1 2026 ended 2026-03-31, but was NOT filed until 2026-05-06!
  const beforeFiling = quant.getPointInTimeEps(rec, '2026-04-15');
  assert.equal(beforeFiling.eps, 4.0);
  assert.equal(beforeFiling.filed, '2026-02-20');

  // On exact filing date 2026-05-06, Q1 2026 becomes observable
  const onFiling = quant.getPointInTimeEps(rec, '2026-05-06');
  assert.equal(onFiling.eps, 5.5);

  // Before any filing existed
  assert.equal(quant.getPointInTimeEps(rec, '2026-01-01'), null);
});

test('Historical backtest applies transaction costs, PIT SEC rules, OOS split, and survivorship warnings', () => {
  const rows = buildDemoRows();
  const spy = buildDemoBench('SPY');

  // Compare 0 bps vs 50 bps one-way transaction costs on Momentum strategy
  const bt0 = quant.runHistoricalBacktest(rows, spy, {
    strategy: 'momentum_60_5',
    topK: 3,
    rebalanceDays: 21,
    costBps: 0,
    oosSplitPct: 40
  });
  const bt50 = quant.runHistoricalBacktest(rows, spy, {
    strategy: 'momentum_60_5',
    topK: 3,
    rebalanceDays: 21,
    costBps: 50,
    oosSplitPct: 40
  });

  assert.equal(bt0.valid, true);
  assert.equal(bt50.valid, true);
  assert.ok(bt0.warnings.some((w) => w.code === 'SURVIVORSHIP_BIAS'));
  assert.ok(bt0.warnings.some((w) => w.code === 'CURRENCY_MIX'));
  assert.ok(bt0.full.periods >= 10);
  assert.ok(bt0.inSample.periods >= 5);
  assert.ok(bt0.outOfSample.periods >= 4);
  assert.equal(bt0.inSample.periods + bt0.outOfSample.periods, bt0.full.periods);
  assert.ok(bt0.full.benchTotalReturnPct !== null);
  assert.ok(bt50.full.totalCostDragPct > 0);
  assert.ok(bt50.full.totalReturnPct < bt0.full.totalReturnPct);

  // Point-in-Time SEC Earnings Yield strategy runs strictly on SEC-covered demo symbols (GRIDX, THERM, CHIPC)
  const btPit = quant.runHistoricalBacktest(rows, spy, {
    strategy: 'pit_value_ey',
    topK: 2,
    rebalanceDays: 21,
    costBps: 10
  });
  assert.equal(btPit.valid, true);
  assert.equal(btPit.pitSecSymbols, 3);
  assert.ok(btPit.warnings.some((w) => w.code === 'PIT_FUNDAMENTALS'));
  // Every rebalance pick MUST be one of the 3 SEC-covered symbols (never PWRUS/EUGRID.DE/CLNBIO!)
  for (const reb of btPit.rebalances) {
    for (const h of reb.holdings) {
      assert.ok(['GRIDX', 'THERM', 'CHIPC'].includes(h), `Unexpected non-PIT holding: ${h}`);
    }
  }

  // Raw/unadjusted records are excluded from backtest, never silently substituted
  const rawRows = rows.map((r) => ({ ...r, priceBasis: 'raw', adjustedBasis: null, adjSeries: [] }));
  const btRaw = quant.runHistoricalBacktest(rawRows, spy, { strategy: 'momentum_60_5' });
  assert.equal(btRaw.valid, false);
});

test('Portfolio risk analytics computes covariance MCTR, R^2 variance split, VaR/CVaR, and stress tests', () => {
  const rows = buildDemoRows();
  const spy = buildDemoBench('SPY');

  const risk = quant.computePortfolioRiskAnalytics(rows, spy, {
    weightsMap: { GRIDX: 30, THERM: 25, PWRUS: 20, CHIPC: 15, 'EUGRID.DE': 10 }
  });
  assert.equal(risk.available, true);
  assert.equal(risk.mode, 'custom');
  assert.equal(risk.totalHoldings, 5);
  assert.ok(risk.overlapDays >= 200);
  assert.ok(risk.portfolio.annVolPct > 0);
  assert.ok(risk.portfolio.beta !== null);
  assert.ok(risk.portfolio.var95DailyPct < 0);
  assert.ok(risk.portfolio.cvar95DailyPct <= risk.portfolio.var95DailyPct);
  assert.ok(risk.portfolio.historicalMaxDdPct <= 0);
  assert.equal(
    Number((risk.portfolio.systematicVarPct + risk.portfolio.idiosyncraticVarPct).toFixed(1)),
    100
  );

  // MCTR % variance shares sum to ~100%
  const mctrSum = risk.riskContributions.reduce((s, x) => s + x.riskSharePct, 0);
  assert.ok(Math.abs(mctrSum - 100) <= 1.0, `Expected MCTR sum ~100%, got ${mctrSum}`);

  // All 5 stress scenarios produce finite estimates
  assert.equal(risk.stressResults.length, 5);
  const selloff = risk.stressResults.find((s) => s.id === 'equity_selloff_20');
  assert.ok(selloff.portfolioImpactPct < 0);
});

test('Electricity thesis macro scenarios compute 7-stage company transmission with assumptions & uncertainty bands', () => {
  const rows = buildDemoRows();
  const macro = quant.evaluateElectricityMacroScenarios(rows, {}, thesis.DEFAULT_EIA_DATA.annualSeries);
  assert.equal(macro.totalHoldings, 6);
  assert.ok(macro.directThesisWeightPct > 50);
  assert.equal(macro.regimes.length, 5);
  assert.ok(macro.assumptions && macro.assumptions.horizonYears === 4);

  const airPocket = macro.regimes.find((r) => r.id === 'phantom-load-airpocket');
  const aiBase = macro.regimes.find((r) => r.id === 'ai-electrification');
  const doubling = macro.regimes.find((r) => r.id === 'double-2030');
  assert.ok(airPocket.portfolioSensitivityPct < 0, `Expected negative airPocket vs EIA base, got ${airPocket.portfolioSensitivityPct}`);
  assert.ok(doubling.portfolioSensitivityPct > aiBase.portfolioSensitivityPct);
  assert.ok(doubling.target2030TWh > 8500);

  // Verify 7-stage company model & strict Low <= Base <= High uncertainty ordering
  assert.equal(aiBase.companyModels.length, 6);
  const gridModel = aiBase.companyModels.find((m) => m.symbol === 'GRIDX');
  assert.ok(gridModel && gridModel.earningsModeled && gridModel.valuationModeled);
  assert.ok(gridModel.stages.industryDemand.low < gridModel.stages.industryDemand.base);
  assert.ok(gridModel.stages.industryDemand.base < gridModel.stages.industryDemand.high);
  assert.ok(gridModel.stages.revenue.cagrLow < gridModel.stages.revenue.cagrBase);
  assert.ok(gridModel.stages.revenue.cagrBase < gridModel.stages.revenue.cagrHigh);
  assert.ok(gridModel.stages.operatingMargin.low < gridModel.stages.operatingMargin.base);
  assert.ok(gridModel.stages.operatingMargin.base < gridModel.stages.operatingMargin.high);
  assert.ok(gridModel.stages.earnings.cagrLow < gridModel.stages.earnings.cagrBase);
  assert.ok(gridModel.stages.earnings.cagrBase < gridModel.stages.earnings.cagrHigh);
  assert.ok(gridModel.stages.valuation.changeLow < gridModel.stages.valuation.changeBase);
  assert.ok(gridModel.stages.valuation.changeBase < gridModel.stages.valuation.changeHigh);

  // Loss-making (CLNBIO) and missing-margin foreign (EUGRID.DE) companies are honestly withheld from Stages 5-7!
  const lossModel = aiBase.companyModels.find((m) => m.symbol === 'CLNBIO');
  const missingModel = aiBase.companyModels.find((m) => m.symbol === 'EUGRID.DE');
  assert.ok(lossModel && missingModel);
  assert.equal(lossModel.earningsModeled, false);
  assert.equal(lossModel.valuationModeled, false);
  assert.ok(lossModel.exclusionReason && /non-positive/i.test(lossModel.exclusionReason));
  assert.equal(missingModel.valuationModeled, false);
  assert.ok(missingModel.exclusionReason && /unavailable/i.test(missingModel.exclusionReason));
  assert.ok(aiBase.unmodeledSymbols.some((u) => u.symbol === 'CLNBIO'));
  assert.ok(aiBase.unmodeledSymbols.some((u) => u.symbol === 'EUGRID.DE'));
  assert.equal(aiBase.modeledCount, 4);

  // Configurable assumptions (positive market share shift & higher operating leverage) must increase base valuation
  const bullish = quant.evaluateElectricityMacroScenarios(rows, {}, thesis.DEFAULT_EIA_DATA.annualSeries, {
    assumptions: { marketShareShiftPctPerYr: 2.0, operatingLeverageScale: 1.5, horizonYears: 5 }
  });
  const bullishGrid = bullish.regimes.find((r) => r.id === 'ai-electrification').companyModels.find((m) => m.symbol === 'GRIDX');
  assert.ok(bullishGrid.stages.revenue.cagrBase > gridModel.stages.revenue.cagrBase);
  assert.ok(bullishGrid.stages.valuation.changeBase > gridModel.stages.valuation.changeBase);
});

test('Daily signal monitor runs causal live rules and outputs deterministic Markdown research brief', () => {
  const rows = buildDemoRows();
  const monitor = quant.computeDailySignalMonitor(rows, { todayIso: '2026-12-21' });
  assert.equal(monitor.universeCount, 6);
  assert.equal(monitor.latestCloseDate, '2026-12-21');
  assert.ok(monitor.signals.length >= 2);
  assert.match(monitor.markdownBrief, /# Viden Capital Daily Research Brief/);
  assert.match(monitor.markdownBrief, /no LLM/i);
  // CHIPC has deteriorating forward P/E (36.2 > 31.0)
  assert.ok(monitor.signals.some((s) => s.symbol === 'CHIPC'));
});
