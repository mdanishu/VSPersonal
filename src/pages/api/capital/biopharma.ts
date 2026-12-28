import type { NextApiRequest, NextApiResponse } from 'next';

const SEC_UA = 'VidenCapitalResearch/1.0 (contact@videnstrategy.com)';
const TIMEOUT_MS = 9000;

async function fetchJsonWithTimeout(url: string, headers: Record<string, string> = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'fetch error', data: null };
  } finally {
    clearTimeout(timer);
  }
}

function parseYahooLatest(yf: any) {
  const res = yf?.chart?.result?.[0];
  if (!res) return null;
  const ts: number[] = res.timestamp || [];
  const cl: Array<number | null> = res.indicators?.quote?.[0]?.close || [];
  const adj: Array<number | null> = res.indicators?.adjclose?.[0]?.adjclose || cl;
  const bars: Array<[string, number, number]> = [];
  for (let i = 0; i < ts.length; i += 1) {
    const c = cl[i];
    if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
      const d = new Date(ts[i] * 1000).toISOString().slice(0, 10);
      const adjVal = adj[i];
      const a = typeof adjVal === 'number' && Number.isFinite(adjVal) && adjVal > 0 ? adjVal : c;
      bars.push([d, Math.round(c * 100) / 100, Math.round(a * 100) / 100]);
    }
  }
  if (!bars.length) return null;
  const byDate = new Map(bars.map((b) => [b[0], b]));
  const latest = bars[bars.length - 1];
  const prev = bars.length >= 2 ? bars[bars.length - 2] : null;
  const dec312026 = byDate.get('2026-12-31') || null;
  return {
    lastDate: latest[0],
    latestClose: latest[1],
    latestAdjClose: latest[2],
    previousDate: prev ? prev[0] : null,
    previousClose: prev ? prev[1] : null,
    dec312026Close: dec312026 ? dec312026[1] : null,
    dec312026Date: dec312026 ? dec312026[0] : null
  };
}

function parseLatestSecFiling(sub: any, cikNum: number) {
  const recent = sub?.filings?.recent;
  if (!recent || !Array.isArray(recent.form)) return null;
  const filings = [];
  for (let i = 0; i < recent.form.length && filings.length < 5; i += 1) {
    const form = recent.form[i];
    if (form === '10-K' || form === '10-Q' || form === '8-K') {
      const acc = String(recent.accessionNumber?.[i] || '');
      const cleanAcc = acc.replace(/-/g, '');
      const doc = recent.primaryDocument?.[i] || '';
      filings.push({
        form,
        filingDate: recent.filingDate?.[i] || null,
        reportDate: recent.reportDate?.[i] || null,
        acceptanceDateTime: recent.acceptanceDateTime?.[i] || null,
        accession: acc,
        sourceUrl: doc
          ? `https://www.sec.gov/Archives/edgar/data/${cikNum}/${cleanAcc}/${doc}`
          : `https://www.sec.gov/Archives/edgar/data/${cikNum}/${cleanAcc}/`
      });
    }
  }
  return filings;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const retrievedAt = new Date().toISOString();
  const [regnYf, llyYf, regnSub, llySub, regnCt, llyCt] = await Promise.all([
    fetchJsonWithTimeout('https://query1.finance.yahoo.com/v8/finance/chart/REGN?range=1mo&interval=1d', {
      'User-Agent': 'Mozilla/5.0'
    }),
    fetchJsonWithTimeout('https://query1.finance.yahoo.com/v8/finance/chart/LLY?range=1mo&interval=1d', {
      'User-Agent': 'Mozilla/5.0'
    }),
    fetchJsonWithTimeout('https://data.sec.gov/submissions/CIK0000872589.json', {
      'User-Agent': SEC_UA,
      Accept: 'application/json'
    }),
    fetchJsonWithTimeout('https://data.sec.gov/submissions/CIK0000059478.json', {
      'User-Agent': SEC_UA,
      Accept: 'application/json'
    }),
    fetchJsonWithTimeout(
      'https://clinicaltrials.gov/api/v2/studies?query.spons=Regeneron&filter.overallStatus=RECRUITING,ACTIVE_NOT_RECRUITING,NOT_YET_RECRUITING,ENROLLING_BY_INVITATION&countTotal=true&pageSize=1'
    ),
    fetchJsonWithTimeout(
      'https://clinicaltrials.gov/api/v2/studies?query.spons=%22Eli+Lilly%22&filter.overallStatus=RECRUITING,ACTIVE_NOT_RECRUITING,NOT_YET_RECRUITING,ENROLLING_BY_INVITATION&countTotal=true&pageSize=1'
    )
  ]);

  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
  return res.status(200).json({
    ok: true,
    retrievedAt,
    quotes: {
      REGN: regnYf.ok ? parseYahooLatest(regnYf.data) : null,
      LLY: llyYf.ok ? parseYahooLatest(llyYf.data) : null
    },
    recentFilings: {
      REGN: regnSub.ok ? parseLatestSecFiling(regnSub.data, 872589) : null,
      LLY: llySub.ok ? parseLatestSecFiling(llySub.data, 59478) : null
    },
    clinicalTrialsCounts: {
      REGN: regnCt.ok && typeof regnCt.data?.totalCount === 'number' ? regnCt.data.totalCount : null,
      LLY: llyCt.ok && typeof llyCt.data?.totalCount === 'number' ? llyCt.data.totalCount : null
    }
  });
}
