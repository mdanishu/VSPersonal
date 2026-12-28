/* global module */
/**
 * Viden Capital — Institutional Biopharma Research Engine (REGN vs. LLY)
 *
 * Pure deterministic analytics covering Milestones 1–7 & 9:
 *  - Authoritative SEC GAAP & Non-GAAP financial comparison & valuation decomposition
 *  - Historical Lilly Time Machine (strictly point-in-time filed <= asOfDate)
 *  - Reverse Valuation Engine, Target Cards, 2D Sensitivity Heatmaps & FCFF Reverse DCF
 *  - Bottom-Up Product-Level Financial Transmission through 2050 with Sanofi/Bayer reconciliation
 *  - Pharmaceutical R&D Productivity & ClinicalTrials.gov Pipeline Analytics
 *  - Interactive Top-Down & Bottom-Up Scenario Engine + 13 Marginal Value Shocks
 *  - Thesis Monitoring Dashboard (REGN -> $300B + all milestones) & Quarterly Review Generator
 *
 * UMD module: attaches `window.VidenBiopharma` in browser and exports via `module.exports` in Node.js.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.VidenBiopharma = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const EPS = 1e-9;

  function isNum(x) {
    return typeof x === 'number' && Number.isFinite(x);
  }
  function isPos(x) {
    return isNum(x) && x > 0;
  }
  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }
  function round(v, d = 2) {
    if (!isNum(v)) return null;
    const f = 10 ** d;
    return Math.round(v * f) / f;
  }
  function cagrPct(startVal, endVal, years) {
    if (!isPos(startVal) || !isPos(endVal) || !isPos(years)) return null;
    return round((Math.pow(endVal / startVal, 1 / years) - 1) * 100, 2);
  }
  function pctChange(startVal, endVal) {
    if (!isPos(startVal) || !isNum(endVal)) return null;
    return round(((endVal / startVal) - 1) * 100, 2);
  }

  /**
   * Logarithmic Mean L(a, b) = (b - a) / ln(b / a) for exact LMDI multiplicative decomposition.
   */
  function logMean(a, b) {
    if (!isPos(a) || !isPos(b)) return null;
    if (Math.abs(b - a) <= EPS * Math.max(a, b)) return (a + b) / 2;
    return (b - a) / Math.log(b / a);
  }

  // -------------------------------------------------------------------------
  // Strictly Point-in-Time SEC Financial Lookup (filed <= asOfDate)
  // Prevents any historical look-ahead or hindsight leakage!
  // -------------------------------------------------------------------------
  function getPointInTimeFinancials(company, asOfDate) {
    if (!company || typeof asOfDate !== 'string') return null;
    const annual = (company.annual || [])
      .filter((a) => a && a.filed && a.filed <= asOfDate)
      .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
    const quarterly = (company.quarterly || [])
      .filter((q) => q && q.filed && q.filed <= asOfDate)
      .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));

    const latestAnnual = annual[annual.length - 1] || null;
    const last4Q = quarterly.slice(-4);
    const useTtm =
      last4Q.length === 4 &&
      (!latestAnnual || last4Q[3].periodEnd > latestAnnual.periodEnd);

    if (useTtm) {
      const sum = (k) => (last4Q.every((x) => isNum(x[k])) ? last4Q.reduce((s, x) => s + x[k], 0) : null);
      const qEnd = last4Q[3];
      return {
        basis: `TTM (${last4Q[0].period}–${qEnd.period})`,
        periodEnd: qEnd.periodEnd,
        filed: qEnd.filed,
        accession: qEnd.accession,
        sourceUrl: qEnd.sourceUrl,
        revenue: sum('revenue'),
        operatingIncome: sum('operatingIncome'),
        netIncome: sum('gaapNetIncome'),
        rd: sum('rd'),
        acquiredIprd: sum('acquiredIprd'),
        sga: sum('sga'),
        operatingCashFlow: sum('operatingCashFlow'),
        capex: sum('capex'),
        freeCashFlow: sum('freeCashFlow'),
        sharesOutstanding: qEnd.sharesOutstanding || qEnd.dilutedShares,
        dilutedShares: qEnd.dilutedShares,
        cashAndInvestments: qEnd.cashAndInvestments,
        totalDebt: qEnd.totalDebt,
        stockholdersEquity: qEnd.stockholdersEquity,
        effectiveTaxRatePct: qEnd.effectiveTaxRatePct
      };
    }
    if (latestAnnual) {
      return {
        basis: `FY${latestAnnual.fiscalYear} (10-K)`,
        periodEnd: latestAnnual.periodEnd,
        filed: latestAnnual.filed,
        accession: latestAnnual.accession,
        sourceUrl: latestAnnual.sourceUrl,
        revenue: latestAnnual.revenue,
        operatingIncome: latestAnnual.operatingIncome,
        netIncome: latestAnnual.gaapNetIncome,
        rd: latestAnnual.rd,
        acquiredIprd: latestAnnual.acquiredIprd,
        sga: latestAnnual.sga,
        operatingCashFlow: latestAnnual.operatingCashFlow,
        capex: latestAnnual.capex,
        freeCashFlow: latestAnnual.freeCashFlow,
        sharesOutstanding: latestAnnual.sharesOutstanding || latestAnnual.dilutedShares,
        dilutedShares: latestAnnual.dilutedShares,
        cashAndInvestments: latestAnnual.cashAndInvestments,
        totalDebt: latestAnnual.totalDebt,
        stockholdersEquity: latestAnnual.stockholdersEquity,
        effectiveTaxRatePct: latestAnnual.effectiveTaxRatePct
      };
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Milestone 2: REGN & LLY Financial Comparison, Valuation Decomposition &
  // Separate EPS / Share-Price Repurchase Bridge
  // -------------------------------------------------------------------------

  function computeCompanyRatios(company) {
    const annual = (company?.annual || []).slice().sort((a, b) => a.fiscalYear - b.fiscalYear);
    const snap = company?.latestSnapshot || {};
    const latestFy = annual[annual.length - 1] || {};
    const byYr = Object.fromEntries(annual.map((a) => [a.fiscalYear, a]));

    function metricCagrs(key) {
      const endYr = latestFy.fiscalYear;
      const endVal = latestFy[key];
      const calc = (span) => {
        const s = byYr[endYr - span];
        return s ? cagrPct(s[key], endVal, span) : null;
      };
      return { y1: calc(1), y3: calc(3), y5: calc(5), y10: calc(10) };
    }

    // TSR CAGR using split & dividend-adjusted close (yearEndAdjClose)
    function tsrCagrs() {
      const endYr = latestFy.fiscalYear;
      const endAdj = latestFy.yearEndAdjClose;
      const calc = (span) => {
        const s = byYr[endYr - span];
        return s ? cagrPct(s.yearEndAdjClose, endAdj, span) : null;
      };
      return { y1: calc(1), y3: calc(3), y5: calc(5), y10: calc(10) };
    }

    // ROIC = NOPAT / Invested Capital (Equity + Debt - Cash); Incremental ROIC over 3Y
    function calcRoic(row) {
      if (!row || !isNum(row.operatingIncome) || !isPos(row.stockholdersEquity)) return null;
      const tax = isNum(row.effectiveTaxRatePct) ? clamp(row.effectiveTaxRatePct, 0, 35) / 100 : 0.16;
      const nopat = row.operatingIncome * (1 - tax);
      const ic = row.stockholdersEquity + (row.totalDebt || 0) - (row.cashAndInvestments || 0);
      if (ic <= 1e8) return null;
      return round((nopat / ic) * 100, 1);
    }

    const roicLatest = calcRoic(latestFy);
    let incrementalRoic3yPct = null;
    const prev3 = byYr[latestFy.fiscalYear - 3];
    if (prev3 && isNum(latestFy.operatingIncome) && isNum(prev3.operatingIncome)) {
      const t1 = isNum(latestFy.effectiveTaxRatePct) ? clamp(latestFy.effectiveTaxRatePct, 0, 35) / 100 : 0.16;
      const t0 = isNum(prev3.effectiveTaxRatePct) ? clamp(prev3.effectiveTaxRatePct, 0, 35) / 100 : 0.16;
      const dNopat = latestFy.operatingIncome * (1 - t1) - prev3.operatingIncome * (1 - t0);
      const ic1 = (latestFy.stockholdersEquity || 0) + (latestFy.totalDebt || 0) - (latestFy.cashAndInvestments || 0);
      const ic0 = (prev3.stockholdersEquity || 0) + (prev3.totalDebt || 0) - (prev3.cashAndInvestments || 0);
      const dIc = ic1 - ic0;
      if (Math.abs(dIc) > 5e8) {
        incrementalRoic3yPct = round((dNopat / dIc) * 100, 1);
      }
    }

    // Historical P/E series & current percentile
    const histPes = annual
      .map((a) => (isPos(a.yearEndMarketCap) && isPos(a.gaapNetIncome) ? a.yearEndMarketCap / a.gaapNetIncome : null))
      .filter((v) => isPos(v) && v < 180);
    let pePercentilePct = null;
    if (isPos(snap.pe) && histPes.length >= 4) {
      const below = histPes.filter((v) => v <= snap.pe).length;
      pePercentilePct = round((below / histPes.length) * 100, 0);
    }

    const rev = snap.revenue || latestFy.revenue;
    const gp = latestFy.grossProfit;
    const op = snap.operatingIncome ?? latestFy.operatingIncome;
    const ni = snap.netIncome ?? latestFy.gaapNetIncome;
    const rd = snap.rd ?? latestFy.rd;
    const sga = snap.sga ?? latestFy.sga;
    const fcf = snap.freeCashFlow ?? latestFy.freeCashFlow;
    const mcap = snap.marketCap;
    const ev = snap.enterpriseValue;

    return {
      symbol: company.symbol,
      name: company.name,
      latestClose: company.prices?.latestClose ?? snap.close ?? null,
      marketDate: snap.marketDate || company.prices?.lastDate || null,
      financialBasis: snap.financialBasis || `FY${latestFy.fiscalYear}`,
      filed: snap.filed || latestFy.filed || null,
      marketCap: mcap,
      enterpriseValue: ev,
      ttmRevenue: rev,
      ttmOperatingIncome: op,
      ttmNetIncome: ni,
      ttmFreeCashFlow: fcf,
      ttmRd: rd,
      sharesOutstanding: snap.sharesOutstanding,
      dilutedShares: snap.dilutedShares,
      cagrs: {
        revenue: metricCagrs('revenue'),
        operatingIncome: metricCagrs('operatingIncome'),
        netIncome: metricCagrs('gaapNetIncome'),
        freeCashFlow: metricCagrs('freeCashFlow'),
        marketCap: metricCagrs('yearEndMarketCap'),
        tsr: tsrCagrs()
      },
      margins: {
        grossMarginPct: isPos(latestFy.revenue) && isNum(gp) ? round((gp / latestFy.revenue) * 100, 1) : null,
        operatingMarginPct: isPos(rev) && isNum(op) ? round((op / rev) * 100, 1) : null,
        netMarginPct: isPos(rev) && isNum(ni) ? round((ni / rev) * 100, 1) : null,
        rdIntensityPct: isPos(rev) && isNum(rd) ? round((rd / rev) * 100, 1) : null,
        sgaIntensityPct: isPos(rev) && isNum(sga) ? round((sga / rev) * 100, 1) : null,
        fcfConversionPct: isPos(ni) && isNum(fcf) ? round((fcf / ni) * 100, 1) : null,
        roicPct: roicLatest,
        incrementalRoic3yPct
      },
      valuation: {
        pe: isPos(mcap) && isPos(ni) ? round(mcap / ni, 1) : null,
        forwardPe: null, // populated externally when verified forward consensus exists — never fabricated!
        evToRevenue: isPos(ev) && isPos(rev) ? round(ev / rev, 1) : null,
        evToEbit: isPos(ev) && isPos(op) ? round(ev / op, 1) : null,
        evToFcf: isPos(ev) && isPos(fcf) ? round(ev / fcf, 1) : null,
        priceToFcf: isPos(mcap) && isPos(fcf) ? round(mcap / fcf, 1) : null,
        historicalPePercentilePct: pePercentilePct
      },
      annualSeries: annual.map((a) => ({
        year: a.fiscalYear,
        revenue: a.revenue,
        operatingIncome: a.operatingIncome,
        netIncome: a.gaapNetIncome,
        adjustedNetIncome: a.adjustedNetIncome,
        freeCashFlow: a.freeCashFlow,
        rd: a.rd,
        acquiredIprd: a.acquiredIprd,
        marketCap: a.yearEndMarketCap,
        shares: a.sharesOutstanding,
        dilutedShares: a.dilutedShares,
        close: a.yearEndClose,
        adjClose: a.yearEndAdjClose,
        operatingMarginPct: isPos(a.revenue) && isNum(a.operatingIncome) ? round((a.operatingIncome / a.revenue) * 100, 1) : null,
        netMarginPct: isPos(a.revenue) && isNum(a.gaapNetIncome) ? round((a.gaapNetIncome / a.revenue) * 100, 1) : null,
        rdIntensityPct: isPos(a.revenue) && isNum(a.rd) ? round((a.rd / a.revenue) * 100, 1) : null,
        pe: isPos(a.yearEndMarketCap) && isPos(a.gaapNetIncome) ? round(a.yearEndMarketCap / a.gaapNetIncome, 1) : null
      }))
    };
  }

  /**
   * Mathematically exact Market Cap Decomposition:
   *   M = Revenue * NetMargin * P/E  (where NetIncome = Revenue * NetMargin, P/E = M / NetIncome)
   *
   * Uses Logarithmic Mean Divisia Index (LMDI) to allocate multiplicative interaction effects
   * without residual error: dM_rev + dM_margin + dM_multiple === M1 - M0 exactly!
   * Also exposes the pure unallocated additive components & explicit interaction term for auditability.
   */
  function computeValuationDecomposition(startSnap, endSnap) {
    const M0 = Number(startSnap?.marketCap);
    const M1 = Number(endSnap?.marketCap);
    const R0 = Number(startSnap?.revenue);
    const R1 = Number(endSnap?.revenue);
    const NI0 = Number(startSnap?.netIncome);
    const NI1 = Number(endSnap?.netIncome);

    if (!isPos(M0) || !isPos(M1) || !isPos(R0) || !isPos(R1) || !isPos(NI0) || !isPos(NI1)) {
      return {
        valid: false,
        reason: 'Positive market cap, revenue, and net income at both start and end dates are required for exact multiplicative decomposition.'
      };
    }

    const m0 = NI0 / R0;
    const m1 = NI1 / R1;
    const pe0 = M0 / NI0;
    const pe1 = M1 / NI1;

    const totalDelta = M1 - M0;
    const totalRatio = M1 / M0;
    const L = logMean(M0, M1);

    const logRev = Math.log(R1 / R0);
    const logMargin = Math.log(m1 / m0);
    const logMult = Math.log(pe1 / pe0);
    const logTotal = Math.log(totalRatio);

    // Exact LMDI dollar contributions (sum === totalDelta to machine precision!)
    const revDollar = L * logRev;
    const marginDollar = L * logMargin;
    const earningsDollar = revDollar + marginDollar; // === L * ln(NI1 / NI0)
    const multipleDollar = L * logMult;

    // Pure first-order (unallocated) effects + explicit interaction term
    const pureRevDollar = M0 * (R1 / R0 - 1);
    const pureMarginDollar = M0 * (m1 / m0 - 1);
    const pureMultipleDollar = M0 * (pe1 / pe0 - 1);
    const explicitInteractionDollar = totalDelta - (pureRevDollar + pureMarginDollar + pureMultipleDollar);

    // Percentage shares of log-growth (exact sum = 100% when M1 != M0)
    const shareOfLog = (x) => (Math.abs(logTotal) > EPS ? round((x / logTotal) * 100, 1) : 0);

    return {
      valid: true,
      method: 'Exact Logarithmic Mean Divisia Index (LMDI) on M = Revenue × NetMargin × P/E',
      start: { marketCap: M0, revenue: R0, netIncome: NI0, netMarginPct: round(m0 * 100, 2), pe: round(pe0, 2) },
      end: { marketCap: M1, revenue: R1, netIncome: NI1, netMarginPct: round(m1 * 100, 2), pe: round(pe1, 2) },
      totalDeltaUsd: round(totalDelta, 0),
      totalReturnPct: round((totalRatio - 1) * 100, 2),
      ratios: {
        marketCapMultiple: round(totalRatio, 3),
        revenueMultiple: round(R1 / R0, 3),
        marginMultiple: round(m1 / m0, 3),
        earningsMultiple: round(NI1 / NI0, 3),
        peMultiple: round(pe1 / pe0, 3)
      },
      allocatedDollars: {
        revenueUsd: round(revDollar, 0),
        marginUsd: round(marginDollar, 0),
        earningsTotalUsd: round(earningsDollar, 0),
        multipleUsd: round(multipleDollar, 0),
        reconciliationErrorUsd: round(revDollar + marginDollar + multipleDollar - totalDelta, 4)
      },
      allocatedLogSharesPct: {
        revenuePct: shareOfLog(logRev),
        marginPct: shareOfLog(logMargin),
        earningsTotalPct: shareOfLog(logRev + logMargin),
        multiplePct: shareOfLog(logMult)
      },
      unallocatedComponents: {
        pureRevenueUsd: round(pureRevDollar, 0),
        pureMarginUsd: round(pureMarginDollar, 0),
        pureMultipleUsd: round(pureMultipleDollar, 0),
        interactionUsd: round(explicitInteractionDollar, 0)
      }
    };
  }

  /**
   * Separate EPS & Share-Price Bridge for Share Repurchases.
   * Explicitly separates share-count reduction (per-share accretion) from Market Cap growth
   * so buybacks are NEVER mechanically conflated with enterprise/market-cap expansion!
   *
   * Identities:
   *   EPS = NetIncome / DilutedShares  =>  EPS1 / EPS0 = (NI1 / NI0) * (S0 / S1)
   *   Price = MarketCap / Shares       =>  P1 / P0     = (M1 / M0) * (Sh0 / Sh1)
   */
  function computeRepurchaseEpsBridge(startSnap, endSnap) {
    const NI0 = Number(startSnap?.netIncome);
    const NI1 = Number(endSnap?.netIncome);
    const S0 = Number(startSnap?.dilutedShares || startSnap?.sharesOutstanding);
    const S1 = Number(endSnap?.dilutedShares || endSnap?.sharesOutstanding);
    const P0 = Number(startSnap?.close);
    const P1 = Number(endSnap?.close);
    const M0 = Number(startSnap?.marketCap);
    const M1 = Number(endSnap?.marketCap);

    if (!isPos(NI0) || !isPos(NI1) || !isPos(S0) || !isPos(S1)) {
      return { valid: false, reason: 'Positive net income and share count at both dates required.' };
    }

    const eps0 = NI0 / S0;
    const eps1 = NI1 / S1;
    const L = logMean(eps0, eps1);
    const niEffectEps = L * Math.log(NI1 / NI0);
    const shareCountEffectEps = L * Math.log(S0 / S1);
    const shareChangePct = round(((S1 / S0) - 1) * 100, 2);
    const epsGrowthPct = round(((eps1 / eps0) - 1) * 100, 2);
    const niGrowthPct = round(((NI1 / NI0) - 1) * 100, 2);

    let priceBridge = null;
    if (isPos(P0) && isPos(P1) && isPos(M0) && isPos(M1)) {
      const mcapGrowthPct = round(((M1 / M0) - 1) * 100, 2);
      const priceGrowthPct = round(((P1 / P0) - 1) * 100, 2);
      const buybackPriceBoostPct = round((((P1 / P0) / (M1 / M0)) - 1) * 100, 2);
      priceBridge = {
        startPrice: round(P0, 2),
        endPrice: round(P1, 2),
        priceGrowthPct,
        marketCapGrowthPct: mcapGrowthPct,
        shareCountBoostToPricePct: buybackPriceBoostPct,
        note: 'Share repurchases reduce share count (boosting EPS & price per share) while shrinking cash; they do NOT mechanically create market capitalization.'
      };
    }

    return {
      valid: true,
      startEps: round(eps0, 2),
      endEps: round(eps1, 2),
      deltaEps: round(eps1 - eps0, 2),
      epsGrowthPct,
      netIncomeGrowthPct: niGrowthPct,
      shareCountChangePct: shareChangePct,
      niContributionPerShare: round(niEffectEps, 2),
      shareCountContributionPerShare: round(shareCountEffectEps, 2),
      reconciliationError: round(niEffectEps + shareCountEffectEps - (eps1 - eps0), 4),
      priceBridge
    };
  }

  function computeFinancialComparison(data) {
    const regn = computeCompanyRatios(data?.companies?.REGN);
    const lly = computeCompanyRatios(data?.companies?.LLY);

    // Build default 5Y & 10Y valuation decompositions + repurchase bridges for both REGN and LLY
    function buildDecompForSpan(company, spanYears) {
      const ann = (company?.annual || []).slice().sort((a, b) => a.fiscalYear - b.fiscalYear);
      const endRow = ann[ann.length - 1];
      if (!endRow) return null;
      const startRow = ann.find((a) => a.fiscalYear === endRow.fiscalYear - spanYears);
      if (!startRow) return null;
      const toSnap = (r) => ({
        year: r.fiscalYear,
        marketCap: r.yearEndMarketCap,
        revenue: r.revenue,
        netIncome: r.gaapNetIncome,
        close: r.yearEndClose,
        sharesOutstanding: r.sharesOutstanding,
        dilutedShares: r.dilutedShares
      });
      return {
        window: `${startRow.fiscalYear} → ${endRow.fiscalYear}`,
        valuationDecomp: computeValuationDecomposition(toSnap(startRow), toSnap(endRow)),
        repurchaseBridge: computeRepurchaseEpsBridge(toSnap(startRow), toSnap(endRow))
      };
    }

    return {
      regn,
      lly,
      decompositions: {
        regn5y: buildDecompForSpan(data?.companies?.REGN, 5),
        regn10y: buildDecompForSpan(data?.companies?.REGN, 10),
        lly5y: buildDecompForSpan(data?.companies?.LLY, 5),
        lly10y: buildDecompForSpan(data?.companies?.LLY, 10)
      }
    };
  }

  // -------------------------------------------------------------------------
  // Milestone 3: Historical Lilly Time Machine & Scale-Aligned Comparison
  // Strictly uses contemporaneous filed <= snapshotDate data!
  // -------------------------------------------------------------------------

  function computeLillyTimeMachine(data, referenceId = '2020') {
    const regnNow = data?.companies?.REGN?.latestSnapshot;
    const snapshots = data?.lillyTimeMachineSnapshots || [];
    if (!regnNow || !snapshots.length) return { valid: false, reason: 'Missing snapshot data.' };

    const selected = snapshots.find((s) => String(s.id) === String(referenceId)) || snapshots[2] || snapshots[0];
    const llyLatest = snapshots[snapshots.length - 1];
    const lly2025 = snapshots.find((s) => String(s.id) === '2025') || llyLatest;

    // 1. Answer the 3 scale-matching questions using annual/snapshot contemporaneous history
    const llyAnnual = (data?.companies?.LLY?.annual || []).slice().sort((a, b) => a.fiscalYear - b.fiscalYear);

    function findClosest(metricFn, targetVal) {
      if (!isPos(targetVal)) return null;
      let best = null;
      let bestDiff = Infinity;
      for (const s of snapshots) {
        const v = metricFn(s);
        if (!isPos(v)) continue;
        const diff = Math.abs(v - targetVal) / targetVal;
        if (diff < bestDiff) {
          bestDiff = diff;
          best = { id: s.id, asOfDate: s.asOfDate, value: v, financialBasis: s.financialBasis, pctDiff: round(((v / targetVal) - 1) * 100, 1) };
        }
      }
      return best;
    }

    // Also find last year LLY had market cap <= REGN current market cap
    let lastBelowMcap = null;
    for (const a of llyAnnual) {
      if (isPos(a.yearEndMarketCap) && a.yearEndMarketCap <= regnNow.marketCap * 1.15) {
        lastBelowMcap = {
          year: a.fiscalYear,
          marketDate: a.yearEndMarketDate,
          marketCap: a.yearEndMarketCap,
          revenue: a.revenue,
          netIncome: a.gaapNetIncome
        };
      }
    }

    const revMatch = findClosest((s) => s.revenue, regnNow.revenue);
    const niMatch = findClosest((s) => s.netIncome, regnNow.netIncome);
    const mcapMatch = findClosest((s) => s.marketCap, regnNow.marketCap);

    // Decomposition of Lilly's subsequent expansion from selected snapshot -> latest 2026 & Dec 2025
    const subsequentToLatest = computeValuationDecomposition(selected, llyLatest);
    const subsequentTo2025 = computeValuationDecomposition(selected, lly2025);

    // Scale-aligned trajectory: align LLY starting at t=0 in its closest scale year (2015 or 2018) vs REGN t=0 today
    const alignStartYear = lastBelowMcap ? lastBelowMcap.year : 2018;
    const llyAligned = llyAnnual
      .filter((a) => a.fiscalYear >= alignStartYear)
      .map((a) => ({
        tYears: a.fiscalYear - alignStartYear,
        calendarYear: a.fiscalYear,
        revenue: a.revenue,
        netIncome: a.gaapNetIncome,
        marketCap: a.yearEndMarketCap,
        rdIntensityPct: isPos(a.revenue) && isNum(a.rd) ? round((a.rd / a.revenue) * 100, 1) : null
      }));

    // Side-by-side comparison metrics between REGN Today and Selected LLY Snapshot
    const metricRows = [
      { label: 'Market Capitalization', regn: regnNow.marketCap, lly: selected.marketCap, fmt: 'usdB' },
      { label: 'Trailing Revenue (TTM/FY)', regn: regnNow.revenue, lly: selected.revenue, fmt: 'usdB' },
      { label: 'GAAP Net Income', regn: regnNow.netIncome, lly: selected.netIncome, fmt: 'usdB' },
      { label: 'Operating Margin', regn: regnNow.operatingMarginPct, lly: selected.operatingMarginPct, fmt: 'pct' },
      { label: 'R&D Spending', regn: regnNow.rd, lly: selected.rd, fmt: 'usdB' },
      { label: 'R&D Intensity (% Rev)', regn: regnNow.rdIntensityPct, lly: selected.rdIntensityPct, fmt: 'pct' },
      { label: 'Free Cash Flow', regn: regnNow.freeCashFlow, lly: selected.freeCashFlow, fmt: 'usdB' },
      { label: 'Trailing P/E', regn: regnNow.pe, lly: selected.pe, fmt: 'x' },
      { label: 'EV / Revenue', regn: regnNow.evToRevenue, lly: selected.evToRevenue, fmt: 'x' },
      { label: 'YoY Revenue Growth', regn: regnNow.revGrowthYoYPct, lly: selected.revGrowthYoYPct, fmt: 'signedPct' },
      { label: 'Top-Product Concentration', regn: regnNow.topProductSharePct, lly: selected.topProductSharePct, fmt: 'pct' }
    ];

    const operationalChanges = [
      `Revenue expanded ${isPos(selected.revenue) ? round(llyLatest.revenue / selected.revenue, 2) : '—'}× ($${round(selected.revenue / 1e9, 1)}B → $${round(llyLatest.revenue / 1e9, 1)}B), propelled by commercial launch and global scale-up of Mounjaro (2022), Zepbound (2023), and Foundayo oral GLP-1 (2026).`,
      `Operating margin expanded ${isNum(selected.operatingMarginPct) && isNum(llyLatest.operatingMarginPct) ? round(llyLatest.operatingMarginPct - selected.operatingMarginPct, 1) : '—'} pp (${selected.operatingMarginPct ?? '—'}% → ${llyLatest.operatingMarginPct ?? '—'}%) as high-margin incretin volume outpaced SG&A despite heavy manufacturing CapEx and Acquired IPR&D.`,
      `Top-product concentration rose from ${selected.topProductSharePct ?? '—'}% (${selected.id}) to ${llyLatest.topProductSharePct ?? '—'}% (2026), demonstrating that megacap pharma transitions often hinge on 1–2 category-defining franchises rather than linear diversification alone.`,
      subsequentToLatest.valid
        ? `Subsequent ${selected.id} → 2026 market cap expansion (+$${round(subsequentToLatest.totalDeltaUsd / 1e9, 0)}B, ${subsequentToLatest.ratios.marketCapMultiple}×): ${subsequentToLatest.allocatedLogSharesPct.earningsTotalPct}% from earnings growth (${subsequentToLatest.allocatedLogSharesPct.revenuePct}% revenue, ${subsequentToLatest.allocatedLogSharesPct.marginPct}% margin) and ${subsequentToLatest.allocatedLogSharesPct.multiplePct}% from P/E multiple change (${subsequentToLatest.start.pe}× → ${subsequentToLatest.end.pe}×).`
        : 'Subsequent earnings vs. multiple decomposition withheld because reference-period GAAP net income was negative or near zero.'
    ];

    return {
      valid: true,
      pointInTimeGuarantee: 'Every historical Lilly snapshot strictly enforces SEC filing date <= snapshot date (zero look-ahead leakage).',
      regnNow,
      selectedSnapshot: selected,
      availableSnapshots: snapshots.map((s) => ({
        id: s.id,
        asOfDate: s.asOfDate,
        financialBasis: s.financialBasis,
        filed: s.filed,
        marketCap: s.marketCap,
        revenue: s.revenue,
        netIncome: s.netIncome,
        pe: s.pe
      })),
      scaleMatches: {
        revenueMatch: revMatch,
        netIncomeMatch: niMatch,
        marketCapMatch: mcapMatch,
        lastYearAtOrNearRegnMcap: lastBelowMcap
      },
      metricRows,
      subsequentToLatest,
      subsequentTo2025,
      operationalChanges,
      scaleAlignedTrajectory: {
        alignStartYear,
        regnStart: { tYears: 0, calendarYear: 2026, revenue: regnNow.revenue, netIncome: regnNow.netIncome, marketCap: regnNow.marketCap },
        llySeries: llyAligned
      }
    };
  }

  // -------------------------------------------------------------------------
  // Milestone 4: Reverse Valuation Engine, Target Cards, Heatmap & Reverse DCF
  // Identity: Market Cap = Revenue * Net Margin * P/E
  // -------------------------------------------------------------------------

  const HEATMAP_PE_AXIS = [15, 20, 22, 25, 30, 35, 40, 45];
  const HEATMAP_MARGIN_AXIS = [20, 25, 30, 32, 35, 38, 40, 45];
  const TARGET_YEARS = [2030, 2032, 2035, 2040, 2045, 2050];

  function buildMilestoneDefinitions(data) {
    const fb = data?.frozenBenchmarks || {};
    const list = [
      { id: '150b', label: '$150B', targetMarketCap: 150e9, kind: 'fixed', defaultYear: 2030 },
      { id: '200b', label: '$200B', targetMarketCap: 200e9, kind: 'fixed', defaultYear: 2032 },
      { id: '300b', label: '$300B', targetMarketCap: 300e9, kind: 'fixed', defaultYear: 2035 },
      { id: '500b', label: '$500B', targetMarketCap: 500e9, kind: 'fixed', defaultYear: 2040 },
      { id: '750b', label: '$750B', targetMarketCap: 750e9, kind: 'fixed', defaultYear: 2045 },
      { id: '1t', label: '$1 Trillion', targetMarketCap: 1000e9, kind: 'fixed', defaultYear: 2050 }
    ];

    if (fb.llyDec312025) {
      list.push({
        id: 'lly_2025_12_31',
        label: 'LLY Dec 31, 2025',
        targetMarketCap: fb.llyDec312025.marketCap,
        kind: 'frozen_lly',
        available: Boolean(fb.llyDec312025.available),
        asOfDate: fb.llyDec312025.marketDate,
        defaultYear: 2045
      });
    }
    if (fb.llyDec242026) {
      list.push({
        id: 'lly_2026_12_24',
        label: 'LLY Dec 24, 2026',
        targetMarketCap: fb.llyDec242026.marketCap,
        kind: 'frozen_lly',
        available: Boolean(fb.llyDec242026.available),
        asOfDate: fb.llyDec242026.marketDate,
        defaultYear: 2050
      });
    }
    if (fb.llyDec312026) {
      list.push({
        id: 'lly_2026_12_31',
        label: 'LLY Dec 31, 2026',
        targetMarketCap: fb.llyDec312026.marketCap,
        kind: 'frozen_lly',
        available: Boolean(fb.llyDec312026.available),
        pendingReason: fb.llyDec312026.pendingReason || null,
        asOfDate: fb.llyDec312026.marketDate,
        defaultYear: 2050
      });
    }
    return list;
  }

  /**
   * Exact Reverse Valuation calculation from:
   *   Market Capitalization = Revenue * Net Margin * P/E
   */
  function computeReverseTarget(targetMarketCap, opts = {}) {
    const pe = Number(opts.pe) || 25;
    const netMarginPct = Number(opts.netMarginPct) || 32;
    const effectiveTaxPct = isNum(opts.effectiveTaxPct) ? clamp(opts.effectiveTaxPct, 0, 40) : 14;
    const fcfConversionPct = isNum(opts.fcfConversionPct) ? clamp(opts.fcfConversionPct, 40, 130) : 90;
    const targetYear = Number(opts.targetYear) || 2035;
    const baseYear = Number(opts.baseYear) || 2026;
    const horizonYears = Math.max(1, targetYear - baseYear);

    const currentMcap = Number(opts.currentMarketCap) || 106.45e9;
    const currentRev = Number(opts.currentRevenue) || 16.90e9;
    const currentNi = Number(opts.currentNetIncome) || 4.82e9;
    const currentShares = Number(opts.currentShares) || 101.7e6;
    const scenarioRevCagrPct = isNum(opts.scenarioRevCagrPct) ? Number(opts.scenarioRevCagrPct) : 8;

    if (!isPos(targetMarketCap) || !isPos(pe) || !isPos(netMarginPct)) {
      return { valid: false, reason: 'Positive target market cap, P/E, and net margin are required.' };
    }

    const netMargin = netMarginPct / 100;
    const requiredNetIncome = targetMarketCap / pe;
    const requiredRevenue = requiredNetIncome / netMargin;
    const requiredOperatingIncome = requiredNetIncome / Math.max(0.5, 1 - effectiveTaxPct / 100);
    const requiredFcf = requiredNetIncome * (fcfConversionPct / 100);

    const remainingDollarGap = targetMarketCap - currentMcap;
    const remainingPctGap = currentMcap > 0 ? round(((targetMarketCap / currentMcap) - 1) * 100, 1) : null;

    const requiredRevCagrPct = cagrPct(currentRev, requiredRevenue, horizonYears);
    const requiredEarningsCagrPct = cagrPct(currentNi, requiredNetIncome, horizonYears);
    const requiredMcapCagrPct = cagrPct(currentMcap, targetMarketCap, horizonYears);

    // Implied share price across share-count buyback paths (0%, -10%, -20%, -30%)
    const shareScenarios = [0, -10, -20, -30].map((chgPct) => {
      const sh = currentShares * (1 + chgPct / 100);
      return {
        label: chgPct === 0 ? 'Current shares' : `${chgPct}% share count`,
        sharesM: round(sh / 1e6, 1),
        impliedPrice: round(targetMarketCap / sh, 2)
      };
    });

    // Estimated achievement year if revenue grows at scenarioRevCagrPct and reaches target margin & P/E
    let estimatedAchievementYear = null;
    if (scenarioRevCagrPct > 0 && currentRev > 0) {
      if (requiredRevenue <= currentRev) {
        estimatedAchievementYear = baseYear;
      } else {
        const yrsNeeded = Math.log(requiredRevenue / currentRev) / Math.log(1 + scenarioRevCagrPct / 100);
        if (Number.isFinite(yrsNeeded) && yrsNeeded >= 0 && yrsNeeded <= 60) {
          estimatedAchievementYear = Math.ceil(baseYear + yrsNeeded);
        }
      }
    }

    return {
      valid: true,
      targetMarketCap,
      pe,
      netMarginPct,
      effectiveTaxPct,
      fcfConversionPct,
      baseYear,
      targetYear,
      horizonYears,
      requiredNetIncome,
      requiredOperatingIncome,
      requiredRevenue,
      requiredFcf,
      requiredRevCagrPct,
      requiredEarningsCagrPct,
      requiredMcapCagrPct,
      remainingDollarGap,
      remainingPctGap,
      shareScenarios,
      estimatedAchievementYear
    };
  }

  function computeSensitivityHeatmap(targetMarketCap, opts = {}) {
    const peAxis = opts.peAxis || HEATMAP_PE_AXIS;
    const marginAxis = opts.marginAxis || HEATMAP_MARGIN_AXIS;
    const rows = marginAxis.map((marginPct) => ({
      netMarginPct: marginPct,
      cells: peAxis.map((pe) => {
        const r = computeReverseTarget(targetMarketCap, { ...opts, pe, netMarginPct: marginPct });
        return {
          pe,
          netMarginPct: marginPct,
          requiredRevenueB: r.valid ? round(r.requiredRevenue / 1e9, 2) : null,
          requiredNetIncomeB: r.valid ? round(r.requiredNetIncome / 1e9, 2) : null,
          requiredRevCagrPct: r.valid ? r.requiredRevCagrPct : null
        };
      })
    }));
    return { targetMarketCap, peAxis, marginAxis, rows };
  }

  /**
   * Reverse FCFF DCF Engine:
   *   Explicitly distinguishes Enterprise Value from Equity Value and FCFF from FCFE!
   *
   *   EV = MarketCap + TotalDebt - ExcessCash
   *   FCFF_t = EBIT_t * (1 - taxRate) + D&A_t - CapEx_t - dNWC_t
   *          = Revenue_t * opMargin_t * (1 - taxRate) * (1 - reinvestmentRate)
   *   Note: Excess cash is deducted ONCE when bridging Equity Value -> Target EV (or added ONCE
   *   when bridging EV -> Implied Equity Value). Interest income on excess cash is excluded from
   *   operating EBIT / FCFF so cash is NEVER double-counted!
   */
  function computeReverseDcf(targetMarketCap, opts = {}) {
    const baseRevenue = Number(opts.baseRevenue) || 16.90e9;
    const totalDebt = isNum(opts.totalDebt) ? Math.max(0, Number(opts.totalDebt)) : 1.99e9;
    const totalCash = isNum(opts.totalCashAndInvestments) ? Math.max(0, Number(opts.totalCashAndInvestments)) : 18.86e9;
    const operatingCashReservePct = clamp(isNum(opts.operatingCashReservePct) ? Number(opts.operatingCashReservePct) : 5, 0, 25);
    const operatingCashNeed = baseRevenue * (operatingCashReservePct / 100);
    const excessCash = Math.max(0, totalCash - operatingCashNeed);
    const netDebt = totalDebt - excessCash;

    const waccPct = clamp(Number(opts.waccPct) || 9.0, 4, 20);
    const terminalGrowthPct = clamp(Number(opts.terminalGrowthPct) || 3.0, 0, 8);
    const startOpMarginPct = clamp(Number(opts.startOpMarginPct) || 28.8, 5, 65);
    const terminalOpMarginPct = clamp(Number(opts.terminalOpMarginPct) || 36.0, 5, 65);
    const taxRatePct = clamp(isNum(opts.taxRatePct) ? Number(opts.taxRatePct) : 16.0, 0, 35);
    const netReinvestmentPctOfNopat = clamp(
      isNum(opts.netReinvestmentPctOfNopat) ? Number(opts.netReinvestmentPctOfNopat) : 12.0,
      0,
      50
    );
    const forecastYears = clamp(Math.round(Number(opts.forecastYears) || 10), 5, 25);

    if (terminalGrowthPct >= waccPct - 0.25) {
      return {
        valid: false,
        reason: `Terminal growth (${terminalGrowthPct}%) must be strictly below WACC (${waccPct}%) for a valid Gordon Growth valuation.`
      };
    }

    const wacc = waccPct / 100;
    const g = terminalGrowthPct / 100;
    const tax = taxRatePct / 100;
    const reinv = netReinvestmentPctOfNopat / 100;
    const targetEv = targetMarketCap + netDebt;

    function forwardEnterpriseValue(revCagrPct) {
      const r = revCagrPct / 100;
      let rev = baseRevenue;
      let pvFcff = 0;
      const schedule = [];
      let lastFcff = 0;

      for (let t = 1; t <= forecastYears; t += 1) {
        rev *= 1 + r;
        const frac = t / forecastYears;
        const opMargin = (startOpMarginPct + (terminalOpMarginPct - startOpMarginPct) * frac) / 100;
        const ebit = rev * opMargin;
        const nopat = ebit * (1 - tax);
        // FCFF = NOPAT * (1 - netReinvestmentRate), strictly pre-financing & excluding interest income on excess cash
        const fcff = nopat * (1 - reinv);
        const df = Math.pow(1 + wacc, t);
        const pv = fcff / df;
        pvFcff += pv;
        lastFcff = fcff;
        schedule.push({
          yearOffset: t,
          revenue: round(rev, 0),
          opMarginPct: round(opMargin * 100, 1),
          ebit: round(ebit, 0),
          nopat: round(nopat, 0),
          fcff: round(fcff, 0),
          pvFcff: round(pv, 0)
        });
      }

      const terminalFcff = lastFcff * (1 + g);
      const terminalValue = terminalFcff / (wacc - g);
      const pvTerminal = terminalValue / Math.pow(1 + wacc, forecastYears);
      const enterpriseValue = pvFcff + pvTerminal;
      const equityValue = enterpriseValue - netDebt; // === EV - TotalDebt + ExcessCash (no double-counting!)
      return {
        enterpriseValue,
        equityValue,
        pvFcff,
        pvTerminal,
        terminalValue,
        terminalWeightPct: enterpriseValue > 0 ? round((pvTerminal / enterpriseValue) * 100, 1) : null,
        schedule
      };
    }

    // Solve for implied revenue CAGR such that forwardEnterpriseValue(cagr).enterpriseValue === targetEv
    let lo = -25;
    let hi = 60;
    const evLo = forwardEnterpriseValue(lo).enterpriseValue;
    const evHi = forwardEnterpriseValue(hi).enterpriseValue;
    if (targetEv <= 0 || targetEv < evLo || targetEv > evHi) {
      return {
        valid: false,
        reason: 'Target EV lies outside solvable revenue CAGR bounds (-25% to +60%/yr) under these WACC/margin assumptions.'
      };
    }

    for (let iter = 0; iter < 60; iter += 1) {
      const mid = (lo + hi) / 2;
      if (forwardEnterpriseValue(mid).enterpriseValue < targetEv) lo = mid;
      else hi = mid;
    }
    const impliedCagrPct = round((lo + hi) / 2, 2);
    const solved = forwardEnterpriseValue(impliedCagrPct);

    return {
      valid: true,
      valuationType: 'FCFF (Enterprise Value) → Equity Value Bridge',
      doubleCountingGuard:
        'Excess cash (Total Cash & Investments minus operating cash reserve) is bridged once between Enterprise Value and Equity Value; interest income on excess cash is excluded from FCFF.',
      inputs: {
        baseRevenue,
        totalDebt,
        totalCash,
        operatingCashNeed: round(operatingCashNeed, 0),
        excessCash: round(excessCash, 0),
        netDebt: round(netDebt, 0),
        waccPct,
        terminalGrowthPct,
        startOpMarginPct,
        terminalOpMarginPct,
        taxRatePct,
        netReinvestmentPctOfNopat,
        forecastYears
      },
      targetMarketCap,
      targetEnterpriseValue: round(targetEv, 0),
      impliedRevenueCagrPct: impliedCagrPct,
      pvExplicitFcff: round(solved.pvFcff, 0),
      pvTerminalValue: round(solved.pvTerminal, 0),
      terminalWeightPct: solved.terminalWeightPct,
      impliedEquityCheck: round(solved.equityValue, 0),
      schedule: solved.schedule
    };
  }

  // -------------------------------------------------------------------------
  // Milestone 5: Bottom-Up Product-Level Financial Transmission (2026..2050)
  // Strict accounting reconciliation: partner-recorded sales NEVER double-counted!
  // -------------------------------------------------------------------------

  const DEFAULT_REGN_FRANCHISES = [
    {
      id: 'dupixent',
      name: 'Dupixent (dupilumab)',
      company: 'REGN',
      therapeuticArea: 'Immunology & Inflammation',
      status: 'Marketed (9+ indications incl. AD, Asthma, COPD, EoE, CSU, AFRS)',
      origin: 'internal',
      accountingMode: 'sanofi_antibody_collab', // Sanofi records global product sales; REGN records profit share!
      correlationCluster: 'il4_il13_immunology',
      addressablePatientsK: 14000,
      diagnosedPatientsK: 9500,
      eligiblePatientsK: 5200,
      penetrationPct: 35,
      marketSharePct: 55,
      netPriceUsd: 24500,
      durationYears: 1.0,
      usMixPct: 73,
      base2026GlobalSalesB: 22.8, // Sanofi-recorded global FY2026 run-rate (FY25 $17.8B; Q3 2026 $6.54B)
      growthPct: 14,
      peakGlobalSalesB: 29.0,
      peakYear: 2030,
      loeYear: 2031, // US composition-of-matter ~Mar 2031 (EU ~2033)
      postLoeErosionPctPerYr: 20,
      cannibalizationPct: 14, // Migration into Next-Gen Long-Acting antibodies
      cogsPct: 14,
      royaltyPct: 0,
      collabRetainedPreQ326Pct: 38, // Historical effective share while Sanofi dev balance was being repaid
      collabProfitSharePostQ326Pct: 44, // Post-Q3 2026 (dev balance eliminated); configurable, NOT assumed permanent!
      sgaPct: 10,
      incrementalRdB: 0.45,
      ptrs: 1.0,
      launchYear: 2017
    },
    {
      id: 'kevzara',
      name: 'Kevzara (sarilumab)',
      company: 'REGN',
      therapeuticArea: 'Immunology & Inflammation',
      status: 'Marketed (RA, PMR, polyarticular JIA)',
      origin: 'internal',
      accountingMode: 'sanofi_antibody_collab',
      correlationCluster: 'il4_il13_immunology',
      addressablePatientsK: 1500,
      diagnosedPatientsK: 1100,
      eligiblePatientsK: 450,
      penetrationPct: 18,
      marketSharePct: 16,
      netPriceUsd: 22000,
      durationYears: 1.0,
      usMixPct: 75,
      base2026GlobalSalesB: 0.90,
      growthPct: 12,
      peakGlobalSalesB: 1.25,
      peakYear: 2029,
      loeYear: 2030,
      postLoeErosionPctPerYr: 18,
      cannibalizationPct: 0,
      cogsPct: 15,
      royaltyPct: 0,
      collabRetainedPreQ326Pct: 38,
      collabProfitSharePostQ326Pct: 44,
      sgaPct: 12,
      incrementalRdB: 0.05,
      ptrs: 1.0,
      launchYear: 2017
    },
    {
      id: 'eylea_2mg',
      name: 'EYLEA 2mg (aflibercept — U.S. & Bayer ex-U.S.)',
      company: 'REGN',
      therapeuticArea: 'Ophthalmology',
      status: 'Marketed (biosimilar & EYLEA HD conversion pressures)',
      origin: 'internal',
      accountingMode: 'direct_plus_bayer_ex_us', // US recorded by REGN; ex-US recorded by Bayer (profit share to REGN)
      correlationCluster: 'vegf_retinal',
      addressablePatientsK: 4500,
      diagnosedPatientsK: 3200,
      eligiblePatientsK: 2400,
      penetrationPct: 30,
      marketSharePct: 22,
      netPriceUsd: 4200,
      durationYears: 1.0,
      usMixPct: 48, // 48% US direct, 52% ex-US Bayer
      base2026GlobalSalesB: 3.3, // ~$1.6B US + ~$1.7B Bayer ex-US
      growthPct: -26,
      peakGlobalSalesB: 3.3,
      peakYear: 2026,
      loeYear: 2026,
      postLoeErosionPctPerYr: 26,
      cannibalizationPct: 15,
      cogsPct: 12,
      royaltyPct: 0,
      bayerExUsProfitSharePct: 40, // Effective REGN share of ex-US Bayer EYLEA sales
      sgaPct: 12,
      incrementalRdB: 0.08,
      ptrs: 1.0,
      launchYear: 2011
    },
    {
      id: 'eylea_hd',
      name: 'EYLEA HD 8mg (aflibercept)',
      company: 'REGN',
      therapeuticArea: 'Ophthalmology',
      status: 'Marketed (wAMD, DME, DR, RVO; extended dosing + PFS)',
      origin: 'internal',
      accountingMode: 'direct_plus_bayer_ex_us',
      correlationCluster: 'vegf_retinal',
      addressablePatientsK: 4500,
      diagnosedPatientsK: 3200,
      eligiblePatientsK: 2400,
      penetrationPct: 28,
      marketSharePct: 34,
      netPriceUsd: 6800,
      durationYears: 1.0,
      usMixPct: 68,
      base2026GlobalSalesB: 3.5, // ~$2.4B US run-rate ($699M Q3) + ~$1.1B Bayer ex-US
      growthPct: 16,
      peakGlobalSalesB: 5.5,
      peakYear: 2031,
      loeYear: 2039,
      postLoeErosionPctPerYr: 14,
      cannibalizationPct: 0,
      cogsPct: 11,
      royaltyPct: 0,
      bayerExUsProfitSharePct: 40,
      sgaPct: 14,
      incrementalRdB: 0.15,
      ptrs: 1.0,
      launchYear: 2023
    },
    {
      id: 'libtayo',
      name: 'Libtayo (cemiplimab — PD-1)',
      company: 'REGN',
      therapeuticArea: 'Oncology & Hematology',
      status: 'Marketed globally by REGN (CSCC, BCC, NSCLC, adjuvant CSCC)',
      origin: 'internal',
      accountingMode: 'direct_global',
      correlationCluster: 'oncology_io',
      addressablePatientsK: 850,
      diagnosedPatientsK: 680,
      eligiblePatientsK: 380,
      penetrationPct: 22,
      marketSharePct: 16,
      netPriceUsd: 115000,
      durationYears: 0.75,
      usMixPct: 70,
      base2026GlobalSalesB: 2.0, // Q3 2026 $550M (+51% YoY)
      growthPct: 18,
      peakGlobalSalesB: 4.4,
      peakYear: 2032,
      loeYear: 2034,
      postLoeErosionPctPerYr: 15,
      cannibalizationPct: 0,
      cogsPct: 13,
      royaltyPct: 11, // Sanofi royalty on Libtayo global net sales
      sgaPct: 20,
      incrementalRdB: 0.45,
      ptrs: 1.0,
      launchYear: 2018
    },
    {
      id: 'praluent',
      name: 'Praluent (alirocumab)',
      company: 'REGN',
      therapeuticArea: 'Cardiometabolic & Obesity',
      status: 'Marketed (U.S. direct by REGN; ROW by Sanofi)',
      origin: 'internal',
      accountingMode: 'direct_global',
      correlationCluster: 'cardiometabolic_lipids',
      addressablePatientsK: 5000,
      diagnosedPatientsK: 3500,
      eligiblePatientsK: 1200,
      penetrationPct: 8,
      marketSharePct: 20,
      netPriceUsd: 4200,
      durationYears: 1.0,
      usMixPct: 100,
      base2026GlobalSalesB: 0.31, // REGN U.S. net sales (~$81.5M Q3)
      growthPct: 6,
      peakGlobalSalesB: 0.42,
      peakYear: 2029,
      loeYear: 2029,
      postLoeErosionPctPerYr: 18,
      cannibalizationPct: 0,
      cogsPct: 18,
      royaltyPct: 0,
      sgaPct: 20,
      incrementalRdB: 0.03,
      ptrs: 1.0,
      launchYear: 2015
    },
    {
      id: 'evkeeza',
      name: 'Evkeeza (evinacumab)',
      company: 'REGN',
      therapeuticArea: 'Rare & Genetic',
      status: 'Marketed (HoFH rare lipid disorder)',
      origin: 'internal',
      accountingMode: 'direct_global',
      correlationCluster: 'rare_genetic',
      addressablePatientsK: 1.5,
      diagnosedPatientsK: 1.0,
      eligiblePatientsK: 0.8,
      penetrationPct: 55,
      marketSharePct: 80,
      netPriceUsd: 450000,
      durationYears: 1.0,
      usMixPct: 85,
      base2026GlobalSalesB: 0.19,
      growthPct: 14,
      peakGlobalSalesB: 0.38,
      peakYear: 2032,
      loeYear: 2035,
      postLoeErosionPctPerYr: 10,
      cannibalizationPct: 0,
      cogsPct: 10,
      royaltyPct: 0,
      sgaPct: 18,
      incrementalRdB: 0.03,
      ptrs: 1.0,
      launchYear: 2021
    },
    {
      id: 'lynozyfic',
      name: 'Lynozyfic (linvoseltamab — BCMAxCD3)',
      company: 'REGN',
      therapeuticArea: 'Oncology & Hematology',
      status: 'Marketed (FDA Accelerated Approval Jul 2025 R/R Multiple Myeloma; Ph3 earlier lines)',
      origin: 'internal',
      accountingMode: 'direct_global',
      correlationCluster: 'oncology_heme',
      addressablePatientsK: 160,
      diagnosedPatientsK: 140,
      eligiblePatientsK: 70,
      penetrationPct: 20,
      marketSharePct: 18,
      netPriceUsd: 260000,
      durationYears: 0.85,
      usMixPct: 68,
      base2026GlobalSalesB: 0.08, // Early launch ($19M Q3 2026)
      growthPct: 60,
      peakGlobalSalesB: 2.2,
      peakYear: 2034,
      loeYear: 2039,
      postLoeErosionPctPerYr: 12,
      cannibalizationPct: 0,
      cogsPct: 14,
      royaltyPct: 0,
      sgaPct: 22,
      incrementalRdB: 0.25,
      ptrs: 0.85,
      launchYear: 2025
    },
    {
      id: 'other_marketed',
      name: 'Other Marketed Products (Pasatru FOP, Veopoz, Inmazeb, Other)',
      company: 'REGN',
      therapeuticArea: 'Rare & Other',
      status: 'Marketed (incl. Pasatru garetosmab FDA approved 2026 for FOP + contract/other rev)',
      origin: 'internal',
      accountingMode: 'direct_global',
      correlationCluster: 'rare_genetic',
      addressablePatientsK: 25,
      diagnosedPatientsK: 15,
      eligiblePatientsK: 10,
      penetrationPct: 30,
      marketSharePct: 65,
      netPriceUsd: 350000,
      durationYears: 1.0,
      usMixPct: 75,
      base2026GlobalSalesB: 1.05,
      growthPct: 8,
      peakGlobalSalesB: 1.8,
      peakYear: 2033,
      loeYear: 2039,
      postLoeErosionPctPerYr: 10,
      cannibalizationPct: 0,
      cogsPct: 16,
      royaltyPct: 0,
      sgaPct: 18,
      incrementalRdB: 0.15,
      ptrs: 1.0,
      launchYear: 2023
    },
    {
      id: 'nextgen_immunology',
      name: 'Next-Gen Long-Acting Immunology (Oct 2026 Sanofi 50:50 Alliance)',
      company: 'REGN',
      therapeuticArea: 'Immunology & Inflammation',
      status: 'Clinical / Preclinical (REGN20423 IL-13, IL-4xIL-13 bispecific, IL-4, IL-4Rα; 50:50 global split)',
      origin: 'internal',
      accountingMode: 'sanofi_nextgen_50_50',
      correlationCluster: 'il4_il13_immunology',
      addressablePatientsK: 16000,
      diagnosedPatientsK: 11000,
      eligiblePatientsK: 6000,
      penetrationPct: 32,
      marketSharePct: 35,
      netPriceUsd: 26000,
      durationYears: 1.0,
      usMixPct: 72,
      base2026GlobalSalesB: 0.0,
      growthPct: 0,
      peakGlobalSalesB: 15.0,
      peakYear: 2038,
      loeYear: 2044,
      postLoeErosionPctPerYr: 14,
      cannibalizationPct: 0,
      cogsPct: 13,
      royaltyPct: 0,
      collabProfitSharePct: 50,
      sgaPct: 16,
      incrementalRdB: 0.45,
      ptrs: 0.50,
      launchYear: 2031
    },
    {
      id: 'obesity',
      name: 'Obesity & Metabolic (Olatorepatide GLP-1/GIP + Trevo/Garet Combos)',
      company: 'REGN',
      therapeuticArea: 'Cardiometabolic & Obesity',
      status: 'Phase 2/3 (in-licensed Hansoh GLP-1/GIP + muscle-preserving myostatin/activin combos)',
      origin: 'in-licensed_plus_internal',
      accountingMode: 'direct_global',
      correlationCluster: 'obesity_metabolic',
      addressablePatientsK: 110000,
      diagnosedPatientsK: 65000,
      eligiblePatientsK: 35000,
      penetrationPct: 24,
      marketSharePct: 8,
      netPriceUsd: 5500,
      durationYears: 0.85,
      usMixPct: 68,
      base2026GlobalSalesB: 0.0,
      growthPct: 0,
      peakGlobalSalesB: 7.5,
      peakYear: 2036,
      loeYear: 2041,
      postLoeErosionPctPerYr: 16,
      cannibalizationPct: 0,
      cogsPct: 18,
      royaltyPct: 8,
      sgaPct: 20,
      incrementalRdB: 0.60,
      ptrs: 0.40,
      launchYear: 2030
    },
    {
      id: 'factor_xi',
      name: 'Factor XI Anticoagulation (REGN7508 / REGN9933)',
      company: 'REGN',
      therapeuticArea: 'Cardiometabolic & Obesity',
      status: 'Phase 2/3 (catalytic + A2 domain FXI antibodies for VTE / AFib)',
      origin: 'internal',
      accountingMode: 'direct_global',
      correlationCluster: 'factor_xi_cv',
      addressablePatientsK: 18000,
      diagnosedPatientsK: 13000,
      eligiblePatientsK: 8000,
      penetrationPct: 20,
      marketSharePct: 18,
      netPriceUsd: 3800,
      durationYears: 0.9,
      usMixPct: 65,
      base2026GlobalSalesB: 0.0,
      growthPct: 0,
      peakGlobalSalesB: 5.5,
      peakYear: 2036,
      loeYear: 2042,
      postLoeErosionPctPerYr: 15,
      cannibalizationPct: 0,
      cogsPct: 14,
      royaltyPct: 0,
      sgaPct: 18,
      incrementalRdB: 0.45,
      ptrs: 0.35,
      launchYear: 2030
    },
    {
      id: 'cideb_mash',
      name: 'CIDEB / MASH & Liver siRNA (Alnylam Collab)',
      company: 'REGN',
      therapeuticArea: 'Cardiometabolic & Obesity',
      status: 'Phase 2 (genetically validated CIDEB loss-of-function target)',
      origin: 'collaboration',
      accountingMode: 'direct_global',
      correlationCluster: 'mash_liver',
      addressablePatientsK: 12000,
      diagnosedPatientsK: 4000,
      eligiblePatientsK: 1800,
      penetrationPct: 15,
      marketSharePct: 22,
      netPriceUsd: 16000,
      durationYears: 0.85,
      usMixPct: 70,
      base2026GlobalSalesB: 0.0,
      growthPct: 0,
      peakGlobalSalesB: 4.0,
      peakYear: 2037,
      loeYear: 2043,
      postLoeErosionPctPerYr: 14,
      cannibalizationPct: 0,
      cogsPct: 16,
      royaltyPct: 15,
      sgaPct: 18,
      incrementalRdB: 0.25,
      ptrs: 0.28,
      launchYear: 2031
    },
    {
      id: 'heme_oncology',
      name: 'Hematology & Oncology Pipeline (Fianlimab LAG-3, Odronextamab, Costim Bispecifics)',
      company: 'REGN',
      therapeuticArea: 'Oncology & Hematology',
      status: 'Phase 2/3 (Fianlimab+Libtayo melanoma Ph3; CD20xCD3, PSMAxCD28, MUC16xCD3)',
      origin: 'internal',
      accountingMode: 'direct_global',
      correlationCluster: 'oncology_io',
      addressablePatientsK: 650,
      diagnosedPatientsK: 520,
      eligiblePatientsK: 260,
      penetrationPct: 18,
      marketSharePct: 16,
      netPriceUsd: 140000,
      durationYears: 0.7,
      usMixPct: 68,
      base2026GlobalSalesB: 0.0,
      growthPct: 0,
      peakGlobalSalesB: 5.5,
      peakYear: 2036,
      loeYear: 2042,
      postLoeErosionPctPerYr: 13,
      cannibalizationPct: 0,
      cogsPct: 14,
      royaltyPct: 0,
      sgaPct: 20,
      incrementalRdB: 0.75,
      ptrs: 0.38,
      launchYear: 2028
    },
    {
      id: 'genetic_medicines',
      name: 'Genetic Medicines (DB-OTO, siRNA CNS/Liver, Gene Editing)',
      company: 'REGN',
      therapeuticArea: 'Rare & Genetic',
      status: 'Phase 1/2/3 (DB-OTO congenital deafness BLA/pivotal, SOD1/APP/MAPT CNS siRNAs)',
      origin: 'internal_plus_acquired',
      accountingMode: 'direct_global',
      correlationCluster: 'rare_genetic',
      addressablePatientsK: 450,
      diagnosedPatientsK: 260,
      eligiblePatientsK: 110,
      penetrationPct: 16,
      marketSharePct: 30,
      netPriceUsd: 220000,
      durationYears: 0.8,
      usMixPct: 72,
      base2026GlobalSalesB: 0.0,
      growthPct: 0,
      peakGlobalSalesB: 4.5,
      peakYear: 2038,
      loeYear: 2045,
      postLoeErosionPctPerYr: 10,
      cannibalizationPct: 0,
      cogsPct: 18,
      royaltyPct: 6,
      sgaPct: 18,
      incrementalRdB: 0.60,
      ptrs: 0.25,
      launchYear: 2028
    },
    {
      id: 'remaining_pipeline',
      name: 'Remaining Publicly Disclosed Pipeline (ITEPEKIMAB, Pozelimab+Cemdisiran, Early VelocImmune)',
      company: 'REGN',
      therapeuticArea: 'Diversified Early/Mid Pipeline',
      status: 'Phase 1–3 (~30+ additional disclosed clinical candidates & unmodeled future INDs)',
      origin: 'internal',
      accountingMode: 'direct_global',
      correlationCluster: 'broad_early_pipeline',
      addressablePatientsK: 3000,
      diagnosedPatientsK: 1800,
      eligiblePatientsK: 800,
      penetrationPct: 12,
      marketSharePct: 15,
      netPriceUsd: 45000,
      durationYears: 0.9,
      usMixPct: 70,
      base2026GlobalSalesB: 0.0,
      growthPct: 0,
      peakGlobalSalesB: 7.5,
      peakYear: 2040,
      loeYear: 2048,
      postLoeErosionPctPerYr: 12,
      cannibalizationPct: 0,
      cogsPct: 15,
      royaltyPct: 4,
      sgaPct: 20,
      incrementalRdB: 1.25,
      ptrs: 0.22,
      launchYear: 2030
    }
  ];

  const DEFAULT_LLY_FRANCHISES = [
    { id: 'mounjaro', name: 'Mounjaro (tirzepatide — T2D)', company: 'LLY', therapeuticArea: 'Cardiometabolic & Obesity', status: 'Marketed ($29.3B 9M 2026; CV risk reduction approved 2026)', origin: 'internal', accountingMode: 'direct_global', correlationCluster: 'incretins', base2026GlobalSalesB: 41.0, growthPct: 22, peakGlobalSalesB: 52.0, peakYear: 2031, loeYear: 2036, postLoeErosionPctPerYr: 18, cogsPct: 14, royaltyPct: 0, sgaPct: 14, incrementalRdB: 0.6, ptrs: 1.0, launchYear: 2022 },
    { id: 'zepbound', name: 'Zepbound (tirzepatide — Obesity)', company: 'LLY', therapeuticArea: 'Cardiometabolic & Obesity', status: 'Marketed ($14.4B 9M 2026; OSA, HFpEF expansions)', origin: 'internal', accountingMode: 'direct_global', correlationCluster: 'incretins', base2026GlobalSalesB: 20.5, growthPct: 26, peakGlobalSalesB: 34.0, peakYear: 2031, loeYear: 2036, postLoeErosionPctPerYr: 18, cogsPct: 14, royaltyPct: 0, sgaPct: 15, incrementalRdB: 0.5, ptrs: 1.0, launchYear: 2023 },
    { id: 'foundayo', name: 'Foundayo (orforglipron — Oral GLP-1)', company: 'LLY', therapeuticArea: 'Cardiometabolic & Obesity', status: 'Marketed (FDA approved Apr 2026 obesity & Dec 2026 T2D; $281M 9M 2026 early launch)', origin: 'in-licensed_chugai', accountingMode: 'direct_global', correlationCluster: 'incretins', base2026GlobalSalesB: 0.65, growthPct: 120, peakGlobalSalesB: 26.0, peakYear: 2034, loeYear: 2040, postLoeErosionPctPerYr: 16, cogsPct: 10, royaltyPct: 8, sgaPct: 16, incrementalRdB: 0.5, ptrs: 1.0, launchYear: 2026 },
    { id: 'verzenio', name: 'Verzenio (abemaciclib)', company: 'LLY', therapeuticArea: 'Oncology & Hematology', status: 'Marketed (~$6.0B run-rate; Inluriyo combo approved 2026)', origin: 'internal', accountingMode: 'direct_global', correlationCluster: 'oncology_lly', base2026GlobalSalesB: 6.0, growthPct: 8, peakGlobalSalesB: 7.2, peakYear: 2029, loeYear: 2031, postLoeErosionPctPerYr: 22, cogsPct: 12, royaltyPct: 0, sgaPct: 16, incrementalRdB: 0.3, ptrs: 1.0, launchYear: 2017 },
    { id: 'jardiance', name: 'Jardiance Collaboration (Boehringer Ingelheim)', company: 'LLY', therapeuticArea: 'Cardiometabolic & Obesity', status: 'Marketed (final $410M milestone booked Q3 2026; approaching US LOE)', origin: 'collaboration', accountingMode: 'direct_global', correlationCluster: 'mature_cv', base2026GlobalSalesB: 4.4, growthPct: -10, peakGlobalSalesB: 4.4, peakYear: 2026, loeYear: 2028, postLoeErosionPctPerYr: 28, cogsPct: 16, royaltyPct: 0, sgaPct: 12, incrementalRdB: 0.1, ptrs: 1.0, launchYear: 2014 },
    { id: 'trulicity', name: 'Trulicity (dulaglutide)', company: 'LLY', therapeuticArea: 'Cardiometabolic & Obesity', status: 'Marketed (eroding to Mounjaro & approaching 2027 LOE)', origin: 'internal', accountingMode: 'direct_global', correlationCluster: 'mature_cv', base2026GlobalSalesB: 3.6, growthPct: -22, peakGlobalSalesB: 3.6, peakYear: 2026, loeYear: 2027, postLoeErosionPctPerYr: 30, cogsPct: 15, royaltyPct: 0, sgaPct: 10, incrementalRdB: 0.05, ptrs: 1.0, launchYear: 2014 },
    { id: 'taltz', name: 'Taltz (ixekizumab)', company: 'LLY', therapeuticArea: 'Immunology & Inflammation', status: 'Marketed (~$3.5B run-rate)', origin: 'internal', accountingMode: 'direct_global', correlationCluster: 'immunology_lly', base2026GlobalSalesB: 3.5, growthPct: 5, peakGlobalSalesB: 3.9, peakYear: 2029, loeYear: 2031, postLoeErosionPctPerYr: 18, cogsPct: 13, royaltyPct: 0, sgaPct: 18, incrementalRdB: 0.15, ptrs: 1.0, launchYear: 2016 },
    { id: 'kisunla', name: 'Kisunla (donanemab — Alzheimer’s)', company: 'LLY', therapeuticArea: 'Neuroscience', status: 'Marketed ($484M 9M 2026; ramp accelerating)', origin: 'internal', accountingMode: 'direct_global', correlationCluster: 'neuroscience_lly', base2026GlobalSalesB: 0.72, growthPct: 55, peakGlobalSalesB: 5.5, peakYear: 2034, loeYear: 2038, postLoeErosionPctPerYr: 12, cogsPct: 16, royaltyPct: 0, sgaPct: 22, incrementalRdB: 0.4, ptrs: 1.0, launchYear: 2024 },
    { id: 'other_lly', name: 'Other Marketed Products (Jaypirca, Omvoh, Ebglyss, Humalog, Inluriyo)', company: 'LLY', therapeuticArea: 'Diversified Marketed', status: 'Marketed portfolio', origin: 'internal_plus_acquired', accountingMode: 'direct_global', correlationCluster: 'diversified_lly', base2026GlobalSalesB: 10.6, growthPct: 6, peakGlobalSalesB: 15.0, peakYear: 2033, loeYear: 2038, postLoeErosionPctPerYr: 10, cogsPct: 18, royaltyPct: 0, sgaPct: 18, incrementalRdB: 0.8, ptrs: 1.0, launchYear: 2020 },
    { id: 'nextgen_lly', name: 'Next-Gen Pipeline (Retatrutide Triple-G, Eloralintide, Oncology/Neuro)', company: 'LLY', therapeuticArea: 'Diversified Pipeline', status: 'Phase 1–3 (Retatrutide Ph3 TRIUMPH readouts; eloralintide amylin)', origin: 'internal_plus_acquired', accountingMode: 'direct_global', correlationCluster: 'incretins', base2026GlobalSalesB: 0.0, growthPct: 0, peakGlobalSalesB: 32.0, peakYear: 2038, loeYear: 2044, postLoeErosionPctPerYr: 15, cogsPct: 14, royaltyPct: 0, sgaPct: 16, incrementalRdB: 4.5, ptrs: 0.55, launchYear: 2028 }
  ];

  function projectSingleFranchiseYear(f, yr, opts = {}) {
    const ptrs = opts.applyPtrs === false ? 1.0 : clamp(isNum(f.ptrs) ? f.ptrs : 1.0, 0, 1);
    const launchYr = Number(f.launchYear) || 2026;
    const peakYr = Math.max(launchYr, Number(f.peakYear) || 2034);
    const loeYr = Number(f.loeYear) || 2040;
    const erosion = clamp(Number(f.postLoeErosionPctPerYr) || 15, 0, 60) / 100;
    const cannib = clamp(Number(f.cannibalizationPct) || 0, 0, 50) / 100;
    const peakB = Math.max(0, Number(f.peakGlobalSalesB) || 0);
    const base26B = Math.max(0, Number(f.base2026GlobalSalesB) || 0);
    const growth = (Number(f.growthPct) || 0) / 100;

    if (yr < launchYr) {
      const preRd = yr >= launchYr - 5 ? (f.incrementalRdB || 0) * ptrs : 0;
      return {
        globalSalesB: 0,
        partnerRecordedB: 0,
        recognizedRevB: 0,
        grossProfitB: 0,
        sgaB: 0,
        rdB: preRd,
        ebitB: -preRd
      };
    }

    let globalSalesB = 0;
    if (yr === 2026 && base26B > 0) {
      globalSalesB = base26B;
    } else if (base26B > 0) {
      // Marketed product path from 2026 baseline toward peakYear, then LOE erosion
      if (yr <= peakYr) {
        if (growth < 0) {
          globalSalesB = base26B * Math.pow(1 + growth, yr - 2026);
        } else {
          const span = Math.max(1, peakYr - 2026);
          const frac = clamp((yr - 2026) / span, 0, 1);
          // Smooth concave adoption toward peak
          const sCurve = 1 - Math.pow(1 - frac, 1.5);
          globalSalesB = base26B + (peakB - base26B) * sCurve;
        }
      } else if (yr <= loeYr) {
        globalSalesB = peakB * (1 - cannib * ((yr - peakYr) / Math.max(1, loeYr - peakYr + 2)));
      } else {
        const atLoe = peakB * (1 - cannib * ((loeYr - peakYr) / Math.max(1, loeYr - peakYr + 2)));
        globalSalesB = atLoe * Math.pow(1 - erosion, yr - loeYr);
      }
    } else {
      // Pipeline product launching after 2026
      if (yr <= peakYr) {
        const span = Math.max(1, peakYr - launchYr);
        const frac = clamp((yr - launchYr + 0.5) / (span + 0.5), 0, 1);
        const logistic = Math.pow(frac, 1.35) / (Math.pow(frac, 1.35) + Math.pow(1 - frac, 1.35) * 0.45);
        globalSalesB = peakB * logistic;
      } else if (yr <= loeYr) {
        globalSalesB = peakB;
      } else {
        globalSalesB = peakB * Math.pow(1 - erosion, yr - loeYr);
      }
      globalSalesB *= ptrs;
    }

    // Apply optional scenario price-pressure multiplier
    if (isPos(opts.priceMultiplier)) globalSalesB *= opts.priceMultiplier;

    // ---------------------------------------------------------------------
    // STRICT ACCOUNTING RECONCILIATION (Partner-recorded vs Corporate Revenue!)
    // ---------------------------------------------------------------------
    let partnerRecordedB = 0;
    let recognizedRevB = 0;
    let grossProfitB = 0;
    let sgaB = 0;
    const rdB = (f.incrementalRdB || 0) * (yr <= loeYr + 2 ? 1 : 0.35);

    if (f.accountingMode === 'sanofi_antibody_collab') {
      // Sanofi records 100% of global Dupixent/Kevzara product sales; REGN recognizes collaboration profit share ONLY!
      partnerRecordedB = globalSalesB;
      const shareRate =
        yr === 2026
          ? ((f.collabRetainedPreQ326Pct || 38) * 0.5 + (f.collabProfitSharePostQ326Pct || 45) * 0.5) / 100
          : (opts.sanofiProfitSharePct != null ? opts.sanofiProfitSharePct : f.collabProfitSharePostQ326Pct || 45) / 100;
      recognizedRevB = globalSalesB * shareRate;
      // Collaboration profit share flows at high incremental gross margin (COGS & commercial shared inside alliance!)
      grossProfitB = recognizedRevB * 0.96;
      sgaB = recognizedRevB * 0.06;
    } else if (f.accountingMode === 'sanofi_nextgen_50_50') {
      // Next-Gen Sanofi Long-Acting alliance: separate 50:50 global profit split (Sanofi records global sales)
      partnerRecordedB = globalSalesB;
      const allianceOpMargin = Math.max(0.2, 1 - (f.cogsPct || 13) / 100 - (f.sgaPct || 16) / 100);
      const split = (f.collabProfitSharePct || 50) / 100;
      recognizedRevB = globalSalesB * allianceOpMargin * split;
      grossProfitB = recognizedRevB * 0.96;
      sgaB = recognizedRevB * 0.05;
    } else if (f.accountingMode === 'direct_plus_bayer_ex_us') {
      // U.S. net sales recorded directly by REGN; ex-U.S. recorded by Bayer (REGN recognizes ~42% profit share!)
      const usFrac = clamp((f.usMixPct || 60) / 100, 0, 1);
      const usSalesB = globalSalesB * usFrac;
      const exUsSalesB = globalSalesB * (1 - usFrac);
      partnerRecordedB = exUsSalesB;
      const bayerShare = (f.bayerExUsProfitSharePct || 42) / 100;
      recognizedRevB = usSalesB + exUsSalesB * bayerShare;
      grossProfitB = usSalesB * (1 - (f.cogsPct || 12) / 100) + exUsSalesB * bayerShare * 0.95;
      sgaB = usSalesB * ((f.sgaPct || 13) / 100);
    } else {
      // Direct global product sales recorded 100% by company
      recognizedRevB = globalSalesB;
      grossProfitB = recognizedRevB * (1 - (f.cogsPct || 15) / 100 - (f.royaltyPct || 0) / 100);
      sgaB = recognizedRevB * ((f.sgaPct || 18) / 100);
    }

    const ebitB = grossProfitB - sgaB - rdB;
    return {
      globalSalesB,
      partnerRecordedB,
      recognizedRevB,
      grossProfitB,
      sgaB,
      rdB,
      ebitB
    };
  }

  function projectBottomUpModel(companyKey = 'REGN', customFranchises = null, opts = {}) {
    const franchises = Array.isArray(customFranchises) && customFranchises.length
      ? customFranchises
      : companyKey === 'LLY'
        ? DEFAULT_LLY_FRANCHISES
        : DEFAULT_REGN_FRANCHISES;

    const startYear = Number(opts.startYear) || 2026;
    const endYear = Number(opts.endYear) || 2050;
    const corporateOverheadB = isNum(opts.corporateOverheadB)
      ? Number(opts.corporateOverheadB)
      : companyKey === 'LLY'
        ? 4.2
        : 1.35;
    const unallocatedPlatformRdB = isNum(opts.unallocatedPlatformRdB)
      ? Number(opts.unallocatedPlatformRdB)
      : companyKey === 'LLY'
        ? 4.0
        : 1.25;
    const taxRate = clamp(isNum(opts.taxRatePct) ? Number(opts.taxRatePct) : 15, 0, 35) / 100;
    const fcfConv = clamp(isNum(opts.fcfConversionPct) ? Number(opts.fcfConversionPct) : 90, 50, 120) / 100;
    const terminalPe = Number(opts.terminalPe) || 22;
    const sharesM = Number(opts.sharesM) || (companyKey === 'LLY' ? 892 : 101.7);
    const annualShareReductionPct = clamp(isNum(opts.annualShareReductionPct) ? Number(opts.annualShareReductionPct) : 1.0, -3, 5);
    // Optional explicit R&D intensity override (used by R&D intensity shocks!)
    const targetRdIntensityPct = isNum(opts.targetRdIntensityPct) ? Number(opts.targetRdIntensityPct) : null;

    const yearly = [];
    for (let yr = startYear; yr <= endYear; yr += 1) {
      let partnerRecordedGlobalB = 0;
      let recurringRevenueB = 0;
      let directProductRevB = 0;
      let collabRevB = 0;
      let grossProfitB = 0;
      let sgaB = 0;
      let rdB = 0;
      const byFranchise = {};

      for (const f of franchises) {
        const res = projectSingleFranchiseYear(f, yr, opts);
        partnerRecordedGlobalB += res.partnerRecordedB;
        recurringRevenueB += res.recognizedRevB;
        if (f.accountingMode === 'sanofi_antibody_collab' || f.accountingMode === 'sanofi_nextgen_50_50') {
          collabRevB += res.recognizedRevB;
        } else if (f.accountingMode === 'direct_plus_bayer_ex_us') {
          const usFrac = clamp((f.usMixPct || 60) / 100, 0, 1);
          const usRev = res.globalSalesB * usFrac;
          directProductRevB += usRev;
          collabRevB += Math.max(0, res.recognizedRevB - usRev);
        } else {
          directProductRevB += res.recognizedRevB;
        }
        grossProfitB += res.grossProfitB;
        sgaB += res.sgaB;
        rdB += res.rdB;
        byFranchise[f.id] = {
          globalSalesB: round(res.globalSalesB, 3),
          partnerRecordedB: round(res.partnerRecordedB, 3),
          recognizedRevB: round(res.recognizedRevB, 3)
        };
      }

      // Separate Oct 2026 $1.0B Sanofi upfront strictly into oneTimeCollaborationRevenueB (Q4 2026), NEVER in recurringRevenueB!
      const oneTimeCollabRevB = companyKey === 'REGN' && yr === 2026 ? 1.0 : 0;
      const totalGaapRevenueB = recurringRevenueB + oneTimeCollabRevB;

      // Add corporate platform R&D & G&A overhead (or enforce explicit R&D intensity target)
      let totalRdB = rdB + unallocatedPlatformRdB * Math.pow(1.025, yr - startYear);
      if (targetRdIntensityPct !== null && recurringRevenueB > 0) {
        totalRdB = recurringRevenueB * (targetRdIntensityPct / 100);
      }
      const totalSgaB = sgaB + corporateOverheadB * Math.pow(1.02, yr - startYear);
      const recurringEbitB = grossProfitB - totalSgaB - totalRdB;
      const gaapEbitB = recurringEbitB + oneTimeCollabRevB;
      const recurringNetIncomeB = recurringEbitB > 0 ? recurringEbitB * (1 - taxRate) : recurringEbitB;
      const fcfB = recurringNetIncomeB * fcfConv;
      const shM = sharesM * Math.pow(1 - annualShareReductionPct / 100, yr - startYear);
      const impliedMcapB = recurringNetIncomeB > 0 ? recurringNetIncomeB * terminalPe : 0;
      const impliedPrice = shM > 0 ? (impliedMcapB * 1000) / shM : 0;

      yearly.push({
        year: yr,
        partnerRecordedGlobalSalesB: round(partnerRecordedGlobalB, 2),
        directProductRevenueB: round(directProductRevB, 2),
        collaborationRevenueB: round(collabRevB, 2),
        recurringRevenueB: round(recurringRevenueB, 2),
        oneTimeCollaborationRevenueB: round(oneTimeCollabRevB, 2),
        totalGaapRevenueB: round(totalGaapRevenueB, 2),
        rdB: round(totalRdB, 2),
        rdIntensityPct: recurringRevenueB > 0 ? round((totalRdB / recurringRevenueB) * 100, 1) : null,
        operatingIncomeB: round(recurringEbitB, 2),
        gaapOperatingIncomeB: round(gaapEbitB, 2),
        operatingMarginPct: recurringRevenueB > 0 ? round((recurringEbitB / recurringRevenueB) * 100, 1) : null,
        netIncomeB: round(recurringNetIncomeB, 2),
        netMarginPct: recurringRevenueB > 0 ? round((recurringNetIncomeB / recurringRevenueB) * 100, 1) : null,
        fcfB: round(fcfB, 2),
        sharesM: round(shM, 2),
        impliedMarketCapB: round(impliedMcapB, 2),
        impliedSharePrice: round(impliedPrice, 2),
        byFranchise
      });
    }

    const y2026 = yearly[0];
    const y2035 = yearly.find((y) => y.year === 2035) || yearly[yearly.length - 1];
    const y2040 = yearly.find((y) => y.year === 2040) || yearly[yearly.length - 1];

    return {
      company: companyKey,
      franchiseCount: franchises.length,
      reconciliationNotes:
        companyKey === 'REGN'
          ? [
              'Partner-Recorded Sales Excluded from Top Line: Sanofi records 100% of global Dupixent & Kevzara net sales, and Bayer records ex-U.S. EYLEA sales. REGN corporate revenue includes ONLY REGN’s contractual collaboration profit share.',
              'Sanofi Development Balance Eliminated Effective Q3 2026: Modeled as transitional step-up in 2026 from ~38% effective retained share to configurable post-Q3 2026 contractual share (NOT assumed permanently fixed).',
              'October 2026 $1.0B Sanofi Upfront Separated: Recorded as oneTimeCollaborationRevenueB in 2026 (Q4 2026) and strictly excluded from recurringRevenueB and recurring growth rates.',
              'Next-Gen Long-Acting Immunology Alliance: Modeled separately under its disclosed 50:50 global profit/cost split.'
            ]
          : ['All Eli Lilly marketed products and pipeline candidates reflect consolidated corporate revenue (with Jardiance collaboration reflected at Lilly’s recorded share).'],
      summary: {
        recurring2026B: y2026?.recurringRevenueB,
        oneTime2026B: y2026?.oneTimeCollaborationRevenueB,
        partnerGlobal2026B: y2026?.partnerRecordedGlobalSalesB,
        recurring2035B: y2035?.recurringRevenueB,
        netIncome2035B: y2035?.netIncomeB,
        mcap2035B: y2035?.impliedMarketCapB,
        recurring2040B: y2040?.recurringRevenueB,
        mcap2040B: y2040?.impliedMarketCapB,
        recurringCagr2026To2035Pct: cagrPct(y2026?.recurringRevenueB, y2035?.recurringRevenueB, 9)
      },
      franchises,
      yearly
    };
  }

  // -------------------------------------------------------------------------
  // Milestone 6: Pharmaceutical R&D Productivity Dashboard
  // Configurable commercialization lags (3, 5, 7, 10 years) + non-causality warning
  // -------------------------------------------------------------------------

  function computeRdProductivity(data, opts = {}) {
    const lagYears = [3, 5, 7, 10].includes(Number(opts.lagYears)) ? Number(opts.lagYears) : 5;

    function analyzeCompany(companyKey, franchises) {
      const comp = data?.companies?.[companyKey];
      const ann = (comp?.annual || []).slice().sort((a, b) => a.fiscalYear - b.fiscalYear);
      const byYr = Object.fromEntries(ann.map((a) => [a.fiscalYear, a]));
      const latest = ann[ann.length - 1] || {};
      const endYr = latest.fiscalYear || 2025;

      const sumWindow = (k, n) => {
        const slice = ann.slice(-n);
        if (!slice.length) return null;
        return slice.reduce((s, r) => s + (isNum(r[k]) ? r[k] : 0), 0);
      };

      const cumRd3y = sumWindow('rd', 3);
      const cumRd5y = sumWindow('rd', 5);
      const cumRd10y = sumWindow('rd', 10);
      const cumIprd5y = sumWindow('acquiredIprd', 5);
      const internalRd5y = cumRd5y !== null ? Math.max(0, cumRd5y - (cumIprd5y || 0)) : null;

      // Incremental Revenue & Operating Income relative to lagged R&D (lag = 3, 5, 7, or 10y)
      const lagStart = byYr[endYr - lagYears];
      let incRevPerLagRd = null;
      let incEbitPerLagRd = null;
      let laggedRdSum = null;
      if (lagStart) {
        // Cumulative R&D over the window [endYr - lagYears .. endYr - 1]
        const rdWindow = ann.filter((a) => a.fiscalYear >= endYr - lagYears && a.fiscalYear < endYr);
        laggedRdSum = rdWindow.reduce((s, a) => s + (a.rd || 0), 0);
        const dRev = (latest.revenue || 0) - (lagStart.revenue || 0);
        const dEbit = (latest.operatingIncome || 0) - (lagStart.operatingIncome || 0);
        if (laggedRdSum > 1e8) {
          incRevPerLagRd = round(dRev / laggedRdSum, 2);
          incEbitPerLagRd = round(dEbit / laggedRdSum, 2);
        }
      }

      // Commercial portfolio & pipeline metrics from franchise table
      const marketed = franchises.filter((f) => f.launchYear <= 2026);
      const pipeline = franchises.filter((f) => f.launchYear > 2026);
      const billionDollarFranchises = marketed.filter((f) => (f.base2026GlobalSalesB || 0) >= 1.0).length;
      const recentLaunches5y = marketed.filter((f) => f.launchYear >= 2021);
      const total26RevB = marketed.reduce((s, f) => s + projectSingleFranchiseYear(f, 2026).recognizedRevB, 0);
      const recent5yRevB = recentLaunches5y.reduce((s, f) => s + projectSingleFranchiseYear(f, 2026).recognizedRevB, 0);
      const pctRevFrom5yLaunches = total26RevB > 0 ? round((recent5yRevB / total26RevB) * 100, 1) : null;

      // Revenue concentration (HHI and top-franchise share)
      const revShares = marketed
        .map((f) => (total26RevB > 0 ? projectSingleFranchiseYear(f, 2026).recognizedRevB / total26RevB : 0))
        .filter((w) => w > 0);
      const hhi = round(revShares.reduce((s, w) => s + w * w, 0), 3);
      const topFranchiseSharePct = revShares.length ? round(Math.max(...revShares) * 100, 1) : null;

      // Risk-adjusted Pipeline NPV (PTRS-weighted, 9% WACC) & LOE Replacement Ratio
      const wacc = 0.09;
      let riskAdjustedPipelineNpvB = 0;
      for (const f of pipeline) {
        for (let yr = 2026; yr <= 2046; yr += 1) {
          const r = projectSingleFranchiseYear(f, yr, { applyPtrs: true });
          const afterTax = r.ebitB > 0 ? r.ebitB * 0.85 : r.ebitB;
          riskAdjustedPipelineNpvB += afterTax / Math.pow(1 + wacc, yr - 2026 + 0.5);
        }
      }

      // Revenue replacement ratio for products facing LOE by 2033:
      // (PTRS-weighted 2035 recognized revenue from pipeline + recent launches) / (2026 revenue of <=2033 LOE products)
      const expiringBy2033Rev26B = marketed
        .filter((f) => f.loeYear <= 2033)
        .reduce((s, f) => s + projectSingleFranchiseYear(f, 2026).recognizedRevB, 0);
      const replacementRev35B = [...pipeline, ...recentLaunches5y]
        .filter((f) => f.loeYear > 2033)
        .reduce((s, f) => s + projectSingleFranchiseYear(f, 2035, { applyPtrs: true }).recognizedRevB, 0);
      const replacementRatio = expiringBy2033Rev26B > 0.1 ? round(replacementRev35B / expiringBy2033Rev26B, 2) : null;

      // Internal vs Acquired/In-licensed breakdown
      const internalCount = franchises.filter((f) => f.origin === 'internal').length;
      const externalOrHybridCount = franchises.length - internalCount;

      return {
        symbol: companyKey,
        lagYears,
        latestRdB: isNum(latest.rd) ? round(latest.rd / 1e9, 2) : null,
        latestRdIntensityPct: isPos(latest.revenue) && isNum(latest.rd) ? round((latest.rd / latest.revenue) * 100, 1) : null,
        cumulativeRdB: {
          y3: cumRd3y !== null ? round(cumRd3y / 1e9, 2) : null,
          y5: cumRd5y !== null ? round(cumRd5y / 1e9, 2) : null,
          y10: cumRd10y !== null ? round(cumRd10y / 1e9, 2) : null
        },
        internalVsAcquired5yB: {
          internalRdB: internalRd5y !== null ? round(internalRd5y / 1e9, 2) : null,
          acquiredIprdB: cumIprd5y !== null ? round(cumIprd5y / 1e9, 2) : null
        },
        incrementalRevenuePerLaggedRd: incRevPerLagRd,
        incrementalEbitPerLaggedRd: incEbitPerLagRd,
        laggedRdWindowB: laggedRdSum !== null ? round(laggedRdSum / 1e9, 2) : null,
        commercialLaunchesTracked: marketed.length,
        billionDollarFranchises,
        pctRevFromRecent5yLaunches: pctRevFrom5yLaunches,
        revenueConcentrationHhi: hhi,
        topFranchiseSharePct,
        riskAdjustedPipelineNpvB: round(riskAdjustedPipelineNpvB, 1),
        expiringBy2033Rev26B: round(expiringBy2033Rev26B, 2),
        replacementRev35B: round(replacementRev35B, 2),
        revenueReplacementRatio: replacementRatio,
        originSplit: { internalCount, externalOrHybridCount },
        clinicalTrials: comp?.clinicalTrials || null,
        rdTrend: ann.map((a) => ({
          year: a.fiscalYear,
          rdB: isNum(a.rd) ? round(a.rd / 1e9, 2) : null,
          acquiredIprdB: isNum(a.acquiredIprd) ? round(a.acquiredIprd / 1e9, 2) : 0,
          rdIntensityPct: isPos(a.revenue) && isNum(a.rd) ? round((a.rd / a.revenue) * 100, 1) : null
        }))
      };
    }

    return {
      lagYears,
      regn: analyzeCompany('REGN', opts.regnFranchises || DEFAULT_REGN_FRANCHISES),
      lly: analyzeCompany('LLY', opts.llyFranchises || DEFAULT_LLY_FRANCHISES),
      methodologicalDisclaimer:
        'Methodological Limitation: Biopharma R&D commercialization timelines span 7–14 years and follow highly skewed power-law payoffs. Lagged Incremental Revenue / R&D ratios measure historical capital efficiency, NOT direct causality between a specific year’s R&D spend and subsequent sales. Acquired IPR&D charges (e.g., Lilly BD transactions) are separated from internal R&D where SEC disclosures permit.'
    };
  }

  // -------------------------------------------------------------------------
  // Milestone 7: Interactive Scenario Engine (4 Editable Scenarios + 13 Shocks)
  // -------------------------------------------------------------------------

  const DEFAULT_SCENARIOS = {
    bear: {
      id: 'bear',
      label: 'Bear',
      revCagrPct: 4.0,
      targetNetMargin2035Pct: 26.0,
      terminalPe: 18.0,
      description: 'Dupixent decelerates pre-LOE, EYLEA erodes faster, late-stage pipeline yields limited replacements.'
    },
    base: {
      id: 'base',
      label: 'Base',
      revCagrPct: 8.0,
      targetNetMargin2035Pct: 32.0,
      terminalPe: 22.0,
      description: 'Solid Dupixent + Libtayo + EYLEA HD durability with partial pipeline replacement (Long-Acting + 1–2 mid-size hits).'
    },
    bull: {
      id: 'bull',
      label: 'Bull',
      revCagrPct: 12.0,
      targetNetMargin2035Pct: 35.0,
      terminalPe: 28.0,
      description: 'Successful long-acting immunology transition plus major oncology/obesity or Factor XI commercial breakouts.'
    },
    transformative: {
      id: 'transformative',
      label: 'Transformative',
      revCagrPct: 18.0,
      targetNetMargin2035Pct: 38.0,
      terminalPe: 35.0,
      description: 'Lilly-style multi-franchise breakout: $10B+ obesity/CV/immunology waves plus sustained premium multiple.'
    }
  };

  /**
   * Top-Down Scenario Projection anchored on provisional 2027 consensus revenue ($20.38B, editable!).
   * Exact check: $20.38B * (1.08)^8 * 0.32 * 22 = $265.56B in 2035!
   */
  function runTopDownScenario(scenario, opts = {}) {
    const rev2027B = isPos(opts.rev2027ConsensusB) ? Number(opts.rev2027ConsensusB) : 20.38;
    const rev2026B = isPos(opts.rev2026RecurringB) ? Number(opts.rev2026RecurringB) : 17.6;
    const startMarginPct = isNum(opts.startNetMarginPct) ? Number(opts.startNetMarginPct) : 28.5;
    const taxRatePct = isNum(opts.taxRatePct) ? Number(opts.taxRatePct) : 15.0;
    const fcfConvPct = isNum(opts.fcfConversionPct) ? Number(opts.fcfConversionPct) : 90.0;
    const startSharesM = isPos(opts.sharesM) ? Number(opts.sharesM) : 101.7;
    const annualBuybackPct = isNum(opts.annualShareReductionPct) ? Number(opts.annualShareReductionPct) : 1.0;

    const cagr = Number(scenario.revCagrPct) / 100;
    const m2035 = Number(scenario.targetNetMargin2035Pct);
    const pe = Number(scenario.terminalPe);

    const yearly = [];
    for (let yr = 2026; yr <= 2050; yr += 1) {
      let revB;
      if (yr === 2026) revB = rev2026B;
      else if (yr === 2027) revB = rev2027B;
      else revB = rev2027B * Math.pow(1 + cagr, yr - 2027);

      // Smooth margin ramp from 2026 -> 2035, then stable at targetNetMargin2035Pct
      const mFrac = clamp((yr - 2026) / 9, 0, 1);
      const netMarginPct = yr >= 2035 ? m2035 : startMarginPct + (m2035 - startMarginPct) * mFrac;
      const netIncomeB = revB * (netMarginPct / 100);
      const ebitB = netIncomeB / Math.max(0.5, 1 - taxRatePct / 100);
      const fcfB = netIncomeB * (fcfConvPct / 100);
      const mcapB = netIncomeB * pe;
      const shM = startSharesM * Math.pow(1 - annualBuybackPct / 100, yr - 2026);
      const sharePrice = shM > 0 ? (mcapB * 1000) / shM : 0;

      yearly.push({
        year: yr,
        revenueB: round(revB, 2),
        operatingIncomeB: round(ebitB, 2),
        netIncomeB: round(netIncomeB, 2),
        netMarginPct: round(netMarginPct, 1),
        fcfB: round(fcfB, 2),
        marketCapB: round(mcapB, 2),
        sharesM: round(shM, 2),
        sharePrice: round(sharePrice, 2)
      });
    }

    return {
      scenario,
      provisionalAnchorNote: `Anchored on provisional 2027 consensus revenue of $${rev2027B.toFixed(2)}B (editable starting assumption, NOT reported GAAP).`,
      y2035: yearly.find((y) => y.year === 2035),
      y2040: yearly.find((y) => y.year === 2040),
      y2050: yearly.find((y) => y.year === 2050),
      yearly
    };
  }

  function compareTopDownVsBottomUp(topDown, bottomUp) {
    const buMap = Object.fromEntries((bottomUp?.yearly || []).map((y) => [y.year, y]));
    const rows = (topDown?.yearly || []).map((td) => {
      const bu = buMap[td.year];
      if (!bu) return null;
      const revGapB = round(td.revenueB - bu.recurringRevenueB, 2);
      const revGapPct = td.revenueB > 0 ? round((revGapB / td.revenueB) * 100, 1) : null;
      const mcapGapB = round(td.marketCapB - bu.impliedMarketCapB, 2);
      return {
        year: td.year,
        topDownRevB: td.revenueB,
        bottomUpRevB: bu.recurringRevenueB,
        unexplainedRevenueGapB: revGapB,
        unexplainedRevenueGapPct: revGapPct,
        topDownMcapB: td.marketCapB,
        bottomUpMcapB: bu.impliedMarketCapB,
        mcapGapB
      };
    }).filter(Boolean);
    return {
      rows,
      gap2035: rows.find((r) => r.year === 2035) || null,
      gap2040: rows.find((r) => r.year === 2040) || null
    };
  }

  /**
   * Computes discounted Enterprise Value & Equity Value from a bottom-up projection (for exact marginal shock deltas!).
   */
  function valueProjectionDcf(proj, opts = {}) {
    const wacc = (Number(opts.waccPct) || 9.0) / 100;
    const g = (Number(opts.terminalGrowthPct) || 3.0) / 100;
    const netDebtB = isNum(opts.netDebtB) ? Number(opts.netDebtB) : -16.0; // REGN has ~$16B net cash
    const yrs = (proj.yearly || []).slice(0, 15); // 2026..2040 explicit + terminal
    let pv = 0;
    let lastFcf = 0;
    for (let i = 0; i < yrs.length; i += 1) {
      const fcf = yrs[i].fcfB || 0;
      pv += fcf / Math.pow(1 + wacc, i + 1);
      lastFcf = fcf;
    }
    const tv = lastFcf > 0 ? (lastFcf * (1 + g)) / (wacc - g) : 0;
    const evB = pv + tv / Math.pow(1 + wacc, yrs.length);
    const eqB = evB - netDebtB;
    const y2035 = proj.yearly.find((y) => y.year === 2035);
    const first300 = proj.yearly.find((y) => y.impliedMarketCapB >= 300)?.year || null;
    return { evB: round(evB, 2), equityB: round(eqB, 2), mcap2035B: y2035?.impliedMarketCapB || 0, first300Year: first300 };
  }

  /**
   * All 13 requested Scenario Shocks with exact marginal EV, Equity Value, and 2035 Market Cap deltas!
   */
  function evaluateScenarioShocks(baseFranchises = DEFAULT_REGN_FRANCHISES, baseOpts = {}) {
    const clone = () => baseFranchises.map((f) => ({ ...f }));
    const baseProj = projectBottomUpModel('REGN', baseFranchises, { terminalPe: 22, ...baseOpts });
    const baseVal = valueProjectionDcf(baseProj, baseOpts);

    const shockDefs = [
      {
        id: 'dupixent_decelerates',
        label: 'Dupixent growth decelerates (-30% peak to $24B)',
        category: 'Commercial Risk',
        apply: (fs, o) => {
          const f = fs.find((x) => x.id === 'dupixent');
          if (f) { f.peakGlobalSalesB = 24.0; f.growthPct = 6; }
          return o;
        }
      },
      {
        id: 'dupixent_early_comp',
        label: 'Dupixent competition arrives 2 years earlier (LOE 2029)',
        category: 'LOE / Competition',
        apply: (fs, o) => {
          const f = fs.find((x) => x.id === 'dupixent');
          if (f) { f.loeYear = 2029; f.postLoeErosionPctPerYr = 22; }
          return o;
        }
      },
      {
        id: 'long_acting_succeeds',
        label: 'Long-acting immunology migration succeeds (PTRS 95%, $24B peak)',
        category: 'Pipeline Upside',
        apply: (fs, o) => {
          const f = fs.find((x) => x.id === 'nextgen_immunology');
          if (f) { f.ptrs = 0.95; f.peakGlobalSalesB = 24.0; }
          return o;
        }
      },
      {
        id: 'eylea_deteriorates',
        label: 'EYLEA franchise deteriorates (-40% HD peak, steeper erosion)',
        category: 'Commercial Risk',
        apply: (fs, o) => {
          const hd = fs.find((x) => x.id === 'eylea_hd');
          const e2 = fs.find((x) => x.id === 'eylea_2mg');
          if (hd) { hd.peakGlobalSalesB = 3.8; hd.growthPct = 2; }
          if (e2) { e2.postLoeErosionPctPerYr = 38; }
          return o;
        }
      },
      {
        id: 'libtayo_5b_10b',
        label: 'Libtayo reaches $10B global peak sales',
        category: 'Commercial Upside',
        apply: (fs, o) => {
          const f = fs.find((x) => x.id === 'libtayo');
          if (f) { f.peakGlobalSalesB = 10.0; f.peakYear = 2033; }
          return o;
        }
      },
      {
        id: 'obesity_succeeds',
        label: 'Obesity programs succeed (PTRS 100%, $12B peak)',
        category: 'Pipeline Upside',
        apply: (fs, o) => {
          const f = fs.find((x) => x.id === 'obesity');
          if (f) { f.ptrs = 1.0; f.peakGlobalSalesB = 12.0; }
          return o;
        }
      },
      {
        id: 'obesity_fails',
        label: 'Obesity programs fail completely (PTRS 0%)',
        category: 'Pipeline Risk',
        apply: (fs, o) => {
          const f = fs.find((x) => x.id === 'obesity');
          if (f) { f.ptrs = 0.0; }
          return o;
        }
      },
      {
        id: 'factor_xi_succeeds',
        label: 'Factor XI anticoagulation succeeds (PTRS 100%, $8B peak)',
        category: 'Pipeline Upside',
        apply: (fs, o) => {
          const f = fs.find((x) => x.id === 'factor_xi');
          if (f) { f.ptrs = 1.0; f.peakGlobalSalesB = 8.0; }
          return o;
        }
      },
      {
        id: 'factor_xi_fails',
        label: 'Factor XI programs fail completely (PTRS 0%)',
        category: 'Pipeline Risk',
        apply: (fs, o) => {
          const f = fs.find((x) => x.id === 'factor_xi');
          if (f) { f.ptrs = 0.0; }
          return o;
        }
      },
      {
        id: 'new_10b_franchise',
        label: 'Major new internal franchise achieves $10B peak sales (launch 2031)',
        category: 'Pipeline Upside',
        apply: (fs, o) => {
          fs.push({
            id: 'new_10b_breakout',
            name: 'New $10B Breakout Franchise',
            company: 'REGN',
            accountingMode: 'direct_global',
            base2026GlobalSalesB: 0,
            peakGlobalSalesB: 10.0,
            peakYear: 2036,
            loeYear: 2044,
            postLoeErosionPctPerYr: 14,
            cogsPct: 12,
            royaltyPct: 0,
            sgaPct: 16,
            incrementalRdB: 0.4,
            ptrs: 1.0,
            launchYear: 2031
          });
          return o;
        }
      },
      {
        id: 'rd_intensity_25',
        label: 'R&D intensity normalizes to 25% of revenue',
        category: 'Operating Leverage',
        apply: (_fs, o) => ({ ...o, targetRdIntensityPct: 25 })
      },
      {
        id: 'pe_compress_15',
        label: 'Terminal P/E compresses to 15x (from 22x)',
        category: 'Valuation Multiple',
        apply: (_fs, o) => ({ ...o, terminalPe: 15 })
      },
      {
        id: 'pe_expand_35',
        label: 'Terminal P/E expands to 35x (Lilly-like re-rating)',
        category: 'Valuation Multiple',
        apply: (_fs, o) => ({ ...o, terminalPe: 35 })
      },
      {
        id: 'drug_pricing_pressure',
        label: 'Drug pricing pressure (-15% realized net prices)',
        category: 'Policy / Pricing',
        apply: (_fs, o) => ({ ...o, priceMultiplier: 0.85 })
      },
      {
        id: 'launch_delay_2y',
        label: 'Pipeline commercial launches delayed by 2 years',
        category: 'Execution Risk',
        apply: (fs, o) => {
          for (const f of fs) {
            if (f.launchYear > 2026) {
              f.launchYear += 2;
              f.peakYear += 2;
            }
          }
          return o;
        }
      }
    ];

    const results = shockDefs.map((sh) => {
      const fs = clone();
      const o = sh.apply(fs, { terminalPe: 22, ...baseOpts });
      const proj = projectBottomUpModel('REGN', fs, o);
      const val = valueProjectionDcf(proj, o);
      return {
        id: sh.id,
        label: sh.label,
        category: sh.category,
        deltaEvB: round(val.evB - baseVal.evB, 2),
        deltaEquityB: round(val.equityB - baseVal.equityB, 2),
        deltaMcap2035B: round(val.mcap2035B - baseVal.mcap2035B, 2),
        mcap2035B: val.mcap2035B,
        first300Year: val.first300Year
      };
    });

    return { base: baseVal, shocks: results };
  }

  // -------------------------------------------------------------------------
  // Milestone 9: Thesis Monitoring Dashboard (REGN -> $300B + All Milestones)
  // Balanced, evidence-based: equally capable of disproving the thesis!
  // -------------------------------------------------------------------------

  function createFrozenBaseline(data, opts = {}) {
    const regn = data?.companies?.REGN?.latestSnapshot || {};
    return {
      version: 1,
      frozenAt: data?.generatedAt || new Date().toISOString(),
      asOfMarketDate: regn.marketDate || '2026-12-28',
      milestoneId: opts.milestoneId || '300b',
      targetMarketCap: Number(opts.targetMarketCap) || 300e9,
      targetYear: Number(opts.targetYear) || 2035,
      assumptions: {
        terminalPe: Number(opts.pe) || 25,
        terminalNetMarginPct: Number(opts.netMarginPct) || 32,
        provisional2027RevB: 20.38
      },
      baselineActuals: {
        marketCap: regn.marketCap,
        ttmRevenue: regn.revenue,
        ttmNetIncome: regn.netIncome,
        operatingMarginPct: regn.operatingMarginPct,
        rdIntensityPct: regn.rdIntensityPct,
        pe: regn.pe
      }
    };
  }

  function evaluateThesisMonitor(data, opts = {}) {
    const regn = data?.companies?.REGN;
    const snap = regn?.latestSnapshot;
    if (!regn || !snap) return { valid: false, reason: 'REGN data unavailable.' };

    const milestones = buildMilestoneDefinitions(data);
    const activeMilestone =
      milestones.find((m) => m.id === (opts.milestoneId || '300b')) || milestones[2];
    const targetMcap = activeMilestone.targetMarketCap || 300e9;
    const targetYear = Number(opts.targetYear) || activeMilestone.defaultYear || 2035;
    const pe = Number(opts.pe) || 25;
    const netMarginPct = Number(opts.netMarginPct) || 32;

    const revTarget = computeReverseTarget(targetMcap, {
      pe,
      netMarginPct,
      targetYear,
      baseYear: 2026,
      currentMarketCap: snap.marketCap,
      currentRevenue: snap.revenue,
      currentNetIncome: snap.netIncome,
      currentShares: snap.sharesOutstanding
    });
    const target300 = computeReverseTarget(300e9, {
      pe,
      netMarginPct,
      targetYear: 2035,
      baseYear: 2026,
      currentMarketCap: snap.marketCap,
      currentRevenue: snap.revenue,
      currentNetIncome: snap.netIncome,
      currentShares: snap.sharesOutstanding
    });
    const target500 = computeReverseTarget(500e9, {
      pe,
      netMarginPct,
      targetYear: 2040,
      baseYear: 2026,
      currentMarketCap: snap.marketCap,
      currentRevenue: snap.revenue,
      currentNetIncome: snap.netIncome,
      currentShares: snap.sharesOutstanding
    });

    const qs = (regn.quarterly || []).slice().sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
    const latestQ = qs[qs.length - 1] || null;
    const prevQ = qs[qs.length - 2] || null;
    const yoyQ = qs.find((q) => latestQ && q.fiscalYear === latestQ.fiscalYear - 1 && q.quarter === latestQ.quarter) || null;

    const qRevYoYPct = latestQ && yoyQ && isPos(yoyQ.revenue) ? round(((latestQ.revenue / yoyQ.revenue) - 1) * 100, 1) : null;
    const qNiYoYPct = latestQ && yoyQ && isPos(yoyQ.gaapNetIncome) ? round(((latestQ.gaapNetIncome / yoyQ.gaapNetIncome) - 1) * 100, 1) : null;
    const qOpMarginDeltaPp =
      latestQ && prevQ && isPos(latestQ.revenue) && isPos(prevQ.revenue)
        ? round((latestQ.operatingIncome / latestQ.revenue - prevQ.operatingIncome / prevQ.revenue) * 100, 1)
        : null;

    const rdProd = computeRdProductivity(data, { lagYears: 5 });
    const bu = projectBottomUpModel('REGN', opts.regnFranchises || DEFAULT_REGN_FRANCHISES, { terminalPe: pe });
    const tdBase = runTopDownScenario(DEFAULT_SCENARIOS.base, { rev2026RecurringB: snap.revenue / 1e9 });

    // Valuation dependence: how much of Target Market Cap gain relies on P/E multiple expansion vs earnings growth
    const curPe = snap.pe || 22.1;
    const valDecompTarget = computeValuationDecomposition(
      { marketCap: snap.marketCap, revenue: snap.revenue, netIncome: snap.netIncome },
      { marketCap: targetMcap, revenue: revTarget.requiredRevenue, netIncome: revTarget.requiredNetIncome }
    );
    const valuationDependencePct = valDecompTarget.valid ? valDecompTarget.allocatedLogSharesPct.multiplePct : null;

    // 9 Independent Evidence-Based Indicators (explicitly able to score off-track or watch!)
    const classify = (status, scoreNote) => ({ status, detail: scoreNote });

    const reqRevCagr = revTarget.requiredRevCagrPct ?? 9;
    const ttmRevGrowth = snap.revGrowthYoYPct;
    const revInd =
      ttmRevGrowth === null
        ? classify('insufficient-data', 'TTM YoY revenue growth unavailable.')
        : ttmRevGrowth >= reqRevCagr
          ? classify('on-track', `TTM rev growth +${ttmRevGrowth}% exceeds required ${reqRevCagr}% CAGR (note: Q3 +${qRevYoYPct}% includes Sanofi dev-balance step-up).`)
          : ttmRevGrowth >= reqRevCagr * 0.65
            ? classify('watch', `TTM rev growth +${ttmRevGrowth}% trails required ${reqRevCagr}% CAGR; watch recurring post-step-up pace.`)
            : classify('off-track', `TTM rev growth +${ttmRevGrowth}% materially below required ${reqRevCagr}% CAGR.`);

    const opMargin = snap.operatingMarginPct;
    const opInd =
      opMargin === null
        ? classify('insufficient-data', 'Operating margin unavailable.')
        : opMargin >= 32
          ? classify('on-track', `TTM operating margin ${opMargin}% meets scale profitability path.`)
          : opMargin >= 26
            ? classify('watch', `TTM operating margin ${opMargin}% (Q3 expanded ${qOpMarginDeltaPp != null ? (qOpMarginDeltaPp > 0 ? '+' : '') + qOpMarginDeltaPp + 'pp QoQ' : 'QoQ'}) — high 39% R&D intensity compresses near-term margin.`)
            : classify('off-track', `TTM operating margin ${opMargin}% below 26% floor.`);

    const earnInd =
      qNiYoYPct === null
        ? classify('insufficient-data', 'YoY GAAP earnings growth unavailable.')
        : qNiYoYPct >= (revTarget.requiredEarningsCagrPct || 10)
          ? classify('on-track', `Latest quarter GAAP NI +${qNiYoYPct}% YoY vs required ${revTarget.requiredEarningsCagrPct}% CAGR.`)
          : qNiYoYPct > 0
            ? classify('watch', `Latest quarter GAAP NI +${qNiYoYPct}% YoY trails required ${revTarget.requiredEarningsCagrPct}% CAGR.`)
            : classify('off-track', `GAAP NI contracting (${qNiYoYPct}% YoY) — incompatible with compounding target.`);

    const fcfConv = isPos(snap.netIncome) && isNum(snap.freeCashFlow) ? round((snap.freeCashFlow / snap.netIncome) * 100, 1) : null;
    const fcfInd =
      fcfConv === null
        ? classify('insufficient-data', 'FCF conversion unavailable.')
        : fcfConv >= 85
          ? classify('on-track', `TTM FCF $${round(snap.freeCashFlow / 1e9, 2)}B (${fcfConv}% of GAAP NI).`)
          : fcfConv >= 65
            ? classify('watch', `TTM FCF $${round(snap.freeCashFlow / 1e9, 2)}B (${fcfConv}% conversion; elevated CapEx).`)
            : classify('off-track', `FCF conversion ${fcfConv}% materially below 65% threshold.`);

    const topConc = snap.topProductSharePct;
    const divInd =
      topConc === null
        ? classify('insufficient-data', 'Concentration metric unavailable.')
        : topConc <= 35
          ? classify('on-track', `Top franchise ${topConc}% of corporate revenue (well diversified).`)
          : topConc <= 55
            ? classify('watch', `Sanofi collaboration (Dupixent) = ${topConc}% of Q3 revenue; high single-pathway concentration risk.`)
            : classify('off-track', `Extreme single-franchise concentration (${topConc}% of revenue).`);

    const incRevRd = rdProd.regn.incrementalRevenuePerLaggedRd;
    const rdInd =
      incRevRd === null
        ? classify('insufficient-data', 'Lagged R&D productivity unavailable.')
        : incRevRd >= 0.45
          ? classify('on-track', `5Y incremental rev / lagged R&D = ${incRevRd}x; ${rdProd.regn.clinicalTrials?.totalActiveStudies || 0} active trials.`)
          : incRevRd >= 0.20
            ? classify('watch', `5Y incremental rev / lagged R&D = ${incRevRd}x (EYLEA erosion offset Dupixent gains; $5.85B annual R&D must deliver new hits).`)
            : classify('off-track', `5Y incremental rev / lagged R&D = ${incRevRd}x indicates weak commercial conversion of $20B+ R&D.`);

    const repRatio = rdProd.regn.revenueReplacementRatio;
    const pipeInd =
      repRatio === null
        ? classify('insufficient-data', 'LOE replacement ratio unavailable.')
        : repRatio >= 1.25
          ? classify('on-track', `Risk-adjusted 2035 replacement ratio ${repRatio}x vs <=2033 LOE exposure ($${rdProd.regn.expiringBy2033Rev26B}B).`)
          : repRatio >= 0.85
            ? classify('watch', `Risk-adjusted replacement ratio ${repRatio}x barely covers <=2033 LOE cliff — requires 1–2 major pipeline wins.`)
            : classify('off-track', `Risk-adjusted replacement ratio ${repRatio}x fails to offset Dupixent/EYLEA LOE cliff.`);

    const durabilityInd = classify(
      'watch',
      'EYLEA 2mg U.S. (-41% YoY Q3) partially offset by EYLEA HD (+62% YoY to $699M); Dupixent faces ~2031 US LOE, making Long-Acting migration critical.'
    );

    const valInd =
      valuationDependencePct === null
        ? classify('insufficient-data', 'Valuation dependence unavailable.')
        : valuationDependencePct <= 15
          ? classify('on-track', `Only ${valuationDependencePct}% of target gain relies on multiple expansion (${curPe}x → ${pe}x); earnings-driven path.`)
          : valuationDependencePct <= 35
            ? classify('watch', `${valuationDependencePct}% of target gain relies on P/E re-rating (${curPe}x → ${pe}x).`)
            : classify('off-track', `${valuationDependencePct}% of target gain depends on multiple expansion (${curPe}x → ${pe}x) — fragile thesis.`);

    const indicators = [
      { id: 'revenue', name: 'Revenue trajectory', ...revInd },
      { id: 'profitability', name: 'Operating profitability', ...opInd },
      { id: 'earnings', name: 'Earnings trajectory', ...earnInd },
      { id: 'fcf', name: 'Free cash flow', ...fcfInd },
      { id: 'diversification', name: 'Commercial diversification', ...divInd },
      { id: 'rd_productivity', name: 'R&D productivity', ...rdInd },
      { id: 'pipeline_replacement', name: 'Pipeline replacement', ...pipeInd },
      { id: 'franchise_durability', name: 'Franchise durability', ...durabilityInd },
      { id: 'valuation_dependence', name: 'Valuation dependence', ...valInd }
    ];

    const counts = {
      onTrack: indicators.filter((i) => i.status === 'on-track').length,
      watch: indicators.filter((i) => i.status === 'watch').length,
      offTrack: indicators.filter((i) => i.status === 'off-track').length
    };

    const bu2035Mcap = bu.summary.mcap2035B || 0;
    const bu2040Mcap = bu.summary.mcap2040B || 0;

    // Minimum required revenue trajectory vs actual reported annual history (2021..targetYear)
    const actualRevSeries = (regn.annual || [])
      .filter((a) => a.fiscalYear >= 2021)
      .map((a) => ({ year: a.fiscalYear, actualRevB: round(a.revenue / 1e9, 2), actualMcapB: a.yearEndMarketCap ? round(a.yearEndMarketCap / 1e9, 2) : null }));
    actualRevSeries.push({ year: 2026, actualRevB: round(snap.revenue / 1e9, 2), actualMcapB: round(snap.marketCap / 1e9, 2), isTtm: true });

    const requiredTrajectory = [];
    for (let yr = 2026; yr <= targetYear; yr += 1) {
      const f = (yr - 2026) / Math.max(1, targetYear - 2026);
      requiredTrajectory.push({
        year: yr,
        requiredRevB: round((snap.revenue / 1e9) * Math.pow(revTarget.requiredRevenue / snap.revenue, f), 2),
        requiredMcapB: round((snap.marketCap / 1e9) * Math.pow(targetMcap / snap.marketCap, f), 2)
      });
    }

    // 8 15-Second Executive Answers
    const quickAnswers = [
      {
        q: '1. What is REGN worth today?',
        a: `$${round(snap.marketCap / 1e9, 2)}B ($${snap.close}/sh · ${snap.pe}x GAAP TTM P/E · as of ${snap.marketDate})`
      },
      {
        q: '2. On track for $300B by 2035?',
        a: `${bu2035Mcap >= 300 ? 'ON-TRACK' : bu2035Mcap >= 240 ? 'WATCH (CLOSE)' : 'OFF-TRACK'} — Needs $${round(target300.requiredRevenue / 1e9, 1)}B rev (${target300.requiredRevCagrPct}% CAGR) at ${netMarginPct}% margin / ${pe}x P/E; Base top-down = $${tdBase.y2035.marketCapB}B, Bottom-up = $${bu2035Mcap}B.`
      },
      {
        q: '3. On track for $500B by 2040?',
        a: `${bu2040Mcap >= 500 ? 'ON-TRACK' : bu2040Mcap >= 375 ? 'WATCH' : 'OFF-TRACK'} — Needs $${round(target500.requiredRevenue / 1e9, 1)}B rev (${target500.requiredRevCagrPct}% CAGR); requires at least 2 major post-Dupixent $8B–$10B+ franchises (Bottom-up 2040 = $${bu2040Mcap}B).`
      },
      {
        q: '4. What changed since last quarter?',
        a: latestQ
          ? `${latestQ.period} revenue jumped +${qRevYoYPct}% YoY to $${round(latestQ.revenue / 1e9, 2)}B (Sanofi dev balance fully repaid end of Q2 2026; Dupixent global +35%, EYLEA HD +62%, Libtayo +51%); Oct 2026 $1B Sanofi upfront booked Q4 2026 (non-recurring).`
          : 'Latest quarterly filing pending.'
      },
      {
        q: '5. Which assumptions are strengthening?',
        a: 'Sanofi collaboration profit-share step-up (post dev-balance repayment), EYLEA HD (+62% YoY) & Libtayo (+51% YoY) acceleration, and expanded 50:50 Next-Gen Long-Acting Immunology alliance.'
      },
      {
        q: '6. Which assumptions are weakening?',
        a: 'EYLEA 2mg U.S. erosion (-41% YoY), heavy single-pathway Dupixent concentration (~50% of Q3 corporate revenue), and 39% R&D intensity requiring major late-stage clinical hits before 2031 LOE.'
      },
      {
        q: '7. How much depends on valuation expansion?',
        a: `${valuationDependencePct ?? '—'}% of log-return to ${activeMilestone.label} depends on P/E expanding from ${curPe}x to ${pe}x; ${valuationDependencePct != null ? round(100 - valuationDependencePct, 1) : '—'}% must come from earnings growth.`
      },
      {
        q: '8. Largest remaining financial gap?',
        a: `+$${round((revTarget.requiredRevenue - snap.revenue) / 1e9, 1)}B incremental annual recurring revenue ($${round(snap.revenue / 1e9, 1)}B → $${round(revTarget.requiredRevenue / 1e9, 1)}B) and +$${round((revTarget.requiredNetIncome - snap.netIncome) / 1e9, 1)}B net income needed for ${activeMilestone.label}.`
      }
    ];

    // Automated Deterministic Quarterly Thesis Review
    const frozen = opts.frozenBaseline || createFrozenBaseline(data, { milestoneId: activeMilestone.id, targetMarketCap: targetMcap, targetYear, pe, netMarginPct });
    const quarterlyReview = {
      generatedAt: new Date().toISOString(),
      quarter: latestQ?.period || '2026Q3',
      milestone: `${activeMilestone.label} by ${targetYear}`,
      newEvidence: [
        `Q3 2026 GAAP revenue rose +${qRevYoYPct}% YoY to $5.12B ($18.45 GAAP EPS / $20.07 Non-GAAP EPS) following full repayment of the Sanofi development balance at the end of Q2 2026.`,
        `Dupixent global sales (Sanofi-recorded) reached $6.54B (+35% YoY); EYLEA HD U.S. rose +62% to $699M; Libtayo global rose +51% to $550M; Lynozyfic launched ($19M Q3); Pasatru approved for FOP.`,
        `Oct 1, 2026 Sanofi alliance added 4 long-acting immunology antibodies on a 50:50 global split with $1.0B non-recurring upfront (Q4 2026) and up to $7.0B milestones.`
      ],
      previousExpectations: `Frozen baseline (${frozen.asOfMarketDate}): Achieve ${activeMilestone.label} by ${targetYear} requiring $${round(revTarget.requiredRevenue / 1e9, 1)}B revenue (${revTarget.requiredRevCagrPct}% CAGR) at ${netMarginPct}% net margin and ${pe}x P/E.`,
      actualResults: `TTM Revenue $${round(snap.revenue / 1e9, 2)}B, TTM GAAP NI $${round(snap.netIncome / 1e9, 2)}B (${snap.netMarginPct}% margin), TTM FCF $${round(snap.freeCashFlow / 1e9, 2)}B, Market Cap $${round(snap.marketCap / 1e9, 2)}B (${snap.pe}x P/E).`,
      favorableSurprises: [
        'Sanofi collaboration profit share jumped to $2.57B in Q3 2026 (+77% YoY) after development-balance elimination.',
        'Libtayo accelerated to +51% YoY ($2.2B annualized run-rate) and EYLEA HD accelerated to +62% YoY.',
        'Sanofi validated next-gen long-acting immunology pipeline with $1.0B upfront commitment.'
      ],
      unfavorableSurprises: [
        'EYLEA 2mg U.S. dropped -41% YoY to $400M amid biosimilar and compounded-bevacizumab pressure; Bayer ex-US collab fell -23% YoY.',
        'R&D intensity remains elevated at 39% TTM, constraining near-term GAAP operating margin to 28.8%.',
        'No verified Phase 3 commercial blockbuster yet outside Dupixent/EYLEA/Libtayo to de-risk 2031 Dupixent LOE.'
      ],
      revisedMilestoneEstimates: {
        bear2035McapB: runTopDownScenario(DEFAULT_SCENARIOS.bear).y2035.marketCapB,
        base2035McapB: tdBase.y2035.marketCapB,
        bottomUp2035McapB: bu2035Mcap,
        bull2035McapB: runTopDownScenario(DEFAULT_SCENARIOS.bull).y2035.marketCapB
      },
      strongestCounterargument:
        'Regeneron’s 2026 revenue surge is heavily amplified by a one-time accounting step-up (Sanofi development balance repayment) and a non-recurring Q4 $1B upfront. With ~50% of corporate revenue concentrated in Dupixent approaching ~2031 U.S. LOE and EYLEA 2mg in secular decline, failure of both long-acting immunology migration and at least one major non-immunology franchise (obesity, Factor XI, or oncology) would stall revenue well below the $37.5B required for $300B—turning REGN into a value trap rather than the next Eli Lilly.',
      invalidationConditions: [
        'Two consecutive quarters of declining recurring revenue YoY after lapping the Q3 2026 Sanofi step-up.',
        'Failure of REGN20423 / long-acting IL-4/IL-13 antibodies to demonstrate non-inferior efficacy with extended dosing prior to 2029.',
        'Simultaneous clinical failure or discontinuation of both obesity (olatorepatide) and Factor XI programs without an equivalent $5B+ late-stage replacement.',
        'Sustained GAAP operating margin compression below 24% alongside declining incremental revenue per lagged R&D dollar (<0.15x).'
      ],
      sources: (data.dataSources || []).slice(0, 6)
    };

    const markdownReport = [
      `# REGN → ${activeMilestone.label} Quarterly Thesis Review (${quarterlyReview.quarter})`,
      `_Generated ${quarterlyReview.generatedAt.slice(0, 10)} · Strictly public SEC & ClinicalTrials.gov evidence · Not investment advice._`,
      '',
      `## Executive Snapshot (${snap.marketDate})`,
      ...quickAnswers.map((qa) => `- **${qa.q}** ${qa.a}`),
      '',
      '## Scorecard Summary',
      ...indicators.map((ind) => `- **${ind.name}** [${ind.status.toUpperCase()}]: ${ind.detail}`),
      '',
      '## New Evidence',
      ...quarterlyReview.newEvidence.map((x) => `- ${x}`),
      '',
      '## Favorable Surprises',
      ...quarterlyReview.favorableSurprises.map((x) => `- ${x}`),
      '',
      '## Unfavorable Surprises',
      ...quarterlyReview.unfavorableSurprises.map((x) => `- ${x}`),
      '',
      '## Strongest Counterargument (Bear Case)',
      quarterlyReview.strongestCounterargument,
      '',
      '## Explicit Thesis Invalidation Conditions',
      ...quarterlyReview.invalidationConditions.map((x) => `- ${x}`)
    ].join('\n');

    return {
      valid: true,
      activeMilestone,
      targetYear,
      assumptions: { pe, netMarginPct },
      reverseTarget: revTarget,
      counts,
      indicators,
      quickAnswers,
      actualRevSeries,
      requiredTrajectory,
      frozenBaseline: frozen,
      quarterlyReview,
      markdownReport
    };
  }

  return {
    version: 1,
    HEATMAP_PE_AXIS,
    HEATMAP_MARGIN_AXIS,
    TARGET_YEARS,
    DEFAULT_REGN_FRANCHISES,
    DEFAULT_LLY_FRANCHISES,
    DEFAULT_SCENARIOS,
    getPointInTimeFinancials,
    computeCompanyRatios,
    computeFinancialComparison,
    computeValuationDecomposition,
    computeRepurchaseEpsBridge,
    computeLillyTimeMachine,
    buildMilestoneDefinitions,
    computeReverseTarget,
    computeSensitivityHeatmap,
    computeReverseDcf,
    projectSingleFranchiseYear,
    projectBottomUpModel,
    computeRdProductivity,
    runTopDownScenario,
    compareTopDownVsBottomUp,
    valueProjectionDcf,
    evaluateScenarioShocks,
    createFrozenBaseline,
    evaluateThesisMonitor
  };
});
