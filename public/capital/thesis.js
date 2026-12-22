/* global module */
/**
 * Viden Capital — U.S. Electricity Buildout Thesis Tracker Engine
 * Pure browser + Node module for comparing EIA electricity observations
 * against selectable 2030 growth trajectories (including a doubling stress test).
 * Strictly separates TWh (energy generation), GW (installed/peak power), and GWh (storage energy).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.VidenThesis = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const GROWTH_PATHS = [
    {
      id: 'eia-base',
      label: 'Moderate Grid Growth (~2.2% CAGR)',
      cagrPct: 2.2,
      description: 'Historical EIA baseline plus modest EV and industrial load.'
    },
    {
      id: 'ai-electrification',
      label: 'AI + Electrification Case (~4.5% CAGR)',
      cagrPct: 4.5,
      description: 'Material hyperscaler data-center buildout + manufacturing + heat pumps.'
    },
    {
      id: 'accelerated-grid',
      label: 'Accelerated Buildout (~7.5% CAGR)',
      cagrPct: 7.5,
      description: 'Aggressive AI power demand with rapid nuclear restarts, gas turbines, and storage.'
    },
    {
      id: 'double-2030',
      label: 'Doubling by 2030 Stress Test (~12.2% CAGR)',
      cagrPct: 12.25,
      description: 'Stress-test scenario doubling 2024 U.S. generation (~4,304 TWh -> ~8,608 TWh) by 2030.'
    }
  ];

  const DEFAULT_EIA_DATA = {
    datasetVersion: '2026-Q4-public-reference',
    sourceAgency: 'U.S. Energy Information Administration (EIA)',
    sourceReferences: [
      {
        title: 'EIA Electric Power Monthly (Table 1.1)',
        url: 'https://www.eia.gov/electricity/monthly/',
        asOf: '2025 full-year / 2026 STEO'
      },
      {
        title: 'EIA Form EIA-860M Generator Inventory',
        url: 'https://www.eia.gov/electricity/data/eia860m/',
        asOf: '2026 planned capacity additions'
      },
      {
        title: 'EIA Short-Term Energy Outlook (STEO)',
        url: 'https://www.eia.gov/outlooks/steo/',
        asOf: '2026-Q4 reference'
      }
    ],
    annualSeries: [
      { year: 2018, status: 'reported', generationTWh: 4178, installedSummerCapacityGW: 1095, nonCoincidentPeakGW: 760, utilityBatteryStorageGW: 0.9, utilityBatteryStorageGWh: 1.2, plannedAdditionsGW: 28 },
      { year: 2019, status: 'reported', generationTWh: 4127, installedSummerCapacityGW: 1100, nonCoincidentPeakGW: 745, utilityBatteryStorageGW: 1.0, utilityBatteryStorageGWh: 1.5, plannedAdditionsGW: 30 },
      { year: 2020, status: 'reported', generationTWh: 4007, installedSummerCapacityGW: 1118, nonCoincidentPeakGW: 738, utilityBatteryStorageGW: 1.5, utilityBatteryStorageGWh: 2.8, plannedAdditionsGW: 34 },
      { year: 2021, status: 'reported', generationTWh: 4110, installedSummerCapacityGW: 1144, nonCoincidentPeakGW: 752, utilityBatteryStorageGW: 4.8, utilityBatteryStorageGWh: 10.6, plannedAdditionsGW: 40 },
      { year: 2022, status: 'reported', generationTWh: 4231, installedSummerCapacityGW: 1161, nonCoincidentPeakGW: 774, utilityBatteryStorageGW: 8.9, utilityBatteryStorageGWh: 21.8, plannedAdditionsGW: 46 },
      { year: 2023, status: 'reported', generationTWh: 4178, installedSummerCapacityGW: 1189, nonCoincidentPeakGW: 778, utilityBatteryStorageGW: 15.5, utilityBatteryStorageGWh: 39.2, plannedAdditionsGW: 54 },
      { year: 2024, status: 'reported', generationTWh: 4304, installedSummerCapacityGW: 1230, nonCoincidentPeakGW: 792, utilityBatteryStorageGW: 26.0, utilityBatteryStorageGWh: 68.0, plannedAdditionsGW: 62 },
      { year: 2025, status: 'estimated', generationTWh: 4415, installedSummerCapacityGW: 1285, nonCoincidentPeakGW: 810, utilityBatteryStorageGW: 42.0, utilityBatteryStorageGWh: 112.0, plannedAdditionsGW: 68 }
    ],
    evidenceFor: [
      {
        point: 'U.S. utility-scale electricity generation resumed multi-year growth after a decade of flat demand.',
        metric: '+3.0% YoY in 2024 (4,304 TWh) vs ~0.2%/yr 2010–2020 trend.',
        asOf: '2025-12',
        source: 'EIA Electric Power Monthly'
      },
      {
        point: 'Utility-scale battery storage expanded nearly 30x since 2020 to absorb solar and evening peak loads.',
        metric: '1.5 GW (2020) -> ~42 GW / 112 GWh (2025 est.).',
        asOf: '2025-12',
        source: 'EIA Form 860M'
      },
      {
        point: 'Hyperscale data-center power purchase agreements and domestic industrial buildouts lifted NERC 10-year peak load projections.',
        metric: 'Summer peak rose to ~810 GW est. in 2025.',
        asOf: '2025-12',
        source: 'NERC LTRA'
      }
    ],
    evidenceAgainst: [
      {
        point: 'Doubling total U.S. generation by 2030 requires ~12.2% annual compound growth (~+717 TWh/yr avg)—nearly 4x the recent 2024–2025 pace.',
        metric: 'At 4,415 TWh in 2025, reaching 8,608 TWh by 2030 demands +14.3% CAGR over the remaining 5 years.',
        asOf: '2026-01',
        source: 'Arithmetic check against EIA actuals'
      },
      {
        point: 'Physical grid bottlenecks: high-voltage transformer lead times (2–4 yrs), turbine backlogs, and regional interconnection queues.',
        metric: 'Planned annual capacity additions (~68 GW/yr) are heavily weighted toward solar/battery (~25–35% capacity factor).',
        asOf: '2026-01',
        source: 'Form EIA-860M / LBNL'
      },
      {
        point: 'Duplicate "phantom load" interconnection requests and AI chip power-efficiency gains can moderate realized TWh growth.',
        metric: 'Multiple grid operators discount speculative queue requests by 40%–60%.',
        asOf: '2026-01',
        source: 'PJM / ERCOT resource adequacy filings'
      }
    ]
  };

  /**
   * Projects a trajectory from baseYear (2024 actual) to targetYear (2030)
   * and evaluates how the latest observation tracks against the required path.
   */
  function projectTrajectory(annualSeries, pathId, customCagrPct) {
    const series = Array.isArray(annualSeries) && annualSeries.length
      ? annualSeries.slice().sort((a, b) => a.year - b.year)
      : DEFAULT_EIA_DATA.annualSeries;

    const basePoint = series.find((p) => p.year === 2024) || series[series.length - 1];
    const latestPoint = series[series.length - 1];
    const preset = GROWTH_PATHS.find((p) => p.id === pathId) || GROWTH_PATHS[1];
    const cagrPct = typeof customCagrPct === 'number' && Number.isFinite(customCagrPct)
      ? Math.max(-5, Math.min(25, customCagrPct))
      : preset.cagrPct;

    const baseTWh = basePoint.generationTWh;
    const baseYear = basePoint.year;
    const targetYear = 2030;
    const projection = [];
    for (let yr = baseYear; yr <= targetYear; yr += 1) {
      const requiredTWh = Math.round(baseTWh * Math.pow(1 + cagrPct / 100, yr - baseYear));
      const obs = series.find((p) => p.year === yr);
      projection.push({
        year: yr,
        requiredTWh,
        observedTWh: obs ? obs.generationTWh : null,
        observedStatus: obs ? obs.status : null,
        gapTWh: obs ? Math.round(obs.generationTWh - requiredTWh) : null
      });
    }

    const target2030TWh = projection[projection.length - 1].requiredTWh;
    const remainingYears = Math.max(1, targetYear - latestPoint.year);
    const neededRemainingCagrPct = Number(
      ((Math.pow(target2030TWh / latestPoint.generationTWh, 1 / remainingYears) - 1) * 100).toFixed(2)
    );
    const latestProj = projection.find((p) => p.year === latestPoint.year);
    const trackingGapTWh = latestProj && latestProj.gapTWh !== null ? latestProj.gapTWh : 0;

    return {
      pathId: preset.id,
      pathLabel: preset.label,
      cagrPct,
      baseYear,
      baseTWh,
      latestYear: latestPoint.year,
      latestObservedTWh: latestPoint.generationTWh,
      latestStatus: latestPoint.status,
      target2030TWh,
      multipleVsBase: Number((target2030TWh / baseTWh).toFixed(2)),
      trackingGapTWh,
      neededRemainingCagrPct,
      projection
    };
  }

  /**
   * Parses a user-imported EIA JSON or CSV release locally, preserving strict unit separation
   * (generationTWh vs installedSummerCapacityGW vs nonCoincidentPeakGW vs battery GW/GWh).
   */
  function parseEiaImport(rawText, filename) {
    const text = String(rawText || '').trim();
    if (!text) throw new Error('Empty EIA import file.');
    const isJson = text.startsWith('{') || text.startsWith('[') || /\.json$/i.test(String(filename || ''));
    let rows = [];
    let meta = {};

    if (isJson) {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        rows = parsed;
      } else if (parsed && Array.isArray(parsed.annualSeries)) {
        rows = parsed.annualSeries;
        meta = parsed;
      } else {
        throw new Error('JSON must be an array of annual records or an object with annualSeries.');
      }
    } else {
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) throw new Error('CSV must include a header row and at least one year row.');
      const headers = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, ''));
      const findCol = (aliases) => {
        for (const a of aliases) {
          const i = headers.indexOf(a);
          if (i >= 0) return i;
        }
        return -1;
      };
      const iYear = findCol(['year', 'yr']);
      const iTwh = findCol(['generationtwh', 'twh', 'netgenerationtwh']);
      const iGw = findCol(['installedsummercapacitygw', 'capacitygw', 'installedgw']);
      const iPeak = findCol(['noncoincidentpeakgw', 'peakdemandgw', 'peakgw']);
      const iBatGw = findCol(['utilitybatterystoragegw', 'batterygw', 'storagegw']);
      const iBatGwh = findCol(['utilitybatterystoragegwh', 'batterygwh', 'storagegwh']);
      const iPlan = findCol(['plannedadditionsgw', 'plannedgw']);
      const iStatus = findCol(['status']);
      if (iYear < 0 || iTwh < 0) {
        throw new Error('CSV must include year and generationTWh columns.');
      }
      for (let r = 1; r < lines.length; r += 1) {
        const c = lines[r].split(',').map((x) => x.trim());
        const year = Number(c[iYear]);
        const generationTWh = Number(c[iTwh]);
        if (!Number.isInteger(year) || year < 1990 || year > 2050) continue;
        if (!Number.isFinite(generationTWh) || generationTWh <= 0) continue;
        const optNum = (idx) => {
          if (idx < 0 || !c[idx]) return null;
          const v = Number(c[idx]);
          return Number.isFinite(v) && v >= 0 ? v : null;
        };
        rows.push({
          year,
          status: iStatus >= 0 && /est/i.test(c[iStatus] || '') ? 'estimated' : 'reported',
          generationTWh,
          installedSummerCapacityGW: optNum(iGw),
          nonCoincidentPeakGW: optNum(iPeak),
          utilityBatteryStorageGW: optNum(iBatGw),
          utilityBatteryStorageGWh: optNum(iBatGwh),
          plannedAdditionsGW: optNum(iPlan)
        });
      }
    }

    const byYear = new Map(DEFAULT_EIA_DATA.annualSeries.map((r) => [r.year, { ...r }]));
    let validCount = 0;
    for (const row of rows) {
      const yr = Number(row && row.year);
      const twh = Number(row && row.generationTWh);
      if (!Number.isInteger(yr) || yr < 1990 || yr > 2050 || !Number.isFinite(twh) || twh <= 0) continue;
      const prev = byYear.get(yr) || {
        year: yr,
        status: 'reported',
        generationTWh: twh,
        installedSummerCapacityGW: 0,
        nonCoincidentPeakGW: 0,
        utilityBatteryStorageGW: 0,
        utilityBatteryStorageGWh: 0,
        plannedAdditionsGW: 0
      };
      byYear.set(yr, {
        ...prev,
        year: yr,
        status: row.status === 'estimated' ? 'estimated' : 'reported',
        generationTWh: twh,
        installedSummerCapacityGW: Number.isFinite(Number(row.installedSummerCapacityGW)) && row.installedSummerCapacityGW !== null ? Number(row.installedSummerCapacityGW) : prev.installedSummerCapacityGW,
        nonCoincidentPeakGW: Number.isFinite(Number(row.nonCoincidentPeakGW)) && row.nonCoincidentPeakGW !== null ? Number(row.nonCoincidentPeakGW) : prev.nonCoincidentPeakGW,
        utilityBatteryStorageGW: Number.isFinite(Number(row.utilityBatteryStorageGW)) && row.utilityBatteryStorageGW !== null ? Number(row.utilityBatteryStorageGW) : prev.utilityBatteryStorageGW,
        utilityBatteryStorageGWh: Number.isFinite(Number(row.utilityBatteryStorageGWh)) && row.utilityBatteryStorageGWh !== null ? Number(row.utilityBatteryStorageGWh) : prev.utilityBatteryStorageGWh,
        plannedAdditionsGW: Number.isFinite(Number(row.plannedAdditionsGW)) && row.plannedAdditionsGW !== null ? Number(row.plannedAdditionsGW) : prev.plannedAdditionsGW
      });
      validCount += 1;
    }

    if (!validCount) {
      throw new Error('No valid annual EIA rows found in file.');
    }

    const annualSeries = Array.from(byYear.values()).sort((a, b) => a.year - b.year);
    return {
      ...DEFAULT_EIA_DATA,
      ...(meta.sourceAgency ? { sourceAgency: meta.sourceAgency } : {}),
      ...(Array.isArray(meta.evidenceFor) ? { evidenceFor: meta.evidenceFor } : {}),
      ...(Array.isArray(meta.evidenceAgainst) ? { evidenceAgainst: meta.evidenceAgainst } : {}),
      ...(Array.isArray(meta.sourceReferences) ? { sourceReferences: meta.sourceReferences } : {}),
      datasetVersion: `local-import-${new Date().toISOString().slice(0, 10)} (${validCount} yr rows)`,
      annualSeries
    };
  }

  return {
    GROWTH_PATHS,
    DEFAULT_EIA_DATA,
    projectTrajectory,
    parseEiaImport
  };
});
