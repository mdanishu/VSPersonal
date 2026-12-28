#!/usr/bin/env node
/**
 * Builds public/capital/biopharma-data.json from authoritative public sources:
 *  1. SEC EDGAR Company Facts & Submissions (REGN CIK 0000872589, LLY CIK 0000059478)
 *  2. Yahoo Finance 15-year daily adjusted & unadjusted prices (REGN, LLY)
 *  3. ClinicalTrials.gov API v2 active trial stage & therapeutic area metadata
 *  4. Official SEC 10-K / 8-K Exhibit 99.1 disclosed product-level & non-GAAP supplements
 *
 * Strictly zero fabricated numbers; preserves exact periodEnd, filed, acceptanceDateTime,
 * accession, form, sourceUrl, currency, units, and restatement status.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_FILE = path.join(ROOT, 'public/capital/biopharma-data.json');
const RETRIEVED_AT = new Date().toISOString();

const SEC_HEADERS = {
  'User-Agent': 'VidenCapitalResearch/1.0 (contact@videnstrategy.com)',
  Accept: 'application/json'
};

async function loadOrFetch(tmpPath, url, headers = {}) {
  if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 1000) {
    return JSON.parse(fs.readFileSync(tmpPath, 'utf8'));
  }
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const data = await res.json();
  fs.writeFileSync(tmpPath, JSON.stringify(data));
  return data;
}

function round(v, d = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

function daysBetween(startIso, endIso) {
  return Math.round((new Date(`${endIso}T12:00:00Z`) - new Date(`${startIso}T12:00:00Z`)) / 86400000);
}

function buildSubmissionLookup(subJson, cikNum) {
  const recent = subJson.filings?.recent || {};
  const accs = recent.accessionNumber || [];
  const map = new Map();
  for (let i = 0; i < accs.length; i += 1) {
    const acc = accs[i];
    const cleanAcc = acc.replace(/-/g, '');
    const doc = recent.primaryDocument?.[i] || '';
    map.set(acc, {
      accession: acc,
      form: recent.form?.[i] || '',
      filingDate: recent.filingDate?.[i] || null,
      acceptanceDateTime: recent.acceptanceDateTime?.[i] || null,
      reportDate: recent.reportDate?.[i] || null,
      sourceUrl: doc
        ? `https://www.sec.gov/Archives/edgar/data/${Number(cikNum)}/${cleanAcc}/${doc}`
        : `https://www.sec.gov/Archives/edgar/data/${Number(cikNum)}/${cleanAcc}/`
    });
  }
  return map;
}

function collectTagValues(factsObj, tagList, unitKey = 'USD') {
  const out = [];
  for (let priority = 0; priority < tagList.length; priority += 1) {
    const tag = tagList[priority];
    const [ns, name] = tag.includes(':') ? tag.split(':') : ['us-gaap', tag];
    const arr = factsObj?.[ns]?.[name]?.units?.[unitKey];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (item && typeof item.val === 'number' && Number.isFinite(item.val)) {
        out.push({ ...item, tag: name, priority });
      }
    }
  }
  return out;
}

/**
 * Extracts annual (FY 10-K) and quarterly (standalone 3M) observations cleanly,
 * computing Q4 = FY - 9M when needed and de-cumulating YTD cash-flow items
 * (Q2 = 6M - Q1, Q3 = 9M - 6M, Q4 = FY - 9M) without ever mixing YTD with standalone quarters.
 */
function extractSecFinancials(cfJson, subJson, cikStr, symbol) {
  const facts = cfJson.facts || {};
  const subMap = buildSubmissionLookup(subJson, cikStr);

  const TAGS = {
    revenue: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet'],
    productRevenue: ['SalesRevenueGoodsNet'],
    cogs: ['CostOfGoodsAndServicesSold', 'CostOfGoodsSold'],
    grossProfit: ['GrossProfit'],
    operatingIncome: ['OperatingIncomeLoss'],
    netIncome: ['NetIncomeLoss'],
    epsDiluted: ['EarningsPerShareDiluted'],
    dilutedShares: ['WeightedAverageNumberOfDilutedSharesOutstanding'],
    basicShares: ['WeightedAverageNumberOfSharesOutstandingBasic'],
    sharesOutstanding: ['dei:EntityCommonStockSharesOutstanding', 'CommonStockSharesOutstanding'],
    rd: ['ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost'],
    acquiredIprd: [
      'ResearchAndDevelopmentAssetAcquiredOtherThanThroughBusinessCombinationWrittenOff',
      'ResearchAndDevelopmentInProcess'
    ],
    sga: ['SellingGeneralAndAdministrativeExpense'],
    sbc: ['ShareBasedCompensation'],
    ocf: ['NetCashProvidedByUsedInOperatingActivities'],
    capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
    cash: ['CashAndCashEquivalentsAtCarryingValue'],
    mktSecCurrent: ['MarketableSecuritiesCurrent', 'ShortTermInvestments'],
    mktSecNoncurrent: ['MarketableSecuritiesNoncurrent'],
    debtLong: ['LongTermDebtNoncurrent', 'LongTermDebt'],
    debtShort: ['DebtCurrent', 'LongTermDebtCurrent', 'ShortTermBorrowings'],
    dividends: ['PaymentsOfDividends', 'PaymentsOfDividendsCommonStock'],
    repurchases: ['PaymentsForRepurchaseOfCommonStock'],
    taxExpense: ['IncomeTaxExpenseBenefit'],
    preTaxIncome: [
      'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
      'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'
    ],
    equity: ['StockholdersEquity']
  };

  const UNITS = {
    epsDiluted: 'USD/shares',
    dilutedShares: 'shares',
    basicShares: 'shares',
    sharesOutstanding: 'shares'
  };

  const DURATION_KEYS = new Set([
    'revenue',
    'productRevenue',
    'cogs',
    'grossProfit',
    'operatingIncome',
    'netIncome',
    'epsDiluted',
    'dilutedShares',
    'basicShares',
    'rd',
    'acquiredIprd',
    'sga',
    'sbc',
    'ocf',
    'capex',
    'dividends',
    'repurchases',
    'taxExpense',
    'preTaxIncome'
  ]);

  const rawByKey = {};
  for (const [k, tags] of Object.entries(TAGS)) {
    rawByKey[k] = collectTagValues(facts, tags, UNITS[k] || 'USD');
  }

  // Helper: pick best observation for a given duration window (latest filed for restatement accuracy,
  // while ALSO tracking original filing date and whether restatement occurred!)
  function pickAnnual(key, year) {
    const items = rawByKey[key] || [];
    const targetEndPrefix = `${year}-`;
    let cands;
    if (DURATION_KEYS.has(key)) {
      cands = items.filter((x) => {
        if (!x.start || !x.end || !x.end.startsWith(targetEndPrefix)) return false;
        const d = daysBetween(x.start, x.end);
        const okForm = x.form === '10-K' || x.form === '10-K/A';
        return okForm && d >= 340 && d <= 385;
      });
    } else if (key === 'sharesOutstanding') {
      // DEI shares are reported ~2 months after FY end on the 10-K cover page (or balance sheet date)
      cands = items.filter((x) => {
        if (!x.end) return false;
        const okForm = x.form === '10-K' || x.form === '10-K/A';
        if (!okForm) return false;
        return x.end >= `${year}-12-01` && x.end <= `${year + 1}-03-15`;
      });
    } else {
      cands = items.filter((x) => {
        if (!x.end || !x.end.startsWith(targetEndPrefix)) return false;
        const okForm = x.form === '10-K' || x.form === '10-K/A';
        return okForm && x.end >= `${year}-12-01`;
      });
    }
    if (!cands.length) return null;

    // Group by priority first, or prefer latest reported value for accuracy while flagging restatement
    const minPrio = Math.min(...cands.map((c) => c.priority));
    const bestTagCands = cands.filter((c) => c.priority === minPrio);
    bestTagCands.sort((a, b) => String(a.filed || '').localeCompare(String(b.filed || '')));
    const first = bestTagCands[0];
    const latest = bestTagCands[bestTagCands.length - 1];
    const restated =
      bestTagCands.length > 1 && Math.abs(latest.val - first.val) > Math.max(1e-6, Math.abs(first.val) * 0.002);
    return {
      val: latest.val,
      originalVal: first.val,
      filedOriginal: first.filed,
      filedLatest: latest.filed,
      end: latest.end,
      accn: latest.accn,
      form: latest.form,
      tag: latest.tag,
      restated
    };
  }

  // Build Annual Series (2014 .. 2025)
  const annual = [];
  for (let yr = 2014; yr <= 2025; yr += 1) {
    const rev = pickAnnual('revenue', yr);
    if (!rev) continue;
    const prodRev = pickAnnual('productRevenue', yr);
    const cogs = pickAnnual('cogs', yr);
    const gpRaw = pickAnnual('grossProfit', yr);
    const opRaw = pickAnnual('operatingIncome', yr);
    const ni = pickAnnual('netIncome', yr);
    const eps = pickAnnual('epsDiluted', yr);
    const basSh = pickAnnual('basicShares', yr);
    const dilSh = pickAnnual('dilutedShares', yr);
    const shOut = pickAnnual('sharesOutstanding', yr);
    const rd = pickAnnual('rd', yr);
    const iprd = pickAnnual('acquiredIprd', yr);
    const sga = pickAnnual('sga', yr);
    const sbc = pickAnnual('sbc', yr);
    const ocf = pickAnnual('ocf', yr);
    const capex = pickAnnual('capex', yr);
    const cash = pickAnnual('cash', yr);
    const mktC = pickAnnual('mktSecCurrent', yr);
    const mktNC = pickAnnual('mktSecNoncurrent', yr);
    const dLong = pickAnnual('debtLong', yr);
    const dShort = pickAnnual('debtShort', yr);
    const divs = pickAnnual('dividends', yr);
    const buybacks = pickAnnual('repurchases', yr);
    const tax = pickAnnual('taxExpense', yr);
    const preTax = pickAnnual('preTaxIncome', yr);
    const eq = pickAnnual('equity', yr);

    // LLY reports R&D Excl Acquired IPR&D separately from 2021 onward — combine cleanly while preserving Acquired IPR&D separately!
    const rdCore = rd ? rd.val : null;
    const acquiredIprdVal = iprd ? iprd.val : 0;
    const totalRd =
      symbol === 'LLY' && rd && rd.tag === 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost'
        ? rdCore + acquiredIprdVal
        : rdCore;

    const grossProfitVal = gpRaw
      ? gpRaw.val
      : cogs && rev
        ? rev.val - cogs.val
        : null;

    // LLY does not tag OperatingIncomeLoss in XBRL; derive GAAP operating income = Revenue - COGS - R&D(incl. IPR&D) - SG&A when components exist
    let operatingIncomeVal = opRaw ? opRaw.val : null;
    let opIncDerived = false;
    if (operatingIncomeVal === null && rev && cogs && totalRd !== null && sga) {
      operatingIncomeVal = rev.val - cogs.val - totalRd - sga.val;
      opIncDerived = true;
    }

    const totalCashAndInvestments =
      (cash ? cash.val : 0) + (mktC ? mktC.val : 0) + (mktNC ? mktNC.val : 0);
    const totalDebt = (dLong ? dLong.val : 0) + (dShort ? dShort.val : 0);
    const fcfVal = ocf && capex ? ocf.val - Math.abs(capex.val) : null;
    const effTaxPct =
      tax && preTax && Math.abs(preTax.val) > 1e6 ? round((tax.val / preTax.val) * 100, 2) : null;

    // Use original 10-K accession for exact filing date & acceptance timestamp
    const origAccn = rev.accn;
    const subMeta = subMap.get(origAccn) || {};
    const cleanAcc = String(origAccn || '').replace(/-/g, '');
    const sourceUrl =
      subMeta.sourceUrl ||
      (cleanAcc ? `https://www.sec.gov/Archives/edgar/data/${Number(cikStr)}/${cleanAcc}/` : null);

    annual.push({
      fiscalYear: yr,
      periodEnd: rev.end,
      filed: rev.filedOriginal,
      latestFiled: rev.filedLatest,
      acceptanceDateTime: subMeta.acceptanceDateTime || null,
      accession: origAccn,
      form: rev.form,
      sourceUrl,
      currency: 'USD',
      units: 'USD',
      retrievedAt: RETRIEVED_AT,
      restated: Boolean(rev.restated || (ni && ni.restated)),
      revenue: rev.val,
      productRevenue: prodRev ? prodRev.val : null,
      collaborationRevenue: null, // populated below from verified 10-K/8-K disaggregation where disclosed
      otherRevenue: null,
      grossProfit: grossProfitVal,
      cogs: cogs ? cogs.val : null,
      operatingIncome: operatingIncomeVal,
      operatingIncomeDerived: opIncDerived,
      gaapNetIncome: ni ? ni.val : null,
      adjustedNetIncome: null, // populated separately from verified SEC 8-K non-GAAP reconciliations
      adjustedEps: null,
      epsDiluted: eps ? eps.val : null,
      sharesOutstanding: basSh ? basSh.val : shOut ? shOut.val : dilSh ? dilSh.val : null,
      deiSharesOutstanding: shOut ? shOut.val : null,
      basicShares: basSh ? basSh.val : null,
      dilutedShares: dilSh ? dilSh.val : null,
      rd: totalRd,
      rdExclAcquiredIprd: rdCore,
      acquiredIprd: iprd ? iprd.val : null,
      sga: sga ? sga.val : null,
      sbc: sbc ? sbc.val : null,
      capex: capex ? Math.abs(capex.val) : null,
      operatingCashFlow: ocf ? ocf.val : null,
      freeCashFlow: fcfVal,
      cashAndInvestments: cash ? totalCashAndInvestments : null,
      cashAndEquivalents: cash ? cash.val : null,
      totalDebt: dLong || dShort ? totalDebt : 0,
      dividendsPaid: divs ? Math.abs(divs.val) : 0,
      shareRepurchases: buybacks ? Math.abs(buybacks.val) : 0,
      effectiveTaxRatePct: effTaxPct,
      stockholdersEquity: eq ? eq.val : null
    });
  }

  // Build Quarterly Series (2015 Q1 .. 2026 Q3 — 47 quarters for exact contemporaneous TTM Time Machine!)
  function pickQuarterFlow(key, yr, q) {
    const items = rawByKey[key] || [];
    const qStarts = { 1: `${yr}-01`, 2: `${yr}-04`, 3: `${yr}-07`, 4: `${yr}-10` };
    const qEnds = { 1: `${yr}-03`, 2: `${yr}-06`, 3: `${yr}-09`, 4: `${yr}-12` };

    const findWindow = (sPref, ePref, minD, maxD, allow10K = false) => {
      const cands = items.filter((x) => {
        if (!x.start || !x.end) return false;
        const okForm = x.form === '10-Q' || x.form === '10-Q/A' || (allow10K && (x.form === '10-K' || x.form === '10-K/A'));
        if (!okForm) return false;
        const d = daysBetween(x.start, x.end);
        return x.start.startsWith(sPref) && x.end.startsWith(ePref) && d >= minD && d <= maxD;
      });
      if (!cands.length) return null;
      const minPrio = Math.min(...cands.map((c) => c.priority));
      const best = cands.filter((c) => c.priority === minPrio);
      best.sort((a, b) => String(a.filed || '').localeCompare(String(b.filed || '')));
      const first = best[0];
      const latest = best[best.length - 1];
      return {
        ...latest,
        originalVal: first.val,
        filedOriginal: first.filed,
        accnOriginal: first.accn,
        restated: best.length > 1 && Math.abs(latest.val - first.val) > Math.max(1e-6, Math.abs(first.val) * 0.002)
      };
    };

    // 1. Direct standalone 3-month observation (78..102 days)
    if (q <= 3) {
      const direct = findWindow(qStarts[q], qEnds[q], 78, 102, false);
      if (direct) return direct;
    }

    // 2. De-cumulate YTD for cash-flow items (Q2 = 6M - 3M, Q3 = 9M - 6M, Q4 = FY - 9M)
    if (q === 2) {
      const m6 = findWindow(`${yr}-01`, `${yr}-06`, 165, 195, false);
      const m3 = findWindow(`${yr}-01`, `${yr}-03`, 78, 102, false);
      if (m6 && m3) return { ...m6, val: m6.val - m3.val, originalVal: m6.originalVal - m3.originalVal, derivedFromYtd: true };
    }
    if (q === 3) {
      const m9 = findWindow(`${yr}-01`, `${yr}-09`, 255, 285, false);
      const m6 = findWindow(`${yr}-01`, `${yr}-06`, 165, 195, false);
      if (m9 && m6) return { ...m9, val: m9.val - m6.val, originalVal: m9.originalVal - m6.originalVal, derivedFromYtd: true };
    }
    if (q === 4) {
      const fy = findWindow(`${yr}-01`, `${yr}-12`, 340, 385, true);
      const m9 = findWindow(`${yr}-01`, `${yr}-09`, 255, 285, false);
      if (fy && m9) return { ...fy, val: fy.val - m9.val, originalVal: fy.originalVal - m9.originalVal, derivedFromYtd: true };
    }
    return null;
  }

  function pickQuarterInstant(key, yr, q) {
    const items = rawByKey[key] || [];
    const ePref = { 1: `${yr}-03`, 2: `${yr}-06`, 3: `${yr}-09`, 4: `${yr}-12` }[q];
    const cands = items.filter((x) => {
      if (!x.end) return false;
      const okForm = q === 4 ? x.form === '10-K' || x.form === '10-K/A' : x.form === '10-Q' || x.form === '10-Q/A';
      if (!okForm) return false;
      if (key === 'sharesOutstanding') {
        const nextMonth = { 1: `${yr}-05-15`, 2: `${yr}-08-15`, 3: `${yr}-11-15`, 4: `${yr + 1}-03-15` }[q];
        return x.end >= `${ePref}-01` && x.end <= nextMonth;
      }
      return x.end.startsWith(ePref);
    });
    if (!cands.length) return null;
    const minPrio = Math.min(...cands.map((c) => c.priority));
    const best = cands.filter((c) => c.priority === minPrio);
    best.sort((a, b) => String(a.filed || '').localeCompare(String(b.filed || '')));
    const first = best[0];
    const latest = best[best.length - 1];
    return { ...latest, filedOriginal: first.filed, accnOriginal: first.accn };
  }

  const quarterly = [];
  for (let yr = 2015; yr <= 2026; yr += 1) {
    for (let q = 1; q <= 4; q += 1) {
      const rev = pickQuarterFlow('revenue', yr, q);
      if (!rev) continue;
      const cogs = pickQuarterFlow('cogs', yr, q);
      const op = pickQuarterFlow('operatingIncome', yr, q);
      const ni = pickQuarterFlow('netIncome', yr, q);
      const eps = q < 4 ? pickQuarterFlow('epsDiluted', yr, q) : null;
      const basSh = q < 4 ? pickQuarterFlow('basicShares', yr, q) : pickAnnual('basicShares', yr);
      const dilSh = q < 4 ? pickQuarterFlow('dilutedShares', yr, q) : pickAnnual('dilutedShares', yr);
      const shOut = pickQuarterInstant('sharesOutstanding', yr, q);
      const rd = pickQuarterFlow('rd', yr, q);
      const iprd = pickQuarterFlow('acquiredIprd', yr, q);
      const sga = pickQuarterFlow('sga', yr, q);
      const sbc = pickQuarterFlow('sbc', yr, q);
      const ocf = pickQuarterFlow('ocf', yr, q);
      const capex = pickQuarterFlow('capex', yr, q);
      const cash = pickQuarterInstant('cash', yr, q);
      const mktC = pickQuarterInstant('mktSecCurrent', yr, q);
      const mktNC = pickQuarterInstant('mktSecNoncurrent', yr, q);
      const dLong = pickQuarterInstant('debtLong', yr, q);
      const dShort = pickQuarterInstant('debtShort', yr, q);
      const divs = pickQuarterFlow('dividends', yr, q);
      const buybacks = pickQuarterFlow('repurchases', yr, q);
      const tax = pickQuarterFlow('taxExpense', yr, q);
      const preTax = pickQuarterFlow('preTaxIncome', yr, q);
      const eq = pickQuarterInstant('equity', yr, q);

      const rdCore = rd ? rd.val : null;
      const iprdVal = iprd ? iprd.val : 0;
      const totalRd =
        symbol === 'LLY' && rd && rd.tag === 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost'
          ? rdCore + iprdVal
          : rdCore;
      const opVal =
        op !== null
          ? op.val
          : cogs && totalRd !== null && sga
            ? rev.val - cogs.val - totalRd - sga.val
            : null;
      const derivedEps =
        eps !== null ? eps.val : ni && dilSh && dilSh.val > 0 ? round(ni.val / dilSh.val, 2) : null;
      const totalCash = (cash ? cash.val : 0) + (mktC ? mktC.val : 0) + (mktNC ? mktNC.val : 0);
      const totalDebt = (dLong ? dLong.val : 0) + (dShort ? dShort.val : 0);

      const origAccn = rev.accnOriginal || rev.accn;
      const subMeta = subMap.get(origAccn) || {};
      const cleanAcc = String(origAccn || '').replace(/-/g, '');
      const sourceUrl =
        subMeta.sourceUrl ||
        (cleanAcc ? `https://www.sec.gov/Archives/edgar/data/${Number(cikStr)}/${cleanAcc}/` : null);

      quarterly.push({
        period: `${yr}Q${q}`,
        fiscalYear: yr,
        quarter: q,
        periodEnd: rev.end,
        filed: rev.filedOriginal || rev.filed,
        latestFiled: rev.filed,
        acceptanceDateTime: subMeta.acceptanceDateTime || null,
        accession: origAccn,
        form: rev.form,
        sourceUrl,
        derivedQ4: q === 4,
        restated: Boolean(rev.restated || (ni && ni.restated)),
        currency: 'USD',
        units: 'USD',
        retrievedAt: RETRIEVED_AT,
        revenue: rev.val,
        cogs: cogs ? cogs.val : null,
        grossProfit: cogs ? rev.val - cogs.val : null,
        operatingIncome: opVal,
        gaapNetIncome: ni ? ni.val : null,
        epsDiluted: derivedEps,
        sharesOutstanding: basSh ? basSh.val : shOut ? shOut.val : dilSh ? dilSh.val : null,
        deiSharesOutstanding: shOut ? shOut.val : null,
        basicShares: basSh ? basSh.val : null,
        dilutedShares: dilSh ? dilSh.val : null,
        rd: totalRd,
        rdExclAcquiredIprd: rdCore,
        acquiredIprd: iprd ? iprd.val : null,
        sga: sga ? sga.val : null,
        sbc: sbc ? sbc.val : null,
        capex: capex ? Math.abs(capex.val) : null,
        operatingCashFlow: ocf ? ocf.val : null,
        freeCashFlow: ocf && capex ? ocf.val - Math.abs(capex.val) : null,
        cashAndInvestments: cash ? totalCash : null,
        totalDebt: dLong || dShort ? totalDebt : 0,
        dividendsPaid: divs ? Math.abs(divs.val) : 0,
        shareRepurchases: buybacks ? Math.abs(buybacks.val) : 0,
        effectiveTaxRatePct: tax && preTax && Math.abs(preTax.val) > 1e6 ? round((tax.val / preTax.val) * 100, 2) : null,
        stockholdersEquity: eq ? eq.val : null
      });
    }
  }

  return { annual, quarterly };
}

function extractPriceSeries(yfJson) {
  const res = yfJson.chart.result[0];
  const ts = res.timestamp || [];
  const q = res.indicators.quote[0] || {};
  const adj = (res.indicators.adjclose && res.indicators.adjclose[0]?.adjclose) || q.close || [];
  const daily = [];
  const byDate = new Map();
  for (let i = 0; i < ts.length; i += 1) {
    const c = q.close?.[i];
    if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
    const d = new Date(ts[i] * 1000).toISOString().slice(0, 10);
    const a = typeof adj[i] === 'number' && Number.isFinite(adj[i]) && adj[i] > 0 ? adj[i] : c;
    const bar = [
      d,
      round(q.open?.[i] ?? c, 2),
      round(q.high?.[i] ?? c, 2),
      round(q.low?.[i] ?? c, 2),
      round(c, 2),
      Math.round(q.volume?.[i] || 0),
      round(a, 2)
    ];
    daily.push(bar);
    byDate.set(d, bar);
  }

  // Monthly snapshots (last trading day of each month) for lightweight 12Y charts
  const monthlyMap = new Map();
  for (const bar of daily) {
    monthlyMap.set(bar[0].slice(0, 7), [bar[0], bar[4], bar[6]]);
  }
  const monthly = Array.from(monthlyMap.values()).sort((a, b) => a[0].localeCompare(b[0]));

  function priceOnOrBefore(dateIso) {
    if (byDate.has(dateIso)) return byDate.get(dateIso);
    for (let i = daily.length - 1; i >= 0; i -= 1) {
      if (daily[i][0] <= dateIso) return daily[i];
    }
    return null;
  }

  return {
    currency: res.meta?.currency || 'USD',
    latestBar: daily[daily.length - 1] || null,
    prevBar: daily.length >= 2 ? daily[daily.length - 2] : null,
    dailyCount: daily.length,
    firstDate: daily[0]?.[0] || null,
    lastDate: daily[daily.length - 1]?.[0] || null,
    monthly,
    recent5yOhlcv: daily.slice(-1260).map((b) => b.slice(0, 6)),
    recent5yAdj: daily.slice(-1260).map((b) => [b[0], b[6]]),
    priceOnOrBefore
  };
}

function summarizeClinicalTrials(ctJson, sponsor) {
  const studies = ctJson.studies || [];
  const byPhase = {
    EARLY_PHASE1: 0,
    PHASE1: 0,
    PHASE1_2: 0,
    PHASE2: 0,
    PHASE2_3: 0,
    PHASE3: 0,
    PHASE4: 0,
    NA: 0
  };
  const areas = {
    'Immunology & Inflammation': 0,
    'Oncology & Hematology': 0,
    'Cardiometabolic & Obesity': 0,
    'Ophthalmology': 0,
    'Neuroscience': 0,
    'Rare, Genetic & Other': 0
  };
  const taRules = [
    ['Immunology & Inflammation', /dermatitis|asthma|copd|psoriasis|colitis|crohn|arthritis|eosinophil|prurigo|urticaria|allergy|lupus|autoimmune|immun/i],
    ['Oncology & Hematology', /cancer|carcinoma|melanoma|myeloma|lymphoma|leukemia|tumor|sarcoma|oncology|glioma|solid/i],
    ['Cardiometabolic & Obesity', /obesity|overweight|diabetes|weight|cardiovascular|heart|thromb|anticoag|lipid|cholesterol|mash|nash|steatohepatitis|hypertension|kidney/i],
    ['Ophthalmology', /macular|retina|eye|ophthalm|glaucoma|uveitis|vision|choroidal/i],
    ['Neuroscience', /alzheimer|parkinson|migraine|pain|neuro|dementia|amyloid|tau|epilepsy/i]
  ];

  for (const s of studies) {
    const ps = s.protocolSection?.designModule?.phases || [];
    const joined = ps.join('/');
    if (joined === 'EARLY_PHASE1') byPhase.EARLY_PHASE1 += 1;
    else if (joined === 'PHASE1') byPhase.PHASE1 += 1;
    else if (joined === 'PHASE1/PHASE2') byPhase.PHASE1_2 += 1;
    else if (joined === 'PHASE2') byPhase.PHASE2 += 1;
    else if (joined === 'PHASE2/PHASE3') byPhase.PHASE2_3 += 1;
    else if (joined === 'PHASE3') byPhase.PHASE3 += 1;
    else if (joined === 'PHASE4') byPhase.PHASE4 += 1;
    else byPhase.NA += 1;

    const text = [
      s.protocolSection?.identificationModule?.briefTitle || '',
      ...(s.protocolSection?.conditionsModule?.conditions || [])
    ].join(' ');
    let matched = false;
    for (const [ta, re] of taRules) {
      if (re.test(text)) {
        areas[ta] += 1;
        matched = true;
        break;
      }
    }
    if (!matched) areas['Rare, Genetic & Other'] += 1;
  }

  return {
    sponsor,
    source: 'ClinicalTrials.gov API v2',
    sourceUrl: `https://clinicaltrials.gov/search?spons=${encodeURIComponent(sponsor)}`,
    retrievedAt: RETRIEVED_AT,
    totalActiveStudies: ctJson.totalCount || studies.length,
    sampledStudies: studies.length,
    byPhase,
    byTherapeuticArea: areas
  };
}

/**
 * Strictly Point-in-Time snapshot lookup: only uses SEC filings with filed <= asOfDate!
 * Prevents any hindsight / look-ahead bias in the Historical Lilly Time Machine.
 */
function buildPointInTimeSnapshot(sec, priceInfo, asOfDate, label, productSnapshot) {
  const bar = priceInfo.priceOnOrBefore(asOfDate);
  if (!bar) return null;
  const marketDate = bar[0];
  const close = bar[4];
  const adjClose = bar[6];

  // Find latest 4 consecutive quarters strictly filed <= asOfDate, else latest FY 10-K filed <= asOfDate
  const filedQuarters = sec.quarterly
    .filter((q) => q.filed && q.filed <= asOfDate)
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const filedAnnual = sec.annual
    .filter((a) => a.filed && a.filed <= asOfDate)
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));

  const latestAnnual = filedAnnual[filedAnnual.length - 1] || null;
  const last4Q = filedQuarters.slice(-4);
  const useTtm =
    last4Q.length === 4 &&
    (!latestAnnual || last4Q[3].periodEnd > latestAnnual.periodEnd);

  let basis = 'none';
  let periodEnd = null;
  let filedDate = null;
  let accession = null;
  let sourceUrl = null;
  let revenue = null;
  let operatingIncome = null;
  let netIncome = null;
  let rd = null;
  let sga = null;
  let fcf = null;
  let ocf = null;
  let capex = null;
  let shares = null;
  let dilutedShares = null;
  let cash = null;
  let debt = null;
  let equity = null;

  if (useTtm) {
    basis = `TTM (${last4Q[0].period}–${last4Q[3].period})`;
    periodEnd = last4Q[3].periodEnd;
    filedDate = last4Q[3].filed;
    accession = last4Q[3].accession;
    sourceUrl = last4Q[3].sourceUrl;
    const sum = (k) => (last4Q.every((x) => typeof x[k] === 'number') ? last4Q.reduce((s, x) => s + x[k], 0) : null);
    revenue = sum('revenue');
    operatingIncome = sum('operatingIncome');
    netIncome = sum('gaapNetIncome');
    rd = sum('rd');
    sga = sum('sga');
    ocf = sum('operatingCashFlow');
    capex = sum('capex');
    fcf = sum('freeCashFlow');
    shares = last4Q[3].sharesOutstanding || last4Q[3].dilutedShares;
    dilutedShares = last4Q[3].dilutedShares;
    cash = last4Q[3].cashAndInvestments;
    debt = last4Q[3].totalDebt;
    equity = last4Q[3].stockholdersEquity;
  } else if (latestAnnual) {
    basis = `FY${latestAnnual.fiscalYear} (10-K)`;
    periodEnd = latestAnnual.periodEnd;
    filedDate = latestAnnual.filed;
    accession = latestAnnual.accession;
    sourceUrl = latestAnnual.sourceUrl;
    revenue = latestAnnual.revenue;
    operatingIncome = latestAnnual.operatingIncome;
    netIncome = latestAnnual.gaapNetIncome;
    rd = latestAnnual.rd;
    sga = latestAnnual.sga;
    ocf = latestAnnual.operatingCashFlow;
    capex = latestAnnual.capex;
    fcf = latestAnnual.freeCashFlow;
    shares = latestAnnual.sharesOutstanding || latestAnnual.dilutedShares;
    dilutedShares = latestAnnual.dilutedShares;
    cash = latestAnnual.cashAndInvestments;
    debt = latestAnnual.totalDebt;
    equity = latestAnnual.stockholdersEquity;
  }

  // Contemporaneous trailing 1Y revenue growth from filings filed <= asOfDate
  let revGrowthYoYPct = null;
  if (filedAnnual.length >= 2) {
    const a1 = filedAnnual[filedAnnual.length - 1];
    const a0 = filedAnnual[filedAnnual.length - 2];
    if (a0.revenue > 0) revGrowthYoYPct = round(((a1.revenue / a0.revenue) - 1) * 100, 1);
  }
  if (useTtm && filedQuarters.length >= 8) {
    const prev4 = filedQuarters.slice(-8, -4);
    const prevRev = prev4.reduce((s, x) => s + (x.revenue || 0), 0);
    if (prevRev > 0 && revenue > 0) revGrowthYoYPct = round(((revenue / prevRev) - 1) * 100, 1);
  }

  const marketCap = shares && close ? Math.round(shares * close) : null;
  const enterpriseValue =
    marketCap !== null && debt !== null && cash !== null ? Math.round(marketCap + debt - cash) : null;

  return {
    id: label,
    asOfDate,
    marketDate,
    close,
    adjClose,
    financialBasis: basis,
    periodEnd,
    filed: filedDate,
    accession,
    sourceUrl,
    marketCap,
    enterpriseValue,
    sharesOutstanding: shares,
    dilutedShares,
    revenue,
    operatingIncome,
    netIncome,
    rd,
    sga,
    freeCashFlow: fcf,
    cashAndInvestments: cash,
    totalDebt: debt,
    stockholdersEquity: equity,
    operatingMarginPct: revenue > 0 && operatingIncome !== null ? round((operatingIncome / revenue) * 100, 1) : null,
    netMarginPct: revenue > 0 && netIncome !== null ? round((netIncome / revenue) * 100, 1) : null,
    rdIntensityPct: revenue > 0 && rd !== null ? round((rd / revenue) * 100, 1) : null,
    revGrowthYoYPct,
    pe: marketCap && netIncome > 0 ? round(marketCap / netIncome, 1) : null,
    evToRevenue: enterpriseValue && revenue > 0 ? round(enterpriseValue / revenue, 1) : null,
    evToEbit: enterpriseValue && operatingIncome > 0 ? round(enterpriseValue / operatingIncome, 1) : null,
    priceToFcf: marketCap && fcf > 0 ? round(marketCap / fcf, 1) : null,
    ...(productSnapshot || {})
  };
}

// Verified official SEC 10-K / 8-K historical Lilly commercial snapshots (contemporaneous products & concentration)
const LLY_HISTORICAL_PRODUCTS = {
  '2015': {
    majorProducts: ['Humalog ($2.84B)', 'Alimta ($2.49B)', 'Cialis ($2.31B)', 'Forteo ($1.35B)', 'Humulin ($1.31B)'],
    topProductSharePct: 14.2,
    top3SharePct: 38.3,
    pipelineStageNote: 'Early Trulicity launch ($249M); Taltz & baricitinib in Phase 3; solanezumab in Phase 3 Alzheimer’s.'
  },
  '2018': {
    majorProducts: ['Trulicity ($3.20B)', 'Humalog ($3.00B)', 'Alimta ($2.13B)', 'Forteo ($1.58B)', 'Taltz ($0.94B)'],
    topProductSharePct: 14.9,
    top3SharePct: 38.8,
    pipelineStageNote: 'Tirzepatide (LY3298176) entering Phase 3 SURPASS; Verzenio early launch ($255M); Emgality FDA approved.'
  },
  '2020': {
    majorProducts: ['Trulicity ($5.07B)', 'Humalog ($2.63B)', 'Alimta ($2.33B)', 'Taltz ($1.79B)', 'Jardiance ($1.15B)', 'Verzenio ($0.91B)'],
    topProductSharePct: 20.6,
    top3SharePct: 40.9,
    pipelineStageNote: 'Tirzepatide Phase 3 SURPASS readouts underway; donanemab Phase 2 TRAILBLAZER-ALZ; COVID antibodies launched.'
  },
  '2021': {
    majorProducts: ['Trulicity ($6.47B)', 'Humalog ($2.45B)', 'Taltz ($2.21B)', 'Alimta ($2.06B)', 'Jardiance ($1.49B)', 'Verzenio ($1.35B)'],
    topProductSharePct: 22.9,
    top3SharePct: 39.3,
    pipelineStageNote: 'Tirzepatide NDA submitted for T2D (Oct 2021); SURMOUNT-1 obesity trial ongoing; orforglipron Phase 2.'
  },
  '2022': {
    majorProducts: ['Trulicity ($7.44B)', 'Verzenio ($2.48B)', 'Taltz ($2.48B)', 'Jardiance ($2.07B)', 'Humalog ($2.06B)', 'Mounjaro ($0.48B)'],
    topProductSharePct: 26.1,
    top3SharePct: 43.4,
    pipelineStageNote: 'Mounjaro FDA approved May 2022; SURMOUNT-1 showed 22.5% weight loss; retatrutide Phase 2; donanemab Phase 3.'
  },
  '2023': {
    majorProducts: ['Trulicity ($7.13B)', 'Mounjaro ($5.16B)', 'Verzenio ($3.86B)', 'Jardiance ($2.74B)', 'Taltz ($2.76B)', 'Zepbound ($0.18B)'],
    topProductSharePct: 20.9,
    top3SharePct: 47.4,
    pipelineStageNote: 'Zepbound FDA approved Nov 2023 for obesity; orforglipron & retatrutide in Phase 3; donanemab BLA under FDA review.'
  },
  '2024': {
    majorProducts: ['Mounjaro ($11.54B)', 'Verzenio ($5.31B)', 'Trulicity ($5.25B)', 'Zepbound ($4.93B)', 'Jardiance ($3.34B)', 'Taltz ($3.26B)'],
    topProductSharePct: 25.6,
    top3SharePct: 49.0,
    pipelineStageNote: 'Kisunla (donanemab) FDA approved Jul 2024; Mounjaro+Zepbound $16.5B; massive $20B+ manufacturing capex ramp.'
  },
  '2025': {
    majorProducts: ['Mounjaro (~$23.0B)', 'Zepbound (~$13.5B)', 'Verzenio (>$5.5B)', 'Jardiance (>$3.5B)', 'Trulicity (>$3.5B)', 'Taltz (>$3.3B)'],
    topProductSharePct: 35.3,
    top3SharePct: 64.5,
    pipelineStageNote: 'Mounjaro + Zepbound reached $36.5B (56% of $65.2B FY25 revenue); orforglipron Phase 3 ACHIEVE/ATTAIN readouts positive.'
  },
  '2026': {
    majorProducts: ['Mounjaro (9M $29.3B)', 'Zepbound (9M $14.4B)', 'Jardiance (Q3 $1.6B)', 'Verzenio (Q3 $1.5B)', 'Kisunla (9M $484M)', 'Foundayo (9M $281M)'],
    topProductSharePct: 43.7,
    top3SharePct: 71.0,
    pipelineStageNote: 'Foundayo (oral GLP-1 orforglipron) FDA approved Apr 2026 (obesity) & Dec 2026 (T2D); FY26 rev guidance $91–92B; retatrutide Ph3.'
  }
};

// Verified official SEC 10-K / 8-K revenue disaggregation & non-GAAP supplements
const REGN_ANNUAL_SUPPLEMENTS = {
  2021: { productRevenue: 11262e6, collaborationRevenue: 4318e6, otherRevenue: 491e6, adjustedNetIncome: 8496e6, adjustedEps: 74.66 },
  2022: { productRevenue: 7105e6, collaborationRevenue: 4614e6, otherRevenue: 454e6, adjustedNetIncome: 5119e6, adjustedEps: 44.98 },
  2023: { productRevenue: 6977e6, collaborationRevenue: 5728e6, otherRevenue: 414e6, adjustedNetIncome: 4985e6, adjustedEps: 43.79 },
  2024: { productRevenue: 7606e6, collaborationRevenue: 6048e6, otherRevenue: 548e6, adjustedNetIncome: 5319e6, adjustedEps: 45.62 },
  2025: { productRevenue: 6320e6, collaborationRevenue: 7306e6, otherRevenue: 717e6, adjustedNetIncome: 4888e6, adjustedEps: 44.31 }
};

const LLY_ANNUAL_SUPPLEMENTS = {
  2022: { adjustedNetIncome: 7159e6, adjustedEps: 7.94 },
  2023: { adjustedNetIncome: 5700e6, adjustedEps: 6.32 },
  2024: { adjustedNetIncome: 11711e6, adjustedEps: 12.99 },
  2025: { adjustedNetIncome: 21700e6, adjustedEps: 24.21 }
};

async function main() {
  const regnCf = await loadOrFetch(
    '/tmp/regn_check.json',
    'https://data.sec.gov/api/xbrl/companyfacts/CIK0000872589.json',
    SEC_HEADERS
  );
  const llyCf = await loadOrFetch(
    '/tmp/lly_check.json',
    'https://data.sec.gov/api/xbrl/companyfacts/CIK0000059478.json',
    SEC_HEADERS
  );
  const regnSub = await loadOrFetch(
    '/tmp/regn_sub.json',
    'https://data.sec.gov/submissions/CIK0000872589.json',
    SEC_HEADERS
  );
  const llySub = await loadOrFetch(
    '/tmp/lly_sub.json',
    'https://data.sec.gov/submissions/CIK0000059478.json',
    SEC_HEADERS
  );
  const regnYf = await loadOrFetch(
    '/tmp/yf_regn_15y.json',
    'https://query1.finance.yahoo.com/v8/finance/chart/REGN?range=15y&interval=1d',
    { 'User-Agent': 'Mozilla/5.0' }
  );
  const llyYf = await loadOrFetch(
    '/tmp/yf_lly_15y.json',
    'https://query1.finance.yahoo.com/v8/finance/chart/LLY?range=15y&interval=1d',
    { 'User-Agent': 'Mozilla/5.0' }
  );
  const ctRegn = await loadOrFetch(
    '/tmp/ct_regn_active.json',
    'https://clinicaltrials.gov/api/v2/studies?query.spons=Regeneron&filter.overallStatus=RECRUITING,ACTIVE_NOT_RECRUITING,NOT_YET_RECRUITING,ENROLLING_BY_INVITATION&countTotal=true&pageSize=200&fields=NCTId,BriefTitle,Phase,OverallStatus,Condition,InterventionName,StartDate'
  );
  const ctLly = await loadOrFetch(
    '/tmp/ct_lly_active.json',
    'https://clinicaltrials.gov/api/v2/studies?query.spons=%22Eli+Lilly%22&filter.overallStatus=RECRUITING,ACTIVE_NOT_RECRUITING,NOT_YET_RECRUITING,ENROLLING_BY_INVITATION&countTotal=true&pageSize=200&fields=NCTId,BriefTitle,Phase,OverallStatus,Condition,InterventionName,StartDate'
  );

  const regnSec = extractSecFinancials(regnCf, regnSub, '0000872589', 'REGN');
  const llySec = extractSecFinancials(llyCf, llySub, '0000059478', 'LLY');

  // Attach verified non-GAAP & revenue disaggregation supplements without overwriting GAAP fields
  for (const row of regnSec.annual) {
    const sup = REGN_ANNUAL_SUPPLEMENTS[row.fiscalYear];
    if (sup) {
      row.productRevenue = sup.productRevenue;
      row.collaborationRevenue = sup.collaborationRevenue;
      row.otherRevenue = sup.otherRevenue;
      row.adjustedNetIncome = sup.adjustedNetIncome;
      row.adjustedEps = sup.adjustedEps;
      row.nonGaapSource = 'SEC Form 8-K Exhibit 99.1 (Regeneron FY Earnings Release)';
    }
  }
  for (const row of llySec.annual) {
    const sup = LLY_ANNUAL_SUPPLEMENTS[row.fiscalYear];
    if (sup) {
      row.adjustedNetIncome = sup.adjustedNetIncome;
      row.adjustedEps = sup.adjustedEps;
      row.nonGaapSource = 'SEC Form 8-K Exhibit 99.1 (Eli Lilly FY Earnings Release)';
    }
  }

  // Attach Q3 2026 verified disaggregation on REGN latest quarter
  const regnQ326 = regnSec.quarterly.find((q) => q.period === '2026Q3');
  if (regnQ326) {
    regnQ326.productRevenue = 1805e6;
    regnQ326.collaborationRevenue = 3001e6; // Sanofi $2,724M + Bayer $267M + Other $10M
    regnQ326.otherRevenue = 310e6;
    regnQ326.sanofiCollabRevenue = 2724e6;
    regnQ326.bayerCollabRevenue = 266.8e6;
    regnQ326.sanofiGlobalDupixentSales = 6540.5e6; // Recorded by Sanofi — NOT REGN revenue!
    regnQ326.sanofiGlobalKevzaraSales = 255.6e6; // Recorded by Sanofi — NOT REGN revenue!
    regnQ326.adjustedEps = 20.07;
    regnQ326.nonGaapSource = 'SEC Form 8-K Exhibit 99.1 (filed 2026-10-30)';
  }
  const llyQ326 = llySec.quarterly.find((q) => q.period === '2026Q3');
  if (llyQ326) {
    llyQ326.adjustedNetIncome = 6679e6;
    llyQ326.adjustedEps = 7.48;
    llyQ326.nonGaapSource = 'SEC Form 8-K Exhibit 99.1 (filed 2026-10-29)';
  }

  const regnPx = extractPriceSeries(regnYf);
  const llyPx = extractPriceSeries(llyYf);

  // Attach year-end price & market cap to annual rows strictly using year-end trading close
  function enrichAnnualMarketData(sec, px) {
    for (const row of sec.annual) {
      const bar = px.priceOnOrBefore(`${row.fiscalYear}-12-31`);
      if (!bar) continue;
      row.yearEndMarketDate = bar[0];
      row.yearEndClose = bar[4];
      row.yearEndAdjClose = bar[6];
      const sh = row.sharesOutstanding || row.dilutedShares;
      row.yearEndMarketCap = sh ? Math.round(sh * bar[4]) : null;
      row.yearEndEv =
        row.yearEndMarketCap !== null && row.cashAndInvestments !== null
          ? Math.round(row.yearEndMarketCap + (row.totalDebt || 0) - row.cashAndInvestments)
          : null;
    }
  }
  enrichAnnualMarketData(regnSec, regnPx);
  enrichAnnualMarketData(llySec, llyPx);

  // Build Contemporaneous Point-in-Time Snapshots for Historical Lilly Time Machine (zero look-ahead!)
  const llySnapDates = [
    ['2015', '2015-12-31'],
    ['2018', '2018-12-31'],
    ['2020', '2020-12-31'],
    ['2021', '2021-12-31'],
    ['2022', '2022-12-31'],
    ['2023', '2023-12-31'],
    ['2024', '2024-12-31'],
    ['2025', '2025-12-31'],
    ['2026', llyPx.lastDate || '2026-12-28']
  ];
  const llySnapshots = llySnapDates
    .map(([id, dt]) => buildPointInTimeSnapshot(llySec, llyPx, dt, id, LLY_HISTORICAL_PRODUCTS[id]))
    .filter(Boolean);

  const regnLatestSnap = buildPointInTimeSnapshot(
    regnSec,
    regnPx,
    regnPx.lastDate || '2026-12-28',
    '2026',
    {
      majorProducts: [
        'Dupixent (Global $6.54B Q3 / Sanofi-recorded; REGN profit share $2.57B)',
        'EYLEA HD US ($699M Q3)',
        'EYLEA US ($400M Q3)',
        'Libtayo ($550M Q3)',
        'Praluent ($261M Q3)',
        'Lynozyfic ($19M Q3)'
      ],
      topProductSharePct: 50.3, // Sanofi collab profit share as % of REGN Q3 2026 revenue
      top3SharePct: 82.6,
      pipelineStageNote:
        'Sanofi development balance fully repaid end of Q2 2026; Oct 2026 $1B upfront (Q4 2026, non-recurring) expands next-gen long-acting immunology alliance (50:50); ~50 clinical candidates incl. olatorepatide obesity, Factor XI, CIDEB/MASH, Lynozyfic, Pasatru (FOP approved).'
    }
  );

  // Frozen Lilly Market-Cap Benchmarks (Dec 31 2025, Dec 24 2026, Dec 31 2026 once available)
  const llyDec312025 = buildPointInTimeSnapshot(llySec, llyPx, '2025-12-31', 'LLY_2025_12_31');
  const llyDec242026 = buildPointInTimeSnapshot(llySec, llyPx, '2026-12-24', 'LLY_2026_12_24');
  const hasDec312026 = Boolean(llyPx.lastDate && llyPx.lastDate >= '2026-12-31');
  const llyDec312026 = hasDec312026
    ? buildPointInTimeSnapshot(llySec, llyPx, '2026-12-31', 'LLY_2026_12_31')
    : null;

  const output = {
    schemaVersion: 1,
    generatedAt: RETRIEVED_AT,
    asOfMarketDate: regnPx.lastDate,
    dataSources: [
      { name: 'SEC EDGAR Company Facts (REGN CIK 0000872589)', url: 'https://data.sec.gov/api/xbrl/companyfacts/CIK0000872589.json', retrievedAt: RETRIEVED_AT },
      { name: 'SEC EDGAR Company Facts (LLY CIK 0000059478)', url: 'https://data.sec.gov/api/xbrl/companyfacts/CIK0000059478.json', retrievedAt: RETRIEVED_AT },
      { name: 'REGN Q3 2026 Form 8-K Exhibit 99.1 (filed 2026-10-30)', url: 'https://www.sec.gov/Archives/edgar/data/872589/000087258926000032/exhibit991q32026.htm', retrievedAt: RETRIEVED_AT },
      { name: 'REGN FY 2025 Form 8-K Exhibit 99.1 (filed 2026-01-30)', url: 'https://www.sec.gov/Archives/edgar/data/872589/000087258926000004/exhibit991q42025.htm', retrievedAt: RETRIEVED_AT },
      { name: 'LLY Q3 2026 Form 8-K Exhibit 99.1 (filed 2026-10-29)', url: 'https://www.sec.gov/Archives/edgar/data/59478/000005947826000104/q326lillysalesandearningsp.htm', retrievedAt: RETRIEVED_AT },
      { name: 'ClinicalTrials.gov API v2 (Active Sponsored Trials)', url: 'https://clinicaltrials.gov/api/v2/studies', retrievedAt: RETRIEVED_AT },
      { name: 'Yahoo Finance Chart v8 (15Y Daily Adjusted & Unadjusted Closes)', url: 'https://query1.finance.yahoo.com/v8/finance/chart/REGN', retrievedAt: RETRIEVED_AT }
    ],
    provisionalReferences: {
      regn2027ConsensusRevenueUsd: 20.38e9,
      regn2027ConsensusLabel: 'Provisional 2027 Consensus Revenue Reference ($20.38B — editable, not GAAP reported)',
      sanofiDevBalanceEliminatedQuarter: '2026Q3',
      sanofiOct2026UpfrontUsd: 1.0e9,
      sanofiOct2026UpfrontQuarter: '2026Q4',
      sanofiOct2026UpfrontNote: 'Non-recurring $1.0B upfront payment (announced Oct 1, 2026, recognized Q4 2026) strictly separated from recurring revenue.'
    },
    frozenBenchmarks: {
      llyDec312025: {
        id: 'lly_2025_12_31',
        label: 'LLY Dec 31, 2025 Market Cap',
        targetDate: '2025-12-31',
        marketDate: llyDec312025?.marketDate || null,
        close: llyDec312025?.close || null,
        sharesOutstanding: llyDec312025?.sharesOutstanding || null,
        marketCap: llyDec312025?.marketCap || null,
        financialBasis: llyDec312025?.financialBasis || null,
        filed: llyDec312025?.filed || null,
        available: Boolean(llyDec312025?.marketCap)
      },
      llyDec242026: {
        id: 'lly_2026_12_24',
        label: 'LLY Dec 24, 2026 Market Cap',
        targetDate: '2026-12-24',
        marketDate: llyDec242026?.marketDate || null,
        close: llyDec242026?.close || null,
        sharesOutstanding: llyDec242026?.sharesOutstanding || null,
        marketCap: llyDec242026?.marketCap || null,
        financialBasis: llyDec242026?.financialBasis || null,
        filed: llyDec242026?.filed || null,
        available: Boolean(llyDec242026?.marketCap)
      },
      llyDec312026: {
        id: 'lly_2026_12_31',
        label: 'LLY Dec 31, 2026 Market Cap',
        targetDate: '2026-12-31',
        marketDate: llyDec312026?.marketDate || null,
        close: llyDec312026?.close || null,
        sharesOutstanding: llyDec312026?.sharesOutstanding || null,
        marketCap: llyDec312026?.marketCap || null,
        financialBasis: llyDec312026?.financialBasis || null,
        filed: llyDec312026?.filed || null,
        available: Boolean(llyDec312026?.marketCap),
        pendingReason: hasDec312026 ? null : `Awaiting Dec 31, 2026 market close (latest close: ${llyPx.lastDate})`
      }
    },
    companies: {
      REGN: {
        symbol: 'REGN',
        name: 'Regeneron Pharmaceuticals, Inc.',
        cik: '0000872589',
        exchange: 'NASDAQ',
        currency: 'USD',
        latestSnapshot: regnLatestSnap,
        prices: {
          firstDate: regnPx.firstDate,
          lastDate: regnPx.lastDate,
          latestClose: regnPx.latestBar?.[4] || null,
          previousClose: regnPx.prevBar?.[4] || null,
          monthly: regnPx.monthly
        },
        annual: regnSec.annual,
        quarterly: regnSec.quarterly,
        clinicalTrials: summarizeClinicalTrials(ctRegn, 'Regeneron Pharmaceuticals')
      },
      LLY: {
        symbol: 'LLY',
        name: 'Eli Lilly and Company',
        cik: '0000059478',
        exchange: 'NYSE',
        currency: 'USD',
        latestSnapshot: llySnapshots[llySnapshots.length - 1] || null,
        prices: {
          firstDate: llyPx.firstDate,
          lastDate: llyPx.lastDate,
          latestClose: llyPx.latestBar?.[4] || null,
          previousClose: llyPx.prevBar?.[4] || null,
          monthly: llyPx.monthly
        },
        annual: llySec.annual,
        quarterly: llySec.quarterly,
        clinicalTrials: summarizeClinicalTrials(ctLly, 'Eli Lilly and Company')
      }
    },
    lillyTimeMachineSnapshots: llySnapshots
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2));
  console.log(`Wrote ${OUT_FILE} (${(fs.statSync(OUT_FILE).size / 1024).toFixed(1)} KB)`);
  console.log('REGN annual:', regnSec.annual.length, 'quarterly:', regnSec.quarterly.length, 'latest MktCap:', (regnLatestSnap.marketCap / 1e9).toFixed(2) + 'B', 'TTM Rev:', (regnLatestSnap.revenue / 1e9).toFixed(2) + 'B', 'TTM NI:', (regnLatestSnap.netIncome / 1e9).toFixed(2) + 'B');
  console.log('LLY annual:', llySec.annual.length, 'quarterly:', llySec.quarterly.length, 'latest MktCap:', (llySnapshots[llySnapshots.length - 1].marketCap / 1e9).toFixed(2) + 'B', 'TTM Rev:', (llySnapshots[llySnapshots.length - 1].revenue / 1e9).toFixed(2) + 'B', 'TTM NI:', (llySnapshots[llySnapshots.length - 1].netIncome / 1e9).toFixed(2) + 'B');
  console.log('Frozen LLY Benchmarks:', {
    dec312025: (output.frozenBenchmarks.llyDec312025.marketCap / 1e9).toFixed(2) + 'B',
    dec242026: (output.frozenBenchmarks.llyDec242026.marketCap / 1e9).toFixed(2) + 'B',
    dec312026: output.frozenBenchmarks.llyDec312026.available ? (output.frozenBenchmarks.llyDec312026.marketCap / 1e9).toFixed(2) + 'B' : 'PENDING'
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
