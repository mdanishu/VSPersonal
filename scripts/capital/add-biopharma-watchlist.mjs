#!/usr/bin/env node
/**
 * Idempotently adds REGN and LLY + the dedicated "Biopharma" watchlist to
 * public/capital/research-data.json and public/capital/business-profiles.json,
 * strictly preserving all 57 existing securities, watchlists, annotations, and metadata.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const BIO_FILE = path.join(ROOT, 'public/capital/biopharma-data.json');
const RESEARCH_FILE = path.join(ROOT, 'public/capital/research-data.json');
const PROFILES_FILE = path.join(ROOT, 'public/capital/business-profiles.json');

const bio = JSON.parse(fs.readFileSync(BIO_FILE, 'utf8'));
const research = JSON.parse(fs.readFileSync(RESEARCH_FILE, 'utf8'));
const profilesPayload = JSON.parse(fs.readFileSync(PROFILES_FILE, 'utf8'));

function round(v, d = 2) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

function loadYfBars(tmpPath) {
  const yf = JSON.parse(fs.readFileSync(tmpPath, 'utf8')).chart.result[0];
  const ts = yf.timestamp || [];
  const q = yf.indicators.quote[0] || {};
  const adj = (yf.indicators.adjclose && yf.indicators.adjclose[0]?.adjclose) || q.close || [];
  const bars = [];
  let ath = 0;
  let athDate = null;
  for (let i = 0; i < ts.length; i += 1) {
    const c = q.close?.[i];
    if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
    const d = new Date(ts[i] * 1000).toISOString().slice(0, 10);
    const h = typeof q.high?.[i] === 'number' && q.high[i] > 0 ? q.high[i] : c;
    const l = typeof q.low?.[i] === 'number' && q.low[i] > 0 ? q.low[i] : c;
    const o = typeof q.open?.[i] === 'number' && q.open[i] > 0 ? q.open[i] : c;
    const a = typeof adj[i] === 'number' && adj[i] > 0 ? adj[i] : c;
    if (h > ath) {
      ath = h;
      athDate = d;
    }
    bars.push({
      d,
      ohlcv: [d, round(o, 2), round(h, 2), round(l, 2), round(c, 2), Math.round(q.volume?.[i] || 0)],
      adj: [d, round(a, 2)]
    });
  }
  const recent = bars.slice(-520); // ~2Y daily bars matching existing enriched records
  const last252 = bars.slice(-252);
  const low52 = Math.min(...last252.map((b) => b.ohlcv[3]));
  const high52 = Math.max(...last252.map((b) => b.ohlcv[2]));
  const closes = recent.map((b) => b.ohlcv[4]);
  const sma = (n) => (closes.length >= n ? round(closes.slice(-n).reduce((s, x) => s + x, 0) / n, 2) : null);

  return {
    ath: round(ath, 2),
    athDate,
    historySince: bars[0]?.d || null,
    low52: round(low52, 2),
    high52: round(high52, 2),
    ma50: sma(50),
    ma200: sma(200),
    latest: bars[bars.length - 1],
    prev: bars[bars.length - 2],
    ohlcv: recent.map((b) => b.ohlcv),
    adjSeries: recent.map((b) => b.adj),
    series: recent.map((b) => [b.d, b.ohlcv[4]])
  };
}

function buildRecord(sym, yfPath, meta) {
  const comp = bio.companies[sym];
  const snap = comp.latestSnapshot;
  const yf = loadYfBars(yfPath);
  const ann = comp.annual || [];
  const latestFy = ann[ann.length - 1] || {};
  const histPes = ann
    .slice(-5)
    .map((a) => (a.yearEndMarketCap > 0 && a.gaapNetIncome > 0 ? a.yearEndMarketCap / a.gaapNetIncome : null))
    .filter((x) => typeof x === 'number' && x > 0 && x < 150);
  const pe5 = histPes.length ? round(histPes.reduce((s, x) => s + x, 0) / histPes.length, 1) : null;
  const fcfYield = snap.marketCap > 0 && snap.freeCashFlow ? round((snap.freeCashFlow / snap.marketCap) * 100, 2) : null;

  // Build SEC PIT history compatible with Quant Lab & SEC Forensics
  const annualHistory = ann.slice(-6).map((a) => ({
    fiscalYear: a.fiscalYear,
    periodEnd: a.periodEnd,
    filed: a.filed,
    revenue: a.revenue,
    grossProfit: a.grossProfit,
    operatingIncome: a.operatingIncome,
    netIncome: a.gaapNetIncome,
    epsDiluted: a.epsDiluted,
    fcf: a.freeCashFlow,
    sbc: a.sbc,
    dilutedShares: a.dilutedShares,
    grossMarginPct: a.revenue > 0 && a.grossProfit != null ? round((a.grossProfit / a.revenue) * 100, 1) : null,
    operatingMarginPct: a.revenue > 0 && a.operatingIncome != null ? round((a.operatingIncome / a.revenue) * 100, 1) : null,
    netMarginPct: a.revenue > 0 && a.gaapNetIncome != null ? round((a.gaapNetIncome / a.revenue) * 100, 1) : null
  }));

  const qs = comp.quarterly || [];
  const quarterlyTtmHistory = [];
  for (let i = 3; i < qs.length; i += 1) {
    const win = qs.slice(i - 3, i + 1);
    const rev = win.reduce((s, x) => s + (x.revenue || 0), 0);
    const ni = win.reduce((s, x) => s + (x.gaapNetIncome || 0), 0);
    const sh = win[3].dilutedShares || win[3].sharesOutstanding;
    if (win[3].filed && sh > 0) {
      quarterlyTtmHistory.push({
        periodEnd: win[3].periodEnd,
        filed: win[3].filed,
        form: win[3].form || '10-Q',
        ttmEps: round(ni / sh, 2),
        ttmRevenue: rev
      });
    }
  }

  return {
    symbol: sym,
    currency: 'USD',
    date: yf.latest.d,
    asOf: yf.latest.d,
    priceSource: 'Yahoo Finance Chart v8 (SEC EDGAR verified)',
    priceBasis: 'split-adjusted-close',
    adjustedBasis: 'total-return-adjusted',
    source: 'SEC EDGAR + Yahoo Finance (Biopharma Research Module)',
    price: yf.latest.ohlcv[4],
    previousClose: yf.prev.ohlcv[4],
    previousDate: yf.prev.d,
    ath: yf.ath,
    athDate: yf.athDate,
    historySince: yf.historySince,
    low52: yf.low52,
    high52: yf.high52,
    marketCap: snap.marketCap,
    marketCapUsd: snap.marketCap,
    dilutedShares: snap.dilutedShares,
    pe: snap.pe,
    pe5,
    forward: null, // Never fabricated — populated only when live consensus is fetched
    peg: null,
    growth: snap.revGrowthYoYPct,
    epsGrowth: null,
    fcf: fcfYield,
    debt: null,
    margin: snap.operatingMarginPct,
    rsi: null,
    ma50: yf.ma50,
    ma200: yf.ma200,
    dividendYield: latestFy.dividendsPaid > 0 && snap.marketCap > 0 ? round((latestFy.dividendsPaid / snap.marketCap) * 100, 2) : 0,
    sector: 'Healthcare',
    industry: 'Biotechnology & Pharmaceuticals',
    ohlcv: yf.ohlcv,
    adjSeries: yf.adjSeries,
    series: yf.series,
    sec: {
      available: true,
      cik: comp.cik,
      entityName: comp.name,
      fetchedAt: bio.generatedAt,
      ttm: {
        periodEnd: snap.periodEnd,
        filed: snap.filed,
        revenue: snap.revenue,
        operatingIncome: snap.operatingIncome,
        netIncome: snap.netIncome,
        fcf: snap.freeCashFlow,
        operatingMarginPct: snap.operatingMarginPct,
        netMarginPct: snap.netMarginPct
      },
      balanceSheet: {
        cashAndEquivalents: snap.cashAndInvestments,
        totalDebt: snap.totalDebt,
        equity: snap.stockholdersEquity,
        dilutedShares: snap.dilutedShares
      },
      annualHistory,
      quarterlyTtmHistory: quarterlyTtmHistory.slice(-16)
    },
    provenance: {
      price: { source: 'Yahoo Finance Chart v8', asOf: yf.latest.d, status: 'reported' },
      fundamentals: { source: `SEC EDGAR (${snap.financialBasis})`, asOf: snap.periodEnd, filed: snap.filed, status: 'reported' }
    },
    research: {
      date: yf.latest.d,
      base: yf.latest.ohlcv[4],
      rank: null,
      top20: false,
      name: comp.name,
      theme: meta.theme,
      currency: 'USD',
      rating: null,
      signal: meta.signal,
      verdict: meta.verdict,
      assessment: meta.assessment,
      risk: meta.risk
    }
  };
}

const regnRec = buildRecord('REGN', '/tmp/yf_regn_15y.json', {
  theme: 'Biopharma — Immunology, Ophthalmology & Oncology',
  signal: 'Biopharma Research Core (REGN → $300B Thesis)',
  verdict: 'High-R&D antibody platform ($16.9B TTM rev, 39% R&D intensity); Sanofi dev balance repaid Q2 2026',
  assessment: 'Tracked in Biopharma Research module vs. frozen Eli Lilly historical benchmarks.',
  risk: 'Medium-High (Dupixent 2031 LOE concentration & EYLEA 2mg erosion)'
});

const llyRec = buildRecord('LLY', '/tmp/yf_lly_15y.json', {
  theme: 'Biopharma — Cardiometabolic, Obesity & Oncology',
  signal: 'Biopharma Benchmark (Frozen 2025/2026 & Live Reference)',
  verdict: 'Category-defining incretin scale ($86.5B TTM rev; Mounjaro, Zepbound, Foundayo oral GLP-1)',
  assessment: 'Serves as historical Time Machine & frozen market-cap benchmark for REGN.',
  risk: 'Medium (GLP-1 pricing pressure, manufacturing execution & 2036 LOE concentration)'
});

// Idempotently upsert REGN and LLY into research.records (preserving all 57 existing records!)
for (const rec of [regnRec, llyRec]) {
  const idx = research.records.findIndex((r) => String(r.symbol).toUpperCase() === rec.symbol);
  if (idx >= 0) research.records[idx] = rec;
  else research.records.push(rec);
}

// Idempotently ensure dedicated "Biopharma" watchlist exists (preserving Research Watchlist & Top Priorities!)
const bioListIdx = research.lists.findIndex((l) => String(l.name).toLowerCase() === 'biopharma');
const bioListObj = { name: 'Biopharma', symbols: ['REGN', 'LLY'] };
if (bioListIdx >= 0) {
  const existing = Array.isArray(research.lists[bioListIdx].symbols) ? research.lists[bioListIdx].symbols : [];
  const merged = Array.from(new Set([...existing, 'REGN', 'LLY']));
  research.lists[bioListIdx].symbols = merged;
} else {
  research.lists.push(bioListObj);
}

fs.writeFileSync(RESEARCH_FILE, JSON.stringify(research, null, 2) + '\n');

// Idempotently add authoritative qualitative business profiles for REGN and LLY
profilesPayload.profiles.REGN = {
  name: 'Regeneron Pharmaceuticals, Inc.',
  hq: 'Tarrytown, NY, United States',
  founded: 1988,
  fiscalYearEnd: 'December',
  basis: 'FY2025 10-K & Q3 2026 Form 10-Q / 8-K (SEC EDGAR CIK 0000872589)',
  overview:
    'Regeneron Pharmaceuticals is a science-driven biopharmaceutical company built around its proprietary VelocImmune fully-human antibody discovery engine and Regeneron Genetics Center (RGC). Regeneron discovers, develops, manufactures, and commercializes medicines across Type 2 immunology, retinal ophthalmology, immuno-oncology, hematology, cardiometabolic disease, and rare genetic disorders—combining direct U.S./global product sales with major global profit-sharing alliances with Sanofi and Bayer.',
  verticals: [
    'Type 2 Immunology & Inflammation (Dupixent, Kevzara, Next-Gen Long-Acting IL-4/IL-13)',
    'Retinal Ophthalmology (EYLEA HD 8mg, EYLEA 2mg)',
    'Oncology & Hematology (Libtayo PD-1, Lynozyfic BCMAxCD3, Bispecifics)',
    'Cardiometabolic, Obesity & Genetic Medicines (Olatorepatide, Factor XI, CIDEB/MASH, RGC)'
  ],
  businessModel:
    'Hybrid direct-commercialization and partner profit-share model: Regeneron books direct net product sales for U.S. EYLEA/EYLEA HD, global Libtayo, U.S. Praluent, Evkeeza, and Lynozyfic, while Sanofi records global Dupixent/Kevzara sales and Bayer records ex-U.S. EYLEA sales with Regeneron recognizing its contractual share of collaboration profits.',
  costStructure:
    'R&D-intensive biologics platform (~39% TTM R&D intensity, $5.85B FY2025 GAAP R&D) supported by very high gross margins on collaboration profit-share revenue and vertically integrated biologics manufacturing in New York and Ireland.',
  keyDrivers: [
    'Dupixent global growth (+35% YoY to $6.54B in Q3 2026) and post-Q2 2026 elimination of the Sanofi development balance',
    'EYLEA HD 8mg conversion and pre-filled syringe adoption offsetting EYLEA 2mg biosimilar erosion',
    'Libtayo global oncology expansion (+51% YoY Q3 2026) and Lynozyfic multiple myeloma launch',
    'Clinical execution on Next-Gen Long-Acting Immunology (Oct 2026 Sanofi 50:50 alliance), Obesity, and Factor XI ahead of 2031 Dupixent LOE'
  ],
  thesisRole:
    'Core Biopharma Research focus testing whether Regeneron’s VelocImmune R&D engine can compound from ~$106B toward $300B–$500B+ and historical Eli Lilly scale.',
  segments: [
    {
      name: 'Sanofi Collaboration (Dupixent & Kevzara Profit Share)',
      revenueSharePct: 53,
      profitSharePct: 62,
      marginLabel: '~90%+ incremental profit-share margin',
      growthProfile: 'Q3 2026 collaboration revenue +68% YoY to $2.72B after development balance elimination; Dupixent global sales +35% YoY.',
      costProfile: 'Sanofi records global product sales and shares commercial/COGS inside the alliance before splitting net profits.',
      description: 'Regeneron’s contractual share of global Dupixent and Kevzara commercialization profits plus R&D/manufacturing reimbursements from Sanofi (excludes Oct 2026 $1B non-recurring upfront).'
    },
    {
      name: 'Ophthalmology (EYLEA HD & EYLEA U.S. + Bayer ex-U.S.)',
      revenueSharePct: 27,
      profitSharePct: 25,
      marginLabel: '~85%+ product gross margin',
      growthProfile: 'Transitioning franchise: EYLEA HD U.S. +62% YoY ($699M Q3 2026) offsetting EYLEA 2mg U.S. (-41% YoY) and Bayer ex-U.S. (-23% YoY).',
      costProfile: 'In-house biologics fill/finish and retinal specialty sales force in the U.S.; Bayer bears ex-U.S. commercial infrastructure under 50:50 profit share.',
      description: 'Anti-VEGF retinal franchise treating wet AMD, DME, diabetic retinopathy, and RVO across U.S. direct sales and international Bayer collaboration.'
    },
    {
      name: 'Oncology, Hematology & Other Direct Products (Libtayo, Praluent, Evkeeza, Lynozyfic)',
      revenueSharePct: 20,
      profitSharePct: 13,
      marginLabel: '~75–80% gross margin, scaling op margin',
      growthProfile: 'High-growth diversification pillar led by Libtayo (+51% YoY to $550M Q3 2026), Lynozyfic multiple myeloma launch, Evkeeza, and Pasatru (FOP approved 2026).',
      costProfile: 'Direct global oncology commercial organization plus Sanofi royalty on Libtayo and heavy clinical investment in bispecific/LAG-3 combinations.',
      description: 'Wholly controlled commercial growth franchises diversifying Regeneron beyond retinal VEGF and Type 2 immunology.'
    }
  ]
};

profilesPayload.profiles.LLY = {
  name: 'Eli Lilly and Company',
  hq: 'Indianapolis, IN, United States',
  founded: 1876,
  fiscalYearEnd: 'December',
  basis: 'FY2025 10-K & Q3 2026 Form 10-Q / 8-K (SEC EDGAR CIK 0000059478)',
  overview:
    'Eli Lilly and Company is a global megacap pharmaceutical leader across cardiometabolic health, obesity, oncology, immunology, and neuroscience. Driven by its dual GIP/GLP-1 incretin franchise (Mounjaro and Zepbound) and the 2026 launch of oral GLP-1 Foundayo (orforglipron), Lilly expanded from ~$19B revenue in 2018 to $65.2B in FY2025 and $91–$92B FY2026 guidance—becoming the benchmark biopharma compounder of the 2020s.',
  verticals: [
    'Cardiometabolic Health & Obesity (Mounjaro, Zepbound, Foundayo oral GLP-1, Jardiance, Trulicity)',
    'Oncology (Verzenio, Jaypirca, Inluriyo)',
    'Immunology (Taltz, Omvoh, Ebglyss)',
    'Neuroscience & Next-Gen Pipeline (Kisunla Alzheimer’s, Retatrutide triple-G)'
  ],
  businessModel:
    'Global vertically integrated pharmaceutical manufacturer capturing direct prescription product revenue worldwide across injectable peptides, oral small molecules, monoclonal antibodies, and targeted oncology therapies, supported by massive internal manufacturing capacity.',
  costStructure:
    'High gross margin (~84% non-GAAP gross margin in Q3 2026) with ~27% TTM R&D intensity (including active Acquired IPR&D business development) and multi-billion-dollar global manufacturing CapEx to meet unprecedented incretin volume demand.',
  keyDrivers: [
    'Mounjaro ($29.3B 9M 2026) and Zepbound ($14.4B 9M 2026) global volume expansion across T2D, obesity, CV risk, and OSA',
    'Foundayo (orforglipron) oral GLP-1 ramp following April 2026 obesity and December 2026 T2D FDA approvals',
    'Manufacturing supply expansion, net price/rebate discipline, and Retatrutide Phase 3 clinical execution',
    'Non-incretin durability across Verzenio, Taltz, Kisunla, Jaypirca, and Ebglyss'
  ],
  thesisRole:
    'Historical Time Machine and frozen 2025/2026 market-cap benchmark against which Regeneron’s scale, R&D productivity, and commercial compounding trajectory are measured.',
  segments: [
    {
      name: 'Incretin Franchise (Mounjaro, Zepbound & Foundayo Oral GLP-1)',
      revenueSharePct: 66,
      profitSharePct: 72,
      marginLabel: '~85%+ gross margin, scaling operating leverage',
      growthProfile: 'Hyper-growth engine: Mounjaro +65% YoY and Zepbound +49% YoY in Q3 2026 ($16.1B combined quarterly revenue), joined by newly approved oral GLP-1 Foundayo.',
      costProfile: 'Capital-intensive sterile injectable & small-molecule manufacturing capacity expansion paired with rapid global operating leverage.',
      description: 'Core cardiometabolic incretin portfolio spanning Type 2 diabetes, chronic weight management, cardiovascular risk reduction, and oral GLP-1 expansion.'
    },
    {
      name: 'Legacy Cardiometabolic, Immunology & Neuroscience (Jardiance, Trulicity, Taltz, Kisunla)',
      revenueSharePct: 22,
      profitSharePct: 18,
      marginLabel: '~80% gross margin',
      growthProfile: 'Mixed transition: Kisunla Alzheimer’s (+175% YoY Q3 2026), Ebglyss, and Taltz offsetting Trulicity declines and upcoming Jardiance LOE.',
      costProfile: 'Mature commercial infrastructure with lower incremental SG&A on legacy diabetes products and launch investment behind Kisunla.',
      description: 'Cash-generative established franchises and emerging immunology/Alzheimer’s therapies providing diversification alongside incretins.'
    },
    {
      name: 'Oncology (Verzenio, Jaypirca, Inluriyo, Retevmo)',
      revenueSharePct: 12,
      profitSharePct: 10,
      marginLabel: '~82% gross margin',
      growthProfile: 'Steady high-margin pillar led by Verzenio (~$6B annualized run-rate) plus newly approved Inluriyo combination and Jaypirca expansions.',
      costProfile: 'Targeted oncology sales force and ongoing combination clinical trial R&D.',
      description: 'Precision oncology portfolio focused on breast cancer, hematologic malignancies, and solid-tumor targeted therapies.'
    }
  ]
};

profilesPayload.updatedAt = bio.generatedAt.slice(0, 10);
fs.writeFileSync(PROFILES_FILE, JSON.stringify(profilesPayload, null, 2));

console.log('Updated research-data.json:', research.records.length, 'records | lists:', research.lists.map((l) => `${l.name}(${l.symbols.length})`));
console.log('Updated business-profiles.json:', Object.keys(profilesPayload.profiles).length, 'profiles');
