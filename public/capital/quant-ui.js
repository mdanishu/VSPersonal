/* global VidenQuant, VidenCharts */
/**
 * Viden Capital — Quant Lab & Electricity Macro Scenario UI Renderer
 * Clean, zero-dependency, mobile-first presentation layer for window.VidenQuant.
 */
(function () {
  'use strict';

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  const ui = {
    subtab: 'factors', // 'factors' | 'backtest' | 'risk' | 'signals'
    factorWeights: { value: 25, quality: 25, growth: 20, momentum: 15, lowVol: 15 },
    sectorNeutral: false,
    minCoveragePct: 40,
    strategy: 'momentum_60_5',
    topK: 3,
    rebalanceDays: 21,
    costBps: 10,
    oosSplitPct: 40,
    benchmark: 'SPY'
  };

  function fmtSigned(v, suffix = '%', digits = 1) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    return (v > 0 ? '+' : '') + v.toFixed(digits) + suffix;
  }

  function fmtZ(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    return (v > 0 ? '+' : '') + v.toFixed(2);
  }

  function zTone(v) {
    if (typeof v !== 'number') return 'vc-muted';
    if (v >= 0.75) return 'vc-num-good';
    if (v <= -0.75) return 'vc-num-bad';
    return '';
  }

  function buildBenchSpec(ctx, sym) {
    const benchmarks = (ctx && ctx.benchmarks) || {};
    const benchmarkMeta = (ctx && ctx.benchmarkMeta) || {};
    const raw = benchmarks[sym];
    if (!Array.isArray(raw) || !raw.length) return null;
    const meta = benchmarkMeta[sym] || {};
    return {
      symbol: sym,
      currency: meta.currency || 'USD',
      priceBasis: meta.priceBasis || 'split-adjusted-close',
      adjustedBasis: meta.adjustedBasis || null,
      ohlcv: raw,
      adjSeries: Array.isArray(meta.adjSeries) ? meta.adjSeries : []
    };
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 1: Cross-Sectional Factor Ranking
  // -------------------------------------------------------------------------
  function renderFactorTab(mount, rows, openCompanyDetail) {
    const Q = window.VidenQuant;
    const card = el('div', 'vc-detail-card');
    card.append(
      el('div', 'vc-eyebrow', 'Winsorized Z-Scores (±2.5σ) & Cross-Sectional Percentiles'),
      el('h3', '', 'Configurable Multi-Factor Ranking')
    );

    const ctrl = el('div', 'vc-quant-controls');
    const sleeves = [
      ['value', 'Value %'],
      ['quality', 'Quality %'],
      ['growth', 'Growth %'],
      ['momentum', 'Momentum %'],
      ['lowVol', 'Low-Vol %']
    ];
    const inputs = {};
    const outBox = el('div');

    function redraw() {
      outBox.replaceChildren();
      const res = Q.computeCrossSectionalFactorRanks(rows, {
        weights: ui.factorWeights,
        sectorNeutral: ui.sectorNeutral,
        minCoveragePct: ui.minCoveragePct
      });

      const metaBar = el('div', 'vc-prov-strip');
      metaBar.style.marginBottom = '10px';
      metaBar.append(
        el('span', 'vc-badge vc-badge-good', `Ranked: ${res.rankedCount}/${res.count}`),
        el('span', 'vc-badge', `Withheld (<${res.minCoveragePct}% cov): ${res.withheldCount}`),
        el('span', 'vc-badge', `Val ${res.sleeveCoverage.value}/${res.count} · Qual ${res.sleeveCoverage.quality}/${res.count} · Gro ${res.sleeveCoverage.growth}/${res.count} · Mom ${res.sleeveCoverage.momentum}/${res.count} · LowV ${res.sleeveCoverage.lowVol}/${res.count}`)
      );
      outBox.append(metaBar);

      if (!res.rows.length) {
        outBox.append(el('p', 'vc-muted', 'No filtered stocks available for factor ranking.'));
        return;
      }

      const tbl = el('table', 'vc-mini-table vc-quant-table');
      tbl.innerHTML =
        '<thead><tr><th>#</th><th>Symbol</th><th>Pct</th><th>Comp Z</th><th>Value</th><th>Quality</th><th>Growth</th><th>Mom</th><th>LowVol</th><th>Cov</th><th>Lead / Drag</th></tr></thead>';
      const tb = tbl.createTBody();
      for (const r of res.rows) {
        const tr = tb.insertRow();
        tr.append(el('td', '', r.rank != null ? `#${r.rank}` : '—'));
        const tdSym = tr.insertCell();
        const b = el('button', 'vc-sym-btn', r.symbol);
        b.type = 'button';
        b.onclick = () => openCompanyDetail(r.symbol, 'financials');
        tdSym.append(b);
        tr.append(
          el('td', r.percentile >= 80 ? 'vc-num-good' : r.percentile != null && r.percentile <= 20 ? 'vc-num-warn' : '', r.percentile != null ? `P${r.percentile}` : 'Withheld'),
          el('td', zTone(r.compositeZ), fmtZ(r.compositeZ)),
          el('td', zTone(r.factors.value), fmtZ(r.factors.value)),
          el('td', zTone(r.factors.quality), fmtZ(r.factors.quality)),
          el('td', zTone(r.factors.growth), fmtZ(r.factors.growth)),
          el('td', zTone(r.factors.momentum), fmtZ(r.factors.momentum)),
          el('td', zTone(r.factors.lowVol), fmtZ(r.factors.lowVol)),
          el('td', r.withheld ? 'vc-num-warn' : 'vc-muted', `${r.coveragePct}%`),
          el('td', 'vc-muted', r.withheld ? r.withheldReason : `${r.topDriver || '—'} / ${r.topDrag || '—'}`)
        );
      }
      const scroll = el('div', 'vc-table-scroll');
      scroll.append(tbl);
      outBox.append(scroll);
    }

    for (const [k, label] of sleeves) {
      const wrap = el('label', 'vc-field', label);
      const inp = el('input', 'vc-input');
      inp.type = 'number';
      inp.min = '0';
      inp.max = '100';
      inp.step = '5';
      inp.value = String(ui.factorWeights[k]);
      inp.style.cssText = 'min-height:32px;padding:4px 7px;width:74px';
      inp.oninput = () => {
        ui.factorWeights[k] = Math.max(0, Number(inp.value) || 0);
        redraw();
      };
      wrap.append(inp);
      ctrl.append(wrap);
      inputs[k] = inp;
    }

    const covWrap = el('label', 'vc-field', 'Min Cov %');
    const covInp = el('input', 'vc-input');
    covInp.type = 'number';
    covInp.min = '10';
    covInp.max = '100';
    covInp.step = '10';
    covInp.value = String(ui.minCoveragePct);
    covInp.style.cssText = 'min-height:32px;padding:4px 7px;width:74px';
    covInp.oninput = () => {
      ui.minCoveragePct = Math.max(10, Math.min(100, Number(covInp.value) || 40));
      redraw();
    };
    covWrap.append(covInp);
    ctrl.append(covWrap);

    const snLbl = el('label', 'vc-toggle-inline');
    snLbl.style.alignSelf = 'center';
    const snCb = document.createElement('input');
    snCb.type = 'checkbox';
    snCb.checked = ui.sectorNeutral;
    snCb.onchange = () => {
      ui.sectorNeutral = snCb.checked;
      redraw();
    };
    snLbl.append(snCb, document.createTextNode('Sector-neutral (groups ≥3)'));
    ctrl.append(snLbl);

    const bReset = el('button', 'vc-btn vc-btn-sm', 'Reset Weights');
    bReset.type = 'button';
    bReset.onclick = () => {
      ui.factorWeights = { ...Q.DEFAULT_FACTOR_WEIGHTS };
      ui.sectorNeutral = false;
      ui.minCoveragePct = 40;
      for (const [k] of sleeves) inputs[k].value = String(ui.factorWeights[k]);
      covInp.value = '40';
      snCb.checked = false;
      redraw();
    };
    ctrl.append(bReset);

    card.append(ctrl, outBox);
    mount.append(card);
    redraw();
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 2: Historical Strategy Backtesting
  // -------------------------------------------------------------------------
  function renderBacktestTab(mount, rows, ctx) {
    const Q = window.VidenQuant;
    const C = window.VidenCharts;
    const card = el('div', 'vc-detail-card');
    card.append(
      el('div', 'vc-eyebrow', 'Causal Simulation · Transaction Costs · Point-in-Time SEC · In-Sample / Out-of-Sample Split'),
      el('h3', '', 'Historical Strategy Backtest Lab')
    );

    const ctrl = el('div', 'vc-quant-controls');
    const outBox = el('div');

    function addSelect(label, options, value, onChange) {
      const wrap = el('label', 'vc-field', label);
      const sel = el('select', 'vc-select');
      sel.style.cssText = 'min-height:32px;padding:4px 8px;font-size:12.5px';
      for (const [v, txt] of options) {
        sel.append(new Option(txt, v, false, String(v) === String(value)));
      }
      sel.onchange = () => {
        onChange(sel.value);
        redraw();
      };
      wrap.append(sel);
      ctrl.append(wrap);
    }

    addSelect(
      'Strategy',
      Object.values(Q.BACKTEST_STRATEGIES).map((s) => [s.id, s.label]),
      ui.strategy,
      (v) => { ui.strategy = v; }
    );
    addSelect('Hold Top K', [['2', 'Top 2'], ['3', 'Top 3'], ['5', 'Top 5'], ['8', 'Top 8'], ['10', 'Top 10']], ui.topK, (v) => {
      ui.topK = Number(v);
    });
    addSelect('Rebalance', [['10', 'Bi-Weekly (10d)'], ['21', 'Monthly (21d)'], ['63', 'Quarterly (63d)']], ui.rebalanceDays, (v) => {
      ui.rebalanceDays = Number(v);
    });
    addSelect('Cost (1-Way)', [['0', '0 bps'], ['5', '5 bps'], ['10', '10 bps'], ['25', '25 bps'], ['50', '50 bps']], ui.costBps, (v) => {
      ui.costBps = Number(v);
    });
    addSelect('Benchmark', [['SPY', 'SPY'], ['XLU', 'XLU'], ['XLI', 'XLI'], ['SMH', 'SMH']], ui.benchmark, (v) => {
      ui.benchmark = v;
    });
    addSelect('OOS Split', [['30', '70% IS / 30% OOS'], ['40', '60% IS / 40% OOS'], ['50', '50% IS / 50% OOS']], ui.oosSplitPct, (v) => {
      ui.oosSplitPct = Number(v);
    });

    function redraw() {
      outBox.replaceChildren();
      const benchSpec = buildBenchSpec(ctx, ui.benchmark);
      const bt = Q.runHistoricalBacktest(rows, benchSpec, {
        strategy: ui.strategy,
        topK: ui.topK,
        rebalanceDays: ui.rebalanceDays,
        costBps: ui.costBps,
        oosSplitPct: ui.oosSplitPct,
        benchmarkSymbol: ui.benchmark
      });

      outBox.append(el('p', 'vc-muted', bt.strategy.description));

      // Integrity Warnings Banner (ALWAYS visible!)
      if (bt.warnings && bt.warnings.length) {
        const wBox = el('div', 'vc-callout-peak');
        wBox.style.marginBottom = '10px';
        wBox.append(el('strong', '', 'Research Integrity Disclosures: '));
        const ul = el('ul', 'vc-quant-warn-list');
        for (const w of bt.warnings) ul.append(el('li', '', w.text));
        wBox.append(ul);
        outBox.append(wBox);
      }

      if (!bt.valid) {
        const err = el('div', 'vc-callout-neutral');
        err.append(el('p', '', bt.reason));
        if (!benchSpec && ctx && typeof ctx.onLoadBenchmarks === 'function' && !ctx.isOffline) {
          const b = el('button', 'vc-btn vc-btn-sm', 'Load Benchmarks');
          b.type = 'button';
          b.onclick = () => ctx.onLoadBenchmarks();
          err.append(b);
        }
        outBox.append(err);
        return;
      }

      if (!benchSpec && ctx && typeof ctx.onLoadBenchmarks === 'function' && !ctx.isOffline) {
        const tip = el('div', 'vc-row');
        tip.style.marginBottom = '8px';
        const b = el('button', 'vc-btn vc-btn-sm', `Load ${ui.benchmark} Benchmark for Excess Comparison`);
        b.type = 'button';
        b.onclick = () => ctx.onLoadBenchmarks();
        tip.append(el('span', 'vc-muted', `${ui.benchmark} benchmark not loaded yet.`), b);
        outBox.append(tip);
      }

      // SVG Equity Curve (Net of Costs vs Benchmark + IS/OOS vertical split)
      const chartMount = el('div');
      chartMount.style.marginBottom = '12px';
      if (C && typeof C.renderBacktestCurveChart === 'function') {
        C.renderBacktestCurveChart(chartMount, bt);
      }
      outBox.append(chartMount);

      // Side-by-side Full / In-Sample / Out-of-Sample Metrics Table
      const mTbl = el('table', 'vc-mini-table');
      mTbl.innerHTML = '<thead><tr><th>Metric</th><th>Full Sample</th><th>In-Sample (IS)</th><th>Out-of-Sample (OOS)</th></tr></thead>';
      const mtb = mTbl.createTBody();
      const rowsDef = [
        ['Window', (m) => (m.startDate ? `${m.startDate} → ${m.endDate} (${m.periods}p)` : '—')],
        ['Total Return (Net)', (m) => fmtSigned(m.totalReturnPct)],
        ['Annualized CAGR (Net)', (m) => fmtSigned(m.cagrPct)],
        [`${ui.benchmark} Return`, (m) => fmtSigned(m.benchTotalReturnPct)],
        ['Excess vs Benchmark', (m) => fmtSigned(m.excessTotalReturnPct, ' pp')],
        ['Annualized Vol', (m) => (m.annVolPct != null ? `${m.annVolPct.toFixed(1)}%` : '—')],
        ['Sharpe / Sortino', (m) => `${m.sharpe != null ? m.sharpe.toFixed(2) : '—'} / ${m.sortino != null ? m.sortino.toFixed(2) : '—'}`],
        ['Max Drawdown / Calmar', (m) => `${m.maxDrawdownPct != null ? m.maxDrawdownPct.toFixed(1) + '%' : '—'} / ${m.calmar != null ? m.calmar.toFixed(2) : '—'}`],
        ['Period Hit Rate', (m) => (m.hitRatePct != null ? `${m.hitRatePct.toFixed(1)}%` : '—')],
        ['Avg Turnover / Total Cost Drag', (m) => `${m.avgTurnoverPct != null ? m.avgTurnoverPct.toFixed(1) + '%' : '—'} / -${m.totalCostDragPct != null ? m.totalCostDragPct.toFixed(2) + '%' : '—'}`]
      ];
      for (const [label, fn] of rowsDef) {
        const tr = mtb.insertRow();
        tr.append(el('td', '', label), el('td', '', fn(bt.full)), el('td', '', fn(bt.inSample)), el('td', '', fn(bt.outOfSample)));
      }
      const mScroll = el('div', 'vc-table-scroll');
      mScroll.append(mTbl);
      outBox.append(mScroll);

      // Expandable Rebalance Audit Log
      const logDet = el('details', 'vc-chart-table-wrap');
      logDet.append(el('summary', '', `Inspect Rebalance Audit Log (${bt.rebalances.length} intervals · universe ${bt.universeCount})`));
      const lTbl = el('table', 'vc-mini-table');
      lTbl.innerHTML = '<thead><tr><th>Interval</th><th>Holdings</th><th>Gross</th><th>Cost</th><th>Net</th><th>Turnover</th><th>Bench</th></tr></thead>';
      const ltb = lTbl.createTBody();
      for (const rb of bt.rebalances.slice().reverse().slice(0, 24)) {
        const tr = ltb.insertRow();
        tr.append(
          el('td', '', `${rb.startDate} → ${rb.endDate}`),
          el('td', '', rb.holdings.length ? rb.holdings.join(', ') : 'Cash (0 eligible)'),
          el('td', '', fmtSigned(rb.grossReturnFrac * 100, '%', 2)),
          el('td', 'vc-muted', `-${(rb.costDragFrac * 100).toFixed(2)}%`),
          el('td', rb.netReturnFrac >= 0 ? 'vc-num-good' : 'vc-num-bad', fmtSigned(rb.netReturnFrac * 100, '%', 2)),
          el('td', '', `${(rb.turnoverFrac * 100).toFixed(0)}%`),
          el('td', '', rb.benchReturnFrac != null ? fmtSigned(rb.benchReturnFrac * 100, '%', 2) : '—')
        );
      }
      const lScroll = el('div', 'vc-table-scroll');
      lScroll.append(lTbl);
      logDet.append(lScroll);
      outBox.append(logDet);
    }

    card.append(ctrl, outBox);
    mount.append(card);
    redraw();
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 3: Portfolio Risk Analytics, MCTR & Scenario Stress Testing
  // -------------------------------------------------------------------------
  function renderRiskTab(mount, rows, openCompanyDetail, ctx) {
    const Q = window.VidenQuant;
    const spySpec = buildBenchSpec(ctx, 'SPY');
    const risk = Q.computePortfolioRiskAnalytics(rows, spySpec, {
      weightsMap: (ctx && ctx.weightsMap) || {},
      minOverlap: 30
    });

    const card = el('div', 'vc-detail-card');
    const head = el('div', 'vc-between');
    const titleBox = el('div');
    titleBox.append(
      el('div', 'vc-eyebrow', 'Covariance Matrix · Variance Decomposition · Historical VaR/CVaR · Stress Regimes'),
      el('h3', '', `Portfolio Risk & Stress Lab (${risk.mode === 'custom' ? 'Custom Weights' : 'Equal Weight'})`)
    );
    const acts = el('div', 'vc-row');
    if (ctx && typeof ctx.onEditWeights === 'function') {
      const bW = el('button', 'vc-btn vc-btn-primary vc-btn-sm', risk.mode === 'custom' ? 'Edit Weights (%)' : 'Set Position Weights');
      bW.type = 'button';
      bW.onclick = () => ctx.onEditWeights();
      acts.append(bW);
    }
    if (!spySpec && ctx && typeof ctx.onLoadBenchmarks === 'function' && !ctx.isOffline) {
      const bB = el('button', 'vc-btn vc-btn-sm', 'Load SPY Benchmark');
      bB.type = 'button';
      bB.onclick = () => ctx.onLoadBenchmarks();
      acts.append(bB);
    }
    head.append(titleBox, acts);
    card.append(head);

    if (!risk.available) {
      card.append(el('p', 'vc-muted', risk.reason || 'Insufficient data for portfolio risk analytics.'));
      mount.append(card);
      return;
    }

    // Top Risk KPIs
    const kpiGrid = el('div', 'vc-thesis-kpis');
    const p = risk.portfolio;
    const c = risk.concentration;
    const kpis = [
      ['Portfolio Ann Vol', p.annVolPct != null ? `${p.annVolPct.toFixed(1)}%` : '—', `${risk.pricedHoldings}/${risk.totalHoldings} priced · ${risk.overlapDays}d aligned`],
      ['Beta & R² vs SPY', p.beta != null ? `β ${p.beta.toFixed(2)} · R² ${(p.rSquared * 100).toFixed(0)}%` : 'Load SPY', p.systematicVarPct != null ? `${p.systematicVarPct}% market / ${p.idiosyncraticVarPct}% idio` : 'Benchmark needed for beta split'],
      ['95% 1D VaR / CVaR', p.var95DailyPct != null ? `${p.var95DailyPct}% / ${p.cvar95DailyPct}%` : '—', `Hist Max DD: ${p.historicalMaxDdPct != null ? p.historicalMaxDdPct + '%' : '—'}`],
      ['Concentration', `Eff N ${c.effectiveN} · Top 3 ${c.top3WeightPct}%`, `HHI ${c.hhi} · Avg Pair Corr ${p.avgPairwiseCorr != null ? p.avgPairwiseCorr.toFixed(2) : '—'}`]
    ];
    for (const [l, v, s] of kpis) {
      const k = el('div', 'vc-kpi-card');
      k.append(el('div', 'vc-kpi-label', l), el('div', 'vc-kpi-value', v), el('div', 'vc-kpi-sub', s));
      kpiGrid.append(k);
    }
    card.append(kpiGrid);

    // 2-Col Grid: Marginal Contribution to Risk (MCTR) + Scenario Stress Testing
    const grid = el('div', 'vc-detail-grid');

    // Left: MCTR Risk Contribution Table
    const mctrCard = el('div', 'vc-detail-card');
    mctrCard.append(
      el('div', 'vc-eyebrow', 'Which Holdings Actually Drive Portfolio Variance?'),
      el('h3', '', 'Marginal Risk Contribution (MCTR)')
    );
    if (risk.riskContributions.length) {
      const tbl = el('table', 'vc-mini-table');
      tbl.innerHTML = '<thead><tr><th>Symbol</th><th>Wt %</th><th>Risk Share %</th><th>Risk/Wt</th><th>Ann Vol</th><th>Beta</th></tr></thead>';
      const tb = tbl.createTBody();
      for (const rc of risk.riskContributions.slice(0, 15)) {
        const tr = tb.insertRow();
        const tdSym = tr.insertCell();
        const b = el('button', 'vc-sym-btn', rc.symbol);
        b.type = 'button';
        b.onclick = () => openCompanyDetail(rc.symbol, 'financials');
        tdSym.append(b);
        tr.append(
          el('td', '', `${rc.weightPct}%`),
          el('td', rc.riskRatio > 1.35 ? 'vc-num-warn' : '', `${rc.riskSharePct}%`),
          el('td', rc.riskRatio > 1.35 ? 'vc-num-warn' : rc.riskRatio < 0.75 ? 'vc-num-good' : '', rc.riskRatio != null ? `${rc.riskRatio}x` : '—'),
          el('td', '', `${rc.annVolPct}%`),
          el('td', '', rc.beta != null ? rc.beta.toFixed(2) : '—')
        );
      }
      const wrap = el('div', 'vc-table-scroll');
      wrap.append(tbl);
      mctrCard.append(wrap);
    } else {
      mctrCard.append(el('p', 'vc-muted', 'At least 30 overlapping daily return sessions are required for covariance MCTR.'));
    }

    // Right: Deterministic Scenario Stress Test Matrix
    const stressCard = el('div', 'vc-detail-card');
    stressCard.append(
      el('div', 'vc-eyebrow', 'Model-Based Stress Estimates (Not Predictions)'),
      el('h3', '', 'Multi-Regime Scenario Stress Tests')
    );
    const sTbl = el('table', 'vc-mini-table');
    sTbl.innerHTML = '<thead><tr><th>Stress Regime</th><th>Est. Impact</th><th>Most Exposed</th></tr></thead>';
    const stb = sTbl.createTBody();
    for (const st of risk.stressResults) {
      const tr = stb.insertRow();
      const tdName = tr.insertCell();
      tdName.append(el('strong', '', st.name), el('div', 'vc-muted', st.description));
      tdName.style.whiteSpace = 'normal';
      tr.append(
        el('td', st.portfolioImpactPct <= -15 ? 'vc-num-bad' : 'vc-num-warn', fmtSigned(st.portfolioImpactPct)),
        el('td', 'vc-muted', st.worstHoldings.map((h) => `${h.symbol} (${h.impactPct}%)`).join(', '))
      );
    }
    const sWrap = el('div', 'vc-table-scroll');
    sWrap.append(sTbl);
    stressCard.append(sWrap);

    grid.append(mctrCard, stressCard);
    card.append(grid);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Sub-Tab 4: Daily Signal Monitor & Deterministic Research Brief
  // -------------------------------------------------------------------------
  function renderSignalsTab(mount, rows, openCompanyDetail) {
    const Q = window.VidenQuant;
    const mon = Q.computeDailySignalMonitor(rows, {
      factorOpts: { weights: ui.factorWeights, sectorNeutral: ui.sectorNeutral, minCoveragePct: ui.minCoveragePct }
    });

    const card = el('div', 'vc-detail-card');
    const head = el('div', 'vc-between');
    const tBox = el('div');
    tBox.append(
      el('div', 'vc-eyebrow', 'Causal Live Signals (Exact Backtest Engine Parity) · Zero LLM'),
      el('h3', '', `Daily Signal Monitor & Research Brief (${mon.latestCloseDate})`)
    );
    const acts = el('div', 'vc-row');
    const bCopy = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Copy Markdown Brief');
    bCopy.type = 'button';
    bCopy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(mon.markdownBrief);
        bCopy.textContent = 'Copied ✓';
        setTimeout(() => (bCopy.textContent = 'Copy Markdown Brief'), 1800);
      } catch {
        bCopy.textContent = 'Copy Failed';
      }
    };
    const bDl = el('button', 'vc-btn vc-btn-sm', 'Download .md');
    bDl.type = 'button';
    bDl.onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([mon.markdownBrief + '\n'], { type: 'text/markdown' }));
      a.download = `viden-capital-brief-${mon.latestCloseDate || 'latest'}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    };
    acts.append(bCopy, bDl);
    head.append(tBox, acts);
    card.append(head);

    const kpis = el('div', 'vc-thesis-kpis');
    const defs = [
      ['Latest Close', mon.latestCloseDate, `${mon.universeCount} active holdings`],
      ['Daily Breadth', `${mon.advancers} Up / ${mon.decliners} Down`, 'Close-to-close distinct dates'],
      ['Actionable Signals', String(mon.signals.length), `${mon.inBuyZone} in buy zone · ${mon.deterioratingEst} est watch`],
      ['Top Factor Leader', mon.topFactorLeaders[0] ? mon.topFactorLeaders[0].symbol : '—', mon.topFactorLeaders[0] ? `P${mon.topFactorLeaders[0].percentile} · z=${fmtZ(mon.topFactorLeaders[0].compositeZ)}` : 'Need factor inputs']
    ];
    for (const [l, v, s] of defs) {
      const k = el('div', 'vc-kpi-card');
      k.append(el('div', 'vc-kpi-label', l), el('div', 'vc-kpi-value', v), el('div', 'vc-kpi-sub', s));
      kpis.append(k);
    }
    card.append(kpis);

    const grid = el('div', 'vc-detail-grid');

    // Left: Actionable Signal Queue
    const sigCard = el('div', 'vc-detail-card');
    sigCard.append(el('h3', '', `Triggered Signals (${mon.signals.length})`));
    if (!mon.signals.length) {
      sigCard.append(el('p', 'vc-muted', 'No actionable triggers fired on the current filter and close date.'));
    } else {
      const listEl = el('div', 'vc-journal-list');
      listEl.style.marginTop = '8px';
      for (const s of mon.signals.slice(0, 20)) {
        const item = el('div', 'vc-journal-item');
        const rTop = el('div', 'vc-between');
        const left = el('div', 'vc-row');
        const b = el('button', 'vc-sym-btn', s.symbol);
        b.type = 'button';
        b.onclick = () => openCompanyDetail(s.symbol, 'financials');
        left.append(b, el('span', 'vc-muted', s.price != null ? `${s.currency} ${s.price.toFixed(2)}` : ''));
        if (s.factorRank != null) left.append(el('span', 'vc-badge', `Factor #${s.factorRank}`));
        rTop.append(left, el('span', s.dayMove >= 0 ? 'vc-num-good' : 'vc-num-bad', fmtSigned(s.dayMove)));
        const badges = el('div', 'vc-prov-strip');
        badges.style.marginTop = '6px';
        for (const t of s.triggers) {
          const cls = t.tone === 'good' ? 'vc-badge-good' : t.tone === 'bad' ? 'vc-badge-bad' : 'vc-badge-warn';
          badges.append(el('span', `vc-badge ${cls}`, t.label));
        }
        item.append(rTop, badges);
        listEl.append(item);
      }
      sigCard.append(listEl);
    }

    // Right: Deterministic Markdown Research Brief Preview
    const briefCard = el('div', 'vc-detail-card');
    briefCard.append(
      el('h3', '', 'Deterministic Executive Research Summary'),
      el('p', 'vc-muted', 'Generated 100% locally from verified closes, factor ranks, and zone rules (zero LLM calls).')
    );
    const pre = el('pre', 'vc-brief-pre', mon.markdownBrief);
    briefCard.append(pre);

    grid.append(sigCard, briefCard);
    card.append(grid);
    mount.append(card);
  }

  // -------------------------------------------------------------------------
  // Main Entry: Render Quant Lab View
  // -------------------------------------------------------------------------
  function render(box, rows, openCompanyDetail, ctx) {
    const wrap = el('div');
    const subBar = el('div', 'vc-hstrip vc-quant-subtabs');
    subBar.setAttribute('role', 'tablist');
    subBar.setAttribute('aria-label', 'Quant Lab sections');

    const tabs = [
      ['factors', 'Factor Rank'],
      ['backtest', 'Backtest'],
      ['risk', 'Risk & Stress'],
      ['signals', 'Signals & Brief']
    ];
    const body = el('div');

    function drawSub() {
      body.replaceChildren();
      if (ui.subtab === 'factors') renderFactorTab(body, rows, openCompanyDetail);
      else if (ui.subtab === 'backtest') renderBacktestTab(body, rows, ctx);
      else if (ui.subtab === 'risk') renderRiskTab(body, rows, openCompanyDetail, ctx);
      else renderSignalsTab(body, rows, openCompanyDetail);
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
        drawSub();
      };
      subBar.append(b);
    }

    wrap.append(subBar, body);
    box.append(wrap);
    drawSub();
  }

  // -------------------------------------------------------------------------
  // Embedded Panel for Electricity Thesis View (Priority 5: Macro Scenarios!)
  // -------------------------------------------------------------------------
  function renderElectricityMacroPanel(container, rows, profiles, thesisSeries, openCompanyDetail, weightsMap) {
    const Q = window.VidenQuant;
    if (!Q || typeof Q.evaluateElectricityMacroScenarios !== 'function') return;
    const macro = Q.evaluateElectricityMacroScenarios(rows, profiles, thesisSeries, { weightsMap });

    const card = el('div', 'vc-detail-card');
    card.style.marginTop = '14px';
    card.append(
      el('div', 'vc-eyebrow', 'Watchlist Macro Stress Test · Tied to EIA 2030 TWh Trajectories'),
      el('h3', '', `Electricity Value-Chain Exposure & Macro Scenarios (${macro.directThesisWeightPct}% Direct Thesis Weight)`),
      el('p', 'vc-muted', macro.disclaimer)
    );

    if (!macro.totalHoldings) {
      card.append(el('p', 'vc-muted', 'Load a watchlist to map company exposure across U.S. electricity macro regimes.'));
      container.append(card);
      return;
    }

    const grid = el('div', 'vc-detail-grid');

    // Left: Value-Chain Buckets
    const bCard = el('div', 'vc-detail-card');
    bCard.append(el('h3', '', `Value-Chain Allocation (${macro.mode === 'custom' ? 'Custom Wts' : 'Equal Wt'})`));
    const bList = el('div', 'vc-xray-list');
    for (const bk of macro.buckets) {
      const row = el('div', 'vc-xray-row');
      const rTop = el('div', 'vc-between');
      rTop.style.fontSize = '12.5px';
      rTop.append(el('span', 'vc-xray-lbl', bk.label), el('strong', '', `${bk.weightPct}% (${bk.count})`));
      const track = el('div', 'vc-meter-bar');
      const fill = el('div', 'vc-meter-fill vc-xray-fill-teal');
      fill.style.width = `${Math.min(100, bk.weightPct)}%`;
      track.append(fill);
      const chips = el('div', 'vc-xray-chips');
      for (const sym of bk.symbols.slice(0, 8)) {
        const ch = el('button', 'vc-xray-chip', sym);
        ch.type = 'button';
        ch.onclick = () => openCompanyDetail(sym, 'business');
        chips.append(ch);
      }
      if (bk.symbols.length > 8) chips.append(el('span', 'vc-muted', `+${bk.symbols.length - 8} more`));
      row.append(rTop, track, chips);
      bList.append(row);
    }
    bCard.append(bList);

    // Right: 5 EIA Macro Regimes (including Phantom Load downside challenge!)
    const rCard = el('div', 'vc-detail-card');
    rCard.append(el('h3', '', '2030 Electricity Regime Sensitivity Matrix'));
    const tbl = el('table', 'vc-mini-table');
    tbl.innerHTML = '<thead><tr><th>EIA Macro Regime</th><th>2030 TWh</th><th>Wtd Tilt (Modeled)</th></tr></thead>';
    const tb = tbl.createTBody();
    for (const reg of macro.regimes) {
      const tr = tb.insertRow();
      const tdLbl = tr.insertCell();
      tdLbl.style.whiteSpace = 'normal';
      tdLbl.append(el('strong', '', reg.label), el('div', 'vc-muted', reg.narrative));
      tr.append(
        el('td', '', `${reg.target2030TWh.toLocaleString()} (${reg.multipleVs2024}x)`),
        el('td', reg.portfolioSensitivityPct < 0 ? 'vc-num-bad' : reg.portfolioSensitivityPct >= 15 ? 'vc-num-good' : '', fmtSigned(reg.portfolioSensitivityPct))
      );
    }
    const scroll = el('div', 'vc-table-scroll');
    scroll.append(tbl);
    rCard.append(scroll);

    grid.append(bCard, rCard);
    card.append(grid);
    container.append(card);
  }

  window.VidenQuantUI = {
    render,
    renderElectricityMacroPanel,
    setSubtab: (tab) => {
      if (['factors', 'backtest', 'risk', 'signals'].includes(tab)) ui.subtab = tab;
    }
  };
})();
