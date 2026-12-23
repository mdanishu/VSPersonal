#!/usr/bin/env node
/**
 * Viden Capital — Local Full-Workbook XLSX Importer (Zero External Dependencies)
 *
 * Usage:
 *   node scripts/capital/import-workbook.mjs --in /path/to/private-workbook.xlsx --out /path/to/private-import.json [--list-name "Research Watchlist"]
 *
 * Privacy guarantee:
 *   Runs 100% locally. Keep all private input workbooks and generated JSON exports
 *   OUTSIDE this public git repository. Never commit private watchlists or notes.
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// Minimal pure-Node ZIP (Deflate/Store) reader for XLSX files
// ---------------------------------------------------------------------------
function readZipEntries(buffer) {
  const entries = new Map();
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid XLSX/ZIP file: EOCD signature not found.');

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (buffer.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error('Corrupt ZIP central directory.');
    }
    const method = buffer.readUInt16LE(cdOffset + 10);
    const compSize = buffer.readUInt32LE(cdOffset + 20);
    const nameLen = buffer.readUInt16LE(cdOffset + 28);
    const extraLen = buffer.readUInt16LE(cdOffset + 30);
    const commentLen = buffer.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buffer.readUInt32LE(cdOffset + 42);
    const name = buffer.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
    cdOffset += 46 + nameLen + extraLen + commentLen;

    const lNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const rawData = buffer.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      entries.set(name, rawData);
    } else if (method === 8) {
      entries.set(name, inflateRawSync(rawData));
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }
  }
  return entries;
}

function decodeXmlEntities(str) {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function colLettersToIndex(letters) {
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseSharedStrings(xml) {
  const out = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml))) {
    const inner = m[1];
    let text = '';
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm;
    while ((tm = tRe.exec(inner))) {
      text += decodeXmlEntities(tm[1]);
    }
    out.push(text);
  }
  return out;
}

export function parsePercentStyleIndices(stylesXml) {
  const percentStyleIndices = new Set();
  if (!stylesXml) return percentStyleIndices;

  // Built-in Excel percent format IDs (9 = "0%", 10 = "0.00%")
  const percentFmtIds = new Set([9, 10]);
  const numFmtRe = /<numFmt\b([^>]+)\/?>/g;
  let nm;
  while ((nm = numFmtRe.exec(stylesXml))) {
    const attrs = nm[1];
    const idMatch = attrs.match(/\bnumFmtId="(\d+)"/);
    const codeMatch = attrs.match(/\bformatCode="([^"]+)"/);
    if (idMatch && codeMatch && decodeXmlEntities(codeMatch[1]).includes('%')) {
      percentFmtIds.add(Number(idMatch[1]));
    }
  }

  const cellXfsMatch = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
  if (cellXfsMatch) {
    const xfRe = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g;
    let xm;
    let idx = 0;
    while ((xm = xfRe.exec(cellXfsMatch[1]))) {
      const idMatch = xm[1].match(/\bnumFmtId="(\d+)"/);
      if (idMatch && percentFmtIds.has(Number(idMatch[1]))) {
        percentStyleIndices.add(idx);
      }
      idx += 1;
    }
  }
  return percentStyleIndices;
}

function parseSheetRows(xml, sharedStrings, percentStyleIndices = new Set()) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const rowXml = rm[1];
    const cells = [];
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\/>/g;
    let cm;
    while ((cm = cellRe.exec(rowXml))) {
      const attrs = cm[1] ?? cm[3] ?? '';
      const body = cm[2] ?? '';
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/);
      if (!refMatch) continue;
      const colIdx = colLettersToIndex(refMatch[1]);
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const cellType = typeMatch ? typeMatch[1] : '';
      const styleMatch = attrs.match(/\bs="(\d+)"/);
      const styleIdx = styleMatch ? Number(styleMatch[1]) : -1;

      let val = '';
      if (cellType === 'inlineStr') {
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm;
        while ((tm = tRe.exec(body))) val += decodeXmlEntities(tm[1]);
      } else {
        const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        if (vMatch) {
          const rawVal = decodeXmlEntities(vMatch[1]);
          if (cellType === 's') {
            val = sharedStrings[Number(rawVal)] ?? '';
          } else if (
            (!cellType || cellType === 'n') &&
            percentStyleIndices.has(styleIdx) &&
            Number.isFinite(Number(rawVal))
          ) {
            // Exact Excel percentage-formatted numeric cell: always scale decimal fraction * 100
            val = `${Number((Number(rawVal) * 100).toFixed(4))}%`;
          } else {
            val = rawVal;
          }
        }
      }
      while (cells.length <= colIdx) cells.push('');
      cells[colIdx] = String(val).trim();
    }
    if (cells.some((c) => c !== '')) {
      rows.push(cells);
    }
  }
  return rows;
}

export function readXlsxWorkbook(buffer) {
  const entries = readZipEntries(buffer);
  const wbXml = entries.get('xl/workbook.xml')?.toString('utf8');
  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8');
  if (!wbXml || !relsXml) throw new Error('Invalid XLSX structure: missing workbook.xml or relationships.');

  const sharedStrings = entries.has('xl/sharedStrings.xml')
    ? parseSharedStrings(entries.get('xl/sharedStrings.xml').toString('utf8'))
    : [];

  const percentStyleIndices = entries.has('xl/styles.xml')
    ? parsePercentStyleIndices(entries.get('xl/styles.xml').toString('utf8'))
    : new Set();

  const relMap = new Map();
  const relRe = /<Relationship\b([^>]+)\/?>/g;
  let relm;
  while ((relm = relRe.exec(relsXml))) {
    const id = relm[1].match(/\bId="([^"]+)"/)?.[1];
    const target = relm[1].match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) relMap.set(id, target.replace(/^\/+/, ''));
  }

  const sheets = new Map();
  const sheetRe = /<sheet\b([^>]+)\/?>/g;
  let sm;
  while ((sm = sheetRe.exec(wbXml))) {
    const name = decodeXmlEntities(sm[1].match(/\bname="([^"]+)"/)?.[1] || '');
    const rid = sm[1].match(/\br:id="([^"]+)"/)?.[1];
    const target = relMap.get(rid);
    if (!name || !target) continue;
    const entryPath = target.startsWith('xl/') ? target : `xl/${target}`;
    const sheetBuf = entries.get(entryPath);
    if (!sheetBuf) continue;
    sheets.set(name, parseSheetRows(sheetBuf.toString('utf8'), sharedStrings, percentStyleIndices));
  }
  return sheets;
}

// ---------------------------------------------------------------------------
// Normalization & Validation Helpers
// ---------------------------------------------------------------------------
export function normalizeHeader(h) {
  return String(h || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeInstrument(rawTicker) {
  const raw = String(rawTicker || '').trim();
  const paren = raw.match(/^([A-Z0-9.-]+)\s*\(([A-Z0-9.-]+)\)$/i);
  if (paren) {
    return {
      symbol: paren[2].toUpperCase(),
      historicalAlias: paren[1].toUpperCase(),
      rawTicker: raw
    };
  }
  const clean = raw.toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(clean)) {
    throw new Error(`Invalid ticker symbol: "${raw}"`);
  }
  return { symbol: clean, historicalAlias: null, rawTicker: raw };
}

export function parseNumber(raw, { isPercent = false } = {}) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || /^(n\/a|na|—|-|null|none)$/i.test(s)) return null;
  const hasPct = s.includes('%');
  const cleaned = s.replace(/[$€£¥,%xX,\s]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  // In workbook numeric cells, percentages are often stored as decimal fractions (e.g., -0.419 = -41.9%)
  // while formatted strings carry '%'. Convert fractions to percentage points cleanly.
  if (isPercent && !hasPct) {
    return Math.abs(n) <= 5 ? Number((n * 100).toFixed(4)) : Number(n.toFixed(4));
  }
  return Number(n.toFixed(4));
}

export function parseIsoDate(raw) {
  const s = String(raw || '').trim();
  const match = s.match(/(?:^|[^\d])(\d{4}-\d{2}-\d{2})(?:[^\d]|$)/);
  if (match) return match[1];
  // Excel serial date fallback (days since 1899-12-30)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Number(s);
    if (serial > 20000 && serial < 80000) {
      const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000;
      return new Date(ms).toISOString().slice(0, 10);
    }
  }
  return null;
}

function buildHeaderIndex(headerRow) {
  const map = new Map();
  headerRow.forEach((h, idx) => {
    const norm = normalizeHeader(h);
    if (norm && !map.has(norm)) map.set(norm, idx);
  });
  return map;
}

function pickCell(row, hIdx, candidates) {
  for (const cand of candidates) {
    const idx = hIdx.get(normalizeHeader(cand));
    if (idx !== undefined && idx < row.length) {
      const val = row[idx];
      if (val !== undefined && val !== '') return val;
    }
  }
  return '';
}

function parseZoneBounds(raw) {
  const s = String(raw || '').trim();
  if (!s || /^(n\/a|na|—|-)$/i.test(s)) return null;
  const bandPart = s.split('(')[0];
  const nums = bandPart.match(/[\d,.]+/g)?.map((x) => Number(x.replace(/,/g, ''))).filter(Number.isFinite);
  if (!nums || nums.length < 2) return null;
  const anchorMatch = s.match(/\(([^)]+)\)/);
  const low = nums[0];
  const high = nums[1];
  if (low > high) return null; // Reject inverted bands
  return { low, high, anchor: anchorMatch ? anchorMatch[1].trim() : null, text: s };
}

export function convertWorkbookToVidenImport(sheets, { listName = 'Imported Research Watchlist' } = {}) {
  const warnings = [];
  const validation = {
    duplicateSymbols: [],
    currencyMismatches: [],
    invertedZones: [],
    aliasMappings: [],
    tabCounts: {}
  };

  // 1. Overview tab -> true market close date & context
  let marketDate = null;
  const overviewMeta = {};
  const overviewRows = sheets.get('Overview') || [];
  validation.tabCounts.Overview = overviewRows.length;
  for (const row of overviewRows.slice(1)) {
    const k = String(row[0] || '').trim();
    const v = String(row[1] || '').trim();
    if (!k) continue;
    overviewMeta[k] = v;
    if (/data as of/i.test(k)) {
      const parsed = parseIsoDate(v);
      if (parsed) marketDate = parsed;
    }
  }
  if (!marketDate) {
    warnings.push('Could not extract ISO "Data as of" market date from Overview; falling back to 2026-12-21.');
    marketDate = '2026-12-21';
  }

  // 2. All Data tab (31 columns mapped by normalized headers)
  const allDataRows = sheets.get('All Data') || [];
  if (allDataRows.length < 2) {
    throw new Error('Workbook is missing the "All Data" tab or has no company rows.');
  }
  const adHeaders = buildHeaderIndex(allDataRows[0]);
  const recordsBySymbol = new Map();
  const orderedSymbols = [];

  for (let i = 1; i < allDataRows.length; i += 1) {
    const r = allDataRows[i];
    const rawTicker = pickCell(r, adHeaders, ['Ticker', 'Symbol']);
    if (!rawTicker) continue;

    const inst = normalizeInstrument(rawTicker);
    if (recordsBySymbol.has(inst.symbol)) {
      validation.duplicateSymbols.push(inst.symbol);
      warnings.push(`Duplicate symbol "${inst.symbol}" skipped at All Data row ${i + 1}.`);
      continue;
    }
    if (inst.historicalAlias) {
      validation.aliasMappings.push({
        symbol: inst.symbol,
        historicalAlias: inst.historicalAlias,
        note: 'Preserved primary listing currency and history boundary without splicing OTC alias.'
      });
    }

    const currency = (pickCell(r, adHeaders, ['Currency', 'CCY']) || 'USD').toUpperCase();
    const price = parseNumber(pickCell(r, adHeaders, ['Price']));
    const ath = parseNumber(pickCell(r, adHeaders, ['ATH']));
    const historySince = parseIsoDate(pickCell(r, adHeaders, ['History Since']));
    const pe = parseNumber(pickCell(r, adHeaders, ['P/E (TTM)', 'Current P/E', 'P/E']));
    const pe5 = parseNumber(pickCell(r, adHeaders, ['5Y Avg P/E']));
    const forward = parseNumber(pickCell(r, adHeaders, ['Forward P/E']));
    const peg = parseNumber(pickCell(r, adHeaders, ['PEG']));
    const growth = parseNumber(pickCell(r, adHeaders, ['Revenue YoY %']), { isPercent: true });
    const epsGrowth = parseNumber(pickCell(r, adHeaders, ['EPS YoY %']), { isPercent: true });
    const fcf = parseNumber(pickCell(r, adHeaders, ['FCF Yield %']), { isPercent: true });
    const debt = parseNumber(pickCell(r, adHeaders, ['Debt/EBITDA']));
    const rsi = parseNumber(pickCell(r, adHeaders, ['RSI-14']));
    const ma50 = parseNumber(pickCell(r, adHeaders, ['50D MA']));
    const ma200 = parseNumber(pickCell(r, adHeaders, ['200D MA']));
    const rank = parseNumber(pickCell(r, adHeaders, ['Rank']));
    const top20 = parseNumber(pickCell(r, adHeaders, ['Top 20 Priority #']));
    const rating = parseNumber(pickCell(r, adHeaders, ['Conviction Rating (1-10)', 'Conviction Rating']));
    const name = pickCell(r, adHeaders, ['Stock', 'Company']);
    const theme = pickCell(r, adHeaders, ['Theme', 'Sector']);
    const signal = pickCell(r, adHeaders, ['Signal Flag']);
    const verdict = pickCell(r, adHeaders, ['Verdict']);
    const assessment = pickCell(r, adHeaders, ['Technical Assessment']);
    const initial = pickCell(r, adHeaders, ['Initial Buy Zone (with anchor)', 'Initial Buy Zone']);
    const aggressive = pickCell(r, adHeaders, ['Aggressive Buy Zone (with anchor)', 'Aggressive Buy Zone']);
    const risk = pickCell(r, adHeaders, ['Risk Level']);

    const initialParsed = parseZoneBounds(initial);
    const aggressiveParsed = parseZoneBounds(aggressive);
    if (initial && !/^(n\/a|na|—|-)$/i.test(initial) && !initialParsed) {
      validation.invertedZones.push({ symbol: inst.symbol, field: 'initial', raw: initial });
    }
    if (aggressive && !/^(n\/a|na|—|-)$/i.test(aggressive) && !aggressiveParsed) {
      validation.invertedZones.push({ symbol: inst.symbol, field: 'aggressive', raw: aggressive });
    }

    const rec = {
      symbol: inst.symbol,
      ...(inst.historicalAlias ? { historicalAlias: inst.historicalAlias } : {}),
      currency,
      date: marketDate,
      asOf: marketDate,
      priceSource: 'Workbook Snapshot',
      source: 'Workbook Snapshot',
      ...(price !== null ? { price } : {}),
      ...(ath !== null ? { ath, athDate: marketDate, ...(historySince ? { historySince } : {}) } : {}),
      ...(pe !== null ? { pe } : {}),
      ...(pe5 !== null ? { pe5 } : {}),
      ...(forward !== null ? { forward } : {}),
      ...(peg !== null ? { peg } : {}),
      ...(growth !== null ? { growth } : {}),
      ...(epsGrowth !== null ? { epsGrowth } : {}),
      ...(fcf !== null ? { fcf } : {}),
      ...(debt !== null ? { debt } : {}),
      ...(rsi !== null ? { rsi } : {}),
      ...(ma50 !== null ? { ma50 } : {}),
      ...(ma200 !== null ? { ma200 } : {}),
      provenance: {
        price: { kind: 'reported', date: marketDate, source: 'Workbook Snapshot' },
        fundamentals: { kind: 'reported', date: marketDate, source: 'Workbook Snapshot' },
        estimates: { kind: 'estimated', date: marketDate, source: 'Workbook Snapshot (Consensus)' }
      },
      research: {
        date: marketDate,
        detailDate: marketDate,
        base: price,
        rank,
        ...(top20 !== null ? { top20 } : {}),
        name,
        theme,
        currency,
        rating,
        signal,
        verdict,
        assessment,
        initial: initial || 'n/a',
        aggressive: aggressive || 'n/a',
        initialZone: initialParsed,
        aggressiveZone: aggressiveParsed,
        risk,
        ...(inst.historicalAlias ? { historicalAlias: inst.historicalAlias } : {})
      }
    };

    recordsBySymbol.set(inst.symbol, rec);
    orderedSymbols.push(inst.symbol);
  }
  validation.tabCounts['All Data'] = orderedSymbols.length;

  // 3. Cross-check complementary tabs by normalized symbol (never row position)
  const crossTabMismatches = [];
  for (const tabName of ['Master Ranked', 'Financial Health', 'Technicals', 'Historical Valuation']) {
    const tabRows = sheets.get(tabName) || [];
    if (tabRows.length < 2) continue;
    const tIdx = buildHeaderIndex(tabRows[0]);
    let joined = 0;
    for (const r of tabRows.slice(1)) {
      const rawTicker = pickCell(r, tIdx, ['Ticker', 'Symbol']);
      if (!rawTicker) continue;
      let symbol;
      try {
        symbol = normalizeInstrument(rawTicker).symbol;
      } catch {
        continue;
      }
      const rec = recordsBySymbol.get(symbol);
      if (!rec) continue;
      joined += 1;

      const tCcy = pickCell(r, tIdx, ['Currency']);
      if (tCcy && tCcy.toUpperCase() !== rec.currency) {
        validation.currencyMismatches.push({ symbol, allData: rec.currency, [tabName]: tCcy });
      }
      const tPrice = parseNumber(pickCell(r, tIdx, ['Price', 'Current Price']));
      if (tPrice !== null && rec.price !== undefined && Math.abs(tPrice - rec.price) > 0.05) {
        crossTabMismatches.push({ symbol, tab: tabName, field: 'price', allData: rec.price, tabVal: tPrice });
      }
      if (tabName === 'Historical Valuation') {
        const hs = parseIsoDate(pickCell(r, tIdx, ['History Since']));
        if (hs && !rec.historySince) rec.historySince = hs;
      }
    }
    validation.tabCounts[tabName] = joined;
  }
  validation.crossTabMismatches = crossTabMismatches;

  // 3b. Cross-check Entry Watchlist (explicit anchor labels split out)
  const entryRows = sheets.get('Entry Watchlist') || [];
  if (entryRows.length >= 2) {
    const eIdx = buildHeaderIndex(entryRows[0]);
    let joined = 0;
    for (const r of entryRows.slice(1)) {
      const rawTicker = pickCell(r, eIdx, ['Ticker', 'Symbol']);
      if (!rawTicker) continue;
      const { symbol } = normalizeInstrument(rawTicker);
      const rec = recordsBySymbol.get(symbol);
      if (!rec) continue;
      joined += 1;
      const eCcy = pickCell(r, eIdx, ['Currency']);
      if (eCcy && eCcy.toUpperCase() !== rec.currency) {
        validation.currencyMismatches.push({ symbol, allData: rec.currency, entryWatchlist: eCcy });
      }
      const initAnchor = pickCell(r, eIdx, ['Initial Anchor']);
      const aggAnchor = pickCell(r, eIdx, ['Aggressive Anchor']);
      if (rec.research.initialZone && initAnchor && !/^n\/a$/i.test(initAnchor)) {
        rec.research.initialZone.anchor = initAnchor;
      }
      if (rec.research.aggressiveZone && aggAnchor && !/^n\/a$/i.test(aggAnchor)) {
        rec.research.aggressiveZone.anchor = aggAnchor;
      }
    }
    validation.tabCounts['Entry Watchlist'] = joined;
  }

  // 4. Deep Dives (tickers across columns!)
  const ddRows = sheets.get('Deep Dives') || [];
  let deepDiveCount = 0;
  if (ddRows.length >= 2) {
    const headerRow = ddRows[0];
    for (let c = 1; c < headerRow.length; c += 1) {
      const rawTicker = headerRow[c];
      if (!rawTicker) continue;
      const { symbol } = normalizeInstrument(rawTicker);
      const rec = recordsBySymbol.get(symbol);
      if (!rec) {
        warnings.push(`Deep Dive column "${symbol}" had no matching All Data record.`);
        continue;
      }
      const sections = [];
      for (let r = 1; r < ddRows.length; r += 1) {
        const secName = String(ddRows[r][0] || '').trim();
        const secVal = String(ddRows[r][c] || '').trim();
        if (secName && secVal) sections.push([secName, secVal]);
      }
      if (sections.length) {
        rec.research.dive = sections;
        deepDiveCount += 1;
      }
    }
  }
  validation.tabCounts['Deep Dives'] = deepDiveCount;

  // 5. Scorecards (tickers across columns; separate summary rows from individual criteria)
  const scRows = sheets.get('Scorecards') || [];
  let scorecardCount = 0;
  if (scRows.length >= 2) {
    const headerRow = scRows[0];
    for (let c = 1; c < headerRow.length; c += 1) {
      const rawTicker = headerRow[c];
      if (!rawTicker) continue;
      const { symbol } = normalizeInstrument(rawTicker);
      const rec = recordsBySymbol.get(symbol);
      if (!rec) continue;
      const scores = [];
      const summary = {};
      for (let r = 1; r < scRows.length; r += 1) {
        const crit = String(scRows[r][0] || '').trim();
        if (!crit || /^note:/i.test(crit)) continue;
        const val = parseNumber(scRows[r][c]);
        if (val === null) continue;
        if (/^average of/i.test(crit)) {
          summary.average = val;
        } else if (/^conviction rating/i.test(crit)) {
          summary.convictionRating = val;
        } else {
          scores.push([crit, val]);
        }
      }
      if (scores.length) {
        rec.research.scores = scores;
        if (Object.keys(summary).length) rec.research.scorecardSummary = summary;
        scorecardCount += 1;
      }
    }
  }
  validation.tabCounts.Scorecards = scorecardCount;

  // 6. Scenario Models (preamble before header row!)
  const smRows = sheets.get('Scenario Models') || [];
  let scenarioCount = 0;
  if (smRows.length >= 3) {
    const headerRowIdx = smRows.findIndex(
      (row) => row.some((c) => /^ticker$/i.test(c)) && row.some((c) => /^scenario$/i.test(c))
    );
    if (headerRowIdx >= 0) {
      const sIdx = buildHeaderIndex(smRows[headerRowIdx]);
      for (let r = headerRowIdx + 1; r < smRows.length; r += 1) {
        const row = smRows[r];
        const rawTicker = pickCell(row, sIdx, ['Ticker', 'Symbol']);
        const caseName = pickCell(row, sIdx, ['Scenario', 'Case']);
        if (!rawTicker || !caseName) continue;
        const { symbol } = normalizeInstrument(rawTicker);
        const rec = recordsBySymbol.get(symbol);
        if (!rec) continue;

        const basePrice = parseNumber(pickCell(row, sIdx, ['Current Price', 'Base Price']));
        const rev = parseNumber(pickCell(row, sIdx, ['2030E Revenue ($B)', 'Revenue $B']));
        const marginPct = parseNumber(pickCell(row, sIdx, ['Net Margin %']), { isPercent: true });
        const marginFrac = marginPct !== null ? Number((marginPct / 100).toFixed(4)) : null;
        const eps = parseNumber(pickCell(row, sIdx, ['2030E EPS', 'EPS']));
        const exitPe = parseNumber(pickCell(row, sIdx, ['Exit P/E']));
        const target = parseNumber(pickCell(row, sIdx, ['Target Price', 'Target']));
        const totalRet = parseNumber(pickCell(row, sIdx, ['Total Return %']), { isPercent: true });
        const cagr = parseNumber(pickCell(row, sIdx, ['4Y CAGR %', 'CAGR %']), { isPercent: true });
        const val10k = parseNumber(pickCell(row, sIdx, ['$10,000 Value', '10000 Value']));

        rec.research.scenarios = rec.research.scenarios || [];
        // Keep exact legacy tuple format [case, revB, marginFraction, eps, exitPe, targetPrice] + extended metadata
        rec.research.scenarios.push([caseName, rev, marginFrac, eps, exitPe, target]);
        rec.research.scenarioDetails = rec.research.scenarioDetails || [];
        rec.research.scenarioDetails.push({
          name: caseName,
          basePrice,
          revenueB: rev,
          netMarginPct: marginPct,
          eps,
          exitPe,
          targetPrice: target,
          totalReturnPct: totalRet,
          cagrPct: cagr,
          value10k: val10k,
          imported: true
        });
        scenarioCount += 1;
      }
    }
  }
  validation.tabCounts['Scenario Models'] = scenarioCount;

  // 7. Build lists (Main list + optional Top 20 Priority list if present)
  const top20Symbols = [...recordsBySymbol.values()]
    .filter((r) => Number.isFinite(r.research.top20))
    .sort((a, b) => a.research.top20 - b.research.top20)
    .map((r) => r.symbol);

  const lists = [{ name: listName, symbols: orderedSymbols }];
  if (top20Symbols.length > 0) {
    lists.push({ name: 'Top Priorities', symbols: top20Symbols });
  }

  return {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    marketDate,
    sourceWorkbook: 'XLSX 12-tab local import',
    lists,
    records: orderedSymbols.map((s) => recordsBySymbol.get(s)),
    validation,
    warnings
  };
}

/**
 * Optional market-only enrichment from local companion exports (`rh_raw.json` and/or `snapshot.json`).
 * STRICT PRIVACY ALLOWLIST: ONLY public market metrics (52w range, market cap, diluted shares,
 * dividend yield, sector/industry, non-interpolated daily OHLCV) are read. Any account, position,
 * order, balance, or user-identity keys are ignored and never copied into output.
 */
export function enrichImportFromMarketFiles(result, { rhRaw = null, snapshot = null } = {}) {
  const recMap = new Map(result.records.map((r) => [r.symbol, r]));
  const enrichmentStats = {
    rhFundamentalsJoined: 0,
    rhDailyBarsJoined: 0,
    snapshotCrossChecked: 0,
    snapshotFieldDiffs: 0
  };

  if (rhRaw && typeof rhRaw === 'object') {
    const fundList = Array.isArray(rhRaw?.fundamentals?.results) ? rhRaw.fundamentals.results : [];
    for (const f of fundList) {
      if (!f || typeof f.symbol !== 'string') continue;
      const sym = f.symbol.trim().toUpperCase();
      const rec = recMap.get(sym);
      if (!rec) continue;
      // Currency guard: rh_raw fundamentals are US-listed USD securities only
      if (rec.currency && rec.currency !== 'USD') continue;

      const low52 = parseNumber(f.low_52_weeks);
      const high52 = parseNumber(f.high_52_weeks);
      const mcap = parseNumber(f.market_cap);
      const shares = parseNumber(f.shares_outstanding);
      const divYield = parseNumber(f.dividend_yield);

      if (low52 !== null && low52 > 0) rec.low52 = low52;
      if (high52 !== null && high52 > 0) rec.high52 = high52;
      if (mcap !== null && mcap > 0) {
        rec.marketCap = Math.round(mcap);
        rec.marketCapUsd = Math.round(mcap);
      }
      if (shares !== null && shares > 0) rec.dilutedShares = Math.round(shares);
      if (divYield !== null && divYield >= 0 && divYield < 50) rec.dividendYield = divYield;
      if (typeof f.sector === 'string' && f.sector.trim() && !rec.sector) rec.sector = f.sector.trim();
      if (typeof f.industry === 'string' && f.industry.trim() && !rec.industry) rec.industry = f.industry.trim();

      rec.provenance = {
        ...(rec.provenance || {}),
        marketFundamentals: {
          kind: 'reported',
          date: parseIsoDate(f.market_date) || result.marketDate,
          source: 'Companion Market Snapshot (market-only allowlist)'
        }
      };
      enrichmentStats.rhFundamentalsJoined += 1;
    }

    const dailyChunks = Array.isArray(rhRaw.daily) ? rhRaw.daily : [];
    for (const chunk of dailyChunks) {
      const items = Array.isArray(chunk?.results) ? chunk.results : [];
      for (const item of items) {
        if (!item || typeof item.symbol !== 'string' || !Array.isArray(item.bars)) continue;
        const sym = item.symbol.trim().toUpperCase();
        const rec = recMap.get(sym);
        if (!rec || (rec.currency && rec.currency !== 'USD')) continue;

        const cleanBars = [];
        const rawBars = item.bars;
        const nonInterp = rawBars.filter((b) => b && b.interpolated !== true);
        const sourceBars = nonInterp.length >= 2 ? nonInterp : rawBars;

        for (const b of sourceBars) {
          const dt = parseIsoDate(b.begins_at);
          const close = Number(b.close_price);
          if (!dt || !Number.isFinite(close) || close <= 0) continue;
          const open = Number(b.open_price);
          let high = Number(b.high_price);
          let low = Number(b.low_price);
          const vol = Number(b.volume);
          // Guard against single-bar data glitches (e.g., high > 25x close)
          if (!Number.isFinite(high) || high <= 0 || high > close * 25) high = close;
          if (!Number.isFinite(low) || low <= 0 || low < close / 25) low = close;
          high = Math.max(high, close);
          low = Math.min(low, close);
          cleanBars.push([
            dt,
            Number.isFinite(open) && open > 0 ? Number(open.toFixed(4)) : null,
            Number(high.toFixed(4)),
            Number(low.toFixed(4)),
            Number(close.toFixed(4)),
            Number.isFinite(vol) && vol >= 0 ? Math.round(vol) : null
          ]);
        }

        cleanBars.sort((a, b) => a[0].localeCompare(b[0]));
        if (cleanBars.length >= 2) {
          const tail = cleanBars.slice(-260);
          rec.ohlcv = tail;
          rec.series = tail.map((x) => x[4]).slice(-90);
          const last = tail[tail.length - 1];
          const prev = tail[tail.length - 2];
          if (last[0] === rec.date && prev[0] !== last[0]) {
            rec.previousClose = prev[4];
            rec.previousDate = prev[0];
          } else if (rec.date && last[0] < rec.date) {
            rec.previousClose = last[4];
            rec.previousDate = last[0];
          }
          enrichmentStats.rhDailyBarsJoined += 1;
        }
      }
    }
  }

  if (snapshot && Array.isArray(snapshot.stocks)) {
    for (const s of snapshot.stocks) {
      if (!s || !s.sym) continue;
      let sym;
      try {
        sym = normalizeInstrument(s.sym).symbol;
      } catch {
        continue;
      }
      const rec = recMap.get(sym);
      if (!rec) continue;
      enrichmentStats.snapshotCrossChecked += 1;
      for (const [recKey, snapKey] of [
        ['price', 'p'],
        ['growth', 'rg'],
        ['epsGrowth', 'eg'],
        ['fcf', 'fcf']
      ]) {
        if (typeof rec[recKey] === 'number' && typeof s[snapKey] === 'number') {
          if (Math.abs(rec[recKey] - s[snapKey]) > 0.25) {
            enrichmentStats.snapshotFieldDiffs += 1;
          }
        }
      }
    }
  }

  result.validation.enrichment = enrichmentStats;
  return result;
}

// ---------------------------------------------------------------------------
// CLI entrypoint
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (k === '--in') args.inPath = argv[++i];
    else if (k === '--out') args.outPath = argv[++i];
    else if (k === '--list-name') args.listName = argv[++i];
    else if (k === '--rh-raw') args.rhRawPath = argv[++i];
    else if (k === '--snapshot') args.snapshotPath = argv[++i];
  }
  return args;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { inPath, outPath, listName, rhRawPath, snapshotPath } = parseArgs(process.argv.slice(2));
  if (!inPath || !outPath) {
    console.error(
      'Usage: node scripts/capital/import-workbook.mjs --in <workbook.xlsx> --out <private-export.json> [--rh-raw <rh_raw.json>] [--snapshot <snapshot.json>] [--list-name "My Watchlist"]'
    );
    process.exit(1);
  }
  const absIn = resolve(inPath);
  const absOut = resolve(outPath);
  const sheets = readXlsxWorkbook(readFileSync(absIn));
  const result = convertWorkbookToVidenImport(sheets, { listName: listName || 'Research Watchlist' });

  const rhRaw = rhRawPath ? JSON.parse(readFileSync(resolve(rhRawPath), 'utf8')) : null;
  const snapshot = snapshotPath ? JSON.parse(readFileSync(resolve(snapshotPath), 'utf8')) : null;
  if (rhRaw || snapshot) {
    enrichImportFromMarketFiles(result, { rhRaw, snapshot });
  }

  mkdirSync(dirname(absOut), { recursive: true });
  const tmpOut = `${absOut}.tmp.${process.pid}`;
  writeFileSync(tmpOut, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmpOut, absOut);

  // Print non-sensitive structural summary ONLY (never prints raw private notes/tickers to stdout)
  console.log(
    JSON.stringify(
      {
        ok: true,
        outputPath: absOut,
        marketDate: result.marketDate,
        recordCount: result.records.length,
        listCount: result.lists.length,
        tabCounts: result.validation.tabCounts,
        crossTabMismatches: (result.validation.crossTabMismatches || []).length,
        duplicateSymbols: result.validation.duplicateSymbols.length,
        currencyMismatches: result.validation.currencyMismatches.length,
        invertedZones: result.validation.invertedZones.length,
        aliasMappingsCount: result.validation.aliasMappings.length,
        enrichment: result.validation.enrichment || null,
        warningsCount: result.warnings.length
      },
      null,
      2
    )
  );
}
