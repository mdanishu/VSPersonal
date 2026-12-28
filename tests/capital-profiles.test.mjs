import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const storage = require('../public/capital/storage.js');

const rootDir = process.cwd();
const profilesPath = path.join(rootDir, 'public/capital/business-profiles.json');
const researchPath = path.join(rootDir, 'public/capital/research-data.json');

const profilesPayload = JSON.parse(fs.readFileSync(profilesPath, 'utf8'));
const researchPayload = JSON.parse(fs.readFileSync(researchPath, 'utf8'));
const demoPayload = storage.buildSyntheticDemoPayload();

test('business-profiles.json covers all 59 watchlist businesses (57 + REGN/LLY) and 6 synthetic demo fixtures', () => {
  assert.equal(profilesPayload.version, 1);
  assert.ok(profilesPayload.profiles && typeof profilesPayload.profiles === 'object');

  const profiles = profilesPayload.profiles;
  const normKey = (s) => {
    const res = storage.normalizeSymbol(s);
    return typeof res === 'string' ? res : res.symbol;
  };
  const watchlistSymbols = researchPayload.records.map((r) => normKey(r.symbol));
  const demoSymbols = demoPayload.records.map((r) => normKey(r.symbol));

  assert.equal(watchlistSymbols.length, 59);
  assert.ok(watchlistSymbols.includes('REGN') && watchlistSymbols.includes('LLY'));
  assert.equal(demoSymbols.length, 6);

  for (const sym of [...watchlistSymbols, ...demoSymbols]) {
    assert.ok(profiles[sym], `Missing business profile for ${sym}`);
  }
});

test('every business profile meets qualitative, vertical, and segment economics invariants', () => {
  const profiles = profilesPayload.profiles;
  const rawText = JSON.stringify(profilesPayload);

  // Guard against accidental private email or Google Drive ID leaks
  assert.equal(/[A-Z0-9._%+-]+@gmail\.com/i.test(rawText), false, 'Unexpected email found in business-profiles.json');
  assert.equal(/1Ye9Y5dmIg5kauAqzzg9x0j1rnAc0LQQWT1Em_3EpVtk/.test(rawText), false, 'Unexpected Drive sheet ID found');

  for (const [sym, p] of Object.entries(profiles)) {
    assert.ok(typeof p.name === 'string' && p.name.length >= 3, `${sym}: missing name`);
    assert.ok(typeof p.basis === 'string' && p.basis.length >= 10, `${sym}: missing basis provenance`);
    assert.ok(typeof p.overview === 'string' && p.overview.length >= 140, `${sym}: overview too short`);
    assert.ok(Array.isArray(p.verticals) && p.verticals.length >= 2, `${sym}: verticals < 2`);
    assert.ok(typeof p.businessModel === 'string' && p.businessModel.length >= 40, `${sym}: missing businessModel`);
    assert.ok(typeof p.costStructure === 'string' && p.costStructure.length >= 40, `${sym}: missing costStructure`);
    assert.ok(Array.isArray(p.keyDrivers) && p.keyDrivers.length >= 3, `${sym}: keyDrivers < 3`);
    assert.ok(typeof p.thesisRole === 'string' && p.thesisRole.length >= 25, `${sym}: missing thesisRole`);
    assert.ok(Array.isArray(p.segments) && p.segments.length >= 1, `${sym}: missing segments`);

    const revNums = p.segments.map((s) => s.revenueSharePct).filter((v) => typeof v === 'number');
    if (revNums.length > 0) {
      const revSum = revNums.reduce((a, b) => a + b, 0);
      assert.ok(revSum >= 98 && revSum <= 102, `${sym}: revenueSharePct sum ${revSum} not ~100%`);
    }

    const profNums = p.segments.map((s) => s.profitSharePct).filter((v) => typeof v === 'number');
    if (profNums.length > 0) {
      const profSum = profNums.reduce((a, b) => a + b, 0);
      assert.ok(profSum >= 95 && profSum <= 105, `${sym}: profitSharePct sum ${profSum} not ~100%`);
    }

    for (const seg of p.segments) {
      assert.ok(typeof seg.name === 'string' && seg.name.length >= 3, `${sym}: segment missing name`);
      assert.ok(typeof seg.marginLabel === 'string' && seg.marginLabel.length >= 4, `${sym}: segment missing marginLabel`);
      assert.ok(typeof seg.growthProfile === 'string' && seg.growthProfile.length >= 10, `${sym}: segment missing growthProfile`);
      assert.ok(typeof seg.costProfile === 'string' && seg.costProfile.length >= 10, `${sym}: segment missing costProfile`);
      assert.ok(typeof seg.description === 'string' && seg.description.length >= 25, `${sym}: segment missing description`);
    }
  }
});

test('pre-revenue and private profiles are transparently labeled without fabricated metrics', () => {
  const oklo = profilesPayload.profiles.OKLO;
  assert.match(oklo.basis, /Pre-Revenue/i);
  assert.ok(oklo.segments.every((s) => s.revenueSharePct === null && s.profitSharePct === null));

  const spcx = profilesPayload.profiles.SPCX;
  assert.match(spcx.basis, /Private/i);

  const ant = profilesPayload.profiles.ANT;
  assert.match(ant.basis, /Private/i);
  assert.ok(ant.segments.every((s) => s.profitSharePct === null));
});
