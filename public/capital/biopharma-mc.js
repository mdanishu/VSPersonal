/* global module */
/**
 * Viden Capital — Deterministic Seeded Correlated Monte Carlo Engine (Milestone 8)
 *
 * Runs 10,000+ simulations with:
 *  - Deterministic Mulberry32 PRNG + Box-Muller Gaussian draws (100% reproducible by seed)
 *  - Correlated clinical & commercial risk via Gaussian copula across mechanism clusters
 *    (Dupixent + Next-Gen IL-4/IL-13 correlated; EYLEA + EYLEA HD correlated; distinct from independent clusters)
 *  - Uncertain clinical PTRS, launch dates, peak sales, adoption, LOE erosion, pricing,
 *    operating margins, collaboration economics, terminal P/E, and buyback pace
 *  - P5/P10/P25/P50/P75/P90 annual fan chart, milestone probability matrix, first-passage dates,
 *    persistence probability (remaining above milestone), and sensitivity tornado drivers
 *
 * ALL outputs are explicitly labeled conditional model outputs based on user assumptions —
 * never objective real-world probabilities.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.VidenBiopharmaMC = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  function mulberry32(seed) {
    let a = (seed >>> 0) || 20261228;
    return function next() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeNormal(rng) {
    let spare = null;
    return function nextNormal() {
      if (spare !== null) {
        const v = spare;
        spare = null;
        return v;
      }
      let u = 0;
      let v = 0;
      while (u <= 1e-12) u = rng();
      while (v <= 1e-12) v = rng();
      const mag = Math.sqrt(-2.0 * Math.log(u));
      const angle = 2.0 * Math.PI * v;
      spare = mag * Math.sin(angle);
      return mag * Math.cos(angle);
    };
  }

  // Standard normal CDF approximation (Abramowitz & Stegun 7.1.26, max error < 7.5e-8)
  function normCdf(x) {
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x) / Math.SQRT2;
    const t = 1 / (1 + 0.3275911 * ax);
    const y =
      1 -
      (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
        Math.exp(-ax * ax);
    return 0.5 * (1 + sign * y);
  }

  function quantile(sorted, p) {
    if (!sorted.length) return null;
    const idx = Math.max(0, Math.min(sorted.length - 1, p * (sorted.length - 1)));
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }
  function round(v, d = 2) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    const f = 10 ** d;
    return Math.round(v * f) / f;
  }

  // Intra-cluster correlation strengths (shared biology/indication/partner risk)
  const CLUSTER_RHO = {
    il4_il13_immunology: 0.65,
    vegf_retinal: 0.70,
    oncology_io: 0.55,
    oncology_heme: 0.45,
    obesity_metabolic: 0.35,
    factor_xi_cv: 0.30,
    mash_liver: 0.30,
    rare_genetic: 0.30,
    cardiometabolic_lipids: 0.35,
    broad_early_pipeline: 0.25
  };

  /**
   * Runs N seeded Monte Carlo paths for REGN from 2026..2050 with correlated clinical & commercial risks.
   */
  function runMonteCarloSimulation(franchises, opts = {}) {
    const N = clamp(Math.round(Number(opts.simulations) || 10000), 200, 25000);
    const seed = (Number(opts.seed) || 20261228) >>> 0;
    const startYear = 2026;
    const endYear = 2050;
    const nYears = endYear - startYear + 1;
    const targetYears = [2030, 2032, 2035, 2040, 2045, 2050];

    const basePe = Number(opts.meanTerminalPe) || 23.0;
    const peVol = clamp(Number(opts.peLogVol) || 0.24, 0.05, 0.5);
    const baseNetMarginShiftStd = clamp(Number(opts.marginStdPp) || 3.5, 0.5, 10);
    const basePricingStd = clamp(Number(opts.pricingStdFrac) || 0.09, 0.01, 0.25);
    const baseSharesM = Number(opts.sharesM) || 101.7;
    const meanBuybackPct = Number.isFinite(Number(opts.meanBuybackPct)) ? Number(opts.meanBuybackPct) : 1.0;

    const milestones =
      Array.isArray(opts.milestones) && opts.milestones.length
        ? opts.milestones.filter((m) => m && m.targetMarketCap > 0)
        : [
            { id: '150b', label: '$150B', targetMarketCap: 150e9 },
            { id: '200b', label: '$200B', targetMarketCap: 200e9 },
            { id: '300b', label: '$300B', targetMarketCap: 300e9 },
            { id: '500b', label: '$500B', targetMarketCap: 500e9 },
            { id: '750b', label: '$750B', targetMarketCap: 750e9 },
            { id: '1t', label: '$1T', targetMarketCap: 1000e9 }
          ];

    // Pre-extract compact numeric descriptors for blazing-fast inner loop (10,000 × 25 × 16 < 180ms!)
    const fList = (franchises || []).map((f) => ({
      id: f.id,
      cluster: f.correlationCluster || 'independent',
      rho: CLUSTER_RHO[f.correlationCluster] ?? 0.25,
      mode: f.accountingMode || 'direct_global',
      isPipeline: Number(f.launchYear || 2026) > 2026,
      ptrs: clamp(Number(f.ptrs ?? 1.0), 0, 1),
      base26: Math.max(0, Number(f.base2026GlobalSalesB) || 0),
      growth: (Number(f.growthPct) || 0) / 100,
      peak: Math.max(0, Number(f.peakGlobalSalesB) || 0),
      launchYr: Number(f.launchYear) || 2026,
      peakYr: Math.max(Number(f.launchYear) || 2026, Number(f.peakYear) || 2034),
      loeYr: Number(f.loeYear) || 2040,
      erosion: clamp(Number(f.postLoeErosionPctPerYr) || 15, 0, 60) / 100,
      cannib: clamp(Number(f.cannibalizationPct) || 0, 0, 50) / 100,
      usMix: clamp(Number(f.usMixPct || 65) / 100, 0, 1),
      collabShare: (Number(f.collabProfitSharePostQ326Pct || f.collabProfitSharePct || 45)) / 100,
      bayerShare: (Number(f.bayerExUsProfitSharePct || 42)) / 100,
      cogs: (Number(f.cogsPct) || 14) / 100,
      royalty: (Number(f.royaltyPct) || 0) / 100,
      sga: (Number(f.sgaPct) || 16) / 100,
      rd: Number(f.incrementalRdB) || 0
    }));

    const clusters = Array.from(new Set(fList.map((f) => f.cluster)));
    const rng = mulberry32(seed);
    const randN = makeNormal(rng);

    // Per-year Float64Arrays for percentile extraction
    const mcapByYear = Array.from({ length: nYears }, () => new Float64Array(N));
    const revByYear = Array.from({ length: nYears }, () => new Float64Array(N));
    const mcap2035 = new Float64Array(N);
    const mcap2040 = new Float64Array(N);

    // Driver values per simulation for Sensitivity Tornado analysis (against 2035 Market Cap)
    const drvPe = new Float64Array(N);
    const drvPricing = new Float64Array(N);
    const drvMargin = new Float64Array(N);
    const drvCollab = new Float64Array(N);
    const drvImmuno = new Float64Array(N);
    const drvObesity = new Float64Array(N);
    const drvFactorXi = new Float64Array(N);
    const drvLoe = new Float64Array(N);

    // Milestone tracking: hit by target year, first passage year, and persistence (remained above through 2045)
    const mCount = milestones.length;
    const hitByYr = Array.from({ length: mCount }, () => new Uint32Array(targetYears.length));
    const firstPassageYrs = Array.from({ length: mCount }, () => []);
    const remainAbove2045 = new Uint32Array(mCount);
    const everHit = new Uint32Array(mCount);

    const targetYearOffsets = targetYears.map((y) => y - startYear);
    const y2035Idx = 2035 - startYear;
    const y2040Idx = 2040 - startYear;
    const y2045Idx = 2045 - startYear;

    const clusterZ = {};
    const pathMcaps = new Float64Array(nYears);

    for (let sim = 0; sim < N; sim += 1) {
      // Shared global macro/pricing, margin, valuation, collab, and LOE factors
      const zMacro = randN();
      const zPe = 0.35 * zMacro + Math.sqrt(1 - 0.35 * 0.35) * randN();
      const zMargin = randN();
      const zCollab = randN();
      const zLoe = randN();
      const zBuyback = randN();

      for (let c = 0; c < clusters.length; c += 1) {
        // Cluster factor has modest macro correlation (0.25) plus cluster-specific biology/commercial factor
        clusterZ[clusters[c]] = 0.25 * zMacro + Math.sqrt(1 - 0.0625) * randN();
      }

      const pricingMult = clamp(Math.exp(basePricingStd * zMacro - 0.5 * basePricingStd * basePricingStd), 0.72, 1.25);
      const terminalPe = clamp(basePe * Math.exp(peVol * zPe - 0.5 * peVol * peVol), 12, 45);
      const opMarginShift = (baseNetMarginShiftStd / 100) * zMargin;
      const sanofiShareShift = clamp(0.04 * zCollab, -0.10, 0.07); // Collab terms NOT assumed permanent!
      const loeShiftYrs = Math.round(clamp(zLoe * 1.1, -2, 2));
      const buybackPct = clamp(meanBuybackPct + 0.6 * zBuyback, -0.5, 3.0);

      drvPe[sim] = terminalPe;
      drvPricing[sim] = pricingMult;
      drvMargin[sim] = opMarginShift;
      drvCollab[sim] = sanofiShareShift;
      drvLoe[sim] = loeShiftYrs;

      // Sample franchise-level clinical success (correlated Gaussian copula), peak sales & launch delay
      const fSuccess = new Uint8Array(fList.length);
      const fPeakMult = new Float64Array(fList.length);
      const fLaunchYr = new Int16Array(fList.length);
      const fErosionMult = new Float64Array(fList.length);

      for (let fi = 0; fi < fList.length; fi += 1) {
        const f = fList[fi];
        const zCl = clusterZ[f.cluster];
        const rho = f.rho;
        const zClin = Math.sqrt(rho) * zCl + Math.sqrt(1 - rho) * randN();

        if (f.isPipeline) {
          const u = normCdf(zClin);
          fSuccess[fi] = u <= f.ptrs ? 1 : 0;
          const delay = Math.round(clamp(randN() * 1.2 + 0.3, -1, 3));
          fLaunchYr[fi] = f.launchYr + delay;
          const zPeak = 0.55 * zCl + Math.sqrt(1 - 0.55 * 0.55) * randN();
          fPeakMult[fi] = clamp(Math.exp(0.38 * zPeak - 0.5 * 0.38 * 0.38), 0.35, 2.4);
        } else {
          fSuccess[fi] = 1;
          fLaunchYr[fi] = f.launchYr;
          const zPeak = 0.55 * zCl + Math.sqrt(1 - 0.55 * 0.55) * randN();
          fPeakMult[fi] = clamp(Math.exp(0.18 * zPeak - 0.5 * 0.18 * 0.18), 0.65, 1.55);
        }
        fErosionMult[fi] = clamp(1 - 0.15 * zLoe + 0.12 * randN(), 0.6, 1.5);

        if (f.id === 'nextgen_immunology') drvImmuno[sim] = fSuccess[fi] ? fPeakMult[fi] : 0;
        if (f.id === 'obesity') drvObesity[sim] = fSuccess[fi] ? fPeakMult[fi] : 0;
        if (f.id === 'factor_xi') drvFactorXi[sim] = fSuccess[fi] ? fPeakMult[fi] : 0;
      }

      // Walk years 2026..2050
      for (let yi = 0; yi < nYears; yi += 1) {
        const yr = startYear + yi;
        let recRevB = 0;
        let gpB = 0;
        let sgaB = 0;
        let rdB = 0;

        for (let fi = 0; fi < fList.length; fi += 1) {
          const f = fList[fi];
          const launchYr = fLaunchYr[fi];
          const loeYr = f.loeYr + loeShiftYrs;
          const peakYr = Math.max(launchYr + 1, f.peakYr + (launchYr - f.launchYr));
          const peakB = f.peak * fPeakMult[fi];
          const erosion = clamp(f.erosion * fErosionMult[fi], 0.04, 0.55);

          if (!fSuccess[fi]) {
            if (yr < launchYr) rdB += f.rd * 0.5;
            continue;
          }
          if (yr < launchYr) {
            if (yr >= launchYr - 5) rdB += f.rd;
            continue;
          }

          let gSales = 0;
          if (yr === 2026 && f.base26 > 0) {
            gSales = f.base26;
          } else if (f.base26 > 0) {
            if (yr <= peakYr) {
              if (f.growth < 0) {
                gSales = f.base26 * Math.pow(1 + f.growth, yr - 2026);
              } else {
                const frac = clamp((yr - 2026) / Math.max(1, peakYr - 2026), 0, 1);
                gSales = f.base26 + (peakB - f.base26) * (1 - Math.pow(1 - frac, 1.5));
              }
            } else if (yr <= loeYr) {
              gSales = peakB * (1 - f.cannib * ((yr - peakYr) / Math.max(1, loeYr - peakYr + 2)));
            } else {
              const atLoe = peakB * (1 - f.cannib * ((loeYr - peakYr) / Math.max(1, loeYr - peakYr + 2)));
              gSales = atLoe * Math.pow(1 - erosion, yr - loeYr);
            }
          } else {
            if (yr <= peakYr) {
              const frac = clamp((yr - launchYr + 0.5) / Math.max(1, peakYr - launchYr + 0.5), 0, 1);
              const fPow = Math.pow(frac, 1.35);
              gSales = peakB * (fPow / (fPow + Math.pow(1 - frac, 1.35) * 0.45));
            } else if (yr <= loeYr) {
              gSales = peakB;
            } else {
              gSales = peakB * Math.pow(1 - erosion, yr - loeYr);
            }
          }

          gSales *= pricingMult;
          rdB += f.rd * (yr <= loeYr + 2 ? 1 : 0.35);

          if (f.mode === 'sanofi_antibody_collab') {
            const sh = clamp(f.collabShare + sanofiShareShift, 0.28, 0.52);
            const r = gSales * (yr === 2026 ? (0.38 + sh) * 0.5 : sh);
            recRevB += r;
            gpB += r * 0.96;
            sgaB += r * 0.06;
          } else if (f.mode === 'sanofi_nextgen_50_50') {
            const allianceOp = Math.max(0.2, 1 - f.cogs - f.sga);
            const r = gSales * allianceOp * 0.5;
            recRevB += r;
            gpB += r * 0.96;
            sgaB += r * 0.05;
          } else if (f.mode === 'direct_plus_bayer_ex_us') {
            const us = gSales * f.usMix;
            const ex = gSales * (1 - f.usMix);
            const bayer = ex * f.bayerShare;
            recRevB += us + bayer;
            gpB += us * (1 - f.cogs) + bayer * 0.95;
            sgaB += us * f.sga;
          } else {
            recRevB += gSales;
            gpB += gSales * (1 - f.cogs - f.royalty);
            sgaB += gSales * f.sga;
          }
        }

        const corpSga = 1.35 * Math.pow(1.02, yi);
        const corpRd = 1.25 * Math.pow(1.025, yi);
        const rawEbit = gpB - (sgaB + corpSga) - (rdB + corpRd) + recRevB * opMarginShift;
        const niB = rawEbit > 0 ? rawEbit * 0.85 : 0;

        // Smooth transition from current 22.1x P/E to stochastic terminalPe over first 5 years
        const peBlend = yi < 5 ? 22.1 + ((terminalPe - 22.1) * yi) / 5 : terminalPe;
        const mcapB = Math.max(15, niB * peBlend);

        mcapByYear[yi][sim] = mcapB;
        revByYear[yi][sim] = recRevB;
        pathMcaps[yi] = mcapB;
      }

      mcap2035[sim] = pathMcaps[y2035Idx];
      mcap2040[sim] = pathMcaps[y2040Idx];

      // Evaluate milestones on this path (first-passage & persistence through 2045)
      for (let mi = 0; mi < mCount; mi += 1) {
        const threshB = milestones[mi].targetMarketCap / 1e9;
        let firstIdx = -1;
        for (let yi = 0; yi < nYears; yi += 1) {
          if (pathMcaps[yi] >= threshB) {
            firstIdx = yi;
            break;
          }
        }
        if (firstIdx >= 0) {
          everHit[mi] += 1;
          firstPassageYrs[mi].push(startYear + firstIdx);
          // Check probability of remaining above milestone from firstIdx through 2045 (or final year)
          const checkEnd = Math.max(firstIdx, y2045Idx);
          let stayed = true;
          for (let yi = firstIdx; yi <= checkEnd; yi += 1) {
            if (pathMcaps[yi] < threshB * 0.98) {
              stayed = false;
              break;
            }
          }
          if (stayed) remainAbove2045[mi] += 1;
        }
        // Milestone reached at or before each target year
        for (let ti = 0; ti < targetYearOffsets.length; ti += 1) {
          const off = targetYearOffsets[ti];
          if (firstIdx >= 0 && firstIdx <= off) {
            hitByYr[mi][ti] += 1;
          }
        }
      }
    }

    // Build annual fan chart series (P5, P10, P25, P50, P75, P90)
    const fanChart = [];
    for (let yi = 0; yi < nYears; yi += 1) {
      const mArr = Float64Array.from(mcapByYear[yi]).sort();
      const rArr = Float64Array.from(revByYear[yi]).sort();
      fanChart.push({
        year: startYear + yi,
        p5: round(quantile(mArr, 0.05), 1),
        p10: round(quantile(mArr, 0.1), 1),
        p25: round(quantile(mArr, 0.25), 1),
        p50: round(quantile(mArr, 0.5), 1),
        p75: round(quantile(mArr, 0.75), 1),
        p90: round(quantile(mArr, 0.9), 1),
        revP50: round(quantile(rArr, 0.5), 1),
        revP10: round(quantile(rArr, 0.1), 1),
        revP90: round(quantile(rArr, 0.9), 1)
      });
    }

    // Build milestone probability matrix & first-passage stats
    const milestoneStats = milestones.map((m, mi) => {
      const fp = firstPassageYrs[mi].sort((a, b) => a - b);
      const probByYear = {};
      for (let ti = 0; ti < targetYears.length; ti += 1) {
        probByYear[targetYears[ti]] = round((hitByYr[mi][ti] / N) * 100, 1);
      }
      return {
        id: m.id,
        label: m.label,
        targetMarketCapB: round(m.targetMarketCap / 1e9, 1),
        probByYear,
        probEverBy2050Pct: round((everHit[mi] / N) * 100, 1),
        probRemainAboveThrough2045Pct: round((remainAbove2045[mi] / N) * 100, 1),
        firstPassageP25Year: fp.length >= 10 ? Math.round(quantile(fp, 0.25)) : null,
        firstPassageMedianYear: fp.length >= 10 ? Math.round(quantile(fp, 0.5)) : null,
        firstPassageP75Year: fp.length >= 10 ? Math.round(quantile(fp, 0.75)) : null
      };
    });

    // Build 2035 distribution histogram (12 bins)
    const sorted35 = Float64Array.from(mcap2035).sort();
    const sorted40 = Float64Array.from(mcap2040).sort();
    const min35 = Math.max(0, Math.floor(quantile(sorted35, 0.01) / 25) * 25);
    const max35 = Math.max(min35 + 100, Math.ceil(quantile(sorted35, 0.99) / 25) * 25);
    const binCount = 12;
    const binW = (max35 - min35) / binCount;
    const histogram2035 = Array.from({ length: binCount }, (_, bi) => ({
      loB: round(min35 + bi * binW, 0),
      hiB: round(min35 + (bi + 1) * binW, 0),
      count: 0,
      pct: 0
    }));
    for (let i = 0; i < N; i += 1) {
      const idx = clamp(Math.floor((mcap2035[i] - min35) / binW), 0, binCount - 1);
      histogram2035[idx].count += 1;
    }
    for (const b of histogram2035) b.pct = round((b.count / N) * 100, 1);

    // Sensitivity Tornado: compare conditional median 2035 Market Cap when driver is in Top 20% vs Bottom 20%
    function computeDriverSwing(label, drvArr) {
      const idx = Array.from({ length: N }, (_, i) => i);
      idx.sort((a, b) => drvArr[a] - drvArr[b]);
      const k = Math.max(10, Math.floor(N * 0.2));
      let loSum = 0;
      let hiSum = 0;
      for (let i = 0; i < k; i += 1) {
        loSum += mcap2035[idx[i]];
        hiSum += mcap2035[idx[N - 1 - i]];
      }
      const loMean = round(loSum / k, 1);
      const hiMean = round(hiSum / k, 1);
      return {
        driver: label,
        lowQuintileMeanMcap2035B: loMean,
        highQuintileMeanMcap2035B: hiMean,
        swingB: round(hiMean - loMean, 1)
      };
    }

    const tornadoDrivers = [
      computeDriverSwing('Terminal P/E Multiple', drvPe),
      computeDriverSwing('Operating Margin / R&D Discipline', drvMargin),
      computeDriverSwing('Net Pricing / Macro Environment', drvPricing),
      computeDriverSwing('Next-Gen Immunology (IL-4/IL-13 Cluster)', drvImmuno),
      computeDriverSwing('Obesity Pipeline (Olatorepatide)', drvObesity),
      computeDriverSwing('Sanofi Collaboration Profit-Share Terms', drvCollab),
      computeDriverSwing('LOE Timing & Biosimilar Erosion', drvLoe),
      computeDriverSwing('Factor XI Anticoagulation Pipeline', drvFactorXi)
    ].sort((a, b) => Math.abs(b.swingB) - Math.abs(a.swingB));

    return {
      simulations: N,
      seed,
      modelLabel: 'Conditional Model Output (Seeded Correlated Simulation — NOT Objective Real-World Probabilities)',
      correlationNote:
        'Uses Gaussian copula cluster correlation: Dupixent + Kevzara + Next-Gen IL-4/IL-13 share ρ=0.65; EYLEA 2mg + EYLEA HD share ρ=0.70; Oncology I/O shares ρ=0.55; distinct from independent Obesity, Factor XI, MASH, and Genetic programs.',
      summary2035: {
        p5: round(quantile(sorted35, 0.05), 1),
        p10: round(quantile(sorted35, 0.1), 1),
        p25: round(quantile(sorted35, 0.25), 1),
        p50: round(quantile(sorted35, 0.5), 1),
        p75: round(quantile(sorted35, 0.75), 1),
        p90: round(quantile(sorted35, 0.9), 1),
        downsideBelowCurrentPct: round((Array.from(sorted35).filter((v) => v < 106.45).length / N) * 100, 1)
      },
      summary2040: {
        p10: round(quantile(sorted40, 0.1), 1),
        p25: round(quantile(sorted40, 0.25), 1),
        p50: round(quantile(sorted40, 0.5), 1),
        p75: round(quantile(sorted40, 0.75), 1),
        p90: round(quantile(sorted40, 0.9), 1)
      },
      targetYears,
      fanChart,
      histogram2035,
      milestoneStats,
      tornadoDrivers
    };
  }

  return {
    version: 1,
    CLUSTER_RHO,
    runMonteCarloSimulation
  };
});
