import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rootDir = process.cwd();

test('all 20 Top Priorities have complete Deep Dives, 10-Criterion Scorecards, and 6-case FY2030 Scenarios', () => {
  const research = JSON.parse(fs.readFileSync(path.join(rootDir, 'public/capital/research-data.json'), 'utf8'));
  const top20 = research.lists.find((l) => /Top|Priorit/i.test(l.name));
  assert.ok(top20, 'Top Priorities list missing');
  assert.equal(top20.symbols.length, 20);

  const bySym = Object.fromEntries(research.records.map((r) => [r.symbol, r]));
  for (const sym of top20.symbols) {
    const rec = bySym[sym];
    assert.ok(rec && rec.research, `Missing record for Top 20 symbol ${sym}`);
    const q = rec.research;
    assert.ok(Array.isArray(q.dive) && q.dive.length >= 14, `${sym}: deep dive has < 14 sections`);
    assert.ok(Array.isArray(q.scores) && q.scores.length === 10, `${sym}: scorecard must have 10 criteria`);
    assert.ok(q.scorecardSummary && typeof q.scorecardSummary.average === 'number', `${sym}: missing scorecardSummary.average`);
    assert.ok(Array.isArray(q.scenarios) && q.scenarios.length === 6, `${sym}: scenarios must have 6 cases`);

    // Verify mathematical consistency: eps * exitPe ~= targetPrice & ascending bear -> bull targets
    let prevTarget = -Infinity;
    for (const sc of q.scenarios) {
      const [label, revB, margin, eps, exitPe, target] = sc;
      assert.ok(typeof label === 'string' && label.length > 0, `${sym}: missing scenario label`);
      assert.ok(revB > 0 && margin > 0 && margin < 1, `${sym}/${label}: invalid rev/margin`);
      assert.ok(eps > 0 && exitPe > 0 && target > 0, `${sym}/${label}: invalid eps/pe/target`);
      const implied = eps * exitPe;
      const relErr = Math.abs(implied - target) / target;
      assert.ok(relErr < 0.02, `${sym}/${label}: target ${target} deviates from eps*pe=${implied.toFixed(2)}`);
      assert.ok(target > prevTarget, `${sym}/${label}: scenarios should ascend bear -> bull`);
      prevTarget = target;
    }
  }
});

test('TypeScript earnings calendar adapter compiles, skips weekends, deduplicates, and sorts chronologically', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'viden-earnings-test-'));
  execFileSync(
    path.join(rootDir, 'node_modules/.bin/tsc'),
    [
      'src/lib/capital/earnings.ts',
      '--module',
      'commonjs',
      '--target',
      'ES2020',
      '--moduleResolution',
      'node',
      '--esModuleInterop',
      '--skipLibCheck',
      '--outDir',
      outDir
    ],
    { cwd: rootDir }
  );

  const mod = require(path.join(outDir, 'earnings.js'));
  assert.equal(mod.normalizeTimeOfDay('time-pre-market'), 'BMO');
  assert.equal(mod.normalizeTimeOfDay('time-after-hours'), 'AMC');
  assert.equal(mod.normalizeTimeOfDay('time-not-supplied'), 'TBD');

  // 2027-01-22 is Friday -> 23 Sat, 24 Sun skipped -> 25 Mon
  const days = mod.listWeekdayDates('2027-01-22', 5);
  assert.deepEqual(days, ['2027-01-22', '2027-01-25', '2027-01-26']);

  const mockFetch = async (url) => {
    const u = new URL(url);
    const dt = u.searchParams.get('date');
    const rowsByDate = {
      '2027-01-26': [
        { symbol: 'NXT', name: 'Nextpower', time: 'time-after-hours', fiscalQuarterEnding: 'Dec/2026', epsForecast: '$0.78', lastYearEPS: '$0.65', noOfEsts: '12' },
        { symbol: 'UNRELATED', name: 'Other Co', time: 'time-pre-market', fiscalQuarterEnding: 'Dec/2026', epsForecast: '$1.00', noOfEsts: '3' }
      ],
      '2027-01-27': [
        { symbol: 'GEV', name: 'GE Vernova', time: 'time-pre-market', fiscalQuarterEnding: 'Dec/2026', epsForecast: '$6.83', lastYearEPS: '$2.10', noOfEsts: '9' }
      ]
    };
    return {
      ok: true,
      json: async () => ({ data: { rows: rowsByDate[dt] || [] } })
    };
  };

  const result = await mod.fetchUpcomingEarnings(['GEV', 'NXT', 'NVDA'], {
    startDate: '2027-01-25',
    days: 7,
    fetchImpl: mockFetch
  });

  assert.equal(result.matchedCount, 2);
  assert.deepEqual(
    result.events.map((e) => [e.symbol, e.earningsDate, e.timeOfDay, e.epsForecast]),
    [
      ['NXT', '2027-01-26', 'AMC', '$0.78'],
      ['GEV', '2027-01-27', 'BMO', '$6.83']
    ]
  );
  assert.equal(result.bySymbol.UNRELATED, undefined);
  fs.rmSync(outDir, { recursive: true, force: true });
});
