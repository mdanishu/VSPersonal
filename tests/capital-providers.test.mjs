import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runDailyRefresh } from '../scripts/capital/daily-refresh.mjs';

test('daily-refresh preserves previous good snapshot on provider failure and blocks currency/split mismatches', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'viden-refresh-test-'));
  const inFile = join(dir, 'in.json');
  const outDir = join(dir, 'out');

  writeFileSync(
    inFile,
    JSON.stringify({
      schemaVersion: 2,
      lists: [{ name: 'Synthetic', symbols: ['SYN_OK', 'SYN_FAIL', 'SYN_FX', 'SYN_SPLIT'] }],
      records: [
        { symbol: 'SYN_OK', currency: 'USD', price: 95, date: '2026-12-18', research: { date: '2026-12-18', verdict: 'Keep me' } },
        { symbol: 'SYN_FAIL', currency: 'USD', price: 50, date: '2026-12-18' },
        { symbol: 'SYN_FX', currency: 'EUR', price: 40, date: '2026-12-18' },
        { symbol: 'SYN_SPLIT', currency: 'USD', price: 400, date: '2026-12-18', ath: 450 }
      ]
    })
  );

  const mockFetch = async (sym) => {
    if (sym === 'SYN_FAIL') throw new Error('Simulated upstream timeout');
    if (sym === 'SYN_FX') {
      return {
        symbol: sym,
        currency: 'USD', // mismatch vs EUR!
        provider: 'Mock',
        bars: [{ date: '2026-12-21', open: 41, high: 42, low: 40, close: 41, volume: 100 }],
        splits: [],
        isPartialSession: false
      };
    }
    if (sym === 'SYN_SPLIT') {
      return {
        symbol: sym,
        currency: 'USD',
        provider: 'Mock',
        bars: [{ date: '2026-12-21', open: 100, high: 102, low: 99, close: 101, volume: 500 }],
        splits: ['2026-12-20'], // new split after last price date!
        isPartialSession: false
      };
    }
    // SYN_OK: 25 bars
    const bars = Array.from({ length: 25 }, (_, i) => ({
      date: `2026-11-${String(i + 1).padStart(2, '0')}`,
      open: 95 + i * 0.2,
      high: 96 + i * 0.2,
      low: 94 + i * 0.2,
      close: 95 + i * 0.2,
      volume: 1000
    }));
    bars.push({ date: '2026-12-21', open: 101, high: 103, low: 100, close: 102, volume: 1500 });
    return {
      symbol: sym,
      currency: 'USD',
      provider: 'Mock Primary',
      bars,
      splits: [],
      isPartialSession: false
    };
  };

  // Dry run writes no files
  const dry = await runDailyRefresh({ inPath: inFile, outDir, dryRun: true, fetchFn: mockFetch });
  assert.equal(dry.summary.updatedCount, 1);
  assert.equal(dry.summary.preservedOnFailureCount, 1);
  assert.equal(dry.summary.warningCount, 2);

  // Real run writes atomic latest.json + snapshot
  const live = await runDailyRefresh({ inPath: inFile, outDir, dryRun: false, fetchFn: mockFetch });
  assert.equal(live.summary.updatedCount, 1);
  const saved = JSON.parse(readFileSync(join(outDir, 'latest.json'), 'utf8'));
  const okRec = saved.records.find((r) => r.symbol === 'SYN_OK');
  const failRec = saved.records.find((r) => r.symbol === 'SYN_FAIL');
  const fxRec = saved.records.find((r) => r.symbol === 'SYN_FX');
  const splitRec = saved.records.find((r) => r.symbol === 'SYN_SPLIT');

  assert.equal(okRec.price, 102);
  assert.equal(okRec.date, '2026-12-21');
  assert.equal(okRec.research.verdict, 'Keep me'); // research preserved!
  assert.equal(failRec.price, 50); // preserved on failure!
  assert.equal(fxRec.price, 40); // preserved on currency mismatch!
  assert.equal(splitRec.price, 400); // preserved on unreviewed split!
  assert.match(splitRec.splitWarning, /Split detected/);
});

test('TypeScript provider, FX, & SEC EDGAR modules compile and execute cleanly', async () => {
  execFileSync('npx', ['tsc', '--noEmit'], { stdio: 'pipe' });

  // Compile sec-edgar.ts and fx.ts to a temp dir in CommonJS to unit-test exported helpers directly
  const outDir = mkdtempSync(join(tmpdir(), 'viden-ts-check-'));
  execFileSync(
    'npx',
    [
      'tsc',
      '--module', 'commonjs',
      '--target', 'es2020',
      '--moduleResolution', 'node',
      '--esModuleInterop',
      '--skipLibCheck',
      '--outDir', outDir,
      'src/lib/capital/sec-edgar.ts',
      'src/pages/api/capital/fx.ts'
    ],
    { stdio: 'pipe' }
  );

  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const fxMod = req(join(outDir, 'pages/api/capital/fx.js'));
  const secMod = req(join(outDir, 'lib/capital/sec-edgar.js'));

  // Test ECB Daily XML parsing to USD conversion rates
  const sampleEcbXml = `<?xml version="1.0" encoding="UTF-8"?>
    <gesmes:Envelope><Cube><Cube time="2026-12-21">
      <Cube currency="USD" rate="1.1000"/>
      <Cube currency="GBP" rate="0.8500"/>
      <Cube currency="JPY" rate="165.00"/>
    </Cube></Cube></gesmes:Envelope>`;
  const parsedFx = fxMod.parseEcbXmlRatesToUsd(sampleEcbXml);
  assert.ok(parsedFx);
  assert.equal(parsedFx.asOfDate, '2026-12-21');
  assert.equal(parsedFx.ratesToUsd.USD, 1);
  assert.equal(parsedFx.ratesToUsd.EUR, 1.1);
  assert.ok(Math.abs(parsedFx.ratesToUsd.GBP - 1.1 / 0.85) < 0.001);

  // Test SEC submissions parser (10-K / 10-Q / 8-K Item 2.02 extraction)
  const parsedFilings = secMod.parseRecentSubmissionsFilings('0000789019', {
    filings: {
      recent: {
        form: ['8-K', '10-Q', '4', '10-K'],
        filingDate: ['2026-12-12', '2026-10-30', '2026-10-28', '2026-07-30'],
        reportDate: ['2026-12-12', '2026-09-30', '2026-10-28', '2026-06-30'],
        accessionNumber: ['0001-26-000100', '0001-26-000090', '0001-26-000080', '0001-26-000050'],
        items: [['2.02', '9.01'], [], [], []]
      }
    }
  });
  assert.equal(parsedFilings.length, 3); // Form 4 filtered out
  assert.equal(parsedFilings[0].form, '8-K');
  assert.deepEqual(parsedFilings[0].items, ['2.02', '9.01']);
  assert.match(parsedFilings[0].url, /sec\.gov\/Archives\/edgar\/data\/789019/);
});

