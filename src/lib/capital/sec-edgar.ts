// Public SEC EDGAR Company Facts adapter for Viden Capital.
// Follows SEC fair-access policy: descriptive User-Agent, conservative pacing,
// 6-hour caching, amendment preference, YTD-vs-quarterly deduplication,
// point-in-time filing dates, and explicit handling of foreign/non-SEC filers.

import { normalizeSymbol } from './providers';

export interface SecFilingLink {
  form: string;
  filed: string;
  periodEnd: string;
  accession: string;
  items?: string[];
  url: string;
}

export interface SecAnnualPoint {
  fiscalYear: number;
  periodEnd: string;
  filed: string;
  form: string;
  revenue: number | null;
  grossProfit: number | null;
  netIncome: number | null;
  operatingIncome: number | null;
  epsDiluted: number | null;
  operatingCashFlow: number | null;
  capex: number | null;
  fcf: number | null;
  sbc: number | null;
  dilutedShares: number | null;
  grossMarginPct: number | null;
  operatingMarginPct: number | null;
  netMarginPct: number | null;
  filingUrl: string;
}

export interface SecQuarterlyTtmPoint {
  periodEnd: string;
  filed: string;
  form: string;
  ttmEps: number | null;
  ttmRevenue: number | null;
  method: 'ttm-quarterly' | 'latest-annual' | 'unavailable';
  filingUrl: string;
}

export interface SecForensicsSummary {
  fcfConversionPct: number | null;
  sbcPctRevenue: number | null;
  sbcPctFcf: number | null;
  trueFcfExSbc: number | null;
  shareCountChangePct: number | null;
  shareCountCagrPct: number | null;
  shareCountSpanYears: number | null;
  avgGrossMargin5yPct: number | null;
  avgOpMargin5yPct: number | null;
  avgNetMargin5yPct: number | null;
}

export interface SecFundamentalsResult {
  symbol: string;
  available: boolean;
  reason?: string;
  cik?: string;
  entityName?: string;
  currency?: string;
  retrievedAt: string;
  asOfPeriod?: string | null;
  latestFiledDate?: string | null;
  ttm?: {
    revenue: number | null;
    grossProfit: number | null;
    netIncome: number | null;
    operatingIncome: number | null;
    epsDiluted: number | null;
    operatingCashFlow: number | null;
    capex: number | null;
    fcf: number | null;
    sbc: number | null;
    trueFcfExSbc: number | null;
    revenueYoYPct: number | null;
    epsYoYPct: number | null;
    grossMarginPct: number | null;
    operatingMarginPct: number | null;
    netMarginPct: number | null;
    periodMethod: 'ttm-quarterly' | 'latest-annual' | 'unavailable';
  };
  balanceSheet?: {
    periodEnd: string | null;
    filed: string | null;
    totalDebt: number | null;
    cashAndEquivalents: number | null;
    stockholdersEquity: number | null;
    dilutedShares: number | null;
    interestExpenseTtm: number | null;
    roicPct: number | null;
    interestCoverage: number | null;
  };
  forensics?: SecForensicsSummary;
  annualHistory?: SecAnnualPoint[];
  quarterlyTtmHistory?: SecQuarterlyTtmPoint[];
  filings?: SecFilingLink[];
  recentFilings?: SecFilingLink[];
  warnings: string[];
  provenance: {
    source: string;
    origin: 'reported' | 'calculated';
    retrievedAt: string;
    asOfPeriod: string | null;
  };
}

interface RawFactEntry {
  start?: string;
  end: string;
  val: number;
  accn?: string;
  fy?: number;
  fp?: string;
  form?: string;
  filed?: string;
  frame?: string;
}

const SEC_USER_AGENT = 'VidenStrategy-CapitalResearch/1.0 (https://www.videnstrategy.com; research@videnstrategy.com)';
const SEC_HOSTS = new Set<string>(['www.sec.gov', 'data.sec.gov']);
const SEC_TIMEOUT_MS = 9000;
const TICKER_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const FACTS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MIN_REQUEST_INTERVAL_MS = 220; // <= 4.5 req/sec (well below SEC 10 req/sec limit)

let lastSecRequestMs = 0;
let tickerMapCache: { expiresAt: number; map: Map<string, { cik: string; title: string }> } | null = null;
const factsCache = new Map<string, { expiresAt: number; value: SecFundamentalsResult }>();

export function clearSecCache(): void {
  tickerMapCache = null;
  factsCache.clear();
}

function assertSecUrl(rawUrl: string): void {
  const u = new URL(rawUrl);
  if (u.protocol !== 'https:' || !SEC_HOSTS.has(u.hostname)) {
    throw new Error('Blocked non-SEC upstream URL');
  }
}

async function secFetchJson(url: string, fetchImpl: typeof fetch): Promise<any> {
  assertSecUrl(url);
  const now = Date.now();
  const wait = Math.max(0, lastSecRequestMs + MIN_REQUEST_INTERVAL_MS - now);
  if (wait > 0) {
    await new Promise((r) => setTimeout(r, wait));
  }
  lastSecRequestMs = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEC_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        'User-Agent': SEC_USER_AGENT,
        Accept: 'application/json'
      }
    });
    if (!res.ok) {
      const err: any = new Error(`SEC EDGAR HTTP ${res.status}`);
      err.statusCode = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function buildSecFilingUrl(cik: string, accession?: string): string {
  const cikNum = String(Number(cik));
  if (!accession) {
    return `https://www.sec.gov/edgar/browse/?CIK=${cik.padStart(10, '0')}`;
  }
  const cleanAccn = accession.replace(/[^0-9-]/g, '');
  const noDash = cleanAccn.replace(/-/g, '');
  return `https://www.sec.gov/Archives/edgar/data/${cikNum}/${noDash}/${cleanAccn}-index.htm`;
}

function daysBetween(start?: string, end?: string): number | null {
  if (!start || !end) return null;
  const s = Date.parse(start);
  const e = Date.parse(end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return null;
  return Math.round((e - s) / 86400000);
}

function pickFactSeries(
  factsObj: any,
  concepts: string[],
  unitPreferences: string[]
): { entries: RawFactEntry[]; unit: string | null; concept: string | null } {
  const namespaces = ['us-gaap', 'ifrs-full', 'dei'];
  for (const ns of namespaces) {
    const nsObj = factsObj && factsObj[ns];
    if (!nsObj) continue;
    for (const concept of concepts) {
      const item = nsObj[concept];
      if (!item || !item.units) continue;
      for (const unit of unitPreferences) {
        if (Array.isArray(item.units[unit]) && item.units[unit].length) {
          return { entries: item.units[unit], unit, concept: `${ns}:${concept}` };
        }
      }
      // Fallback: first matching currency unit if non-USD IFRS filer
      const unitKeys = Object.keys(item.units);
      for (const uk of unitKeys) {
        if (
          (unitPreferences.includes('USD') && /^[A-Z]{3}$/.test(uk)) ||
          (unitPreferences.includes('USD/shares') && /^[A-Z]{3}\/shares$/i.test(uk))
        ) {
          if (Array.isArray(item.units[uk]) && item.units[uk].length) {
            return { entries: item.units[uk], unit: uk, concept: `${ns}:${concept}` };
          }
        }
      }
    }
  }
  return { entries: [], unit: null, concept: null };
}

/**
 * Deduplicates amended / repeated filings for the exact same (start, end) duration
 * by preferring the latest `filed` date, and filtering to filings on or before `asOfFiledDate`.
 */
function deduplicateFlowFacts(
  entries: RawFactEntry[],
  asOfFiledDate?: string
): RawFactEntry[] {
  const allowedForms = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A', '20-F', '20-F/A']);
  const bySpan = new Map<string, RawFactEntry>();

  for (const e of entries) {
    if (!e || typeof e.val !== 'number' || !Number.isFinite(e.val)) continue;
    if (!e.start || !e.end || !e.filed) continue;
    if (e.form && !allowedForms.has(e.form)) continue;
    if (asOfFiledDate && e.filed > asOfFiledDate) continue;

    const spanKey = `${e.start}__${e.end}`;
    const existing = bySpan.get(spanKey);
    if (!existing || (e.filed > (existing.filed || '')) || (e.filed === existing.filed && String(e.form || '').endsWith('/A'))) {
      bySpan.set(spanKey, e);
    }
  }
  return Array.from(bySpan.values()).sort((a, b) => a.end.localeCompare(b.end));
}

function deduplicateInstantFacts(
  entries: RawFactEntry[],
  asOfFiledDate?: string
): RawFactEntry[] {
  const allowedForms = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A', '20-F', '20-F/A']);
  const byEnd = new Map<string, RawFactEntry>();

  for (const e of entries) {
    if (!e || typeof e.val !== 'number' || !Number.isFinite(e.val)) continue;
    if (!e.end || !e.filed) continue;
    if (e.form && !allowedForms.has(e.form)) continue;
    if (asOfFiledDate && e.filed > asOfFiledDate) continue;

    const existing = byEnd.get(e.end);
    if (!existing || (e.filed > (existing.filed || ''))) {
      byEnd.set(e.end, e);
    }
  }
  return Array.from(byEnd.values()).sort((a, b) => a.end.localeCompare(b.end));
}

/**
 * Extracts annual (~330–380 day) flow series without double counting.
 */
function extractAnnualFlows(entries: RawFactEntry[], asOfFiledDate?: string): RawFactEntry[] {
  const deduped = deduplicateFlowFacts(entries, asOfFiledDate);
  const annual = deduped.filter((e) => {
    const d = daysBetween(e.start, e.end);
    return d !== null && d >= 330 && d <= 385;
  });
  // Keep one record per distinct end-date year bucket (preferring 10-K/20-F)
  const byEnd = new Map<string, RawFactEntry>();
  for (const e of annual) {
    const prev = byEnd.get(e.end);
    if (!prev || (e.filed || '') > (prev.filed || '')) {
      byEnd.set(e.end, e);
    }
  }
  return Array.from(byEnd.values()).sort((a, b) => a.end.localeCompare(b.end));
}

/**
 * Computes clean Trailing 12-Month (TTM) flow value avoiding YTD vs standalone double-counting:
 * Method A: Latest annual + latest YTD (10-Q after annual end) - prior-year matching YTD.
 * Method B: Sum of 4 consecutive standalone ~90-day quarters.
 * Method C: Latest annual (when no interim 10-Q exists, e.g. 20-F or just after 10-K).
 */
export function computeTtmFlow(
  entries: RawFactEntry[],
  asOfFiledDate?: string
): { value: number | null; priorValue: number | null; periodEnd: string | null; filed: string | null; method: 'ttm-quarterly' | 'latest-annual' | 'unavailable' } {
  const deduped = deduplicateFlowFacts(entries, asOfFiledDate);
  if (!deduped.length) {
    return { value: null, priorValue: null, periodEnd: null, filed: null, method: 'unavailable' };
  }

  const annuals = extractAnnualFlows(entries, asOfFiledDate);
  const latestAnnual = annuals.length ? annuals[annuals.length - 1] : null;
  const prevAnnual = annuals.length >= 2 ? annuals[annuals.length - 2] : null;

  // Standalone quarters (~70 to 105 days)
  const quarters = deduped.filter((e) => {
    const d = daysBetween(e.start, e.end);
    return d !== null && d >= 70 && d <= 108;
  });

  // Check if there is a newer YTD (interim) period after latestAnnual
  if (latestAnnual) {
    const postAnnualInterims = deduped
      .filter((e) => {
        const d = daysBetween(e.start, e.end);
        return e.end > latestAnnual.end && d !== null && d >= 70 && d <= 300;
      })
      .sort((a, b) => b.end.localeCompare(a.end));

    for (const curYtd of postAnnualInterims) {
      const curDays = daysBetween(curYtd.start, curYtd.end) || 0;
      // Find matching prior-year YTD with ~365d earlier end and similar duration (±15 days)
      const priorMatch = deduped.find((p) => {
        const pDays = daysBetween(p.start, p.end);
        const endDiff = daysBetween(p.end, curYtd.end);
        return (
          pDays !== null &&
          Math.abs(pDays - curDays) <= 18 &&
          endDiff !== null &&
          endDiff >= 345 &&
          endDiff <= 385
        );
      });
      if (priorMatch) {
        const ttmVal = latestAnnual.val + curYtd.val - priorMatch.val;
        const priorVal = prevAnnual ? prevAnnual.val : null;
        return {
          value: ttmVal,
          priorValue: priorVal,
          periodEnd: curYtd.end,
          filed: curYtd.filed || latestAnnual.filed || null,
          method: 'ttm-quarterly'
        };
      }
    }
  }

  // Method B: 4 consecutive standalone quarters with contiguous non-overlapping spans
  if (quarters.length >= 4) {
    const last4 = quarters.slice(-4);
    const totalDays = daysBetween(last4[0].start, last4[3].end);
    const nonOverlapping = last4.every((q, i) => i === 0 || (q.start || '') >= last4[i - 1].end);
    if (nonOverlapping && totalDays !== null && totalDays >= 330 && totalDays <= 385) {
      const sum4 = last4.reduce((acc, q) => acc + q.val, 0);
      let priorSum: number | null = null;
      if (quarters.length >= 8) {
        const prev4 = quarters.slice(-8, -4);
        const prevDays = daysBetween(prev4[0].start, prev4[3].end);
        if (prevDays !== null && prevDays >= 330 && prevDays <= 385) {
          priorSum = prev4.reduce((acc, q) => acc + q.val, 0);
        }
      }
      return {
        value: sum4,
        priorValue: priorSum !== null ? priorSum : (prevAnnual ? prevAnnual.val : null),
        periodEnd: last4[3].end,
        filed: last4[3].filed || null,
        method: 'ttm-quarterly'
      };
    }
  }

  if (latestAnnual) {
    return {
      value: latestAnnual.val,
      priorValue: prevAnnual ? prevAnnual.val : null,
      periodEnd: latestAnnual.end,
      filed: latestAnnual.filed || null,
      method: 'latest-annual'
    };
  }

  return { value: null, priorValue: null, periodEnd: null, filed: null, method: 'unavailable' };
}

/**
 * Builds a point-in-time quarterly rolling TTM EPS & revenue series (up to 24 quarters)
 * strictly filtering to facts filed on or before each quarter's filing date (zero look-ahead bias).
 */
export function computeQuarterlyTtmHistory(
  epsEntries: RawFactEntry[],
  revEntries: RawFactEntry[],
  cik: string,
  asOfFiledDate?: string
): SecQuarterlyTtmPoint[] {
  const allowedForms = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A', '20-F', '20-F/A']);
  // Identify unique quarterly/annual period ends using their EARLIEST filing date (initial public release,
  // avoiding comparative rows in later 10-Q/10-K filings that overwrite filed date and create look-ahead bias).
  const byPeriod = new Map<string, { periodEnd: string; filed: string; form: string; accn?: string }>();
  for (const e of epsEntries) {
    if (!e || typeof e.val !== 'number' || !Number.isFinite(e.val)) continue;
    if (!e.start || !e.end || !e.filed) continue;
    if (e.form && !allowedForms.has(e.form)) continue;
    if (asOfFiledDate && e.filed > asOfFiledDate) continue;
    const d = daysBetween(e.start, e.end);
    if (d === null || d < 70 || d > 385) continue;
    const prev = byPeriod.get(e.end);
    if (!prev || e.filed < prev.filed) {
      byPeriod.set(e.end, {
        periodEnd: e.end,
        filed: e.filed,
        form: e.form || '10-Q',
        accn: e.accn
      });
    }
  }

  const candidatePeriods = Array.from(byPeriod.values())
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd))
    .slice(-24);

  const out: SecQuarterlyTtmPoint[] = [];
  for (const cand of candidatePeriods) {
    const epsAtDate = computeTtmFlow(epsEntries, cand.filed);
    if (epsAtDate.value === null || epsAtDate.periodEnd !== cand.periodEnd) continue;
    const revAtDate = computeTtmFlow(revEntries, cand.filed);
    out.push({
      periodEnd: cand.periodEnd,
      filed: cand.filed,
      form: cand.form,
      ttmEps: Number(epsAtDate.value.toFixed(4)),
      ttmRevenue: revAtDate.value !== null ? revAtDate.value : null,
      method: epsAtDate.method,
      filingUrl: buildSecFilingUrl(cik, cand.accn)
    });
  }
  return out;
}

export function parseRecentSubmissionsFilings(
  cik: string,
  submissionsJson: any,
  limit = 10
): SecFilingLink[] {
  const recent = submissionsJson && submissionsJson.filings && submissionsJson.filings.recent;
  if (!recent || !Array.isArray(recent.form)) return [];

  const allowed = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A', '8-K', '8-K/A', '20-F', '6-K']);
  const out: SecFilingLink[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < recent.form.length && out.length < limit; i += 1) {
    const form = String(recent.form[i] || '').toUpperCase();
    if (!allowed.has(form)) continue;
    const accn = String(recent.accessionNumber?.[i] || '');
    const filed = String(recent.filingDate?.[i] || '');
    const reportDate = String(recent.reportDate?.[i] || filed);
    if (!accn || !filed || seen.has(accn)) continue;
    seen.add(accn);
    const rawItems = recent.items?.[i];
    const items = Array.isArray(rawItems)
      ? rawItems.map(String).filter(Boolean)
      : typeof rawItems === 'string' && rawItems.trim()
        ? rawItems.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
    out.push({
      form,
      filed,
      periodEnd: reportDate,
      accession: accn,
      ...(items && items.length ? { items } : {}),
      url: buildSecFilingUrl(cik, accn)
    });
  }
  return out;
}

export function parseSecCompanyFacts(
  symbol: string,
  cik: string,
  entityName: string,
  companyFactsJson: any,
  nowMs: number,
  asOfFiledDate?: string
): SecFundamentalsResult {
  const retrievedAt = new Date(nowMs).toISOString();
  const facts = companyFactsJson && companyFactsJson.facts ? companyFactsJson.facts : {};
  const warnings: string[] = [];

  const revSeries = pickFactSeries(
    facts,
    [
      'RevenueFromContractWithCustomerExcludingAssessedTax',
      'Revenues',
      'SalesRevenueNet',
      'RevenueFromContractWithCustomerIncludingAssessedTax',
      'Revenue'
    ],
    ['USD']
  );
  const grossProfitSeries = pickFactSeries(facts, ['GrossProfit'], ['USD']);
  const niSeries = pickFactSeries(facts, ['NetIncomeLoss', 'ProfitLoss'], ['USD']);
  const opIncSeries = pickFactSeries(facts, ['OperatingIncomeLoss', 'OperatingProfitLoss'], ['USD']);
  const epsSeries = pickFactSeries(
    facts,
    ['EarningsPerShareDiluted', 'DilutedEarningsLossPerShare'],
    ['USD/shares']
  );
  const ocfSeries = pickFactSeries(
    facts,
    ['NetCashProvidedByUsedInOperatingActivities', 'CashFlowsFromUsedInOperatingActivities'],
    ['USD']
  );
  const capexSeries = pickFactSeries(
    facts,
    [
      'PaymentsToAcquirePropertyPlantAndEquipment',
      'CapitalExpenditure',
      'PaymentsToAcquireProductiveAssets'
    ],
    ['USD']
  );
  const sbcSeries = pickFactSeries(
    facts,
    [
      'ShareBasedCompensation',
      'AllocatedShareBasedCompensationExpense',
      'EmployeeServiceShareBasedCompensationNonvestedAwardsTotalCompensationCostNotYetRecognized'
    ],
    ['USD']
  );
  const sharesSeries = pickFactSeries(
    facts,
    ['WeightedAverageNumberOfDilutedSharesOutstanding', 'CommonStockSharesOutstanding', 'EntityCommonStockSharesOutstanding'],
    ['shares']
  );
  const debtLongSeries = pickFactSeries(
    facts,
    ['LongTermDebtNoncurrent', 'LongTermDebt', 'LongTermDebtAndCapitalLeaseObligations'],
    ['USD']
  );
  const debtShortSeries = pickFactSeries(
    facts,
    ['LongTermDebtCurrent', 'ShortTermBorrowings', 'DebtCurrent'],
    ['USD']
  );
  const cashSeries = pickFactSeries(
    facts,
    ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsAndShortTermInvestments'],
    ['USD']
  );
  const equitySeries = pickFactSeries(
    facts,
    ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'Equity'],
    ['USD']
  );
  const interestSeries = pickFactSeries(
    facts,
    ['InterestExpense', 'InterestExpenseDebt', 'InterestIncomeExpenseNet'],
    ['USD']
  );

  const detectedCurrency = revSeries.unit || niSeries.unit || 'USD';
  if (detectedCurrency !== 'USD') {
    warnings.push(`SEC filings reported in ${detectedCurrency}; verify ADR ratios and FX conversion before comparing with USD prices.`);
  }

  const revTtm = computeTtmFlow(revSeries.entries, asOfFiledDate);
  const gpTtm = computeTtmFlow(grossProfitSeries.entries, asOfFiledDate);
  const niTtm = computeTtmFlow(niSeries.entries, asOfFiledDate);
  const opIncTtm = computeTtmFlow(opIncSeries.entries, asOfFiledDate);
  const epsTtm = computeTtmFlow(epsSeries.entries, asOfFiledDate);
  const ocfTtm = computeTtmFlow(ocfSeries.entries, asOfFiledDate);
  const capexTtm = computeTtmFlow(capexSeries.entries, asOfFiledDate);
  const sbcTtm = computeTtmFlow(sbcSeries.entries, asOfFiledDate);
  const interestTtm = computeTtmFlow(interestSeries.entries, asOfFiledDate);

  const fcfTtmVal =
    ocfTtm.value !== null && capexTtm.value !== null
      ? ocfTtm.value - Math.abs(capexTtm.value)
      : null;
  const sbcTtmVal = sbcTtm.value !== null && sbcTtm.value >= 0 ? sbcTtm.value : null;
  const trueFcfExSbc =
    fcfTtmVal !== null && sbcTtmVal !== null ? fcfTtmVal - sbcTtmVal : null;

  const revenueYoYPct =
    revTtm.value !== null && revTtm.priorValue !== null && revTtm.priorValue > 0
      ? Number((((revTtm.value - revTtm.priorValue) / revTtm.priorValue) * 100).toFixed(2))
      : null;
  const epsYoYPct =
    epsTtm.value !== null && epsTtm.priorValue !== null && epsTtm.priorValue > 0
      ? Number((((epsTtm.value - epsTtm.priorValue) / epsTtm.priorValue) * 100).toFixed(2))
      : null;
  const grossMarginPct =
    gpTtm.value !== null && revTtm.value !== null && revTtm.value > 0
      ? Number(((gpTtm.value / revTtm.value) * 100).toFixed(2))
      : null;
  const operatingMarginPct =
    opIncTtm.value !== null && revTtm.value !== null && revTtm.value > 0
      ? Number(((opIncTtm.value / revTtm.value) * 100).toFixed(2))
      : null;
  const netMarginPct =
    niTtm.value !== null && revTtm.value !== null && revTtm.value > 0
      ? Number(((niTtm.value / revTtm.value) * 100).toFixed(2))
      : null;

  // Balance sheet instant points
  const longDebtList = deduplicateInstantFacts(debtLongSeries.entries, asOfFiledDate);
  const shortDebtList = deduplicateInstantFacts(debtShortSeries.entries, asOfFiledDate);
  const cashList = deduplicateInstantFacts(cashSeries.entries, asOfFiledDate);
  const equityList = deduplicateInstantFacts(equitySeries.entries, asOfFiledDate);
  const sharesList = deduplicateInstantFacts(sharesSeries.entries, asOfFiledDate);

  const latestLongDebt = longDebtList.length ? longDebtList[longDebtList.length - 1] : null;
  const latestShortDebt = shortDebtList.length ? shortDebtList[shortDebtList.length - 1] : null;
  const latestCash = cashList.length ? cashList[cashList.length - 1] : null;
  const latestEquity = equityList.length ? equityList[equityList.length - 1] : null;
  const latestShares = sharesList.length ? sharesList[sharesList.length - 1] : null;

  const totalDebt =
    latestLongDebt || latestShortDebt
      ? (latestLongDebt ? latestLongDebt.val : 0) + (latestShortDebt ? latestShortDebt.val : 0)
      : null;

  const bsPeriodEnd =
    (latestEquity && latestEquity.end) ||
    (latestCash && latestCash.end) ||
    (latestLongDebt && latestLongDebt.end) ||
    null;
  const bsFiled =
    (latestEquity && latestEquity.filed) ||
    (latestCash && latestCash.filed) ||
    (latestLongDebt && latestLongDebt.filed) ||
    null;

  // Approximate ROIC = Operating Income * (1 - 0.21) / (Total Debt + Equity - Cash)
  let roicPct: number | null = null;
  if (opIncTtm.value !== null && latestEquity) {
    const investedCapital =
      (totalDebt || 0) + latestEquity.val - (latestCash ? latestCash.val : 0);
    if (investedCapital > 0) {
      const nopat = opIncTtm.value * 0.79;
      roicPct = Number(((nopat / investedCapital) * 100).toFixed(2));
    }
  }

  let interestCoverage: number | null = null;
  if (opIncTtm.value !== null && interestTtm.value !== null && Math.abs(interestTtm.value) > 0) {
    interestCoverage = Number((opIncTtm.value / Math.abs(interestTtm.value)).toFixed(2));
  }

  // Annual history (last 6 fiscal years) for forensics, margins & valuation
  const annualRevs = extractAnnualFlows(revSeries.entries, asOfFiledDate);
  const annualGp = extractAnnualFlows(grossProfitSeries.entries, asOfFiledDate);
  const annualEps = extractAnnualFlows(epsSeries.entries, asOfFiledDate);
  const annualNi = extractAnnualFlows(niSeries.entries, asOfFiledDate);
  const annualOpInc = extractAnnualFlows(opIncSeries.entries, asOfFiledDate);
  const annualOcf = extractAnnualFlows(ocfSeries.entries, asOfFiledDate);
  const annualCapex = extractAnnualFlows(capexSeries.entries, asOfFiledDate);
  const annualSbc = extractAnnualFlows(sbcSeries.entries, asOfFiledDate);
  const annualSharesFlow = extractAnnualFlows(sharesSeries.entries, asOfFiledDate);

  const periodEnds = Array.from(
    new Set([
      ...annualRevs.map((e) => e.end),
      ...annualEps.map((e) => e.end),
      ...annualNi.map((e) => e.end)
    ])
  )
    .sort()
    .slice(-6);

  const byEndMap = (arr: RawFactEntry[]) => new Map(arr.map((e) => [e.end, e]));
  const revByEnd = byEndMap(annualRevs);
  const gpByEnd = byEndMap(annualGp);
  const epsByEnd = byEndMap(annualEps);
  const niByEnd = byEndMap(annualNi);
  const opByEnd = byEndMap(annualOpInc);
  const ocfByEnd = byEndMap(annualOcf);
  const capexByEnd = byEndMap(annualCapex);
  const sbcByEnd = byEndMap(annualSbc);
  const sharesFlowByEnd = byEndMap(annualSharesFlow);
  const sharesInstByEnd = byEndMap(sharesList);

  const annualHistory: SecAnnualPoint[] = periodEnds.map((end) => {
    const r = revByEnd.get(end);
    const gp = gpByEnd.get(end);
    const ep = epsByEnd.get(end);
    const n = niByEnd.get(end);
    const op = opByEnd.get(end);
    const ocf = ocfByEnd.get(end);
    const cap = capexByEnd.get(end);
    const sbc = sbcByEnd.get(end);
    const sh = sharesFlowByEnd.get(end) || sharesInstByEnd.get(end);
    const anchor = r || ep || n;
    const accn = anchor ? anchor.accn : undefined;
    // Derive fiscal year from periodEnd (not anchor.fy, which reflects comparative 10-K filing year)
    const fy = Number(end.slice(0, 4));
    const fcf = ocf && cap ? ocf.val - Math.abs(cap.val) : null;
    const revVal = r ? r.val : null;
    const gm = gp && revVal && revVal > 0 ? Number(((gp.val / revVal) * 100).toFixed(2)) : null;
    const om = op && revVal && revVal > 0 ? Number(((op.val / revVal) * 100).toFixed(2)) : null;
    const nm = n && revVal && revVal > 0 ? Number(((n.val / revVal) * 100).toFixed(2)) : null;
    return {
      fiscalYear: fy,
      periodEnd: end,
      filed: (anchor && anchor.filed) || end,
      form: (anchor && anchor.form) || '10-K',
      revenue: revVal,
      grossProfit: gp ? gp.val : null,
      netIncome: n ? n.val : null,
      operatingIncome: op ? op.val : null,
      epsDiluted: ep ? ep.val : null,
      operatingCashFlow: ocf ? ocf.val : null,
      capex: cap ? Math.abs(cap.val) : null,
      fcf,
      sbc: sbc && sbc.val >= 0 ? sbc.val : null,
      dilutedShares: sh && sh.val > 0 ? sh.val : null,
      grossMarginPct: gm,
      operatingMarginPct: om,
      netMarginPct: nm,
      filingUrl: buildSecFilingUrl(cik, accn)
    };
  });

  // Forensics & 5-year margin / share dilution aggregates
  const avgNum = (vals: Array<number | null>): number | null => {
    const valid = vals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (!valid.length) return null;
    return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2));
  };
  const recent5 = annualHistory.slice(-5);
  const avgGrossMargin5yPct = avgNum(recent5.map((a) => a.grossMarginPct));
  const avgOpMargin5yPct = avgNum(recent5.map((a) => a.operatingMarginPct));
  const avgNetMargin5yPct = avgNum(recent5.map((a) => a.netMarginPct));

  const fcfConversionPct =
    fcfTtmVal !== null && niTtm.value !== null && niTtm.value > 0
      ? Number(((fcfTtmVal / niTtm.value) * 100).toFixed(1))
      : null;
  const sbcPctRevenue =
    sbcTtmVal !== null && revTtm.value !== null && revTtm.value > 0
      ? Number(((sbcTtmVal / revTtm.value) * 100).toFixed(2))
      : null;
  const sbcPctFcf =
    sbcTtmVal !== null && fcfTtmVal !== null && fcfTtmVal > 0
      ? Number(((sbcTtmVal / fcfTtmVal) * 100).toFixed(1))
      : null;

  const sharePoints = annualHistory.filter((a) => typeof a.dilutedShares === 'number' && a.dilutedShares > 0);
  let shareCountChangePct: number | null = null;
  let shareCountCagrPct: number | null = null;
  let shareCountSpanYears: number | null = null;
  if (sharePoints.length >= 2) {
    const first = sharePoints[Math.max(0, sharePoints.length - 5)]; // Up to 4-year span when 5+ FYs exist
    const last = sharePoints[sharePoints.length - 1];
    const msDiff = Date.parse(last.periodEnd) - Date.parse(first.periodEnd);
    const span = Math.max(1, Math.round(msDiff / (365.25 * 86400000)));
    if (first.dilutedShares && last.dilutedShares && first.dilutedShares > 0) {
      shareCountSpanYears = span;
      shareCountChangePct = Number((((last.dilutedShares / first.dilutedShares) - 1) * 100).toFixed(2));
      shareCountCagrPct = Number(((Math.pow(last.dilutedShares / first.dilutedShares, 1 / span) - 1) * 100).toFixed(2));
    }
  }

  // Quarterly rolling TTM history (zero look-ahead bias)
  const quarterlyTtmHistory = computeQuarterlyTtmHistory(epsSeries.entries, revSeries.entries, cik, asOfFiledDate);

  // Collect unique recent filings with direct SEC URLs
  const filingSeen = new Set<string>();
  const filings: SecFilingLink[] = [];
  const allRecent = [...revSeries.entries, ...epsSeries.entries, ...niSeries.entries]
    .filter((e) => e && e.accn && e.filed && (!asOfFiledDate || e.filed <= asOfFiledDate))
    .sort((a, b) => (b.filed || '').localeCompare(a.filed || ''));

  for (const e of allRecent) {
    if (!e.accn || filingSeen.has(e.accn)) continue;
    filingSeen.add(e.accn);
    filings.push({
      form: e.form || 'FILING',
      filed: e.filed || '',
      periodEnd: e.end,
      accession: e.accn,
      url: buildSecFilingUrl(cik, e.accn)
    });
    if (filings.length >= 8) break;
  }

  const asOfPeriod = revTtm.periodEnd || epsTtm.periodEnd || bsPeriodEnd || null;
  const latestFiledDate = revTtm.filed || epsTtm.filed || bsFiled || null;

  if (!asOfPeriod) {
    warnings.push('No standard US-GAAP/IFRS revenue or EPS facts found in SEC Company Facts.');
  }

  return {
    symbol,
    available: Boolean(asOfPeriod),
    cik: cik.padStart(10, '0'),
    entityName: entityName || companyFactsJson.entityName || symbol,
    currency: detectedCurrency,
    retrievedAt,
    asOfPeriod,
    latestFiledDate,
    ttm: {
      revenue: revTtm.value,
      grossProfit: gpTtm.value,
      netIncome: niTtm.value,
      operatingIncome: opIncTtm.value,
      epsDiluted: epsTtm.value,
      operatingCashFlow: ocfTtm.value,
      capex: capexTtm.value !== null ? Math.abs(capexTtm.value) : null,
      fcf: fcfTtmVal,
      sbc: sbcTtmVal,
      trueFcfExSbc,
      revenueYoYPct,
      epsYoYPct,
      grossMarginPct,
      operatingMarginPct,
      netMarginPct,
      periodMethod: revTtm.method !== 'unavailable' ? revTtm.method : epsTtm.method
    },
    balanceSheet: {
      periodEnd: bsPeriodEnd,
      filed: bsFiled,
      totalDebt,
      cashAndEquivalents: latestCash ? latestCash.val : null,
      stockholdersEquity: latestEquity ? latestEquity.val : null,
      dilutedShares: latestShares ? latestShares.val : null,
      interestExpenseTtm: interestTtm.value !== null ? Math.abs(interestTtm.value) : null,
      roicPct,
      interestCoverage
    },
    forensics: {
      fcfConversionPct,
      sbcPctRevenue,
      sbcPctFcf,
      trueFcfExSbc,
      shareCountChangePct,
      shareCountCagrPct,
      shareCountSpanYears,
      avgGrossMargin5yPct,
      avgOpMargin5yPct,
      avgNetMargin5yPct
    },
    annualHistory,
    quarterlyTtmHistory,
    filings,
    recentFilings: filings,
    warnings,
    provenance: {
      source: 'SEC EDGAR XBRL Company Facts',
      origin: 'reported',
      retrievedAt,
      asOfPeriod
    }
  };
}

async function resolveCik(
  symbol: string,
  fetchImpl: typeof fetch,
  nowMs: number
): Promise<{ cik: string; title: string } | null> {
  if (!tickerMapCache || tickerMapCache.expiresAt <= nowMs) {
    const raw = await secFetchJson('https://www.sec.gov/files/company_tickers.json', fetchImpl);
    const map = new Map<string, { cik: string; title: string }>();
    for (const item of Object.values(raw || {}) as any[]) {
      if (!item || !item.ticker || item.cik_str === undefined) continue;
      const ticker = String(item.ticker).toUpperCase();
      map.set(ticker, {
        cik: String(item.cik_str).padStart(10, '0'),
        title: String(item.title || ticker)
      });
    }
    tickerMapCache = { expiresAt: nowMs + TICKER_CACHE_TTL_MS, map };
  }
  return (
    tickerMapCache.map.get(symbol) ||
    tickerMapCache.map.get(symbol.replace(/\./g, '-')) ||
    null
  );
}

export async function fetchSecFundamentals(
  rawSymbol: string,
  options: { fetchImpl?: typeof fetch; nowMs?: number; bypassCache?: boolean } = {}
): Promise<SecFundamentalsResult> {
  const symbol = normalizeSymbol(rawSymbol);
  const fetchImpl = options.fetchImpl || fetch;
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  const retrievedAt = new Date(nowMs).toISOString();

  if (!options.bypassCache) {
    const cached = factsCache.get(symbol);
    if (cached && cached.expiresAt > nowMs) return cached.value;
  }

  if (/\.(DE|L|TO|PA|AS|SW|HK|T)$/i.test(symbol)) {
    return {
      symbol,
      available: false,
      reason: 'Non-US exchange listing; SEC EDGAR XBRL facts are not applicable. Import dated fundamentals manually.',
      retrievedAt,
      warnings: ['Foreign listing outside SEC EDGAR domestic filer scope.'],
      provenance: {
        source: 'SEC EDGAR XBRL Company Facts',
        origin: 'reported',
        retrievedAt,
        asOfPeriod: null
      }
    };
  }

  const match = await resolveCik(symbol, fetchImpl, nowMs);
  if (!match) {
    return {
      symbol,
      available: false,
      reason: 'No matching SEC EDGAR CIK found (ETF, foreign listing, or recent listing).',
      retrievedAt,
      warnings: ['Not matched in SEC EDGAR company_tickers.json.'],
      provenance: {
        source: 'SEC EDGAR XBRL Company Facts',
        origin: 'reported',
        retrievedAt,
        asOfPeriod: null
      }
    };
  }

  const factsUrl = `https://data.sec.gov/api/xbrl/companyfacts/CIK${match.cik}.json`;
  const rawFacts = await secFetchJson(factsUrl, fetchImpl);
  const parsed = parseSecCompanyFacts(symbol, match.cik, match.title, rawFacts, nowMs);

  // Best-effort fetch of recent 10-K / 10-Q / 8-K submissions feed (respects SEC pacer; non-fatal)
  try {
    const subUrl = `https://data.sec.gov/submissions/CIK${match.cik}.json`;
    const subJson = await secFetchJson(subUrl, fetchImpl);
    const subFilings = parseRecentSubmissionsFilings(match.cik, subJson, 10);
    if (subFilings.length) {
      parsed.recentFilings = subFilings;
      parsed.filings = subFilings.slice(0, 6);
    }
  } catch {
    // Keep companyfacts-derived filings list if submissions endpoint fails or times out
  }

  factsCache.set(symbol, { expiresAt: nowMs + FACTS_CACHE_TTL_MS, value: parsed });
  return parsed;
}
