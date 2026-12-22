// Public documented U.S. Electricity Thesis benchmark dataset (EIA releases).
// Strictly separates annual generation (TWh), installed capacity (GW),
// peak demand (GW), utility-scale battery storage (GW / GWh), and planned additions.

import type { NextApiRequest, NextApiResponse } from 'next';

export const EIA_ELECTRICITY_BENCHMARK = {
  datasetVersion: '2026-Q4-public-reference',
  sourceAgency: 'U.S. Energy Information Administration (EIA)',
  sourceReferences: [
    {
      title: 'EIA Electric Power Monthly (Table 1.1 — Net Generation by Energy Source)',
      url: 'https://www.eia.gov/electricity/monthly/',
      asOf: '2025 full-year actuals / 2026 STEO outlook'
    },
    {
      title: 'EIA Preliminary Monthly Electric Generator Inventory (Form EIA-860M)',
      url: 'https://www.eia.gov/electricity/data/eia860m/',
      asOf: '2026 planned capacity additions'
    },
    {
      title: 'EIA Short-Term Energy Outlook (STEO) — Electricity',
      url: 'https://www.eia.gov/outlooks/steo/',
      asOf: '2026-Q4 reference release'
    },
    {
      title: 'NERC Long-Term Reliability Assessment (Summer Peak Demand)',
      url: 'https://www.nerc.com/pa/RAPA/ra/Pages/default.aspx',
      asOf: '2025/2026 assessment'
    }
  ],
  disclaimer:
    'Documented public historical series and reference outlooks. Treating "doubling US electricity by 2030" as a high-growth stress test rather than base case; users can import updated EIA CSV/JSON releases locally.',
  annualSeries: [
    {
      year: 2018,
      status: 'reported',
      generationTWh: 4178,
      installedSummerCapacityGW: 1095,
      nonCoincidentPeakGW: 760,
      utilityBatteryStorageGW: 0.9,
      utilityBatteryStorageGWh: 1.2,
      plannedAdditionsGW: 28,
      sourceNote: 'EIA Electric Power Annual'
    },
    {
      year: 2019,
      status: 'reported',
      generationTWh: 4127,
      installedSummerCapacityGW: 1100,
      nonCoincidentPeakGW: 745,
      utilityBatteryStorageGW: 1.0,
      utilityBatteryStorageGWh: 1.5,
      plannedAdditionsGW: 30,
      sourceNote: 'EIA Electric Power Annual'
    },
    {
      year: 2020,
      status: 'reported',
      generationTWh: 4007,
      installedSummerCapacityGW: 1118,
      nonCoincidentPeakGW: 738,
      utilityBatteryStorageGW: 1.5,
      utilityBatteryStorageGWh: 2.8,
      plannedAdditionsGW: 34,
      sourceNote: 'EIA Electric Power Annual'
    },
    {
      year: 2021,
      status: 'reported',
      generationTWh: 4110,
      installedSummerCapacityGW: 1144,
      nonCoincidentPeakGW: 752,
      utilityBatteryStorageGW: 4.8,
      utilityBatteryStorageGWh: 10.6,
      plannedAdditionsGW: 40,
      sourceNote: 'EIA Electric Power Annual'
    },
    {
      year: 2022,
      status: 'reported',
      generationTWh: 4231,
      installedSummerCapacityGW: 1161,
      nonCoincidentPeakGW: 774,
      utilityBatteryStorageGW: 8.9,
      utilityBatteryStorageGWh: 21.8,
      plannedAdditionsGW: 46,
      sourceNote: 'EIA Electric Power Annual'
    },
    {
      year: 2023,
      status: 'reported',
      generationTWh: 4178,
      installedSummerCapacityGW: 1189,
      nonCoincidentPeakGW: 778,
      utilityBatteryStorageGW: 15.5,
      utilityBatteryStorageGWh: 39.2,
      plannedAdditionsGW: 54,
      sourceNote: 'EIA Electric Power Annual'
    },
    {
      year: 2024,
      status: 'reported',
      generationTWh: 4304,
      installedSummerCapacityGW: 1230,
      nonCoincidentPeakGW: 792,
      utilityBatteryStorageGW: 26.0,
      utilityBatteryStorageGWh: 68.0,
      plannedAdditionsGW: 62,
      sourceNote: 'EIA Electric Power Monthly (2024 actual)'
    },
    {
      year: 2025,
      status: 'estimated',
      generationTWh: 4415,
      installedSummerCapacityGW: 1285,
      nonCoincidentPeakGW: 810,
      utilityBatteryStorageGW: 42.0,
      utilityBatteryStorageGWh: 112.0,
      plannedAdditionsGW: 68,
      sourceNote: 'EIA STEO / Form EIA-860M preliminary'
    }
  ],
  evidenceFor: [
    {
      point: 'Hyperscale AI data-center power commitments accelerating in PJM, ERCOT, Dominion Virginia, and MISO queues.',
      metric: 'U.S. generation resumed multi-year growth (+3.0% in 2024 vs ~0.2% 2010–2020 CAGR).',
      asOf: '2025-12',
      source: 'EIA STEO / NERC LTRA'
    },
    {
      point: 'Utility-scale battery storage expanding rapidly to integrate solar and cover evening peak ramps.',
      metric: 'Installed utility storage grew from 1.5 GW (2020) to ~42 GW (2025 est.).',
      asOf: '2025-12',
      source: 'Form EIA-860M'
    },
    {
      point: 'Domestic semiconductor, battery, and industrial reshoring plus EV/heat-pump electrification adding steady baseload demand.',
      metric: 'NERC 10-year peak demand forecast revised sharply upward vs 2022 baseline.',
      asOf: '2025-12',
      source: 'NERC LTRA'
    }
  ],
  evidenceAgainst: [
    {
      point: 'Doubling total U.S. generation (~4,300 TWh -> ~8,600 TWh) by 2030 implies ~12.2% annual compound growth—historically unprecedented in a mature grid.',
      metric: 'Even aggressive AI + electrification consensus typically implies 2.5%–5.0% annual TWh growth (~5,000–5,600 TWh by 2030).',
      asOf: '2026-01',
      source: 'EIA / EPRI / NERC range comparison'
    },
    {
      point: 'Interconnection queues, high-voltage transformer lead times (2–4 years), and gas-turbine backlog physically constrain near-term capacity additions.',
      metric: 'Annual U.S. net capacity additions remain ~55–70 GW/yr (~5% of installed base, mostly lower capacity-factor solar/storage).',
      asOf: '2026-01',
      source: 'Form EIA-860M / LBNL Queued Up'
    },
    {
      point: 'AI inference efficiency gains, custom ASICs, and speculative duplicate interconnection requests could deflate realized load growth.',
      metric: 'Utilities report material "phantom load" double-counting across competing interconnection queues.',
      asOf: '2026-01',
      source: 'PJM / ERCOT planning reports'
    }
  ]
};

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).json(EIA_ELECTRICITY_BENCHMARK);
}
