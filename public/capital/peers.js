/* Local cross-sectional analysis & benchmark-relative breadth.
   Input is the current filtered buildRow output + optional local benchmark histories.
   Zero external dependencies. Never fabricates prices, forward-fills gaps,
   silently substitutes raw for adjusted histories, or claims historical alpha. */
(function () {
  'use strict';

  const metrics = {
    dayMove: 'Close-to-close return',
    gap: 'Distance from 200D average',
    discount: 'P/E discount vs own 5Y average',
    off: 'Drawdown from verified high'
  };

  function dateOK(s) {
    return (
      typeof s === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().startsWith(s)
    );
  }

  function period(r, metric) {
    if (!dateOK(r.date)) return '';
    if (metric !== 'dayMove') return r.date;
    return dateOK(r.previousDate) && r.previousDate < r.date ? r.date + ' / ' + r.previousDate : '';
  }

  function calcMedian(sortedNums) {
    const n = sortedNums.length;
    if (!n) return null;
    return (sortedNums[Math.floor(n / 2)] + sortedNums[Math.floor((n - 1) / 2)]) / 2;
  }

  function calcMean(nums) {
    if (!nums.length) return null;
    return nums.reduce((a, b) => a + b, 0) / nums.length;
  }

  function summarize(rows, by, metric, exclude, selected) {
    const periods = new Set();
    const groups = new Map();
    for (const r of rows || []) {
      const name = by === 'all' ? 'All filtered stocks' : String(r[by] || '').trim() || 'Unclassified';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(r);
      const key = period(r, metric);
      if (key && Number.isFinite(r[metric])) periods.add(key);
    }
    const choices = Array.from(periods).sort().reverse();
    const key = periods.has(selected) ? selected : choices[0];
    const results = Array.from(groups, ([name, members]) => {
      const eligible = members
        .filter((r) => period(r, metric) === key && Number.isFinite(r[metric]))
        .sort((a, b) => Math.abs(b[metric]) - Math.abs(a[metric]) || a.symbol.localeCompare(b.symbol));
      const removed = exclude ? eligible.shift() : null;
      const values = eligible.map((r) => r[metric]).sort((a, b) => a - b);
      const n = values.length;
      const median = calcMedian(values);
      const mean = calcMean(values);
      const positive = values.filter((v) => v > 0).length;
      return { name, members, eligible, removed, median, mean, positive, n };
    }).sort((a, b) => (b.median ?? -Infinity) - (a.median ?? -Infinity) || a.name.localeCompare(b.name));
    return { choices, key, results };
  }

  // -------------------------------------------------------------------------
  // Benchmark-Relative 5- and 20-Trading-Session Breadth
  // Strictly enforces common endpoints & comparable adjusted price histories.
  // -------------------------------------------------------------------------

  function normalizeBasis(raw) {
    const b = String(raw || '').trim().toLowerCase();
    if (!b) return null;
    if (b === 'raw' || b === 'unadjusted' || b === 'unadjusted-close') return 'raw';
    if (b === 'total-return-adjusted' || b === 'split-and-dividend-adjusted' || b === 'adjclose') {
      return 'total-return-adjusted';
    }
    if (b === 'adjusted-synthetic' || b === 'synthetic') return 'adjusted-synthetic';
    if (b === 'split-adjusted-close' || b === 'split-adjusted') return 'split-adjusted-close';
    return b;
  }

  function extractSeriesMap(seriesArr, valueIndex) {
    const map = new Map();
    if (!Array.isArray(seriesArr)) return map;
    for (const bar of seriesArr) {
      if (!Array.isArray(bar) || bar.length <= valueIndex) continue;
      const d = bar[0];
      const v = Number(bar[valueIndex]);
      if (dateOK(d) && Number.isFinite(v) && v > 0) {
        map.set(d, v);
      }
    }
    return map;
  }

  function normalizeBenchmarkInput(benchmarkInput, fallbackSymbol) {
    if (!benchmarkInput) return null;
    if (Array.isArray(benchmarkInput)) {
      return {
        symbol: fallbackSymbol || 'SPY',
        currency: 'USD',
        priceBasis: 'split-adjusted-close',
        adjustedBasis: null,
        ohlcv: benchmarkInput,
        adjSeries: []
      };
    }
    return {
      symbol: String(benchmarkInput.symbol || fallbackSymbol || 'SPY').toUpperCase(),
      currency: String(benchmarkInput.currency || 'USD').toUpperCase(),
      priceBasis: normalizeBasis(benchmarkInput.priceBasis) || 'split-adjusted-close',
      adjustedBasis: normalizeBasis(benchmarkInput.adjustedBasis),
      ohlcv: Array.isArray(benchmarkInput.ohlcv) ? benchmarkInput.ohlcv : [],
      adjSeries: Array.isArray(benchmarkInput.adjSeries) ? benchmarkInput.adjSeries : []
    };
  }

  function resolveSeriesForBasis(item, targetBasis) {
    const explicitPriceBasis = normalizeBasis(item && item.priceBasis);
    const explicitAdjBasis = normalizeBasis(item && item.adjustedBasis);
    const hasAdj = Array.isArray(item && item.adjSeries) && item.adjSeries.length >= 2;
    const hasOhlcv = Array.isArray(item && item.ohlcv) && item.ohlcv.length >= 2;

    if (explicitPriceBasis === 'raw' && !hasAdj) {
      return { ok: false, reason: 'Unadjusted raw price history (excluded; never substituted for adjusted)' };
    }

    if (targetBasis === 'total-return-adjusted') {
      if (hasAdj && (explicitAdjBasis === 'total-return-adjusted' || explicitAdjBasis === 'adjusted-synthetic' || !explicitAdjBasis)) {
        return { ok: true, basis: 'total-return-adjusted', map: extractSeriesMap(item.adjSeries, 1) };
      }
      if (hasOhlcv && explicitPriceBasis === 'total-return-adjusted') {
        return { ok: true, basis: 'total-return-adjusted', map: extractSeriesMap(item.ohlcv, 4) };
      }
      if (!hasOhlcv && !hasAdj) {
        return { ok: false, reason: 'No price history loaded' };
      }
      return { ok: false, reason: 'Missing total-return adjusted history (has split-adjusted close only)' };
    }

    if (targetBasis === 'adjusted-synthetic') {
      if (explicitPriceBasis === 'raw') {
        return { ok: false, reason: 'Unadjusted raw price history (excluded; never substituted for adjusted)' };
      }
      if (hasAdj) return { ok: true, basis: 'adjusted-synthetic', map: extractSeriesMap(item.adjSeries, 1) };
      if (hasOhlcv && (explicitPriceBasis === 'adjusted-synthetic' || !explicitPriceBasis)) {
        return { ok: true, basis: 'adjusted-synthetic', map: extractSeriesMap(item.ohlcv, 4) };
      }
      return { ok: false, reason: hasOhlcv ? 'Price basis mismatch vs synthetic adjusted benchmark' : 'No price history loaded' };
    }

    // Split-adjusted close comparison (exact basis match)
    if (explicitPriceBasis === 'raw') {
      return { ok: false, reason: 'Unadjusted raw price history (excluded; never substituted for adjusted)' };
    }
    if (hasOhlcv) {
      return { ok: true, basis: 'split-adjusted-close', map: extractSeriesMap(item.ohlcv, 4) };
    }
    if (hasAdj) {
      return { ok: false, reason: 'Only total-return series present; basis differs from split-adjusted benchmark' };
    }
    return { ok: false, reason: 'No price history loaded' };
  }

  function basisLabel(basis) {
    if (basis === 'total-return-adjusted') return 'Total-return adjusted (splits + dividends)';
    if (basis === 'adjusted-synthetic') return 'Adjusted synthetic fixture (no dividends)';
    if (basis === 'split-adjusted-close') return 'Split-adjusted close (excludes cash dividends)';
    return String(basis || 'Unknown');
  }

  /**
   * Computes 5- or 20-trading-session breadth vs a selectable benchmark using
   * strict common trading-session endpoints and comparable adjusted histories.
   */
  function summarizeBenchmarkBreadth(rows, benchmarkInput, opts) {
    const o = opts || {};
    const by = o.by || 'all';
    const windowSessions = Number.isInteger(o.windowSessions) && o.windowSessions >= 1 ? o.windowSessions : 20;
    const exclude = Boolean(o.exclude);
    const basisMode = o.basisMode === 'total-return' ? 'total-return' : 'auto';
    const selectedEndDate = dateOK(o.selectedEndDate) ? o.selectedEndDate : null;
    const bench = normalizeBenchmarkInput(benchmarkInput, o.benchmarkSymbol || 'SPY');

    const emptyBase = {
      available: false,
      reason: 'Benchmark history not loaded.',
      benchmarkSymbol: bench ? bench.symbol : (o.benchmarkSymbol || 'SPY'),
      benchmarkCurrency: bench ? bench.currency : 'USD',
      windowSessions,
      startDate: null,
      endDate: null,
      endDateChoices: [],
      benchRetPct: null,
      comparisonBasis: null,
      comparisonBasisLabel: '',
      totalMembers: (rows || []).length,
      totalIncluded: 0,
      totalBeating: 0,
      overallBeatingPct: null,
      overallMedianExcessPp: null,
      currencyMismatchCount: 0,
      limitationsNote: '',
      results: []
    };

    if (!bench || (!bench.ohlcv.length && !bench.adjSeries.length)) {
      return emptyBase;
    }

    if (bench.priceBasis === 'raw' && !bench.adjSeries.length) {
      return { ...emptyBase, reason: 'Benchmark history is marked raw/unadjusted; comparable adjusted history required.' };
    }

    // Decide comparison basis strictly so both benchmark and stocks share the exact same basis
    let targetBasis;
    const benchHasTotalReturn = bench.adjSeries.length >= windowSessions + 1 &&
      (bench.adjustedBasis === 'total-return-adjusted' || bench.priceBasis === 'total-return-adjusted');
    const benchIsSynthetic = bench.priceBasis === 'adjusted-synthetic' || bench.adjustedBasis === 'adjusted-synthetic';

    if (basisMode === 'total-return') {
      if (!benchHasTotalReturn && !benchIsSynthetic) {
        return {
          ...emptyBase,
          reason: `Benchmark ${bench.symbol} does not have total-return adjusted history loaded. Refresh benchmarks or switch to Matched Basis (Auto).`
        };
      }
      targetBasis = benchIsSynthetic ? 'adjusted-synthetic' : 'total-return-adjusted';
    } else if (benchIsSynthetic) {
      targetBasis = 'adjusted-synthetic';
    } else if (benchHasTotalReturn) {
      // Auto mode: use total-return if any stock also has total-return adjSeries; otherwise align both on split-adjusted-close
      const anyStockTotalReturn = (rows || []).some(
        (r) => Array.isArray(r.adjSeries) && r.adjSeries.length >= windowSessions + 1 && normalizeBasis(r.priceBasis) !== 'raw'
      );
      targetBasis = anyStockTotalReturn ? 'total-return-adjusted' : 'split-adjusted-close';
    } else {
      targetBasis = 'split-adjusted-close';
    }

    const benchResolved = resolveSeriesForBasis(bench, targetBasis);
    if (!benchResolved.ok) {
      return { ...emptyBase, reason: benchResolved.reason };
    }

    const benchDates = Array.from(benchResolved.map.keys()).sort();
    if (benchDates.length <= windowSessions) {
      return {
        ...emptyBase,
        reason: `Benchmark ${bench.symbol} has ${benchDates.length} sessions; need at least ${windowSessions + 1} completed sessions.`
      };
    }

    // Pre-resolve stock series maps once
    const resolvedByRow = new Map();
    const dateOverlapCounts = new Map();
    for (const r of rows || []) {
      const res = resolveSeriesForBasis(r, targetBasis);
      resolvedByRow.set(r, res);
      if (res.ok) {
        for (const d of res.map.keys()) {
          if (benchResolved.map.has(d)) {
            dateOverlapCounts.set(d, (dateOverlapCounts.get(d) || 0) + 1);
          }
        }
      }
    }

    // Valid benchmark end dates that have at least windowSessions prior benchmark sessions
    const candidateEndDates = [];
    for (let i = benchDates.length - 1; i >= windowSessions; i -= 1) {
      const d = benchDates[i];
      if ((dateOverlapCounts.get(d) || 0) > 0) {
        candidateEndDates.push(d);
        if (candidateEndDates.length >= 25) break;
      }
    }
    if (!candidateEndDates.length) {
      candidateEndDates.push(benchDates[benchDates.length - 1]);
    }

    const endDate = selectedEndDate && benchDates.indexOf(selectedEndDate) >= windowSessions
      ? selectedEndDate
      : candidateEndDates[0];
    const endIdx = benchDates.indexOf(endDate);
    if (endIdx < windowSessions) {
      return {
        ...emptyBase,
        endDateChoices: candidateEndDates,
        reason: `Selected end date ${endDate} lacks ${windowSessions} prior benchmark trading sessions.`
      };
    }

    const startDate = benchDates[endIdx - windowSessions];
    const benchStart = benchResolved.map.get(startDate);
    const benchEnd = benchResolved.map.get(endDate);
    if (!(benchStart > 0 && benchEnd > 0)) {
      return { ...emptyBase, reason: 'Invalid benchmark endpoint prices.' };
    }
    const benchRetPct = Number(((benchEnd / benchStart - 1) * 100).toFixed(2));

    // Group rows & evaluate each member strictly at [startDate, endDate]
    const groups = new Map();
    for (const r of rows || []) {
      const name = by === 'all' ? 'All filtered stocks' : String(r[by] || '').trim() || 'Unclassified';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(r);
    }

    let totalIncluded = 0;
    let totalBeating = 0;
    let currencyMismatchCount = 0;
    const allExcess = [];

    const results = Array.from(groups, ([name, members]) => {
      const eligible = [];
      const excluded = [];

      for (const r of members) {
        const res = resolvedByRow.get(r);
        if (!res || !res.ok) {
          excluded.push({ row: r, reason: (res && res.reason) || 'No comparable price history' });
          continue;
        }
        const pStart = res.map.get(startDate);
        const pEnd = res.map.get(endDate);
        if (pStart == null && pEnd == null) {
          excluded.push({ row: r, reason: `Missing closes on both ${startDate} and ${endDate}` });
          continue;
        }
        if (pEnd == null) {
          excluded.push({ row: r, reason: `Missing end close (${endDate})` });
          continue;
        }
        if (pStart == null) {
          excluded.push({ row: r, reason: `Missing start close (${startDate})` });
          continue;
        }
        if (!(Number.isFinite(pStart) && pStart > 0 && Number.isFinite(pEnd) && pEnd > 0)) {
          excluded.push({ row: r, reason: 'Non-positive or invalid endpoint price' });
          continue;
        }

        const stockRetPct = Number(((pEnd / pStart - 1) * 100).toFixed(2));
        const excessPp = Number((stockRetPct - benchRetPct).toFixed(2));
        const stockCcy = String(r.currency || 'USD').toUpperCase();
        const ccyMismatch = stockCcy !== bench.currency;

        eligible.push({
          row: r,
          symbol: r.symbol,
          currency: stockCcy,
          ccyMismatch,
          startPrice: pStart,
          endPrice: pEnd,
          stockRetPct,
          excessPp,
          beating: excessPp > 0
        });
      }

      eligible.sort((a, b) => Math.abs(b.excessPp) - Math.abs(a.excessPp) || a.symbol.localeCompare(b.symbol));
      const removed = exclude && eligible.length ? eligible.shift() : null;

      const excessVals = eligible.map((e) => e.excessPp).sort((a, b) => a - b);
      const stockVals = eligible.map((e) => e.stockRetPct).sort((a, b) => a - b);
      const n = eligible.length;
      const beatingCount = eligible.filter((e) => e.beating).length;
      const beatingPct = n ? Number(((beatingCount / n) * 100).toFixed(1)) : null;
      const medianExcessPp = calcMedian(excessVals);
      const meanExcessPp = calcMean(excessVals);
      const medianStockRetPct = calcMedian(stockVals);
      const groupCcyMismatch = eligible.filter((e) => e.ccyMismatch).length;

      totalIncluded += n;
      totalBeating += beatingCount;
      currencyMismatchCount += groupCcyMismatch;
      for (const v of excessVals) allExcess.push(v);

      return {
        name,
        members,
        eligible,
        excluded,
        removed,
        n,
        beatingCount,
        beatingPct,
        medianExcessPp: medianExcessPp != null ? Number(medianExcessPp.toFixed(2)) : null,
        meanExcessPp: meanExcessPp != null ? Number(meanExcessPp.toFixed(2)) : null,
        medianStockRetPct: medianStockRetPct != null ? Number(medianStockRetPct.toFixed(2)) : null,
        currencyMismatchCount: groupCcyMismatch
      };
    }).sort((a, b) => (b.medianExcessPp ?? -Infinity) - (a.medianExcessPp ?? -Infinity) || a.name.localeCompare(b.name));

    allExcess.sort((a, b) => a - b);
    const overallMedianExcessPp = allExcess.length ? Number(calcMedian(allExcess).toFixed(2)) : null;
    const overallBeatingPct = totalIncluded ? Number(((totalBeating / totalIncluded) * 100).toFixed(1)) : null;

    const ccyNote = currencyMismatchCount > 0
      ? `Currency limitation: ${currencyMismatchCount} included holding(s) trade in non-${bench.currency} local currencies; excess returns compare unhedged local price changes against ${bench.symbol} (${bench.currency}).`
      : `All included holdings match ${bench.currency} (benchmark currency).`;

    const caNote =
      targetBasis === 'total-return-adjusted'
        ? 'Corporate-action basis: total-return adjusted closes (splits and cash dividends). Still verify special distributions, spin-offs, and ADR ratios.'
        : targetBasis === 'adjusted-synthetic'
          ? 'Synthetic demo fixture series (no cash dividends or corporate actions).'
          : 'Corporate-action limitation: split-adjusted closes exclude cash dividends (high-yield stocks vs dividend-paying ETFs may understate total return). Descriptive period breadth only — not historical alpha.';

    return {
      available: true,
      reason: null,
      benchmarkSymbol: bench.symbol,
      benchmarkCurrency: bench.currency,
      windowSessions,
      startDate,
      endDate,
      endDateChoices: candidateEndDates,
      benchRetPct,
      comparisonBasis: targetBasis,
      comparisonBasisLabel: basisLabel(targetBasis),
      totalMembers: (rows || []).length,
      totalIncluded,
      totalBeating,
      overallBeatingPct,
      overallMedianExcessPp,
      currencyMismatchCount,
      limitationsNote: `${ccyNote} ${caNote}`,
      results
    };
  }

  const pct = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%');
  const pp = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + ' pp');

  const ui = {
    mode: 'snapshot',
    by: 'all',
    metric: 'discount',
    exclude: false,
    benchmark: 'SPY',
    windowSessions: 20,
    basisMode: 'auto'
  };

  function render(box, rows, open, ctx) {
    const context = ctx || {};
    const benchmarks = context.benchmarks || {};
    const benchmarkMeta = context.benchmarkMeta || {};

    function add(parent, tag, label, cls) {
      const node = document.createElement(tag);
      if (label !== undefined && label !== null) node.textContent = label;
      if (cls) node.className = cls;
      parent.append(node);
      return node;
    }

    const panel = add(box, 'div', '', 'vc-detail-card');

    // Header + Mode Switcher (Snapshot Peers | 5D / 20D Benchmark Breadth)
    const headRow = add(panel, 'div', '', 'vc-between');
    headRow.style.marginBottom = '10px';
    const titleBox = add(headRow, 'div', '');
    add(titleBox, 'div', 'Cross-Sectional & Benchmark-Relative Breadth', 'vc-eyebrow');
    add(titleBox, 'h3', 'Peer Lab');

    const modeTabs = add(headRow, 'div', '', 'vc-row');
    modeTabs.setAttribute('role', 'tablist');
    modeTabs.setAttribute('aria-label', 'Peer Lab analysis mode');
    const bSnap = add(modeTabs, 'button', 'Snapshot & Valuation', 'vc-btn vc-btn-sm' + (ui.mode === 'snapshot' ? ' active' : ''));
    bSnap.type = 'button';
    bSnap.setAttribute('role', 'tab');
    bSnap.setAttribute('aria-selected', String(ui.mode === 'snapshot'));
    const bBench = add(modeTabs, 'button', '5D / 20D Benchmark Breadth', 'vc-btn vc-btn-sm' + (ui.mode === 'benchmark' ? ' active' : ''));
    bBench.type = 'button';
    bBench.setAttribute('role', 'tab');
    bBench.setAttribute('aria-selected', String(ui.mode === 'benchmark'));

    const controls = add(panel, 'div', '');
    controls.style.cssText = 'display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin-bottom:10px';
    const output = add(panel, 'div', '');
    output.setAttribute('aria-live', 'polite');

    function picker(parent, title, values, current, change) {
      const label = add(parent, 'label', title);
      label.style.cssText = 'max-width:100%;font-size:12px;font-weight:600;color:var(--vc-muted)';
      const select = add(label, 'select', '', 'vc-select');
      select.style.cssText = 'display:block;max-width:100%;margin-top:4px;min-height:34px;font-size:12.5px';
      for (const [value, name] of Object.entries(values)) {
        const opt = add(select, 'option', name);
        opt.value = value;
      }
      select.value = String(current);
      select.onchange = () => {
        change(select.value);
        draw();
      };
      return select;
    }

    let chosenSnapshotPeriod;
    let chosenBenchEndDate = null;

    function rebuildControls() {
      controls.replaceChildren();
      picker(controls, 'Group by', { sector: 'Sector', theme: 'Theme', currency: 'Currency', all: 'All filtered stocks' }, ui.by, (v) => {
        ui.by = v;
      });

      if (ui.mode === 'snapshot') {
        picker(controls, 'Metric', metrics, ui.metric, (v) => {
          ui.metric = v;
          chosenSnapshotPeriod = undefined;
        });
        const datesSel = picker(controls, 'Price period', {}, '', (v) => {
          chosenSnapshotPeriod = v;
        });
        datesSel.id = 'peerSnapshotDates';
      } else {
        const availBench = Object.keys(benchmarks).filter((k) => Array.isArray(benchmarks[k]) && benchmarks[k].length >= 6);
        const benchChoices = {};
        for (const sym of Array.from(new Set(['SPY', 'XLU', 'XLI', 'SMH', ...availBench]))) {
          const loaded = availBench.includes(sym);
          benchChoices[sym] = loaded ? sym : `${sym} (not loaded)`;
        }
        if (!benchChoices[ui.benchmark]) ui.benchmark = availBench[0] || 'SPY';
        picker(controls, 'Benchmark', benchChoices, ui.benchmark, (v) => {
          ui.benchmark = v;
          chosenBenchEndDate = null;
        });
        picker(controls, 'Session window', { 5: '5 trading sessions', 20: '20 trading sessions' }, String(ui.windowSessions), (v) => {
          ui.windowSessions = Number(v) === 5 ? 5 : 20;
          chosenBenchEndDate = null;
        });
        picker(controls, 'Price basis', { auto: 'Matched Basis (Auto)', 'total-return': 'Total-Return Adjusted Only' }, ui.basisMode, (v) => {
          ui.basisMode = v;
        });
        const endSel = picker(controls, 'End session', {}, '', (v) => {
          chosenBenchEndDate = v;
        });
        endSel.id = 'peerBenchEndDate';
      }

      const checkLbl = add(controls, 'label', '');
      checkLbl.style.cssText = 'display:inline-flex;align-items:center;gap:6px;font-size:12.5px;min-height:34px;cursor:pointer';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = ui.exclude;
      check.onchange = () => {
        ui.exclude = check.checked;
        draw();
      };
      checkLbl.append(check, document.createTextNode('Exclude largest |value| per group'));
    }

    function drawSnapshot() {
      const { choices, results } = summarize(rows, ui.by, ui.metric, ui.exclude, chosenSnapshotPeriod);
      const datesSel = controls.querySelector('#peerSnapshotDates');
      if (datesSel) {
        datesSel.replaceChildren();
        for (const key of choices) {
          const opt = add(datesSel, 'option', key.split(' / ').reverse().join(' → '));
          opt.value = key;
        }
        if (chosenSnapshotPeriod && choices.includes(chosenSnapshotPeriod)) datesSel.value = chosenSnapshotPeriod;
        datesSel.disabled = !choices.length;
      }
      output.replaceChildren();
      if (!choices.length) {
        add(
          output,
          'p',
          rows.length ? 'No comparable dated values. Refresh prices or choose another metric.' : 'No stocks match the current filters.',
          'vc-muted'
        );
        return;
      }
      add(
        output,
        'p',
        rows.length +
          ' filtered stocks · Equal weight, local currency. Coverage counts included stocks over all group members. Expand a group to inspect omissions.' +
          (ui.metric === 'discount' ? ' Positive means cheaper than its own history. Earnings inputs may have different reporting dates.' : ''),
        'vc-muted'
      );
      for (const g of results) {
        const item = add(output, 'details', '');
        item.style.cssText = 'padding:12px 0;border-top:1px solid var(--vc-border)';
        const title = add(item, 'summary', '');
        title.style.cssText = 'cursor:pointer;overflow-wrap:anywhere';
        add(title, 'strong', g.name + ' · ' + g.n + '/' + g.members.length);
        add(title, 'span', '   Median ' + pct(g.median) + '   ·   Mean ' + pct(g.mean));
        if (g.n && ui.metric !== 'off') {
          add(title, 'span', ' · ' + g.positive + '/' + g.n + ' above zero');
          const bar = add(title, 'div', '');
          bar.style.cssText = 'height:5px;margin-top:8px;border-radius:4px;background:var(--vc-border)';
          add(bar, 'div', '').style.cssText = 'height:100%;background:var(--vc-accent);width:' + (100 * g.positive) / g.n + '%';
        }
        if (g.removed) add(title, 'small', ' · Removed ' + g.removed.symbol + ' ' + pct(g.removed[ui.metric]));
        for (const r of [...g.eligible, ...g.members.filter((m) => !g.eligible.includes(m))]) {
          const line = add(item, 'div', '', 'vc-between');
          line.style.marginTop = '8px';
          const button = add(line, 'button', r.symbol, 'vc-btn vc-btn-sm');
          button.type = 'button';
          button.onclick = () => open(r.symbol);
          const reason = g.eligible.includes(r)
            ? pct(r[ui.metric])
            : r === g.removed
              ? 'Excluded by toggle'
              : !Number.isFinite(r[ui.metric])
                ? 'Missing metric'
                : period(r, ui.metric) || 'Invalid or missing dates';
          add(line, 'span', reason, 'vc-muted');
        }
      }
    }

    function drawBenchmarkBreadth() {
      output.replaceChildren();
      const rawBench = benchmarks[ui.benchmark];
      const meta = benchmarkMeta[ui.benchmark] || {};
      const benchSpec = rawBench
        ? {
            symbol: ui.benchmark,
            currency: meta.currency || 'USD',
            priceBasis: meta.priceBasis || 'split-adjusted-close',
            adjustedBasis: meta.adjustedBasis || null,
            ohlcv: rawBench,
            adjSeries: Array.isArray(meta.adjSeries) ? meta.adjSeries : []
          }
        : null;

      if (!benchSpec || !benchSpec.ohlcv.length) {
        const empty = add(output, 'div', '', 'vc-callout-neutral');
        add(
          empty,
          'p',
          `Benchmark ${ui.benchmark} history is not loaded locally yet. Load SPY/XLU/XLI/SMH benchmarks (or Synthetic Demo when offline) to compute ${ui.windowSessions}-session common-endpoint breadth.`,
          ''
        );
        if (typeof context.onLoadBenchmarks === 'function' && !context.isOffline) {
          const bLoad = add(empty, 'button', 'Load Benchmarks (SPY · XLU · XLI · SMH)', 'vc-btn vc-btn-primary vc-btn-sm');
          bLoad.type = 'button';
          bLoad.onclick = () => context.onLoadBenchmarks();
        }
        return;
      }

      const summary = summarizeBenchmarkBreadth(rows, benchSpec, {
        by: ui.by,
        windowSessions: ui.windowSessions,
        exclude: ui.exclude,
        basisMode: ui.basisMode,
        selectedEndDate: chosenBenchEndDate
      });

      const endSel = controls.querySelector('#peerBenchEndDate');
      if (endSel) {
        endSel.replaceChildren();
        for (const d of summary.endDateChoices) {
          const opt = add(endSel, 'option', d);
          opt.value = d;
        }
        if (summary.endDate && summary.endDateChoices.includes(summary.endDate)) {
          endSel.value = summary.endDate;
        }
        endSel.disabled = !summary.endDateChoices.length;
      }

      if (!summary.available) {
        add(output, 'p', summary.reason || 'Unable to compute benchmark-relative breadth.', 'vc-muted');
        return;
      }

      // Summary KPI Strip
      const kpiRow = add(output, 'div', '', 'vc-thesis-kpis');
      kpiRow.style.marginTop = '6px';
      const kpiItems = [
        ['Common Window', `${summary.startDate} → ${summary.endDate}`, `${summary.windowSessions} trading sessions · ${summary.comparisonBasisLabel}`],
        [`${summary.benchmarkSymbol} Return`, pct(summary.benchRetPct), `${summary.benchmarkCurrency} benchmark endpoint return`],
        ['Median Excess', pp(summary.overallMedianExcessPp), `Sample: ${summary.totalIncluded}/${summary.totalMembers} matched`],
        ['Beating Benchmark', summary.totalIncluded ? `${summary.totalBeating}/${summary.totalIncluded} (${summary.overallBeatingPct}%)` : '—', 'Strictly > 0 pp excess (descriptive breadth)']
      ];
      for (const [lbl, val, sub] of kpiItems) {
        const k = add(kpiRow, 'div', '', 'vc-kpi-card');
        add(k, 'div', lbl, 'vc-kpi-label');
        add(k, 'div', val, 'vc-kpi-value');
        add(k, 'div', sub, 'vc-kpi-sub');
      }

      // Limitations disclosure (currency, corporate actions, no alpha claim)
      const lim = add(output, 'div', '', 'vc-callout-neutral');
      lim.style.marginBottom = '10px';
      add(lim, 'strong', 'Method & Limitations: ');
      lim.append(
        document.createTextNode(
          `Uses strictly common endpoints (${summary.startDate} and ${summary.endDate}); missing dates are excluded rather than forward-filled. ${summary.limitationsNote}`
        )
      );

      if (!rows.length) {
        add(output, 'p', 'No stocks match the current filters.', 'vc-muted');
        return;
      }

      for (const g of summary.results) {
        const item = add(output, 'details', '');
        item.style.cssText = 'padding:12px 0;border-top:1px solid var(--vc-border)';
        const title = add(item, 'summary', '');
        title.style.cssText = 'cursor:pointer;overflow-wrap:anywhere';
        add(title, 'strong', `${g.name} · ${g.n}/${g.members.length}`);
        add(title, 'span', `   Median ${pp(g.medianExcessPp)}   ·   Mean ${pp(g.meanExcessPp)}`);
        if (g.n) {
          add(title, 'span', ` · ${g.beatingCount}/${g.n} (${g.beatingPct}%) beating ${summary.benchmarkSymbol}`);
          const bar = add(title, 'div', '');
          bar.style.cssText = 'height:5px;margin-top:8px;border-radius:4px;background:var(--vc-border)';
          add(bar, 'div', '').style.cssText = 'height:100%;background:var(--vc-accent);width:' + (100 * g.beatingCount) / g.n + '%';
        }
        if (g.removed) {
          add(title, 'small', ` · Removed ${g.removed.symbol} ${pp(g.removed.excessPp)}`);
        }

        for (const e of g.eligible) {
          const line = add(item, 'div', '', 'vc-between');
          line.style.marginTop = '8px';
          const left = add(line, 'div', '', 'vc-row');
          const btn = add(left, 'button', e.symbol, 'vc-btn vc-btn-sm');
          btn.type = 'button';
          btn.onclick = () => open(e.symbol);
          if (e.ccyMismatch) {
            add(left, 'span', `${e.currency} vs ${summary.benchmarkCurrency}`, 'vc-badge vc-badge-warn');
          }
          add(
            line,
            'span',
            `${pp(e.excessPp)} (${pct(e.stockRetPct)} stock vs ${pct(summary.benchRetPct)} ${summary.benchmarkSymbol})`,
            e.excessPp > 0 ? 'vc-num-good' : e.excessPp < 0 ? 'vc-num-bad' : 'vc-muted'
          );
        }
        if (g.removed) {
          const line = add(item, 'div', '', 'vc-between');
          line.style.marginTop = '8px';
          const btn = add(line, 'button', g.removed.symbol, 'vc-btn vc-btn-sm');
          btn.type = 'button';
          btn.onclick = () => open(g.removed.symbol);
          add(line, 'span', `Excluded by outlier toggle (${pp(g.removed.excessPp)})`, 'vc-muted');
        }
        for (const ex of g.excluded) {
          const line = add(item, 'div', '', 'vc-between');
          line.style.marginTop = '8px';
          const btn = add(line, 'button', ex.row.symbol, 'vc-btn vc-btn-sm');
          btn.type = 'button';
          btn.onclick = () => open(ex.row.symbol);
          add(line, 'span', ex.reason, 'vc-muted');
        }
      }
    }

    function draw() {
      if (ui.mode === 'benchmark') drawBenchmarkBreadth();
      else drawSnapshot();
    }

    bSnap.onclick = () => {
      ui.mode = 'snapshot';
      bSnap.classList.add('active');
      bBench.classList.remove('active');
      bSnap.setAttribute('aria-selected', 'true');
      bBench.setAttribute('aria-selected', 'false');
      rebuildControls();
      draw();
    };
    bBench.onclick = () => {
      ui.mode = 'benchmark';
      bBench.classList.add('active');
      bSnap.classList.remove('active');
      bBench.setAttribute('aria-selected', 'true');
      bSnap.setAttribute('aria-selected', 'false');
      rebuildControls();
      draw();
    };

    rebuildControls();
    draw();
  }

  const api = { summarize, summarizeBenchmarkBreadth, render };
  if (typeof module !== 'undefined') module.exports = api;
  else window.VidenPeers = api;
})();
