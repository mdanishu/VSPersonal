import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeInstrument,
  parseNumber,
  convertWorkbookToVidenImport
} from '../scripts/capital/import-workbook.mjs';

test('normalizeInstrument handles historical alias SMNEY (ENR.DE) without splicing listings', () => {
  const parsed = normalizeInstrument('SMNEY (ENR.DE)');
  assert.equal(parsed.symbol, 'ENR.DE');
  assert.equal(parsed.historicalAlias, 'SMNEY');

  const simple = normalizeInstrument('acMe');
  assert.equal(simple.symbol, 'ACME');
  assert.equal(simple.historicalAlias, null);
});

test('parseNumber distinguishes percentage points vs Excel fractions', () => {
  assert.equal(parseNumber('0.25', { isPercent: true }), 25);
  assert.equal(parseNumber('25%', { isPercent: true }), 25);
  assert.equal(parseNumber('-0.425', { isPercent: true }), -42.5);
  assert.equal(parseNumber('N/A', { isPercent: true }), null);
  assert.equal(parseNumber('$1,234.50'), 1234.5);
});

test('convertWorkbookToVidenImport maps synthetic 12-tab workbook, detects duplicates, and joins by symbol', () => {
  const sheets = new Map();
  sheets.set('Overview', [
    ['Section', 'Value'],
    ['Data as of', 'Monday, December 21, 2026 close']
  ]);
  sheets.set('All Data', [
    [
      'Rank', 'Ticker', 'Top 20 Priority #', 'Stock', 'Theme', 'Currency',
      'Price', 'ATH', 'History Since', 'Off ATH %', 'Upside to ATH %',
      'P/E (TTM)', '5Y Avg P/E', 'Forward P/E', 'P/E vs 5Y Avg %', 'PEG',
      'Revenue YoY %', 'EPS YoY %', 'FCF Yield %', 'Debt/EBITDA',
      'RSI-14', '50D MA', '200D MA', '% vs 200D MA',
      'Conviction Rating (1-10)', 'Signal Flag', 'Verdict', 'Technical Assessment',
      'Initial Buy Zone (with anchor)', 'Aggressive Buy Zone (with anchor)', 'Risk Level'
    ],
    [
      '1', 'SYNA', '1', 'Synthetic Grid Corp', 'Grid Equipment', 'USD',
      '$100.00', '$150.00', '2010', '-0.3333', '0.50',
      '18.0', '24.0', '15.0', '-0.25', '1.1',
      '0.18', '0.22', '0.045', '1.5',
      '38.5', '105.0', '98.0', '0.02',
      '8.5', 'Green — Active', 'Strong balance sheet', 'Near 200D support',
      '$96.04 - $99.96 (200D MA)', '$82.00 - $85.00 (52w low)', 'Medium'
    ],
    [
      '2', 'OLDALIAS (SYNEU.DE)', '', 'Synthetic Euro Power', 'Transmission', 'EUR',
      '45.20', '60.00', '2018', '-0.2467', '0.3274',
      'n/a', 'n/a', 'n/a', 'n/a', 'n/a',
      'n/a', 'n/a', 'n/a', 'n/a',
      '44.0', '46.0', '44.5', '0.015',
      '7.0', 'Yellow — Watch', 'Foreign price only', 'Consolidating',
      '€43.61 - €45.20 (200D MA)', 'N/A', 'Medium-High'
    ]
  ]);
  sheets.set('Deep Dives', [
    ['Section', 'SYNA'],
    ['Competitive Moat', 'Synthetic wide moat note'],
    ['Opposing Thesis', 'Synthetic bear risk note']
  ]);
  sheets.set('Scorecards', [
    ['Criterion', 'SYNA'],
    ['Moat & Pricing Power', '8.5'],
    ['Balance Sheet', '9.0']
  ]);
  sheets.set('Scenario Models', [
    ['Preamble text explaining FY2030 model methodology'],
    ['Ticker', 'Company', 'Current Price', 'Scenario', '2030E Revenue ($B)', 'Net Margin %', '2030E EPS', 'Exit P/E', 'Target Price', 'Total Return %', '4Y CAGR %'],
    ['SYNA', 'Synthetic Grid Corp', '$100', 'Base', '15.0', '0.20', '6.00', '22', '$132.00', '0.32', '0.072']
  ]);

  const out = convertWorkbookToVidenImport(sheets, { listName: 'Synthetic List' });
  assert.equal(out.marketDate, '2026-12-21');
  assert.equal(out.records.length, 2);
  assert.equal(out.lists.length, 2); // Main + Top Priorities
  assert.equal(out.validation.duplicateSymbols.length, 0);

  const a = out.records.find((r) => r.symbol === 'SYNA');
  assert.equal(a.price, 100);
  assert.equal(a.growth, 18);
  assert.equal(a.fcf, 4.5);
  assert.deepEqual(a.research.dive[0], ['Competitive Moat', 'Synthetic wide moat note']);
  assert.equal(a.research.scores.length, 2);
  assert.equal(a.research.scenarios.length, 1);

  const eu = out.records.find((r) => r.symbol === 'SYNEU.DE');
  assert.equal(eu.currency, 'EUR');
  assert.equal(eu.historicalAlias, 'OLDALIAS');
  assert.equal(eu.pe, undefined);
});
