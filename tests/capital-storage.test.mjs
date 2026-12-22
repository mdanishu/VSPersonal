import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../public/capital/storage.js');
const M = require('../public/capital/math.js');

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    keys: () => Array.from(map.keys())
  };
}

test('viden.capital.v1 migrates cleanly to v2, writes backup first, and preserves unknown fields & notes', () => {
  const v1Payload = {
    lists: [{ name: 'Core List', symbols: ['SYNA'], checked: '2026-12-20' }],
    data: {
      SYNA: {
        price: 100,
        date: '2026-12-20',
        target: 92,
        note: 'Manual research note',
        customExtraField: 'preserve-me',
        research: { date: '2026-12-20', verdict: 'Solid' }
      }
    },
    index: 0,
    auto: true,
    legacyCustomRootFlag: 42
  };
  const store = createMockStorage({ [S.V1_KEY]: JSON.stringify(v1Payload) });
  const boot = S.loadAndMigrateState(store);

  assert.equal(boot.migratedFromV1, true);
  assert.ok(boot.backupKey && boot.backupKey.startsWith('viden.capital.v1.backup.'));
  assert.equal(store.getItem(boot.backupKey), JSON.stringify(v1Payload));
  assert.equal(boot.state.schemaVersion, 2);
  assert.equal(boot.state.settings.autoRefreshWeekday, true);
  assert.equal(boot.state.legacyCustomRootFlag, 42);
  assert.equal(boot.state.data.SYNA.target, 92);
  assert.equal(boot.state.data.SYNA.note, 'Manual research note');
  assert.equal(boot.state.data.SYNA.customExtraField, 'preserve-me');
  assert.equal(boot.state.data.SYNA.userEdits.target, 92);
});

test('partial CSV import preserves deep dives, newer prices, and personal notes, and guards currency mismatches', () => {
  let state = S.defaultState();
  state.data.SYNA = {
    symbol: 'SYNA',
    currency: 'USD',
    price: 105,
    date: '2026-12-21',
    target: 90,
    note: 'Keep my private note',
    userEdits: { target: 90, note: 'Keep my private note', tags: ['Core'], pinned: true },
    research: {
      date: '2026-12-21',
      verdict: 'Strong',
      dive: [['Moat', 'Existing deep dive text']],
      scenarios: [['Base', 12, 0.2, 6, 20, 120]]
    }
  };
  state.lists[0].symbols = ['SYNA'];

  // Older partial CSV + currency mismatch on SYNB
  const csv = [
    'Rank,Ticker,Top 20 Priority #,Stock,Theme,Currency,Price,ATH,History Since,Off ATH %,Upside to ATH %,P/E (TTM),5Y Avg P/E,Forward P/E,P/E vs 5Y Avg %,PEG,Revenue YoY %,EPS YoY %,FCF Yield %,Debt/EBITDA,RSI-14,50D MA,200D MA,% vs 200D MA,Conviction Rating (1-10),Signal Flag,Verdict,Technical Assessment,Initial Buy Zone (with anchor),Aggressive Buy Zone (with anchor),Risk Level',
    '1,"SYNA",1,"Synth A, Inc.",Grid,USD,$99.00,$140.00,2015,-0.29,0.41,18,24,15,-0.25,1.0,0.18,0.20,0.04,1.2,40,101,98,0.01,8.5,Green,CSV Verdict,Neutral,$96 - $98 (200D),N/A,Medium',
    '2,"OLD (SYNEU.DE)",,"Synth EU",Power,EUR,50.00,60.00,2019,-0.17,0.20,n/a,n/a,n/a,n/a,n/a,n/a,n/a,n/a,n/a,45,49,48,0.04,7.0,Yellow,Foreign,Neutral,€47 - €49 (200D),N/A,Medium'
  ].join('\n');

  const payload = S.parseCsvToImportPayload(csv, '2026-12-19');
  const { state: next, preview } = S.applyImportMerge(state, payload, { overwriteUserEdits: false });

  assert.equal(preview.added, 1); // SYNEU.DE added
  // SYNA had newer date 2026-12-21, so 2026-12-19 CSV did NOT overwrite price or erase deep dive/notes!
  assert.equal(next.data.SYNA.price, 105);
  assert.equal(next.data.SYNA.note, 'Keep my private note');
  assert.equal(next.data.SYNA.research.dive[0][1], 'Existing deep dive text');
  assert.equal(next.data.SYNEU?.historicalAlias ?? next.data['SYNEU.DE'].historicalAlias, 'OLD');
  assert.equal(next.data['SYNEU.DE'].currency, 'EUR');
});

test('offline HTML export enforces zero-network CSP and escapes HTML tags', () => {
  const state = S.defaultState();
  state.lists[0].symbols = ['SYNA'];
  state.data.SYNA = {
    symbol: 'SYNA',
    currency: 'USD',
    price: 50,
    date: '2026-12-21',
    note: '<script>alert("xss")</script>'
  };
  const html = S.buildOfflineHtmlExport(state, M);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;alert/);
});

test('synthetic demo payload populates multi-currency, unprofitable, and Growth-at-a-Discount fixtures', () => {
  const demo = S.buildSyntheticDemoPayload();
  assert.equal(demo.records.length, 6);
  const eur = demo.records.find((r) => r.currency === 'EUR');
  assert.ok(eur && eur.historicalAlias);
  const unprofitable = demo.records.find((r) => r.pe === null);
  assert.ok(unprofitable);
  const gadPassers = demo.records.filter((r) => {
    const row = {
      ...r,
      off: M.signedDrawdownPct(r.price, r.ath),
      discount: M.peDiscountPct(r.pe, r.pe5)
    };
    return M.evaluateGrowthAtDiscount(row).passed;
  });
  assert.ok(gadPassers.length >= 2, 'Expected at least 2 synthetic demo companies to pass Growth at a Discount');
});
