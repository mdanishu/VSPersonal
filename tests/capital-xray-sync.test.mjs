import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../public/capital/math.js');
const S = require('../public/capital/storage.js');

const rootDir = process.cwd();
const research = JSON.parse(fs.readFileSync(path.join(rootDir, 'public/capital/research-data.json'), 'utf8'));
const profilesPayload = JSON.parse(fs.readFileSync(path.join(rootDir, 'public/capital/business-profiles.json'), 'utf8'));

test('computeWatchlistExposureXray computes equal & custom weights, hidden macro factors, regions, and correlation clusters', () => {
  const rows = research.records.map((rec) => ({
    symbol: rec.symbol,
    name: rec.research?.name || rec.symbol,
    theme: rec.research?.theme || '',
    currency: rec.currency || 'USD',
    price: rec.price,
    forward: rec.forward,
    off: rec.off,
    discount: rec.discount,
    initial: rec.research?.initial || '',
    ohlcv: rec.ohlcv || []
  }));

  const equal = M.computeWatchlistExposureXray(rows, profilesPayload.profiles, {});
  assert.equal(equal.mode, 'equal');
  assert.equal(equal.count, 57);
  assert.equal(equal.effectiveN, 57);
  assert.ok(equal.macroFactorBreakdown.length >= 6);
  assert.ok(equal.themeBreakdown.length >= 6);
  assert.ok(equal.currencyBreakdown.some((c) => c.label === 'USD') && equal.currencyBreakdown.some((c) => c.label === 'EUR'));
  assert.ok(equal.hqRegionBreakdown.some((r) => r.label === 'United States'));
  assert.ok(equal.correlationClusters.length >= 1, 'Expected at least 1 real correlation cluster on 260-day OHLCV');
  assert.ok(equal.topCorrelatedPairs.length >= 1);

  // Custom weights normalize cleanly to 100% and reduce Effective N
  const custom = M.computeWatchlistExposureXray(rows, profilesPayload.profiles, { NVDA: 40, GEV: 20, VST: 20 });
  assert.equal(custom.mode, 'custom');
  assert.equal(custom.count, 3);
  assert.equal(custom.rawWeightSum, 80);
  assert.equal(custom.weights.NVDA, 50);
  assert.equal(custom.weights.GEV, 25);
  assert.equal(custom.weights.VST, 25);
  assert.ok(custom.effectiveN < 3 && custom.effectiveN > 2.5);
});

test('buildActionQueue ranks zone crossings, buy zones, imminent earnings, and big movers deterministically', () => {
  const sample = [
    { symbol: 'QUIET', name: 'Quiet Co', price: 100, dayMove: 0.5, crossings: [], earningsDate: '2027-06-01' },
    { symbol: 'MOVE', name: 'Big Mover', price: 50, dayMove: -6.2, crossings: [] },
    { symbol: 'EARN', name: 'Reporting Soon', price: 80, dayMove: 0.4, crossings: [], earningsDate: '2026-12-29' },
    { symbol: 'CROSS', name: 'Zone Crossed', price: 120, dayMove: -2.0, crossings: [{ summary: 'Entered zone' }] }
  ];

  const queue = M.buildActionQueue(sample, '2026-12-24');
  assert.deepEqual(
    queue.map((q) => q.symbol),
    ['CROSS', 'EARN', 'MOVE']
  );
  assert.equal(queue[0].reasons[0].tag, 'Zone Crossing');
  assert.equal(queue[1].reasons[0].tag, 'Earnings 5d');
  assert.equal(queue[2].reasons[0].tag, '-6.2% 1D');
});

test('AES-256-GCM encrypted personal sync round-trips cleanly, rejects wrong passphrases, and preserves live quotes', async () => {
  const srcState = S.defaultState();
  srcState.lists = [
    { id: 'list-res', name: 'Research Watchlist', symbols: ['NVDA', 'GEV', 'MU'] },
    { id: 'list-custom', name: 'High Conviction 2027', symbols: ['GEV', 'MU'] }
  ];
  srcState.settings.earningsChecklist = { 'GEV:2027-01-27': { 0: true, 1: true } };
  srcState.settings.portfolioWeights = { GEV: 15, NVDA: 20 };
  srcState.data.GEV = {
    symbol: 'GEV',
    price: 800,
    date: '2026-12-21',
    ohlcv: [['2026-12-21', 790, 805, 788, 800, 1000000]],
    userEdits: {
      note: 'Watching gas turbine slot pricing',
      target: 760,
      pinned: true,
      personalScorecard: [['Competitive moat', 9.5]],
      personalDive: [['Competitive Moat', '25% of global power generation installed base']],
      journal: [
        { id: 'j-1', date: '2026-12-23', createdAt: '2026-12-23T18:00:00Z', category: 'Thesis Update', price: 822.17, currency: 'USD', text: 'Wind turnaround nearing breakeven.' }
      ]
    }
  };

  const delta = S.extractPersonalSyncDelta(srcState);
  assert.equal(delta.stats.notes, 1);
  assert.equal(delta.stats.journalEntries, 1);
  assert.equal(delta.stats.checklistItems, 2);
  assert.equal(delta.stats.portfolioWeights, 2);
  // Ensure bulky OHLCV market history is stripped from personal delta
  assert.equal(delta.editsBySymbol.GEV.ohlcv, undefined);

  const code = await S.encryptSyncDelta(delta, 'viden-secret-pass-2027');
  assert.ok(code.startsWith('VIDEN-SYNC-V1:'));
  assert.equal(code.includes('gas turbine'), false, 'Ciphertext must not leak plaintext');

  // Wrong passphrase must fail GCM tag verification
  await assert.rejects(
    () => S.decryptSyncDelta(code, 'wrong-passphrase'),
    /Wrong passphrase or corrupted sync code/
  );

  // Tampered ciphertext must fail GCM tag verification
  const tampered = code.slice(0, -4) + (code.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  await assert.rejects(() => S.decryptSyncDelta(tampered, 'viden-secret-pass-2027'));

  // Decrypt & merge onto a target device that already has newer live prices
  const decoded = await S.decryptSyncDelta(code, 'viden-secret-pass-2027');
  const targetState = S.defaultState();
  targetState.data.GEV = { symbol: 'GEV', price: 845.5, date: '2026-12-24' };

  const merged = S.mergePersonalSyncDelta(targetState, decoded);
  assert.equal(merged.mergedSymbols, 1);
  // Live quote on target device MUST remain intact
  assert.equal(merged.state.data.GEV.price, 845.5);
  assert.equal(merged.state.data.GEV.date, '2026-12-24');
  // Personal edits, scorecard, journal, weights, checklist & custom list MUST arrive
  assert.equal(merged.state.data.GEV.userEdits.note, 'Watching gas turbine slot pricing');
  assert.equal(merged.state.data.GEV.userEdits.target, 760);
  assert.equal(merged.state.data.GEV.userEdits.journal.length, 1);
  assert.equal(merged.state.data.GEV.userEdits.personalScorecard[0][1], 9.5);
  assert.equal(merged.state.settings.portfolioWeights.GEV, 15);
  assert.equal(merged.state.settings.earningsChecklist['GEV:2027-01-27'][0], true);
  assert.ok(merged.state.lists.some((l) => l.name === 'High Conviction 2027'));
});
