/* global VidenBiopharma, VidenBiopharmaMC */
/**
 * Viden Capital — Biopharma Research Module UI (REGN vs. LLY)
 *
 * Mobile-first (390px zero-overflow) & desktop (1366px) institutional UI covering:
 *  1. REGN -> $300B Thesis Monitor (15-sec brief, 9 indicators, frozen baseline, quarterly review)
 *  2. REGN vs LLY Financial Comparison, Valuation Decomposition & Repurchase EPS Bridge
 *  3. Historical Lilly Time Machine (2015–2026 strict PIT snapshots & scale-aligned chart)
 *  4. Reverse Valuation Engine (9 milestone cards, 8x8 sensitivity heatmap, FCFF Reverse DCF)
 *  5. Product-Level Bottom-Up Model (REGN 16 / LLY 10 franchises through 2050 + Sanofi/Bayer reconciliation)
 *  6. Pharmaceutical R&D Productivity & ClinicalTrials.gov Pipeline Analytics
 *  7. Interactive Scenario Engine (4 editable scenarios, Top-Down vs Bottom-Up gap, 15 marginal shocks)
 *  8. Deterministic 10,000-Run Correlated Monte Carlo (Web Worker fan chart, probabilities & tornado)
 */
(function () {
  'use strict';

  const LS_KEY = 'viden.biopharma.v1';

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function fmtB(val, digits = 1) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
    const b = Math.abs(val) >= 1e6 ? val / 1e9 : val;
    const sign = b < 0 ? '-' : '';
    return `${sign}$${Math.abs(b).toFixed(digits)}B`;
  }

  function fmtSignedB(val, digits = 1) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
    const b = Math.abs(val) >= 1e6 ? val / 1e9 : val;
    return `${b > 0 ? '+' : b < 0 ? '-' : ''}$${Math.abs(b).toFixed(digits)}B`;
  }

  function fmtPct(v, digits = 1, signed = false) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    return `${signed && v > 0 ? '+' : ''}${v.toFixed(digits)}%`;
  }

  function fmtX(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    return `${v.toFixed(1)}x`;
  }

  function fmtMetric(v, fmt) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
    const n = Number(v);
    if (fmt === 'usdB') return fmtB(n, 2);
    if (fmt === 'pct') return fmtPct(n, 1, false);
    if (fmt === 'signedPct') return fmtPct(n, 1, true);
    if (fmt === 'x') return fmtX(n);
    return String(n);
  }

  // Persistent local state (frozen thesis baseline + versioned assumption history + edits)
  function loadLocalPrefs() {
    try {
      const raw = window.localStorage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }
  function saveLocalPrefs(obj) {
    try {
      window.localStorage.setItem(LS_KEY, JSON.stringify(obj));
    } catch {
      // ignore storage quota failures
    }
  }

  const saved = loadLocalPrefs();
  const ui = {
    subtab: 'thesis', // thesis | compare | timemachine | reverse | products | rd | scenarios | montecarlo
    milestoneId: saved.milestoneId || '300b',
    targetYear: saved.targetYear || 2035,
    pe: saved.pe || 25,
    netMarginPct: saved.netMarginPct || 32,
    compareChartMetric: 'revenue', // revenue | netIncome | marketCap | rdIntensityPct
    decompSpan: '5y', // 5y | 10y
    tmYear: '2020',
    dcfWacc: 9.0,
    dcfTermG: 3.0,
    dcfTermOpMargin: 36.0,
    productCompany: 'REGN',
    sanofiPostSharePct: 44,
    regnFranchises: null,
    llyFranchises: null,
    rdLagYears: 5,
    scenarioId: 'base',
    scenarioMode: 'compare', // topdown | bottomup | compare
    rev2027ConsensusB: 20.38,
    scenarios: null,
    mcSeed: 20261228,
    mcRuns: 10000,
    mcMeanPe: 23,
    mcMarginStd: 3.5,
    mcPricingStd: 9,
    mcResult: null,
    mcRunning: false,
    mcDurationMs: null,
    frozenBaseline: saved.frozenBaseline || null,
    baselineHistory: Array.isArray(saved.baselineHistory) ? saved.baselineHistory : [],
    data: null,
    loading: false,
    loadError: null,
    liveRefreshNote: null
  };

  let mcWorker = null;
  let mcReqId = 0;

  function persistUserPrefs() {
    saveLocalPrefs({
      milestoneId: ui.milestoneId,
      targetYear: ui.targetYear,
      pe: ui.pe,
      netMarginPct: ui.netMarginPct,
      frozenBaseline: ui.frozenBaseline,
      baselineHistory: ui.baselineHistory.slice(-15)
    });
  }

  function ensureFranchises() {
    const B = window.VidenBiopharma;
    if (!ui.regnFranchises && B) ui.regnFranchises = B.DEFAULT_REGN_FRANCHISES.map((f) => ({ ...f }));
    if (!ui.llyFranchises && B) ui.llyFranchises = B.DEFAULT_LLY_FRANCHISES.map((f) => ({ ...f }));
    if (!ui.scenarios && B) {
      ui.scenarios = {};
      for (const [k, v] of Object.entries(B.DEFAULT_SCENARIOS)) ui.scenarios[k] = { ...v };
    }
  }

  async function ensureData(onReady) {
    if (ui.data) {
      onReady();
      return;
    }
    if (ui.loading) return;
    ui.loading = true;
    ui.loadError = null;
    try {
      const res = await fetch('/capital/biopharma-data.json?v=20261228a', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      ui.data = await res.json();
      if (!ui.frozenBaseline && window.VidenBiopharma) {
        ui.frozenBaseline = window.VidenBiopharma.createFrozenBaseline(ui.data);
        ui.baselineHistory = [ui.frozenBaseline];
        persistUserPrefs();
      }
    } catch (err) {
      ui.loadError = err && err.message ? err.message : 'Failed to load biopharma-data.json';
    } finally {
      ui.loading = false;
      onReady();
    }
  }

  async function refreshLiveBiopharma(onDone) {
    if (!ui.data) return;
    try {
      ui.liveRefreshNote = 'Checking live quotes, SEC filings & ClinicalTrials.gov...';
      onDone();
      const res = await fetch('/api/capital/biopharma', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const live = await res.json();
      let updated = [];
      for (const sym of ['REGN', 'LLY']) {
        const q = live.quotes && live.quotes[sym];
        const comp = ui.data.companies && ui.data.companies[sym];
        if (q && comp && q.latestClose > 0) {
          comp.prices.latestClose = q.latestClose;
          comp.prices.lastDate = q.lastDate;
          if (comp.latestSnapshot) {
            comp.latestSnapshot.close = q.latestClose;
            comp.latestSnapshot.marketDate = q.lastDate;
            if (comp.latestSnapshot.sharesOutstanding > 0) {
              comp.latestSnapshot.marketCap = Math.round(comp.latestSnapshot.sharesOutstanding * q.latestClose);
              if (comp.latestSnapshot.netIncome > 0) {
                comp.latestSnapshot.pe = Math.round((comp.latestSnapshot.marketCap / comp.latestSnapshot.netIncome) * 10) / 10;
              }
            }
          }
          updated.push(`${sym} $${q.latestClose.toFixed(2)} (${q.lastDate})`);
        }
        const ctCnt = live.clinicalTrialsCounts && live.clinicalTrialsCounts[sym];
        if (typeof ctCnt === 'number' && comp && comp.clinicalTrials) {
          comp.clinicalTrials.totalActiveStudies = ctCnt;
        }
      }
      // Auto-populate Dec 31, 2026 frozen Lilly benchmark once available!
      const llyQ = live.quotes && live.quotes.LLY;
      if (llyQ && llyQ.dec312026Close > 0 && ui.data.frozenBenchmarks && ui.data.frozenBenchmarks.llyDec312026) {
        const sh = ui.data.companies.LLY.latestSnapshot.sharesOutstanding;
        ui.data.frozenBenchmarks.llyDec312026.close = llyQ.dec312026Close;
        ui.data.frozenBenchmarks.llyDec312026.marketDate = llyQ.dec312026Date;
        ui.data.frozenBenchmarks.llyDec312026.marketCap = Math.round(sh * llyQ.dec312026Close);
        ui.data.frozenBenchmarks.llyDec312026.available = true;
        ui.data.frozenBenchmarks.llyDec312026.pendingReason = null;
      }
      ui.liveRefreshNote = updated.length
        ? `Refreshed live (${live.retrievedAt.slice(0, 10)}): ${updated.join(' · ')}`
        : 'Live check complete; cached authoritative SEC dataset active.';
    } catch {
      ui.liveRefreshNote = 'Offline or provider unavailable — displaying cached authoritative SEC dataset.';
    }
    onDone();
  }

  // -------------------------------------------------------------------------
  // Lightweight Pure SVG Chart Helpers (Zero Dependencies, Responsive viewBox)
  // -------------------------------------------------------------------------
  function svgEl(tag, attrs = {}) {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  }

  function renderDualLineSvg(title, seriesList, yUnit = '$B') {
    const W = 680;
    const H = 220;
    const pad = { l: 54, r: 18, t: 24, b: 30 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;

    const allPts = seriesList.flatMap((s) => s.points).filter((p) => typeof p.y === 'number' && Number.isFinite(p.y));
    if (allPts.length < 2) return el('p', 'vc-muted', 'Insufficient aligned observations for chart.');

    const xs = Array.from(new Set(allPts.map((p) => p.x))).sort((a, b) => a - b);
    const minX = xs[0];
    const maxX = xs[xs.length - 1] === minX ? minX + 1 : xs[xs.length - 1];
    const minY = Math.min(0, ...allPts.map((p) => p.y));
    const maxY = Math.max(1, ...allPts.map((p) => p.y)) * 1.1;

    const sx = (x) => pad.l + ((x - minX) / (maxX - minX)) * iw;
    const sy = (y) => pad.t + ih - ((y - minY) / (maxY - minY)) * ih;

    const wrap = el('div', 'vc-bio-chart-wrap');
    const head = el('div', 'vc-between');
    head.style.marginBottom = '4px';
    head.append(el('strong', '', title));
    const leg = el('div', 'vc-row');
    leg.style.fontSize = '11.5px';
    for (const s of seriesList) {
      const sp = el('span', '');
      sp.style.cssText = `display:inline-flex;align-items:center;gap:5px;color:${s.color};font-weight:600`;
      sp.textContent = `● ${s.label}`;
      leg.append(sp);
    }
    head.append(leg);
    wrap.append(head);

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'vc-bio-svg', role: 'img', 'aria-label': title });

    // Horizontal grid lines
    for (let i = 0; i <= 4; i += 1) {
      const yv = minY + ((maxY - minY) * i) / 4;
      const py = sy(yv);
      svg.append(svgEl('line', { x1: pad.l, y1: py, x2: W - pad.r, y2: py, stroke: 'var(--border)', 'stroke-dasharray': '3,3' }));
      const lbl = svgEl('text', { x: pad.l - 6, y: py + 4, 'text-anchor': 'end', fill: 'var(--muted)', 'font-size': 10.5 });
      lbl.textContent = yUnit === '%' ? `${yv.toFixed(0)}%` : `$${yv.toFixed(0)}B`;
      svg.append(lbl);
    }

    // X-axis ticks (max 7 labels)
    const step = Math.max(1, Math.ceil(xs.length / 7));
    for (let i = 0; i < xs.length; i += step) {
      const px = sx(xs[i]);
      const t = svgEl('text', { x: px, y: H - 8, 'text-anchor': 'middle', fill: 'var(--muted)', 'font-size': 10.5 });
      t.textContent = String(xs[i]);
      svg.append(t);
    }

    // Lines & dots
    for (const s of seriesList) {
      const pts = s.points.filter((p) => typeof p.y === 'number' && Number.isFinite(p.y)).sort((a, b) => a.x - b.x);
      if (!pts.length) continue;
      const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
      svg.append(
        svgEl('path', {
          d,
          fill: 'none',
          stroke: s.color,
          'stroke-width': s.dashed ? 2 : 2.5,
          'stroke-dasharray': s.dashed ? '6,4' : 'none'
        })
      );
      const last = pts[pts.length - 1];
      svg.append(svgEl('circle', { cx: sx(last.x), cy: sy(last.y), r: 3.5, fill: s.color }));
    }

    wrap.append(svg);
    return wrap;
  }

  function renderFanChartSvg(fanData, targetMcapB) {
    const W = 680;
    const H = 240;
    const pad = { l: 56, r: 18, t: 22, b: 30 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;

    const minX = fanData[0].year;
    const maxX = fanData[fanData.length - 1].year;
    const maxY = Math.max(targetMcapB * 1.15, ...fanData.map((d) => d.p90)) * 1.05;

    const sx = (x) => pad.l + ((x - minX) / (maxX - minX)) * iw;
    const sy = (y) => pad.t + ih - (Math.min(maxY, Math.max(0, y)) / maxY) * ih;

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'vc-bio-svg', role: 'img', 'aria-label': 'Monte Carlo Valuation Fan Chart' });

    for (let i = 0; i <= 4; i += 1) {
      const yv = (maxY * i) / 4;
      const py = sy(yv);
      svg.append(svgEl('line', { x1: pad.l, y1: py, x2: W - pad.r, y2: py, stroke: 'var(--border)', 'stroke-dasharray': '3,3' }));
      const lbl = svgEl('text', { x: pad.l - 6, y: py + 4, 'text-anchor': 'end', fill: 'var(--muted)', 'font-size': 10.5 });
      lbl.textContent = `$${yv.toFixed(0)}B`;
      svg.append(lbl);
    }

    // P10-P90 outer band
    const outerPts = [
      ...fanData.map((d) => `${sx(d.year).toFixed(1)},${sy(d.p90).toFixed(1)}`),
      ...fanData.slice().reverse().map((d) => `${sx(d.year).toFixed(1)},${sy(d.p10).toFixed(1)}`)
    ].join(' ');
    svg.append(svgEl('polygon', { points: outerPts, fill: 'rgba(15, 118, 110, 0.14)' }));

    // P25-P75 inner band
    const innerPts = [
      ...fanData.map((d) => `${sx(d.year).toFixed(1)},${sy(d.p75).toFixed(1)}`),
      ...fanData.slice().reverse().map((d) => `${sx(d.year).toFixed(1)},${sy(d.p25).toFixed(1)}`)
    ].join(' ');
    svg.append(svgEl('polygon', { points: innerPts, fill: 'rgba(15, 118, 110, 0.28)' }));

    // Median P50 line
    const p50Path = fanData.map((d, i) => `${i === 0 ? 'M' : 'L'}${sx(d.year).toFixed(1)},${sy(d.p50).toFixed(1)}`).join(' ');
    svg.append(svgEl('path', { d: p50Path, fill: 'none', stroke: '#0f766e', 'stroke-width': 2.6 }));

    // Milestone horizontal reference line
    if (targetMcapB > 0 && targetMcapB <= maxY) {
      const ty = sy(targetMcapB);
      svg.append(svgEl('line', { x1: pad.l, y1: ty, x2: W - pad.r, y2: ty, stroke: '#b45309', 'stroke-width': 1.6, 'stroke-dasharray': '5,4' }));
      const tl = svgEl('text', { x: W - pad.r - 4, y: ty - 5, 'text-anchor': 'end', fill: '#b45309', 'font-size': 10.5, 'font-weight': 700 });
      tl.textContent = `Target $${targetMcapB.toFixed(0)}B`;
      svg.append(tl);
    }

    for (const yr of [2026, 2030, 2035, 2040, 2045, 2050]) {
      const t = svgEl('text', { x: sx(yr), y: H - 8, 'text-anchor': 'middle', fill: 'var(--muted)', 'font-size': 10.5 });
      t.textContent = String(yr);
      svg.append(t);
    }
    return svg;
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 1: Milestone 9 — REGN -> $300B Thesis Monitoring Dashboard
  // -------------------------------------------------------------------------
  function renderThesisTab(mount, redrawAll) {
    const B = window.VidenBiopharma;
    const milestones = B.buildMilestoneDefinitions(ui.data);
    const mon = B.evaluateThesisMonitor(ui.data, {
      milestoneId: ui.milestoneId,
      targetYear: ui.targetYear,
      pe: ui.pe,
      netMarginPct: ui.netMarginPct,
      regnFranchises: ui.regnFranchises,
      frozenBaseline: ui.frozenBaseline
    });

    const card = el('div', 'vc-detail-card');
    const head = el('div', 'vc-between');
    const titleBox = el('div');
    titleBox.append(
      el('div', 'vc-eyebrow', `Biopharma Thesis Monitor · Switchable Milestones · Balanced Prove / Disprove Framework`),
      el('h3', '', `REGN → ${mon.activeMilestone.label} by ${mon.targetYear}`)
    );

    const ctrl = el('div', 'vc-quant-controls');
    const mWrap = el('label', 'vc-field', 'Milestone');
    const mSel = el('select', 'vc-select');
    mSel.style.cssText = 'min-height:32px;padding:4px 8px;font-size:12.5px';
    for (const m of milestones) {
      const lbl = m.available === false ? `${m.label} (Pending)` : m.targetMarketCap ? `${m.label} (${fmtB(m.targetMarketCap, 0)})` : m.label;
      const opt = new Option(lbl, m.id, false, m.id === ui.milestoneId);
      if (m.available === false) opt.disabled = true;
      mSel.append(opt);
    }
    mSel.onchange = () => {
      ui.milestoneId = mSel.value;
      const hit = milestones.find((x) => x.id === ui.milestoneId);
      if (hit && hit.defaultYear) ui.targetYear = hit.defaultYear;
      persistUserPrefs();
      redrawAll();
    };
    mWrap.append(mSel);

    const yWrap = el('label', 'vc-field', 'Target Yr');
    const ySel = el('select', 'vc-select');
    ySel.style.cssText = 'min-height:32px;padding:4px 8px;font-size:12.5px';
    for (const yr of B.TARGET_YEARS) ySel.append(new Option(String(yr), String(yr), false, yr === ui.targetYear));
    ySel.onchange = () => { ui.targetYear = Number(ySel.value); persistUserPrefs(); redrawAll(); };
    yWrap.append(ySel);

    const peWrap = el('label', 'vc-field', 'Terminal P/E');
    const peSel = el('select', 'vc-select');
    peSel.style.cssText = 'min-height:32px;padding:4px 8px;font-size:12.5px';
    for (const p of B.HEATMAP_PE_AXIS) peSel.append(new Option(`${p}x`, String(p), false, p === ui.pe));
    peSel.onchange = () => { ui.pe = Number(peSel.value); persistUserPrefs(); redrawAll(); };
    peWrap.append(peSel);

    const marWrap = el('label', 'vc-field', 'Net Margin');
    const marSel = el('select', 'vc-select');
    marSel.style.cssText = 'min-height:32px;padding:4px 8px;font-size:12.5px';
    for (const m of B.HEATMAP_MARGIN_AXIS) marSel.append(new Option(`${m}%`, String(m), false, m === ui.netMarginPct));
    marSel.onchange = () => { ui.netMarginPct = Number(marSel.value); persistUserPrefs(); redrawAll(); };
    marWrap.append(marSel);

    ctrl.append(mWrap, yWrap, peWrap, marWrap);
    head.append(titleBox);
    card.append(head, ctrl);

    // 15-Second Executive Answer Grid (all 8 core questions!)
    const qaGrid = el('div', 'vc-bio-qa-grid');
    for (const qa of mon.quickAnswers) {
      const box = el('div', 'vc-bio-qa-card');
      box.append(el('div', 'vc-bio-qa-q', qa.q), el('div', 'vc-bio-qa-a', qa.a));
      qaGrid.append(box);
    }
    card.append(qaGrid);

    // 9 Independent Evidence-Based Indicators (On-Track / Watch / Off-Track / Insufficient Data)
    const indHead = el('div', 'vc-between');
    indHead.style.marginTop = '14px';
    indHead.append(
      el('h3', '', `Thesis Evidence Scorecard (${mon.counts.onTrack} On-Track · ${mon.counts.watch} Watch · ${mon.counts.offTrack} Off-Track)`),
      el('span', 'vc-muted', 'Equally capable of disproving the thesis')
    );
    card.append(indHead);

    const indGrid = el('div', 'vc-bio-ind-grid');
    for (const ind of mon.indicators) {
      const item = el('div', `vc-bio-ind-card vc-bio-status-${ind.status}`);
      const top = el('div', 'vc-between');
      top.append(
        el('strong', '', ind.name),
        el(
          'span',
          `vc-badge ${ind.status === 'on-track' ? 'vc-badge-good' : ind.status === 'off-track' ? 'vc-badge-bad' : 'vc-badge-warn'}`,
          ind.status.toUpperCase()
        )
      );
      item.append(top, el('div', 'vc-muted', ind.detail));
      indGrid.append(item);
    }
    card.append(indGrid);

    // Minimum Required Trajectory vs Actual Reported Trajectory SVG
    const trajWrap = el('div');
    trajWrap.style.marginTop = '14px';
    trajWrap.append(
      renderDualLineSvg(
        `REGN Revenue: Actual Reported vs. Minimum Required Path to ${mon.activeMilestone.label} by ${mon.targetYear}`,
        [
          { label: 'Actual Reported Revenue ($B)', color: '#1b365d', points: mon.actualRevSeries.map((x) => ({ x: x.year, y: x.actualRevB })) },
          { label: `Required Path (${mon.reverseTarget.requiredRevCagrPct}% CAGR)`, color: '#b45309', dashed: true, points: mon.requiredTrajectory.map((x) => ({ x: x.year, y: x.requiredRevB })) }
        ],
        '$B'
      )
    );
    card.append(trajWrap);

    // Frozen Thesis Baseline & Versioned Assumption Preservation
    const fbCard = el('div', 'vc-callout-neutral');
    fbCard.style.marginTop = '12px';
    const fb = mon.frozenBaseline;
    const fbRow = el('div', 'vc-between');
    fbRow.append(
      el(
        'div',
        '',
        `Frozen Original Baseline (v${fb.version} · frozen ${String(fb.frozenAt).slice(0, 10)} · ${fb.asOfMarketDate}): Target ${fmtB(fb.targetMarketCap, 0)} by ${fb.targetYear} at ${fb.assumptions.terminalPe}x P/E & ${fb.assumptions.terminalNetMarginPct}% margin (MktCap then ${fmtB(fb.baselineActuals.marketCap, 1)}, Rev ${fmtB(fb.baselineActuals.ttmRevenue, 1)}). History versions preserved: ${ui.baselineHistory.length}.`
      ),
      (() => {
        const b = el('button', 'vc-btn vc-btn-sm', 'Snapshot New Version (Keep Original)');
        b.type = 'button';
        b.onclick = () => {
          const nextV = B.createFrozenBaseline(ui.data, {
            milestoneId: ui.milestoneId,
            targetMarketCap: mon.activeMilestone.targetMarketCap,
            targetYear: ui.targetYear,
            pe: ui.pe,
            netMarginPct: ui.netMarginPct
          });
          nextV.version = ui.baselineHistory.length + 1;
          ui.baselineHistory.push(nextV);
          persistUserPrefs();
          redrawAll();
        };
        return b;
      })()
    );
    fbCard.append(fbRow);
    card.append(fbCard);

    // Automated Quarterly Thesis Review + Strongest Counterargument + Invalidation Conditions
    const qrCard = el('div', 'vc-detail-card');
    qrCard.style.marginTop = '12px';
    const qrHead = el('div', 'vc-between');
    qrHead.append(el('h3', '', `Automated Quarterly Thesis Review (${mon.quarterlyReview.quarter})`));
    const qrActs = el('div', 'vc-row');
    const bCopy = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Copy Markdown');
    bCopy.type = 'button';
    bCopy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(mon.markdownReport);
        bCopy.textContent = 'Copied ✓';
        setTimeout(() => (bCopy.textContent = 'Copy Markdown'), 1800);
      } catch {
        bCopy.textContent = 'Copy Failed';
      }
    };
    const bDl = el('button', 'vc-btn vc-btn-sm', 'Export .md');
    bDl.type = 'button';
    bDl.onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([mon.markdownReport + '\n'], { type: 'text/markdown' }));
      a.download = `regn-thesis-review-${mon.quarterlyReview.quarter}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
    qrActs.append(bCopy, bDl);
    qrHead.append(qrActs);
    qrCard.append(qrHead);

    const bearBox = el('div', 'vc-callout-peak');
    bearBox.style.marginTop = '8px';
    bearBox.append(el('strong', '', 'Strongest Counterargument (Bear Case): '), document.createTextNode(mon.quarterlyReview.strongestCounterargument));
    qrCard.append(bearBox);

    const qrGrid = el('div', 'vc-detail-grid');
    qrGrid.style.marginTop = '10px';
    const mkList = (t, items) => {
      const box = el('div');
      box.append(el('strong', '', t));
      const ul = el('ul', 'vc-quant-warn-list');
      for (const x of items) ul.append(el('li', '', x));
      box.append(ul);
      return box;
    };
    qrGrid.append(
      mkList('Favorable Surprises', mon.quarterlyReview.favorableSurprises),
      mkList('Unfavorable Surprises & Risks', mon.quarterlyReview.unfavorableSurprises),
      mkList('New Verified SEC Evidence', mon.quarterlyReview.newEvidence),
      mkList('Explicit Thesis Invalidation Conditions', mon.quarterlyReview.invalidationConditions)
    );
    qrCard.append(qrGrid);
    card.append(qrCard);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 2: Milestone 2 — REGN & LLY Comparison, Decomp & Repurchase Bridge
  // -------------------------------------------------------------------------
  function renderCompareTab(mount, redrawAll) {
    const B = window.VidenBiopharma;
    const cmp = B.computeFinancialComparison(ui.data);
    const R = cmp.regn;
    const L = cmp.lly;

    const card = el('div', 'vc-detail-card');
    card.append(
      el('div', 'vc-eyebrow', 'Authoritative SEC 10-K / 10-Q GAAP History (12 Years Annual · 47 Quarters) · Zero Fabricated Values'),
      el('h3', '', 'REGN vs. LLY Institutional Financial Comparison')
    );

    // Synchronized Historical Chart Selector
    const mBar = el('div', 'vc-hstrip');
    mBar.style.marginBottom = '10px';
    const chartOpts = [
      ['revenue', 'Annual Revenue ($B)', '$B', (x) => (x.revenue ? x.revenue / 1e9 : null)],
      ['netIncome', 'GAAP Net Income ($B)', '$B', (x) => (x.netIncome ? x.netIncome / 1e9 : null)],
      ['marketCap', 'Year-End Market Cap ($B)', '$B', (x) => (x.marketCap ? x.marketCap / 1e9 : null)],
      ['rdIntensityPct', 'R&D Intensity (% Rev)', '%', (x) => x.rdIntensityPct]
    ];
    for (const [id, lbl] of chartOpts) {
      const b = el('button', 'vc-btn vc-btn-sm' + (ui.compareChartMetric === id ? ' vc-btn-primary' : ''), lbl);
      b.type = 'button';
      b.onclick = () => { ui.compareChartMetric = id; redrawAll(); };
      mBar.append(b);
    }
    card.append(mBar);

    const activeOpt = chartOpts.find((x) => x[0] === ui.compareChartMetric) || chartOpts[0];
    card.append(
      renderDualLineSvg(
        `Synchronized 12-Year Comparison: ${activeOpt[1]}`,
        [
          { label: 'REGN (Regeneron)', color: '#0f766e', points: R.annualSeries.map((x) => ({ x: x.year, y: activeOpt[3](x) })) },
          { label: 'LLY (Eli Lilly)', color: '#1b365d', points: L.annualSeries.map((x) => ({ x: x.year, y: activeOpt[3](x) })) }
        ],
        activeOpt[2]
      )
    );

    // Side-by-side Metrics Table (1/3/5/10Y CAGRs, Margins, ROIC, Valuation)
    const tbl = el('table', 'vc-mini-table');
    tbl.innerHTML = '<thead><tr><th>Metric</th><th>REGN</th><th>LLY</th></tr></thead>';
    const tb = tbl.createTBody();
    const rowsDef = [
      ['Latest Financial Basis / Filed', `${R.financialBasis} (${R.filed})`, `${L.financialBasis} (${L.filed})`],
      ['Market Cap / Enterprise Value', `${fmtB(R.marketCap, 2)} / ${fmtB(R.enterpriseValue, 2)}`, `${fmtB(L.marketCap, 2)} / ${fmtB(L.enterpriseValue, 2)}`],
      ['TTM Revenue / Operating Inc / Net Inc', `${fmtB(R.ttmRevenue, 2)} / ${fmtB(R.ttmOperatingIncome, 2)} / ${fmtB(R.ttmNetIncome, 2)}`, `${fmtB(L.ttmRevenue, 2)} / ${fmtB(L.ttmOperatingIncome, 2)} / ${fmtB(L.ttmNetIncome, 2)}`],
      ['Revenue CAGR (1Y / 3Y / 5Y / 10Y)', `${fmtPct(R.cagrs.revenue.y1)} / ${fmtPct(R.cagrs.revenue.y3)} / ${fmtPct(R.cagrs.revenue.y5)} / ${fmtPct(R.cagrs.revenue.y10)}`, `${fmtPct(L.cagrs.revenue.y1)} / ${fmtPct(L.cagrs.revenue.y3)} / ${fmtPct(L.cagrs.revenue.y5)} / ${fmtPct(L.cagrs.revenue.y10)}`],
      ['Operating Income CAGR (3Y / 5Y / 10Y)', `${fmtPct(R.cagrs.operatingIncome.y3)} / ${fmtPct(R.cagrs.operatingIncome.y5)} / ${fmtPct(R.cagrs.operatingIncome.y10)}`, `${fmtPct(L.cagrs.operatingIncome.y3)} / ${fmtPct(L.cagrs.operatingIncome.y5)} / ${fmtPct(L.cagrs.operatingIncome.y10)}`],
      ['GAAP Net Income CAGR (3Y / 5Y / 10Y)', `${fmtPct(R.cagrs.netIncome.y3)} / ${fmtPct(R.cagrs.netIncome.y5)} / ${fmtPct(R.cagrs.netIncome.y10)}`, `${fmtPct(L.cagrs.netIncome.y3)} / ${fmtPct(L.cagrs.netIncome.y5)} / ${fmtPct(L.cagrs.netIncome.y10)}`],
      ['Free Cash Flow CAGR (3Y / 5Y / 10Y)', `${fmtPct(R.cagrs.freeCashFlow.y3)} / ${fmtPct(R.cagrs.freeCashFlow.y5)} / ${fmtPct(R.cagrs.freeCashFlow.y10)}`, `${fmtPct(L.cagrs.freeCashFlow.y3)} / ${fmtPct(L.cagrs.freeCashFlow.y5)} / ${fmtPct(L.cagrs.freeCashFlow.y10)}`],
      ['Market Cap CAGR / TSR CAGR (5Y / 10Y)', `MC ${fmtPct(R.cagrs.marketCap.y5)}/${fmtPct(R.cagrs.marketCap.y10)} · TSR ${fmtPct(R.cagrs.tsr.y5)}/${fmtPct(R.cagrs.tsr.y10)}`, `MC ${fmtPct(L.cagrs.marketCap.y5)}/${fmtPct(L.cagrs.marketCap.y10)} · TSR ${fmtPct(L.cagrs.tsr.y5)}/${fmtPct(L.cagrs.tsr.y10)}`],
      ['Gross / Operating / Net Margin', `${fmtPct(R.margins.grossMarginPct)} / ${fmtPct(R.margins.operatingMarginPct)} / ${fmtPct(R.margins.netMarginPct)}`, `${fmtPct(L.margins.grossMarginPct)} / ${fmtPct(L.margins.operatingMarginPct)} / ${fmtPct(L.margins.netMarginPct)}`],
      ['R&D Intensity / SG&A Intensity', `${fmtPct(R.margins.rdIntensityPct)} / ${fmtPct(R.margins.sgaIntensityPct)}`, `${fmtPct(L.margins.rdIntensityPct)} / ${fmtPct(L.margins.sgaIntensityPct)}`],
      ['FCF Conversion / ROIC / 3Y Inc. ROIC', `${fmtPct(R.margins.fcfConversionPct)} / ${fmtPct(R.margins.roicPct)} / ${fmtPct(R.margins.incrementalRoic3yPct)}`, `${fmtPct(L.margins.fcfConversionPct)} / ${fmtPct(L.margins.roicPct)} / ${fmtPct(L.margins.incrementalRoic3yPct)}`],
      ['Trailing P/E (Hist %ile) / EV/Rev / EV/EBIT', `${fmtX(R.valuation.pe)} (P${R.valuation.historicalPePercentilePct ?? '—'}) / ${fmtX(R.valuation.evToRevenue)} / ${fmtX(R.valuation.evToEbit)}`, `${fmtX(L.valuation.pe)} (P${L.valuation.historicalPePercentilePct ?? '—'}) / ${fmtX(L.valuation.evToRevenue)} / ${fmtX(L.valuation.evToEbit)}`],
      ['EV/FCF / Price/FCF', `${fmtX(R.valuation.evToFcf)} / ${fmtX(R.valuation.priceToFcf)}`, `${fmtX(L.valuation.evToFcf)} / ${fmtX(L.valuation.priceToFcf)}`]
    ];
    for (const [k, rv, lv] of rowsDef) {
      const tr = tb.insertRow();
      tr.append(el('td', '', k), el('td', '', rv), el('td', '', lv));
    }
    const sc = el('div', 'vc-table-scroll');
    sc.style.marginTop = '12px';
    sc.append(tbl);
    card.append(sc);

    // Valuation Decomposition (LMDI exact) + Separate Repurchase EPS Bridge
    const dHead = el('div', 'vc-between');
    dHead.style.marginTop = '14px';
    dHead.append(el('h3', '', 'Market Cap Valuation Decomposition & Separate Share Repurchase Bridge'));
    const spanToggle = el('div', 'vc-row');
    for (const sp of ['5y', '10y']) {
      const b = el('button', 'vc-btn vc-btn-sm' + (ui.decompSpan === sp ? ' vc-btn-primary' : ''), sp.toUpperCase());
      b.type = 'button';
      b.onclick = () => { ui.decompSpan = sp; redrawAll(); };
      spanToggle.append(b);
    }
    dHead.append(spanToggle);
    card.append(dHead);

    const dGrid = el('div', 'vc-detail-grid');
    for (const [label, pack] of [
      [`REGN (${ui.decompSpan.toUpperCase()})`, ui.decompSpan === '5y' ? cmp.decompositions.regn5y : cmp.decompositions.regn10y],
      [`LLY (${ui.decompSpan.toUpperCase()})`, ui.decompSpan === '5y' ? cmp.decompositions.lly5y : cmp.decompositions.lly10y]
    ]) {
      const box = el('div', 'vc-detail-card');
      box.append(el('h3', '', `${label} · ${pack?.window || ''}`));
      if (!pack || !pack.valuationDecomp?.valid) {
        box.append(el('p', 'vc-muted', pack?.valuationDecomp?.reason || 'Decomposition unavailable for selected span.'));
      } else {
        const vd = pack.valuationDecomp;
        const rb = pack.repurchaseBridge;
        const dtbl = el('table', 'vc-mini-table');
        dtbl.innerHTML = '<thead><tr><th>Driver (LMDI Exact)</th><th>$ Impact</th><th>Log Share</th></tr></thead>';
        const dtb = dtbl.createTBody();
        for (const [lbl, dl, sh] of [
          ['1. Revenue Growth', fmtSignedB(vd.allocatedDollars.revenueUsd, 1), fmtPct(vd.allocatedLogSharesPct.revenuePct)],
          ['2. Net Margin Change', fmtSignedB(vd.allocatedDollars.marginUsd, 1), fmtPct(vd.allocatedLogSharesPct.marginPct)],
          ['   Subtotal: Earnings Growth', fmtSignedB(vd.allocatedDollars.earningsTotalUsd, 1), fmtPct(vd.allocatedLogSharesPct.earningsTotalPct)],
          ['3. P/E Multiple Expansion/Comp', fmtSignedB(vd.allocatedDollars.multipleUsd, 1), fmtPct(vd.allocatedLogSharesPct.multiplePct)],
          ['Total Market Cap Change', fmtSignedB(vd.totalDeltaUsd, 1), fmtPct(vd.totalReturnPct, 1, true)]
        ]) {
          const tr = dtb.insertRow();
          tr.append(el('td', '', lbl), el('td', '', dl), el('td', '', sh));
        }
        const dsc = el('div', 'vc-table-scroll');
        dsc.append(dtbl);
        box.append(dsc);
        box.append(
          el(
            'p',
            'vc-muted',
            `Explicit interaction term (before LMDI allocation): ${fmtSignedB(vd.unallocatedComponents.interactionUsd, 1)}.`
          )
        );
        if (rb && rb.valid) {
          const br = el('div', 'vc-callout-neutral');
          br.style.marginTop = '8px';
          br.append(
            el('strong', '', 'Separate Repurchase EPS & Share-Price Bridge: '),
            document.createTextNode(
              `EPS $${rb.startEps} → $${rb.endEps} (${fmtPct(rb.epsGrowthPct, 1, true)}): Net Income contributed ${rb.niContributionPerShare >= 0 ? '+' : ''}$${rb.niContributionPerShare}/sh; Share count change (${fmtPct(rb.shareCountChangePct, 1, true)}) contributed ${rb.shareCountContributionPerShare >= 0 ? '+' : ''}$${rb.shareCountContributionPerShare}/sh.` +
                (rb.priceBridge ? ` Share price ${fmtPct(rb.priceBridge.priceGrowthPct, 1, true)} vs. Market Cap ${fmtPct(rb.priceBridge.marketCapGrowthPct, 1, true)} (buyback per-share boost ${fmtPct(rb.priceBridge.shareCountBoostToPricePct, 1, true)} — NOT treated as market cap creation).` : '')
            )
          );
          box.append(br);
        }
      }
      dGrid.append(box);
    }
    card.append(dGrid);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 3: Milestone 3 — Historical Lilly Time Machine
  // -------------------------------------------------------------------------
  function renderTimeMachineTab(mount, redrawAll) {
    const B = window.VidenBiopharma;
    const tm = B.computeLillyTimeMachine(ui.data, ui.tmYear);

    const card = el('div', 'vc-detail-card');
    card.append(
      el('div', 'vc-eyebrow', tm.pointInTimeGuarantee),
      el('h3', '', `Historical Lilly Time Machine: Today’s REGN vs. ${tm.selectedSnapshot.id} Eli Lilly`)
    );

    // Snapshot Year Pills
    const bar = el('div', 'vc-hstrip');
    bar.style.marginBottom = '12px';
    for (const s of tm.availableSnapshots) {
      const b = el('button', 'vc-btn vc-btn-sm' + (String(s.id) === String(ui.tmYear) ? ' vc-btn-primary' : ''), `LLY ${s.id} (${fmtB(s.marketCap, 0)})`);
      b.type = 'button';
      b.onclick = () => { ui.tmYear = String(s.id); redrawAll(); };
      bar.append(b);
    }
    card.append(bar);

    // 3 Scale-Matching Answers
    const sm = tm.scaleMatches;
    const kpis = el('div', 'vc-thesis-kpis');
    for (const [l, v, sub] of [
      ['When did LLY match REGN Revenue?', sm.revenueMatch ? `LLY ${sm.revenueMatch.id} (${fmtB(sm.revenueMatch.value, 1)})` : '—', `REGN today: ${fmtB(tm.regnNow.revenue, 2)} (${sm.revenueMatch ? sm.revenueMatch.financialBasis : ''})`],
      ['When did LLY match REGN Net Income?', sm.netIncomeMatch ? `LLY ${sm.netIncomeMatch.id} (${fmtB(sm.netIncomeMatch.value, 2)})` : '—', `REGN today: ${fmtB(tm.regnNow.netIncome, 2)} GAAP TTM`],
      ['When did LLY last match REGN Mkt Cap?', sm.lastYearAtOrNearRegnMcap ? `${sm.lastYearAtOrNearRegnMcap.year} (${fmtB(sm.lastYearAtOrNearRegnMcap.marketCap, 1)})` : '—', `REGN today: ${fmtB(tm.regnNow.marketCap, 1)} (closest snap: ${sm.marketCapMatch?.id || '—'})`],
      ['LLY Growth After ' + tm.selectedSnapshot.id + ' (→2026)', tm.subsequentToLatest.valid ? `${tm.subsequentToLatest.ratios.marketCapMultiple}x Mkt Cap` : 'Neg Base NI', tm.subsequentToLatest.valid ? `${tm.subsequentToLatest.allocatedLogSharesPct.earningsTotalPct}% earnings · ${tm.subsequentToLatest.allocatedLogSharesPct.multiplePct}% multiple` : 'See 2020+ snapshot']
    ]) {
      const k = el('div', 'vc-kpi-card');
      k.append(el('div', 'vc-kpi-label', l), el('div', 'vc-kpi-value', v), el('div', 'vc-kpi-sub', sub));
      kpis.append(k);
    }
    card.append(kpis);

    // Side-by-side Table + Operational Changes
    const grid = el('div', 'vc-detail-grid');
    grid.style.marginTop = '12px';

    const left = el('div', 'vc-detail-card');
    left.append(
      el('h3', '', `REGN (2026) vs. LLY (${tm.selectedSnapshot.id} · ${tm.selectedSnapshot.financialBasis})`),
      el('p', 'vc-muted', `Strictly filed <= ${tm.selectedSnapshot.asOfDate} (LLY filed ${tm.selectedSnapshot.filed}).`)
    );
    const tbl = el('table', 'vc-mini-table');
    tbl.innerHTML = `<thead><tr><th>Metric</th><th>REGN Today</th><th>LLY ${tm.selectedSnapshot.id}</th></tr></thead>`;
    const tb = tbl.createTBody();
    for (const r of tm.metricRows) {
      const tr = tb.insertRow();
      tr.append(el('td', '', r.label), el('td', '', fmtMetric(r.regn, r.fmt)), el('td', '', fmtMetric(r.lly, r.fmt)));
    }
    const sc = el('div', 'vc-table-scroll');
    sc.append(tbl);
    left.append(sc);

    const right = el('div', 'vc-detail-card');
    right.append(el('h3', '', `What Changed at Lilly (${tm.selectedSnapshot.id} → 2026)`));
    const ul = el('ul', 'vc-quant-warn-list');
    for (const line of tm.operationalChanges) ul.append(el('li', '', line));
    right.append(ul);

    const pBox = el('div', 'vc-callout-neutral');
    pBox.style.marginTop = '10px';
    pBox.append(
      el('strong', '', `LLY ${tm.selectedSnapshot.id} Commercial Products & Contemporaneous Pipeline: `),
      document.createTextNode(`${(tm.selectedSnapshot.majorProducts || []).join(', ')}. ${tm.selectedSnapshot.pipelineStageNote || ''}`)
    );
    right.append(pBox);

    // Scale-Aligned Trajectory Chart (t = 0 from LLY matching year vs REGN t = 0!)
    const aligned = tm.scaleAlignedTrajectory;
    const alWrap = el('div');
    alWrap.style.marginTop = '12px';
    alWrap.append(
      renderDualLineSvg(
        `Scale-Aligned Trajectory: LLY Starting at ${aligned.alignStartYear} (t=0) vs. REGN Today (t=0)`,
        [
          { label: `LLY Market Cap from ${aligned.alignStartYear} (t+yrs)`, color: '#1b365d', points: aligned.llySeries.map((x) => ({ x: x.tYears, y: x.marketCap ? x.marketCap / 1e9 : null })) },
          { label: 'REGN Today (t=0 anchor)', color: '#0f766e', points: [{ x: 0, y: aligned.regnStart.marketCap / 1e9 }, { x: 0.2, y: aligned.regnStart.marketCap / 1e9 }] }
        ],
        '$B'
      )
    );
    right.append(alWrap);

    grid.append(left, right);
    card.append(grid);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 4: Milestone 4 — Reverse Valuation Engine, Heatmap & Reverse DCF
  // -------------------------------------------------------------------------
  function renderReverseTab(mount, redrawAll) {
    const B = window.VidenBiopharma;
    const snap = ui.data.companies.REGN.latestSnapshot;
    const milestones = B.buildMilestoneDefinitions(ui.data);

    const card = el('div', 'vc-detail-card');
    card.append(
      el('div', 'vc-eyebrow', 'Identity: Market Capitalization = Revenue × Net Margin × P/E · Plus FCFF Reverse DCF (EV vs. Equity)'),
      el('h3', '', 'Reverse Valuation Engine & Milestone Target Cards')
    );

    // Editable Terminal Assumptions
    const ctrl = el('div', 'vc-quant-controls');
    const mkSel = (lbl, arr, cur, suffix, cb) => {
      const w = el('label', 'vc-field', lbl);
      const s = el('select', 'vc-select');
      s.style.cssText = 'min-height:32px;padding:4px 8px;font-size:12.5px';
      for (const v of arr) s.append(new Option(`${v}${suffix}`, String(v), false, v === cur));
      s.onchange = () => { cb(Number(s.value)); persistUserPrefs(); redrawAll(); };
      w.append(s);
      ctrl.append(w);
    };
    mkSel('Terminal P/E', B.HEATMAP_PE_AXIS, ui.pe, 'x', (v) => { ui.pe = v; });
    mkSel('Net Margin', B.HEATMAP_MARGIN_AXIS, ui.netMarginPct, '%', (v) => { ui.netMarginPct = v; });
    mkSel('Target Year', B.TARGET_YEARS, ui.targetYear, '', (v) => { ui.targetYear = v; });
    card.append(ctrl);

    // All 9 Milestone Target Cards
    const mGrid = el('div', 'vc-bio-milestone-grid');
    for (const m of milestones) {
      const box = el('div', 'vc-bio-milestone-card' + (m.id === ui.milestoneId ? ' active' : ''));
      box.style.cursor = m.available === false ? 'default' : 'pointer';
      if (m.available !== false) {
        box.onclick = () => { ui.milestoneId = m.id; persistUserPrefs(); redrawAll(); };
      }
      box.append(el('div', 'vc-kpi-label', m.label));
      if (m.available === false) {
        box.append(el('div', 'vc-kpi-value', 'Pending'), el('div', 'vc-kpi-sub', m.pendingReason || 'Awaiting market close'));
      } else {
        const rv = B.computeReverseTarget(m.targetMarketCap, {
          pe: ui.pe,
          netMarginPct: ui.netMarginPct,
          targetYear: ui.targetYear,
          currentMarketCap: snap.marketCap,
          currentRevenue: snap.revenue,
          currentNetIncome: snap.netIncome,
          currentShares: snap.sharesOutstanding,
          scenarioRevCagrPct: ui.scenarios?.base?.revCagrPct || 8
        });
        box.append(
          el('div', 'vc-kpi-value', fmtB(m.targetMarketCap, 0)),
          el('div', 'vc-kpi-sub', `Req Rev ${fmtB(rv.requiredRevenue, 1)} (${rv.requiredRevCagrPct}% CAGR) · NI ${fmtB(rv.requiredNetIncome, 1)}`),
          el('div', 'vc-kpi-sub', `Gap ${fmtB(rv.remainingDollarGap, 0)} (+${rv.remainingPctGap}%) · Est Yr ${rv.estimatedAchievementYear || '>2080'}`),
          el('div', 'vc-kpi-sub', `Implied Px: $${rv.shareScenarios[0].impliedPrice} (0% BB) / $${rv.shareScenarios[2].impliedPrice} (-20% sh)`)
        );
      }
      mGrid.append(box);
    }
    card.append(mGrid);

    // 2D Interactive Sensitivity Heatmap for Active Milestone
    const activeM = milestones.find((x) => x.id === ui.milestoneId && x.available !== false) || milestones[2];
    const hm = B.computeSensitivityHeatmap(activeM.targetMarketCap, {
      targetYear: ui.targetYear,
      currentMarketCap: snap.marketCap,
      currentRevenue: snap.revenue,
      currentNetIncome: snap.netIncome
    });

    const hmCard = el('div', 'vc-detail-card');
    hmCard.style.marginTop = '12px';
    hmCard.append(
      el('h3', '', `Sensitivity Heatmap for ${activeM.label} (${fmtB(activeM.targetMarketCap, 0)}) by ${ui.targetYear}`),
      el('p', 'vc-muted', 'Each cell shows Required Annual Revenue ($B) and Required Revenue CAGR from REGN’s current $16.9B TTM base.')
    );
    const hTbl = el('table', 'vc-mini-table vc-bio-heatmap');
    const thead = document.createElement('thead');
    const hr = thead.insertRow();
    hr.append(el('th', '', 'Net Margin \\ P/E'));
    for (const p of hm.peAxis) hr.append(el('th', '', `${p}x`));
    hTbl.append(thead);
    const htb = hTbl.createTBody();
    for (const row of hm.rows) {
      const tr = htb.insertRow();
      tr.append(el('th', '', `${row.netMarginPct}%`));
      for (const c of row.cells) {
        const td = el('td', '', `$${c.requiredRevenueB}B (${c.requiredRevCagrPct}%)`);
        if (c.requiredRevCagrPct <= 8) td.classList.add('vc-hm-easy');
        else if (c.requiredRevCagrPct <= 13) td.classList.add('vc-hm-mid');
        else td.classList.add('vc-hm-hard');
        if (c.pe === ui.pe && c.netMarginPct === ui.netMarginPct) td.classList.add('vc-hm-selected');
        td.style.cursor = 'pointer';
        td.onclick = () => { ui.pe = c.pe; ui.netMarginPct = c.netMarginPct; persistUserPrefs(); redrawAll(); };
        tr.append(td);
      }
    }
    const hsc = el('div', 'vc-table-scroll');
    hsc.append(hTbl);
    hmCard.append(hsc);
    card.append(hmCard);

    // Reverse FCFF DCF (EV vs Equity Value, Excess Cash, WACC, Terminal Growth)
    const dcfCard = el('div', 'vc-detail-card');
    dcfCard.style.marginTop = '12px';
    dcfCard.append(
      el('div', 'vc-eyebrow', 'Enterprise Value vs. Equity Value · FCFF vs. FCFE · Zero Double-Counting of Cash or Interest Income'),
      el('h3', '', `Reverse FCFF DCF for ${activeM.label} (${fmtB(activeM.targetMarketCap, 0)})`)
    );
    const dcfCtrl = el('div', 'vc-quant-controls');
    const addInp = (lbl, val, min, max, step, cb) => {
      const w = el('label', 'vc-field', lbl);
      const inp = el('input', 'vc-input');
      inp.type = 'number';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(val);
      inp.style.cssText = 'min-height:32px;padding:4px 7px;width:78px';
      inp.onchange = () => { const v = Number(inp.value); if (Number.isFinite(v)) { cb(v); redrawAll(); } };
      w.append(inp);
      dcfCtrl.append(w);
    };
    addInp('WACC %', ui.dcfWacc, 5, 16, 0.5, (v) => { ui.dcfWacc = v; });
    addInp('Term g %', ui.dcfTermG, 0, 6, 0.25, (v) => { ui.dcfTermG = v; });
    addInp('Term OpM %', ui.dcfTermOpMargin, 15, 55, 1, (v) => { ui.dcfTermOpMargin = v; });
    dcfCard.append(dcfCtrl);

    const dcf = B.computeReverseDcf(activeM.targetMarketCap, {
      baseRevenue: snap.revenue,
      totalDebt: snap.totalDebt,
      totalCashAndInvestments: snap.cashAndInvestments,
      startOpMarginPct: snap.operatingMarginPct,
      waccPct: ui.dcfWacc,
      terminalGrowthPct: ui.dcfTermG,
      terminalOpMarginPct: ui.dcfTermOpMargin
    });
    if (!dcf.valid) {
      dcfCard.append(el('p', 'vc-num-warn', dcf.reason));
    } else {
      dcfCard.append(
        el('p', 'vc-muted', dcf.doubleCountingGuard),
        (() => {
          const dk = el('div', 'vc-thesis-kpis');
          for (const [l, v, s] of [
            ['Implied 10Y Rev CAGR', fmtPct(dcf.impliedRevenueCagrPct), `Required to justify ${activeM.label} equity value`],
            ['Target Enterprise Value', fmtB(dcf.targetEnterpriseValue, 1), `Target MktCap ${fmtB(dcf.targetMarketCap, 1)} + Net Debt ${fmtSignedB(dcf.inputs.netDebt, 1)}`],
            ['Excess Cash Bridge', fmtB(dcf.inputs.excessCash, 1), `Cash & Inv ${fmtB(dcf.inputs.totalCash, 1)} − Op Reserve ${fmtB(dcf.inputs.operatingCashNeed, 1)}`],
            ['PV Explicit / PV Terminal', `${fmtB(dcf.pvExplicitFcff, 1)} / ${fmtB(dcf.pvTerminalValue, 1)}`, `Terminal weight: ${dcf.terminalWeightPct}% of EV`]
          ]) {
            const k = el('div', 'vc-kpi-card');
            k.append(el('div', 'vc-kpi-label', l), el('div', 'vc-kpi-value', v), el('div', 'vc-kpi-sub', s));
            dk.append(k);
          }
          return dk;
        })()
      );
    }
    card.append(dcfCard);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 5: Milestone 5 — Bottom-Up Product Model & Accounting Reconciliation
  // -------------------------------------------------------------------------
  function renderProductsTab(mount, redrawAll) {
    const B = window.VidenBiopharma;
    const isRegn = ui.productCompany === 'REGN';
    const franchises = isRegn ? ui.regnFranchises : ui.llyFranchises;
    const proj = B.projectBottomUpModel(ui.productCompany, franchises, {
      sanofiProfitSharePct: ui.sanofiPostSharePct,
      terminalPe: ui.pe
    });

    const card = el('div', 'vc-detail-card');
    const head = el('div', 'vc-between');
    const titleBox = el('div');
    titleBox.append(
      el('div', 'vc-eyebrow', 'Bottom-Up Commercial Transmission (2026–2050) · Strict GAAP / Partner Accounting Reconciliation'),
      el('h3', '', `${ui.productCompany} Product-Level Franchise Model (${franchises.length} Franchises)`)
    );
    const sw = el('div', 'vc-row');
    for (const sym of ['REGN', 'LLY']) {
      const b = el('button', 'vc-btn vc-btn-sm' + (ui.productCompany === sym ? ' vc-btn-primary' : ''), sym);
      b.type = 'button';
      b.onclick = () => { ui.productCompany = sym; redrawAll(); };
      sw.append(b);
    }
    const bReset = el('button', 'vc-btn vc-btn-sm', 'Reset Defaults');
    bReset.type = 'button';
    bReset.onclick = () => {
      ui.regnFranchises = B.DEFAULT_REGN_FRANCHISES.map((f) => ({ ...f }));
      ui.llyFranchises = B.DEFAULT_LLY_FRANCHISES.map((f) => ({ ...f }));
      ui.sanofiPostSharePct = 44;
      redrawAll();
    };
    sw.append(bReset);
    head.append(titleBox, sw);
    card.append(head);

    // Reconciliation disclosures (Sanofi dev balance Q3 2026, Oct 2026 $1B non-recurring upfront, no double counting!)
    const recBox = el('div', 'vc-callout-peak');
    recBox.style.margin = '10px 0';
    recBox.append(el('strong', '', 'Accounting Reconciliation Guardrails:'));
    const ul = el('ul', 'vc-quant-warn-list');
    for (const note of proj.reconciliationNotes) ul.append(el('li', '', note));
    recBox.append(ul);
    card.append(recBox);

    if (isRegn) {
      const ctrl = el('div', 'vc-quant-controls');
      const w = el('label', 'vc-field', 'Post-Q3 2026 Sanofi Profit Share % (Non-Permanent Assumption)');
      const inp = el('input', 'vc-input');
      inp.type = 'number';
      inp.min = '25';
      inp.max = '55';
      inp.step = '1';
      inp.value = String(ui.sanofiPostSharePct);
      inp.style.cssText = 'min-height:32px;padding:4px 7px;width:78px';
      inp.onchange = () => { ui.sanofiPostSharePct = Number(inp.value) || 44; redrawAll(); };
      w.append(inp);
      ctrl.append(w);
      card.append(ctrl);
    }

    // Reconciliation KPIs
    const kpis = el('div', 'vc-thesis-kpis');
    for (const [l, v, s] of [
      ['2026 Recurring Rev', fmtB(proj.summary.recurring2026B, 2), isRegn ? `Excludes $${proj.summary.oneTime2026B.toFixed(1)}B Q4 Sanofi upfront` : 'Consolidated corporate sales'],
      ['Partner-Recorded Global (2026)', fmtB(proj.summary.partnerGlobal2026B, 2), 'Sanofi Dupixent/Kevzara + Bayer ex-US (NOT in top line)'],
      ['2035 Reconciled Rev', fmtB(proj.summary.recurring2035B, 2), `2026→2035 Recurring CAGR: ${fmtPct(proj.summary.recurringCagr2026To2035Pct)}`],
      ['2035 Implied Mkt Cap', fmtB(proj.summary.mcap2035B, 1), `NI ${fmtB(proj.summary.netIncome2035B, 2)} at ${ui.pe}x P/E`]
    ]) {
      const k = el('div', 'vc-kpi-card');
      k.append(el('div', 'vc-kpi-label', l), el('div', 'vc-kpi-value', v), el('div', 'vc-kpi-sub', s));
      kpis.append(k);
    }
    card.append(kpis);

    // Editable Franchise Table
    const fTbl = el('table', 'vc-mini-table');
    fTbl.innerHTML =
      '<thead><tr><th>Franchise &amp; Accounting Mode</th><th>2026 Global ($B)</th><th>Peak Global ($B)</th><th>PTRS</th><th>Launch</th><th>LOE Yr</th><th>2035 Recog ($B)</th></tr></thead>';
    const ftb = fTbl.createTBody();
    const y35 = proj.yearly.find((y) => y.year === 2035);
    for (const f of franchises) {
      const tr = ftb.insertRow();
      const tdN = tr.insertCell();
      tdN.style.whiteSpace = 'normal';
      tdN.append(el('strong', '', f.name), el('div', 'vc-muted', `${f.status} · Mode: ${f.accountingMode}`));

      const mkNum = (val, min, max, step, onChg) => {
        const td = tr.insertCell();
        const inp = el('input', 'vc-input');
        inp.type = 'number';
        inp.min = String(min);
        inp.max = String(max);
        inp.step = String(step);
        inp.value = String(val);
        inp.style.cssText = 'min-height:28px;padding:2px 5px;width:66px;font-size:12px';
        inp.onchange = () => { const n = Number(inp.value); if (Number.isFinite(n)) { onChg(n); redrawAll(); } };
        td.append(inp);
      };

      tr.append(el('td', '', `$${(f.base2026GlobalSalesB || 0).toFixed(2)}B`));
      mkNum(f.peakGlobalSalesB, 0, 80, 0.5, (v) => { f.peakGlobalSalesB = v; });
      mkNum(f.ptrs, 0, 1, 0.05, (v) => { f.ptrs = v; });
      mkNum(f.launchYear, 2010, 2045, 1, (v) => { f.launchYear = v; });
      mkNum(f.loeYear, 2025, 2050, 1, (v) => { f.loeYear = v; });
      const r35 = y35?.byFranchise?.[f.id]?.recognizedRevB ?? 0;
      tr.append(el('td', r35 >= 3 ? 'vc-num-good' : '', `$${r35.toFixed(2)}B`));
    }
    const fsc = el('div', 'vc-table-scroll');
    fsc.style.marginTop = '12px';
    fsc.append(fTbl);
    card.append(fsc);

    // Selected Annual Projection Checkpoints (2026..2050)
    const yTbl = el('table', 'vc-mini-table');
    yTbl.innerHTML =
      '<thead><tr><th>Year</th><th>Partner Global</th><th>Direct Prod</th><th>Collab Recog</th><th>Recurring Rev</th><th>One-Time</th><th>Op Margin</th><th>Net Inc</th><th>Implied MktCap</th></tr></thead>';
    const ytb = yTbl.createTBody();
    for (const y of proj.yearly.filter((r) => [2026, 2027, 2028, 2030, 2032, 2035, 2040, 2045, 2050].includes(r.year))) {
      const tr = ytb.insertRow();
      tr.append(
        el('td', '', String(y.year)),
        el('td', 'vc-muted', fmtB(y.partnerRecordedGlobalSalesB, 1)),
        el('td', '', fmtB(y.directProductRevenueB, 1)),
        el('td', '', fmtB(y.collaborationRevenueB, 1)),
        el('td', '', fmtB(y.recurringRevenueB, 2)),
        el('td', y.oneTimeCollaborationRevenueB > 0 ? 'vc-num-warn' : 'vc-muted', fmtB(y.oneTimeCollaborationRevenueB, 1)),
        el('td', '', fmtPct(y.operatingMarginPct)),
        el('td', '', fmtB(y.netIncomeB, 2)),
        el('td', '', fmtB(y.impliedMarketCapB, 1))
      );
    }
    const ysc = el('div', 'vc-table-scroll');
    ysc.style.marginTop = '12px';
    ysc.append(yTbl);
    card.append(ysc);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 6: Milestone 6 — Pharmaceutical R&D Productivity Dashboard
  // -------------------------------------------------------------------------
  function renderRdTab(mount, redrawAll) {
    const B = window.VidenBiopharma;
    const rd = B.computeRdProductivity(ui.data, {
      lagYears: ui.rdLagYears,
      regnFranchises: ui.regnFranchises,
      llyFranchises: ui.llyFranchises
    });

    const card = el('div', 'vc-detail-card');
    const head = el('div', 'vc-between');
    const titleBox = el('div');
    titleBox.append(
      el('div', 'vc-eyebrow', 'SEC R&D & Acquired IPR&D History · Live ClinicalTrials.gov v2 Pipeline · PTRS NPV'),
      el('h3', '', `Pharmaceutical R&D Productivity (Commercialization Lag: ${rd.lagYears} Years)`)
    );
    const lagBar = el('div', 'vc-row');
    for (const lg of [3, 5, 7, 10]) {
      const b = el('button', 'vc-btn vc-btn-sm' + (ui.rdLagYears === lg ? ' vc-btn-primary' : ''), `${lg}Y Lag`);
      b.type = 'button';
      b.onclick = () => { ui.rdLagYears = lg; redrawAll(); };
      lagBar.append(b);
    }
    head.append(titleBox, lagBar);
    card.append(head);

    const disc = el('div', 'vc-callout-neutral');
    disc.style.margin = '10px 0';
    disc.textContent = rd.methodologicalDisclaimer;
    card.append(disc);

    // Side-by-side R&D Productivity Table
    const tbl = el('table', 'vc-mini-table');
    tbl.innerHTML = '<thead><tr><th>R&amp;D Productivity Metric</th><th>REGN</th><th>LLY</th></tr></thead>';
    const tb = tbl.createTBody();
    const R = rd.regn;
    const L = rd.lly;
    for (const [lbl, rv, lv] of [
      ['Latest Annual R&D Spend / % of Sales', `${fmtB(R.latestRdB, 2)} (${fmtPct(R.latestRdIntensityPct)})`, `${fmtB(L.latestRdB, 2)} (${fmtPct(L.latestRdIntensityPct)})`],
      ['Cumulative 3Y / 5Y / 10Y R&D', `${fmtB(R.cumulativeRdB.y3, 1)} / ${fmtB(R.cumulativeRdB.y5, 1)} / ${fmtB(R.cumulativeRdB.y10, 1)}`, `${fmtB(L.cumulativeRdB.y3, 1)} / ${fmtB(L.cumulativeRdB.y5, 1)} / ${fmtB(L.cumulativeRdB.y10, 1)}`],
      ['5Y Split: Internal R&D vs. Acquired IPR&D', `${fmtB(R.internalVsAcquired5yB.internalRdB, 1)} internal / ${fmtB(R.internalVsAcquired5yB.acquiredIprdB, 1)} acq.`, `${fmtB(L.internalVsAcquired5yB.internalRdB, 1)} internal / ${fmtB(L.internalVsAcquired5yB.acquiredIprdB, 1)} acq.`],
      [`Incremental Revenue / Lagged ${rd.lagYears}Y R&D`, `${R.incrementalRevenuePerLaggedRd ?? '—'}x (window ${fmtB(R.laggedRdWindowB, 1)})`, `${L.incrementalRevenuePerLaggedRd ?? '—'}x (window ${fmtB(L.laggedRdWindowB, 1)})`],
      [`Incremental EBIT / Lagged ${rd.lagYears}Y R&D`, `${R.incrementalEbitPerLaggedRd ?? '—'}x`, `${L.incrementalEbitPerLaggedRd ?? '—'}x`],
      ['Billion-Dollar Commercial Franchises', String(R.billionDollarFranchises), String(L.billionDollarFranchises)],
      ['% Revenue from Launches <=5 Years', fmtPct(R.pctRevFromRecent5yLaunches), fmtPct(L.pctRevFromRecent5yLaunches)],
      ['Revenue Concentration (HHI / Top Franchise)', `${R.revenueConcentrationHhi} / ${fmtPct(R.topFranchiseSharePct)}`, `${L.revenueConcentrationHhi} / ${fmtPct(L.topFranchiseSharePct)}`],
      ['Risk-Adjusted Pipeline NPV (PTRS, 9% WACC)', fmtB(R.riskAdjustedPipelineNpvB, 1), fmtB(L.riskAdjustedPipelineNpvB, 1)],
      ['LOE Revenue Replacement Ratio (<=2033 Expiring)', `${R.revenueReplacementRatio ?? '—'}x ($${R.replacementRev35B}B vs $${R.expiringBy2033Rev26B}B)`, `${L.revenueReplacementRatio ?? '—'}x ($${L.replacementRev35B}B vs $${L.expiringBy2033Rev26B}B)`],
      ['Internal vs. External/Hybrid Tracked Programs', `${R.originSplit.internalCount} internal / ${R.originSplit.externalOrHybridCount} ext/collab`, `${L.originSplit.internalCount} internal / ${L.originSplit.externalOrHybridCount} ext/collab`],
      ['ClinicalTrials.gov Active Sponsored Trials', String(R.clinicalTrials?.totalActiveStudies || '—'), String(L.clinicalTrials?.totalActiveStudies || '—')]
    ]) {
      const tr = tb.insertRow();
      tr.append(el('td', '', lbl), el('td', '', rv), el('td', '', lv));
    }
    const sc = el('div', 'vc-table-scroll');
    sc.append(tbl);
    card.append(sc);

    // ClinicalTrials.gov Stage & Therapeutic Area Breakdown
    const ctGrid = el('div', 'vc-detail-grid');
    ctGrid.style.marginTop = '12px';
    for (const [sym, ct] of [['REGN', R.clinicalTrials], ['LLY', L.clinicalTrials]]) {
      const box = el('div', 'vc-detail-card');
      box.append(
        el('h3', '', `${sym} Active Clinical Pipeline (${ct?.totalActiveStudies || 0} Trials)`),
        el('p', 'vc-muted', `ClinicalTrials.gov v2 (sampled ${ct?.sampledStudies || 0} active trials · retrieved ${String(ct?.retrievedAt || '').slice(0, 10)})`)
      );
      if (ct && ct.byPhase) {
        const pStrip = el('div', 'vc-prov-strip');
        pStrip.style.marginBottom = '8px';
        for (const [k, v] of Object.entries(ct.byPhase)) {
          if (v > 0) pStrip.append(el('span', 'vc-badge', `${k.replace('_', '/')}: ${v}`));
        }
        box.append(pStrip);
      }
      if (ct && ct.byTherapeuticArea) {
        const taTbl = el('table', 'vc-mini-table');
        taTbl.innerHTML = '<thead><tr><th>Therapeutic Area</th><th>Active Trials</th></tr></thead>';
        const ttb = taTbl.createTBody();
        for (const [ta, cnt] of Object.entries(ct.byTherapeuticArea).sort((a, b) => b[1] - a[1])) {
          const tr = ttb.insertRow();
          tr.append(el('td', '', ta), el('td', '', String(cnt)));
        }
        box.append(taTbl);
      }
      ctGrid.append(box);
    }
    card.append(ctGrid);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 7: Milestone 7 — Interactive Scenarios, Gap Bridge & 15 Shocks
  // -------------------------------------------------------------------------
  function renderScenariosTab(mount, redrawAll) {
    const B = window.VidenBiopharma;
    const snap = ui.data.companies.REGN.latestSnapshot;
    const activeScen = ui.scenarios[ui.scenarioId] || ui.scenarios.base;
    const td = B.runTopDownScenario(activeScen, {
      rev2027ConsensusB: ui.rev2027ConsensusB,
      rev2026RecurringB: snap.revenue / 1e9,
      sharesM: snap.sharesOutstanding / 1e6
    });
    const bu = B.projectBottomUpModel('REGN', ui.regnFranchises, {
      sanofiProfitSharePct: ui.sanofiPostSharePct,
      terminalPe: activeScen.terminalPe
    });
    const gap = B.compareTopDownVsBottomUp(td, bu);
    const shocks = B.evaluateScenarioShocks(ui.regnFranchises, { sanofiProfitSharePct: ui.sanofiPostSharePct });

    const card = el('div', 'vc-detail-card');
    card.append(
      el('div', 'vc-eyebrow', 'Illustrative Starting Assumptions (Not Forecasts) · Provisional 2027 Consensus $20.38B Anchor'),
      el('h3', '', 'Interactive Scenario Engine & Marginal Value Shocks')
    );

    // Scenario Selector Pills
    const sBar = el('div', 'vc-hstrip');
    sBar.style.marginBottom = '10px';
    for (const [id, sc] of Object.entries(ui.scenarios)) {
      const b = el(
        'button',
        'vc-btn vc-btn-sm' + (ui.scenarioId === id ? ' vc-btn-primary' : ''),
        `${sc.label} (${sc.revCagrPct}% / ${sc.targetNetMargin2035Pct}% / ${sc.terminalPe}x)`
      );
      b.type = 'button';
      b.onclick = () => { ui.scenarioId = id; redrawAll(); };
      sBar.append(b);
    }
    card.append(sBar);

    // Editable Scenario Parameters
    const ctrl = el('div', 'vc-quant-controls');
    const addN = (lbl, val, min, max, step, cb) => {
      const w = el('label', 'vc-field', lbl);
      const inp = el('input', 'vc-input');
      inp.type = 'number';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(val);
      inp.style.cssText = 'min-height:32px;padding:4px 7px;width:80px';
      inp.onchange = () => { const n = Number(inp.value); if (Number.isFinite(n)) { cb(n); redrawAll(); } };
      w.append(inp);
      ctrl.append(w);
    };
    addN('2027 Anchor ($B)', ui.rev2027ConsensusB, 10, 40, 0.25, (v) => { ui.rev2027ConsensusB = v; });
    addN('Rev CAGR %', activeScen.revCagrPct, -5, 30, 0.5, (v) => { activeScen.revCagrPct = v; });
    addN('2035 Net Margin %', activeScen.targetNetMargin2035Pct, 10, 50, 1, (v) => { activeScen.targetNetMargin2035Pct = v; });
    addN('Terminal P/E', activeScen.terminalPe, 10, 50, 1, (v) => { activeScen.terminalPe = v; });
    card.append(ctrl, el('p', 'vc-muted', `${activeScen.description} · ${td.provisionalAnchorNote}`));

    // Top-Down vs Reconciled Bottom-Up Bridge Chart & Table
    card.append(
      renderDualLineSvg(
        `Top-Down (${activeScen.label}) vs. Reconciled Bottom-Up Market Cap ($B, 2026–2045)`,
        [
          { label: `Top-Down ${activeScen.label} ($B)`, color: '#1b365d', points: td.yearly.filter((y) => y.year <= 2045).map((y) => ({ x: y.year, y: y.marketCapB })) },
          { label: 'Reconciled Bottom-Up Product Model ($B)', color: '#0f766e', points: bu.yearly.filter((y) => y.year <= 2045).map((y) => ({ x: y.year, y: y.impliedMarketCapB })) }
        ],
        '$B'
      )
    );

    const gTbl = el('table', 'vc-mini-table');
    gTbl.innerHTML =
      '<thead><tr><th>Year</th><th>Top-Down Rev</th><th>Bottom-Up Rev</th><th>Unexplained Rev Gap</th><th>Top-Down NI</th><th>Top-Down FCF</th><th>Top-Down MktCap</th><th>Share Price</th></tr></thead>';
    const gtb = gTbl.createTBody();
    const gMap = Object.fromEntries(gap.rows.map((r) => [r.year, r]));
    for (const y of td.yearly.filter((r) => [2027, 2028, 2030, 2032, 2035, 2040, 2045, 2050].includes(r.year))) {
      const gr = gMap[y.year];
      const tr = gtb.insertRow();
      tr.append(
        el('td', '', String(y.year)),
        el('td', '', fmtB(y.revenueB, 2)),
        el('td', '', gr ? fmtB(gr.bottomUpRevB, 2) : '—'),
        el('td', gr && gr.unexplainedRevenueGapB > 5 ? 'vc-num-warn' : 'vc-muted', gr ? `${fmtSignedB(gr.unexplainedRevenueGapB, 1)} (${gr.unexplainedRevenueGapPct}%)` : '—'),
        el('td', '', fmtB(y.netIncomeB, 2)),
        el('td', '', fmtB(y.fcfB, 2)),
        el('td', '', fmtB(y.marketCapB, 1)),
        el('td', '', `$${y.sharePrice.toFixed(0)}`)
      );
    }
    const gsc = el('div', 'vc-table-scroll');
    gsc.style.marginTop = '10px';
    gsc.append(gTbl);
    card.append(gsc);

    // 15 Marginal Enterprise & Equity Value Shocks
    const shCard = el('div', 'vc-detail-card');
    shCard.style.marginTop = '12px';
    shCard.append(
      el('h3', '', `Marginal Enterprise & Equity Value Shocks (Base Bottom-Up EV ${fmtB(shocks.base.evB, 1)} · 2035 MktCap ${fmtB(shocks.base.mcap2035B, 1)})`)
    );
    const sTbl = el('table', 'vc-mini-table');
    sTbl.innerHTML = '<thead><tr><th>Scenario Shock</th><th>Category</th><th>Δ Enterprise Val</th><th>Δ Equity Val</th><th>Δ 2035 MktCap</th><th>1st $300B Yr</th></tr></thead>';
    const stb = sTbl.createTBody();
    for (const s of shocks.shocks) {
      const tr = stb.insertRow();
      tr.append(
        el('td', '', s.label),
        el('td', 'vc-muted', s.category),
        el('td', s.deltaEvB >= 0 ? 'vc-num-good' : 'vc-num-bad', fmtSignedB(s.deltaEvB, 1)),
        el('td', s.deltaEquityB >= 0 ? 'vc-num-good' : 'vc-num-bad', fmtSignedB(s.deltaEquityB, 1)),
        el('td', s.deltaMcap2035B >= 0 ? 'vc-num-good' : 'vc-num-bad', fmtSignedB(s.deltaMcap2035B, 1)),
        el('td', '', s.first300Year ? String(s.first300Year) : '>2050')
      );
    }
    const ssc = el('div', 'vc-table-scroll');
    ssc.append(sTbl);
    shCard.append(ssc);
    card.append(shCard);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 8: Milestone 8 — 10,000-Run Correlated Monte Carlo (Web Worker!)
  // -------------------------------------------------------------------------
  function launchMonteCarlo(redrawAll) {
    const B = window.VidenBiopharma;
    const milestones = B.buildMilestoneDefinitions(ui.data).filter((m) => m.available !== false);
    const opts = {
      simulations: ui.mcRuns,
      seed: ui.mcSeed,
      meanTerminalPe: ui.mcMeanPe,
      marginStdPp: ui.mcMarginStd,
      pricingStdFrac: ui.mcPricingStd / 100,
      milestones
    };

    ui.mcRunning = true;
    redrawAll();

    const finish = (res, ms) => {
      ui.mcResult = res;
      ui.mcDurationMs = ms;
      ui.mcRunning = false;
      redrawAll();
    };

    if (typeof Worker !== 'undefined') {
      try {
        if (!mcWorker) mcWorker = new Worker('/capital/biopharma-worker.js?v=20261228a');
        mcReqId += 1;
        const myId = mcReqId;
        mcWorker.onmessage = (ev) => {
          if (!ev.data || ev.data.id !== myId) return;
          if (ev.data.ok) finish(ev.data.result, ev.data.durationMs);
          else {
            ui.mcRunning = false;
            redrawAll();
          }
        };
        mcWorker.onerror = () => {
          // Graceful sync fallback if worker script blocked
          const t0 = Date.now();
          const res = window.VidenBiopharmaMC.runMonteCarloSimulation(ui.regnFranchises, opts);
          finish(res, Date.now() - t0);
        };
        mcWorker.postMessage({ id: myId, franchises: ui.regnFranchises, opts });
        return;
      } catch {
        // fall through to sync fallback
      }
    }
    setTimeout(() => {
      const t0 = Date.now();
      const res = window.VidenBiopharmaMC.runMonteCarloSimulation(ui.regnFranchises, opts);
      finish(res, Date.now() - t0);
    }, 10);
  }

  function renderMonteCarloTab(mount, redrawAll) {
    const B = window.VidenBiopharma;
    const card = el('div', 'vc-detail-card');
    card.append(
      el('div', 'vc-eyebrow', 'Deterministic Seeded Correlated Simulation (Gaussian Copula Clusters · Web Worker)'),
      el('h3', '', 'Monte Carlo Uncertainty & Milestone Probability Engine')
    );

    const ctrl = el('div', 'vc-quant-controls');
    const addN = (lbl, val, min, max, step, cb) => {
      const w = el('label', 'vc-field', lbl);
      const inp = el('input', 'vc-input');
      inp.type = 'number';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(val);
      inp.style.cssText = 'min-height:32px;padding:4px 7px;width:88px';
      inp.onchange = () => { const n = Number(inp.value); if (Number.isFinite(n)) cb(n); };
      w.append(inp);
      ctrl.append(w);
    };
    addN('Simulations', ui.mcRuns, 1000, 20000, 1000, (v) => { ui.mcRuns = v; });
    addN('Seed', ui.mcSeed, 1, 99999999, 1, (v) => { ui.mcSeed = v; });
    addN('Mean P/E', ui.mcMeanPe, 14, 38, 1, (v) => { ui.mcMeanPe = v; });
    addN('Margin σ (pp)', ui.mcMarginStd, 1, 8, 0.5, (v) => { ui.mcMarginStd = v; });
    addN('Pricing σ (%)', ui.mcPricingStd, 2, 20, 1, (v) => { ui.mcPricingStd = v; });

    const bRun = el('button', 'vc-btn vc-btn-primary vc-btn-sm', ui.mcRunning ? 'Running 10,000 Paths…' : `Run ${ui.mcRuns.toLocaleString()} Simulations`);
    bRun.type = 'button';
    bRun.disabled = ui.mcRunning;
    bRun.onclick = () => launchMonteCarlo(redrawAll);
    ctrl.append(bRun);
    card.append(ctrl);

    if (!ui.mcResult && !ui.mcRunning) {
      launchMonteCarlo(redrawAll);
      return;
    }

    if (ui.mcRunning && !ui.mcResult) {
      card.append(el('p', 'vc-muted', 'Executing 10,000 correlated simulations in background Web Worker...'));
      mount.append(card);
      return;
    }

    const res = ui.mcResult;
    const warn = el('div', 'vc-callout-peak');
    warn.style.margin = '10px 0';
    warn.append(
      el('strong', '', `${res.modelLabel}: `),
      document.createTextNode(`${res.correlationNote} (${res.simulations.toLocaleString()} runs, seed ${res.seed}, ${ui.mcDurationMs ?? '—'} ms).`)
    );
    card.append(warn);

    // P5 / P10 / P25 / P50 / P75 / P90 Summary KPIs
    const s35 = res.summary2035;
    const s40 = res.summary2040;
    const kpis = el('div', 'vc-thesis-kpis');
    for (const [l, v, sub] of [
      ['2035 Median (P50)', fmtB(s35.p50, 1), `IQR (P25–P75): ${fmtB(s35.p25, 0)} – ${fmtB(s35.p75, 0)}`],
      ['2035 Tail (P10 / P90)', `${fmtB(s35.p10, 0)} / ${fmtB(s35.p90, 0)}`, `P5 downside: ${fmtB(s35.p5, 0)} · Below today: ${s35.downsideBelowCurrentPct}%`],
      ['2040 Median (P50)', fmtB(s40.p50, 1), `P10–P90: ${fmtB(s40.p10, 0)} – ${fmtB(s40.p90, 0)}`],
      ['Cond. P($300B by 2035)', `${res.milestoneStats.find((m) => m.id === '300b')?.probByYear?.[2035] ?? '—'}%`, `Median 1st passage: ${res.milestoneStats.find((m) => m.id === '300b')?.firstPassageMedianYear || '>2050'}`]
    ]) {
      const k = el('div', 'vc-kpi-card');
      k.append(el('div', 'vc-kpi-label', l), el('div', 'vc-kpi-value', v), el('div', 'vc-kpi-sub', sub));
      kpis.append(k);
    }
    card.append(kpis);

    // Annual Valuation Fan Chart SVG (2026..2050)
    const activeM = B.buildMilestoneDefinitions(ui.data).find((x) => x.id === ui.milestoneId);
    const fanWrap = el('div', 'vc-bio-chart-wrap');
    fanWrap.style.marginTop = '12px';
    fanWrap.append(
      el('strong', '', 'Annual Market Capitalization Fan Chart (P10–P90 Outer Band · P25–P75 Inner Band · P50 Median)'),
      renderFanChartSvg(res.fanChart, activeM && activeM.targetMarketCap ? activeM.targetMarketCap / 1e9 : 300)
    );
    card.append(fanWrap);

    // Milestone Probability Matrix (All Milestones x Target Years + First Passage + Persistence)
    const pTbl = el('table', 'vc-mini-table');
    pTbl.innerHTML =
      '<thead><tr><th>Milestone</th><th>By 2030</th><th>By 2032</th><th>By 2035</th><th>By 2040</th><th>By 2045</th><th>By 2050</th><th>Med 1st Yr</th><th>Stay Above ’45</th></tr></thead>';
    const ptb = pTbl.createTBody();
    for (const m of res.milestoneStats) {
      const tr = ptb.insertRow();
      tr.append(
        el('td', '', `${m.label} ($${m.targetMarketCapB}B)`),
        el('td', '', `${m.probByYear[2030]}%`),
        el('td', '', `${m.probByYear[2032]}%`),
        el('td', m.probByYear[2035] >= 50 ? 'vc-num-good' : m.probByYear[2035] < 20 ? 'vc-num-bad' : '', `${m.probByYear[2035]}%`),
        el('td', '', `${m.probByYear[2040]}%`),
        el('td', '', `${m.probByYear[2045]}%`),
        el('td', '', `${m.probByYear[2050]}%`),
        el('td', '', m.firstPassageMedianYear ? String(m.firstPassageMedianYear) : '>2050'),
        el('td', 'vc-muted', `${m.probRemainAboveThrough2045Pct}%`)
      );
    }
    const psc = el('div', 'vc-table-scroll');
    psc.style.marginTop = '12px';
    psc.append(pTbl);
    card.append(psc);

    // 2-Col Bottom: 2035 Distribution Histogram + Sensitivity Tornado Drivers
    const bGrid = el('div', 'vc-detail-grid');
    bGrid.style.marginTop = '12px';

    const hCard = el('div', 'vc-detail-card');
    hCard.append(el('h3', '', '2035 Market Cap Probability Distribution'));
    const hList = el('div', 'vc-xray-list');
    const maxPct = Math.max(1, ...res.histogram2035.map((b) => b.pct));
    for (const b of res.histogram2035) {
      const r = el('div', 'vc-xray-row');
      const top = el('div', 'vc-between');
      top.style.fontSize = '12px';
      top.append(el('span', '', `$${b.loB}B – $${b.hiB}B`), el('strong', '', `${b.pct}%`));
      const bar = el('div', 'vc-meter-bar');
      const fill = el('div', 'vc-meter-fill vc-xray-fill-teal');
      fill.style.width = `${(b.pct / maxPct) * 100}%`;
      bar.append(fill);
      r.append(top, bar);
      hList.append(r);
    }
    hCard.append(hList);

    const tCard = el('div', 'vc-detail-card');
    tCard.append(
      el('h3', '', 'Sensitivity Tornado (Top vs. Bottom Quintile Swing on 2035 MktCap)'),
      el('p', 'vc-muted', 'Identifies which uncertain assumptions move 2035 valuation the most.')
    );
    const tList = el('div', 'vc-xray-list');
    const maxSwing = Math.max(1, ...res.tornadoDrivers.map((d) => Math.abs(d.swingB)));
    for (const d of res.tornadoDrivers) {
      const r = el('div', 'vc-xray-row');
      const top = el('div', 'vc-between');
      top.style.fontSize = '12px';
      top.append(el('span', '', d.driver), el('strong', '', `${fmtSignedB(d.swingB, 0)} ($${d.lowQuintileMeanMcap2035B}B → $${d.highQuintileMeanMcap2035B}B)`));
      const bar = el('div', 'vc-meter-bar');
      const fill = el('div', 'vc-meter-fill vc-xray-fill-amber');
      fill.style.width = `${(Math.abs(d.swingB) / maxSwing) * 100}%`;
      bar.append(fill);
      r.append(top, bar);
      tList.append(r);
    }
    tCard.append(tList);

    bGrid.append(hCard, tCard);
    card.append(bGrid);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Main Entry Point: window.VidenBiopharmaUI.render(box, ctx)
  // -------------------------------------------------------------------------
  function render(box, ctx) {
    ensureFranchises();
    const wrap = el('div');

    // Top Header Bar with Live Refresh & Quick Jump to Biopharma Watchlist
    const topBar = el('div', 'vc-between');
    topBar.style.marginBottom = '10px';
    const leftH = el('div');
    leftH.append(
      el('div', 'vc-eyebrow', 'Institutional Biopharma Research · REGN vs. Eli Lilly (SEC EDGAR · ClinicalTrials.gov)'),
      el('h2', '', 'Viden Biopharma Lab — REGN → $300B & Lilly Scale Study')
    );
    const rightH = el('div', 'vc-row');
    if (ctx && typeof ctx.onOpenWatchlist === 'function') {
      const bWl = el('button', 'vc-btn vc-btn-sm', 'Open Biopharma Watchlist');
      bWl.type = 'button';
      bWl.onclick = () => ctx.onOpenWatchlist('Biopharma');
      rightH.append(bWl);
    }
    if (!ctx || !ctx.isOffline) {
      const bRef = el('button', 'vc-btn vc-btn-sm', 'Refresh Live Quotes & SEC');
      bRef.type = 'button';
      bRef.onclick = () => refreshLiveBiopharma(drawBody);
      rightH.append(bRef);
    }
    topBar.append(leftH, rightH);
    wrap.append(topBar);

    const noteLine = el('div', 'vc-muted');
    noteLine.style.cssText = 'font-size:12px;margin-bottom:8px';
    wrap.append(noteLine);

    const subBar = el('div', 'vc-hstrip vc-quant-subtabs');
    subBar.setAttribute('role', 'tablist');
    subBar.setAttribute('aria-label', 'Biopharma Research modules');
    const tabs = [
      ['thesis', 'REGN → $300B'],
      ['compare', 'Compare & Decomp'],
      ['timemachine', 'Lilly Time Machine'],
      ['reverse', 'Reverse Valuation'],
      ['products', 'Product Model'],
      ['rd', 'R&D Productivity'],
      ['scenarios', 'Scenarios & Shocks'],
      ['montecarlo', 'Monte Carlo (10k)']
    ];

    const body = el('div');

    function drawBody() {
      noteLine.textContent =
        ui.liveRefreshNote ||
        (ui.data
          ? `Authoritative SEC EDGAR & Yahoo Finance data as of ${ui.data.asOfMarketDate} · Frozen LLY Dec 31, 2025: ${fmtB(ui.data.frozenBenchmarks?.llyDec312025?.marketCap, 1)} · Dec 24, 2026: ${fmtB(ui.data.frozenBenchmarks?.llyDec242026?.marketCap, 1)} · Dec 31, 2026: ${ui.data.frozenBenchmarks?.llyDec312026?.available ? fmtB(ui.data.frozenBenchmarks.llyDec312026.marketCap, 1) : 'Pending Close'}`
          : 'Loading authoritative SEC EDGAR & market dataset...');

      body.replaceChildren();
      if (ui.loading) {
        body.append(el('div', 'vc-detail-card', 'Loading authoritative SEC EDGAR & ClinicalTrials.gov dataset...'));
        return;
      }
      if (ui.loadError || !ui.data) {
        body.append(el('div', 'vc-callout-peak', `Unable to load biopharma dataset: ${ui.loadError || 'Unknown error'}`));
        return;
      }

      if (ui.subtab === 'thesis') renderThesisTab(body, drawBody);
      else if (ui.subtab === 'compare') renderCompareTab(body, drawBody);
      else if (ui.subtab === 'timemachine') renderTimeMachineTab(body, drawBody);
      else if (ui.subtab === 'reverse') renderReverseTab(body, drawBody);
      else if (ui.subtab === 'products') renderProductsTab(body, drawBody);
      else if (ui.subtab === 'rd') renderRdTab(body, drawBody);
      else if (ui.subtab === 'scenarios') renderScenariosTab(body, drawBody);
      else renderMonteCarloTab(body, drawBody);
    }

    for (const [id, label] of tabs) {
      const b = el('button', 'vc-btn vc-pill' + (ui.subtab === id ? ' active' : ''), label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(ui.subtab === id));
      b.onclick = () => {
        ui.subtab = id;
        subBar.querySelectorAll('button').forEach((btn, idx) => {
          const active = tabs[idx][0] === id;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-selected', String(active));
        });
        drawBody();
      };
      subBar.append(b);
    }

    wrap.append(subBar, body);
    box.append(wrap);
    ensureData(drawBody);
  }

  window.VidenBiopharmaUI = {
    render,
    setSubtab: (tab) => {
      if (['thesis', 'compare', 'timemachine', 'reverse', 'products', 'rd', 'scenarios', 'montecarlo'].includes(tab)) {
        ui.subtab = tab;
      }
    }
  };
})();
