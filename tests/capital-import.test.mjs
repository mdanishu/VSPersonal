import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeInstrument,
  parseNumber,
  parseIsoDate,
  parsePercentStyleIndices,
  convertWorkbookToVidenImport,
  enrichImportFromMarketFiles
} from '../scripts/capital/import-workbook.mjs';

test('normalizeInstrument handles historical alias SMNEY (ENR.DE) without splicing listings', () => {
  const parsed = normalizeInstrument('SMNEY (ENR.DE)');
  assert.equal(parsed.symbol, 'ENR.DE');
  assert.equal(parsed.historicalAlias, 'SMNEY');

  const simple = normalizeInstrument('acMe');
  assert.equal(simple.symbol, 'ACME');
  assert.equal(simple.historicalAlias, null);
});

test('parseNumber and styles.xml distinguish >500% Excel percent fractions and ISO-8601 timestamps', () => {
  assert.equal(parseNumber('0.25', { isPercent: true }), 25);
  assert.equal(parseNumber('25%', { isPercent: true }), 25);
  assert.equal(parseNumber('965.9%', { isPercent: true }), 965.9);
  assert.equal(parseNumber('-0.425', { isPercent: true }), -42.5);
  assert.equal(parseNumber('N/A', { isPercent: true }), null);
  assert.equal(parseNumber('$1,234.50'), 1234.5);

  assert.equal(parseIsoDate('2026-12-21T00:00:00Z'), '2026-12-21');
  assert.equal(parseIsoDate('Monday, 2026-12-21 close'), '2026-12-21');

  const sampleStyles = `<?xml version="1.0"?><styleSheet>
    <numFmts count="2"><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="172" formatCode="+0.0%;-0.0%"/></numFmts>
    <cellXfs count="4">
      <xf numFmtId="0" xfId="0"/>
      <xf numFmtId="165" xfId="0" applyNumberFormat="1"/>
      <xf numFmtId="164" xfId="0"><alignment horizontal="right"/></xf>
      <xf numFmtId="172" xfId="0" applyNumberFormat="1"/>
    </cellXfs>
  </styleSheet>`;
  const pctIdx = parsePercentStyleIndices(sampleStyles);
  assert.equal(pctIdx.has(0), false);
  assert.equal(pctIdx.has(1), true);
  assert.equal(pctIdx.has(2), false);
  assert.equal(pctIdx.has(3), true);
});

test('convertWorkbookToVidenImport maps synthetic 12-tab workbook, separates scorecard summary, and allows safe market enrichment', () => {
  const sheets = new Map();
  sheets.set('Overview', [
    ['Section', 'Value'],
    ['Data as of', 'Monday, 2026-12-21 close']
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
      '0.18', '658.4%', '0.045', '1.5',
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
  sheets.set('Master Ranked', [
    ['Rank', 'Ticker', 'Price', 'Currency'],
    ['1', 'SYNA', '$100.00', 'USD'],
    ['2', 'OLDALIAS (SYNEU.DE)', '45.20', 'EUR']
  ]);
  sheets.set('Deep Dives', [
    ['Section', 'SYNA'],
    ['Competitive Moat', 'Synthetic wide moat note'],
    ['Opposing Thesis', 'Synthetic bear risk note']
  ]);
  sheets.set('Scorecards', [
    ['Criterion', 'SYNA'],
    ['Moat & Pricing Power', '8.5'],
    ['Balance Sheet', '9.0'],
    ['Average of 10 criteria', '8.75'],
    ['Conviction Rating from Master Ranked', '8.5']
  ]);
  sheets.set('Scenario Models', [
    ['Preamble text explaining FY2030 model methodology'],
    ['Ticker', 'Company', 'Current Price', 'Scenario', '2030E Revenue ($B)', 'Net Margin %', '2030E EPS', 'Exit P/E', 'Target Price', 'Total Return %', '4Y CAGR %', '$10,000 Value'],
    ['SYNA', 'Synthetic Grid Corp', '$100', 'Base', '15.0', '0.20', '6.00', '22', '$132.00', '0.32', '0.072', '$13,200']
  ]);

  const out = convertWorkbookToVidenImport(sheets, { listName: 'Synthetic List' });
  assert.equal(out.marketDate, '2026-12-21');
  assert.equal(out.records.length, 2);
  assert.equal(out.lists.length, 2);
  assert.equal(out.validation.duplicateSymbols.length, 0);
  assert.equal(out.validation.crossTabMismatches.length, 0);

  const a = out.records.find((r) => r.symbol === 'SYNA');
  assert.equal(a.price, 100);
  assert.equal(a.growth, 18);
  assert.equal(a.epsGrowth, 658.4);
  assert.equal(a.fcf, 4.5);
  assert.deepEqual(a.research.dive[0], ['Competitive Moat', 'Synthetic wide moat note']);
  assert.equal(a.research.scores.length, 2);
  assert.equal(a.research.scorecardSummary.average, 8.75);
  assert.equal(a.research.scorecardSummary.convictionRating, 8.5);
  assert.equal(a.research.scenarios.length, 1);
  assert.equal(a.research.scenarioDetails[0].value10k, 13200);

  // Market-only enrichment ignores any sensitive account/order/position keys & filters glitch highs
  enrichImportFromMarketFiles(out, {
    rhRaw: {
      account: { buying_power: 999999, email: 'private@example.com' },
      positions: [{ symbol: 'SYNA', quantity: 500 }],
      fundamentals: {
        results: [
          {
            symbol: 'SYNA',
            low_52_weeks: '81.20',
            high_52_weeks: '149.50',
            market_cap: '22500000000',
            shares_outstanding: '225000000',
            dividend_yield: '1.25',
            sector: 'Industrials',
            account_id: 'SECRET-ACCT'
          }
        ]
      },
      daily: [
        {
          results: [
            {
              symbol: 'SYNA',
              bars: [
                { begins_at: '2026-12-18T00:00:00Z', open_price: '96', high_price: '99999', low_price: '95', close_price: '97.5', volume: 100000, interpolated: false },
                { begins_at: '2026-12-21T00:00:00Z', open_price: '98', high_price: '101', low_price: '97', close_price: '100', volume: 120000, interpolated: false }
              ]
            }
          ]
        }
      ]
    }
  });
  assert.equal(a.low52, 81.2);
  assert.equal(a.marketCap, 22500000000);
  assert.equal(a.previousClose, 97.5);
  assert.equal(a.previousDate, '2026-12-18');
  assert.equal(a.ohlcv[0][2], 97.5); // glitch high 99999 sanitized to close
  assert.equal(JSON.stringify(out).includes('SECRET-ACCT'), false);
  assert.equal(JSON.stringify(out).includes('buying_power'), false);

  const eu = out.records.find((r) => r.symbol === 'SYNEU.DE');
  assert.equal(eu.currency, 'EUR');
  assert.equal(eu.historicalAlias, 'OLDALIAS');
  assert.equal(eu.pe, undefined);
});
