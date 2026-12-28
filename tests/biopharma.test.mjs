import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import bio from '../public/capital/biopharma.js';
import mc from '../public/capital/biopharma-mc.js';
import storage from '../public/capital/storage.js';

const ROOT = process.cwd();
const bioData = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/capital/biopharma-data.json'), 'utf8'));
const researchData = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/capital/research-data.json'), 'utf8'));

test('Milestone 10 Required Identities: Reverse Valuation exact revenue & net income math', () => {
  // $300B at 25x P/E requires $12B net income and at 32% margin requires $37.5B revenue
  const t300 = bio.computeReverseTarget(300e9, { pe: 25, netMarginPct: 32, targetYear: 2035 });
  assert.equal(t300.valid, true);
  assert.ok(Math.abs(t300.requiredNetIncome - 12e9) < 1e3, `Expected $12B NI, got ${t300.requiredNetIncome}`);
  assert.ok(Math.abs(t300.requiredRevenue - 37.5e9) < 1e3, `Expected $37.5B rev, got ${t300.requiredRevenue}`);

  // $500B at 25x P/E and 32% margin requires $62.5B revenue
  const t500 = bio.computeReverseTarget(500e9, { pe: 25, netMarginPct: 32, targetYear: 2040 });
  assert.equal(t500.valid, true);
  assert.ok(Math.abs(t500.requiredNetIncome - 20e9) < 1e3);
  assert.ok(Math.abs(t500.requiredRevenue - 62.5e9) < 1e3, `Expected $62.5B rev, got ${t500.requiredRevenue}`);

  // $1T at 25x P/E and 32% margin requires $125B revenue
  const t1T = bio.computeReverseTarget(1000e9, { pe: 25, netMarginPct: 32, targetYear: 2050 });
  assert.equal(t1T.valid, true);
  assert.ok(Math.abs(t1T.requiredNetIncome - 40e9) < 1e3);
  assert.ok(Math.abs(t1T.requiredRevenue - 125e9) < 1e3, `Expected $125B rev, got ${t1T.requiredRevenue}`);
});

test('Milestone 10 Required Identity: $20.38B compounded at 8% for 8 years at 32% margin & 22x P/E = ~$265.56B', () => {
  const res = bio.runTopDownScenario(
    { id: 'base', label: 'Base', revCagrPct: 8, targetNetMargin2035Pct: 32, terminalPe: 22 },
    { rev2027ConsensusB: 20.38 }
  );
  assert.ok(res.y2035);
  assert.ok(
    Math.abs(res.y2035.revenueB - 37.72) <= 0.02,
    `Expected 2035 revenue ~$37.72B, got ${res.y2035.revenueB}`
  );
  assert.ok(
    Math.abs(res.y2035.netIncomeB - 12.07) <= 0.02,
    `Expected 2035 net income ~$12.07B, got ${res.y2035.netIncomeB}`
  );
  assert.ok(
    Math.abs(res.y2035.marketCapB - 265.56) <= 0.03,
    `Expected 2035 market cap ~$265.56B, got ${res.y2035.marketCapB}`
  );
});

test('Collaboration revenue is NOT double-counted & one-time Oct 2026 $1B upfront does NOT inflate recurring growth', () => {
  const proj = bio.projectBottomUpModel('REGN', bio.DEFAULT_REGN_FRANCHISES, { sanofiProfitSharePct: 44 });
  const y2026 = proj.yearly.find((y) => y.year === 2026);
  const y2027 = proj.yearly.find((y) => y.year === 2027);

  // Sanofi records global Dupixent ($22.8B) & Kevzara ($0.9B) + Bayer ex-US EYLEA; REGN must NOT book partner global sales as top-line!
  assert.ok(y2026.partnerRecordedGlobalSalesB >= 25, `Expected >=$25B partner-recorded global sales, got ${y2026.partnerRecordedGlobalSalesB}`);
  assert.ok(
    y2026.recurringRevenueB < y2026.partnerRecordedGlobalSalesB,
    'REGN recognized recurring revenue must NOT double-count Sanofi/Bayer global sales'
  );
  const dup2026 = y2026.byFranchise.dupixent;
  assert.ok(dup2026.globalSalesB > 20);
  assert.ok(dup2026.partnerRecordedB === dup2026.globalSalesB);
  assert.ok(
    dup2026.recognizedRevB < dup2026.globalSalesB * 0.5,
    `REGN Dupixent recognized revenue (${dup2026.recognizedRevB}B) must be profit share, never 100% of global sales (${dup2026.globalSalesB}B)`
  );

  // One-time $1.0B Oct 2026 Sanofi upfront is separated into oneTimeCollaborationRevenueB and excluded from recurringRevenueB
  assert.equal(y2026.oneTimeCollaborationRevenueB, 1.0);
  assert.equal(y2027.oneTimeCollaborationRevenueB, 0);
  assert.ok(
    Math.abs(y2026.totalGaapRevenueB - (y2026.recurringRevenueB + 1.0)) <= 0.02,
    'Total GAAP 2026 revenue should equal recurring + $1.0B one-time upfront'
  );

  // Recurring CAGR uses recurringRevenueB, never inflated by the $1.0B one-time payment
  const expectedCagr = Number(((Math.pow(proj.summary.recurring2035B / y2026.recurringRevenueB, 1 / 9) - 1) * 100).toFixed(2));
  assert.ok(Math.abs(proj.summary.recurringCagr2026To2035Pct - expectedCagr) <= 0.02);
});

test('Historical snapshots strictly enforce filed <= asOfDate (zero future filing leakage)', () => {
  // 1. Every Lilly Time Machine snapshot in biopharma-data.json satisfies filed <= asOfDate
  for (const snap of bioData.lillyTimeMachineSnapshots) {
    assert.ok(snap.filed && snap.filed <= snap.asOfDate, `Snapshot ${snap.id} leaked future filing ${snap.filed} > ${snap.asOfDate}`);
  }

  // 2. Adversarial mutation: inject a huge fabricated 2027 filing filed in 2027-02-01 and verify 2021-12-31 PIT lookup is 100% unchanged!
  const lly = bioData.companies.LLY;
  const baseline2021 = bio.getPointInTimeFinancials(lly, '2021-12-31');
  assert.ok(baseline2021 && baseline2021.filed <= '2021-12-31');

  const mutatedLly = {
    ...lly,
    annual: [
      ...lly.annual,
      { fiscalYear: 2026, periodEnd: '2026-12-31', filed: '2027-02-15', revenue: 999e9, gaapNetIncome: 500e9, operatingIncome: 600e9 }
    ],
    quarterly: [
      ...lly.quarterly,
      { period: '2026Q4', fiscalYear: 2026, quarter: 4, periodEnd: '2026-12-31', filed: '2027-02-15', revenue: 500e9, gaapNetIncome: 250e9 }
    ]
  };
  const afterMutation2021 = bio.getPointInTimeFinancials(mutatedLly, '2021-12-31');
  assert.deepEqual(afterMutation2021, baseline2021);
});

test('LMDI Valuation Decomposition reconciles exactly & Repurchase Bridge separates share count from Market Cap', () => {
  const start = { marketCap: 100e9, revenue: 10e9, netIncome: 2.5e9, dilutedShares: 100e6, close: 1000 };
  const end = { marketCap: 300e9, revenue: 20e9, netIncome: 6.0e9, dilutedShares: 80e6, close: 3750 };

  const decomp = bio.computeValuationDecomposition(start, end);
  assert.equal(decomp.valid, true);
  assert.ok(Math.abs(decomp.allocatedDollars.reconciliationErrorUsd) < 1e-2);
  const sumLogShares =
    decomp.allocatedLogSharesPct.revenuePct +
    decomp.allocatedLogSharesPct.marginPct +
    decomp.allocatedLogSharesPct.multiplePct;
  assert.ok(Math.abs(sumLogShares - 100) <= 0.3, `Expected log shares ~100%, got ${sumLogShares}`);

  // Separate repurchase EPS & share-price bridge
  const bridge = bio.computeRepurchaseEpsBridge(start, end);
  assert.equal(bridge.valid, true);
  assert.equal(bridge.startEps, 25);
  assert.equal(bridge.endEps, 75);
  assert.ok(Math.abs(bridge.reconciliationError) < 0.02);
  assert.equal(bridge.shareCountChangePct, -20);
  // Market cap grew +200% (3x), share price grew +275% (3.75x) -> +25% per-share buyback boost separate from market cap!
  assert.equal(bridge.priceBridge.marketCapGrowthPct, 200);
  assert.equal(bridge.priceBridge.priceGrowthPct, 275);
  assert.equal(bridge.priceBridge.shareCountBoostToPricePct, 25);
});

test('Reverse FCFF DCF separates EV vs Equity Value without double-counting excess cash & rejects g >= WACC', () => {
  const invalid = bio.computeReverseDcf(300e9, { waccPct: 8, terminalGrowthPct: 8.5 });
  assert.equal(invalid.valid, false);

  const lowCash = bio.computeReverseDcf(300e9, {
    baseRevenue: 17e9,
    totalDebt: 2e9,
    totalCashAndInvestments: 5e9,
    waccPct: 9,
    terminalGrowthPct: 3,
    startOpMarginPct: 29,
    terminalOpMarginPct: 36
  });
  const highCash = bio.computeReverseDcf(300e9, {
    baseRevenue: 17e9,
    totalDebt: 2e9,
    totalCashAndInvestments: 25e9,
    waccPct: 9,
    terminalGrowthPct: 3,
    startOpMarginPct: 29,
    terminalOpMarginPct: 36
  });
  assert.equal(lowCash.valid, true);
  assert.equal(highCash.valid, true);
  // +$20B excess cash reduces Target Enterprise Value by exactly $20B and reduces implied revenue CAGR!
  assert.ok(Math.abs((lowCash.targetEnterpriseValue - highCash.targetEnterpriseValue) - 20e9) < 1e3);
  assert.ok(highCash.impliedRevenueCagrPct < lowCash.impliedRevenueCagrPct);
  assert.ok(Math.abs(highCash.impliedEquityCheck - 300e9) < 1e9);
});

test('Monte Carlo is strictly reproducible by seed, models correlated risks, and responds to parameter shocks', () => {
  const runA = mc.runMonteCarloSimulation(bio.DEFAULT_REGN_FRANCHISES, { simulations: 1000, seed: 424242, meanTerminalPe: 22 });
  const runB = mc.runMonteCarloSimulation(bio.DEFAULT_REGN_FRANCHISES, { simulations: 1000, seed: 424242, meanTerminalPe: 22 });
  assert.deepEqual(runA.summary2035, runB.summary2035);
  assert.deepEqual(runA.milestoneStats, runB.milestoneStats);
  assert.ok(runA.summary2035.p10 < runA.summary2035.p50 && runA.summary2035.p50 < runA.summary2035.p90);

  // Higher terminal P/E must shift median 2035 market cap upward
  const higherPe = mc.runMonteCarloSimulation(bio.DEFAULT_REGN_FRANCHISES, { simulations: 1000, seed: 424242, meanTerminalPe: 32 });
  assert.ok(higherPe.summary2035.p50 > runA.summary2035.p50);

  // Scenario shocks check directional integrity
  const shocks = bio.evaluateScenarioShocks(bio.DEFAULT_REGN_FRANCHISES);
  assert.ok(shocks.shocks.length >= 13);
  assert.ok(shocks.shocks.find((s) => s.id === 'dupixent_early_comp').deltaEvB < 0);
  assert.ok(shocks.shocks.find((s) => s.id === 'obesity_succeeds').deltaEvB > 0);
  assert.ok(shocks.shocks.find((s) => s.id === 'obesity_fails').deltaEvB < 0);
  assert.ok(shocks.shocks.find((s) => s.id === 'pe_compress_15').deltaMcap2035B < 0);
  assert.ok(shocks.shocks.find((s) => s.id === 'pe_expand_35').deltaMcap2035B > 0);
});

test('SEC Reconciliation & Idempotent Biopharma Watchlist preserves existing user lists and annotations', () => {
  // Reconcile official SEC FY2025 & Q3 2026 reported revenues
  const regnFy25 = bioData.companies.REGN.annual.find((a) => a.fiscalYear === 2025);
  const regnQ326 = bioData.companies.REGN.quarterly.find((q) => q.period === '2026Q3');
  const llyFy25 = bioData.companies.LLY.annual.find((a) => a.fiscalYear === 2025);
  const llyQ326 = bioData.companies.LLY.quarterly.find((q) => q.period === '2026Q3');

  assert.ok(regnFy25 && Math.abs(regnFy25.revenue / 1e9 - 14.343) < 0.02);
  assert.ok(regnQ326 && Math.abs(regnQ326.revenue / 1e9 - 5.116) < 0.02);
  assert.ok(llyFy25 && Math.abs(llyFy25.revenue / 1e9 - 65.179) < 0.05);
  assert.ok(llyQ326 && Math.abs(llyQ326.revenue / 1e9 - 24.397) < 0.02);

  // Verify idempotent merge onto legacy user state preserves custom list, notes, and manual target
  const legacyState = storage.defaultState();
  legacyState.lists = [{ name: 'Custom User List', symbols: ['NVDA'] }];
  legacyState.data.NVDA = {
    symbol: 'NVDA',
    currency: 'USD',
    price: 140,
    note: 'Preserve my private note!',
    target: 115,
    tags: ['core']
  };

  const merged1 = storage.applyImportMerge(legacyState, researchData, { overwriteUserEdits: false }).state;
  const merged2 = storage.applyImportMerge(merged1, researchData, { overwriteUserEdits: false }).state;

  assert.equal(merged2.data.NVDA.note, 'Preserve my private note!');
  assert.equal(merged2.data.NVDA.target, 115);
  assert.ok(merged2.lists.some((l) => l.name === 'Custom User List'));
  const bioLists = merged2.lists.filter((l) => l.name === 'Biopharma');
  assert.equal(bioLists.length, 1, 'Biopharma watchlist addition must be strictly idempotent');
  assert.deepEqual(bioLists[0].symbols, ['REGN', 'LLY']);
  assert.ok(merged2.data.REGN && merged2.data.LLY);
});
