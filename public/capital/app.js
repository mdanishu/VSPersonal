/* global VidenMath, VidenThesis, VidenStorage, VidenCharts */
(function () {
  'use strict';

  const M = window.VidenMath;
  const T = window.VidenThesis;
  const S = window.VidenStorage;
  const C = window.VidenCharts;

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = String(text);
    return n;
  };

  // -------------------------------------------------------------------------
  // State & Undo Stack
  // -------------------------------------------------------------------------
  const boot = S.loadAndMigrateState();
  let state = boot.state;
  const undoStack = [];
  let activeView = 'Overview';
  let activeScreen = 'All';
  let sortCol = 'rank';
  let sortDir = 1;
  let searchText = '';
  let activeTag = '';
  let compareSymbols = [];
  let compareFilter = '';
  let thesisData = T.DEFAULT_EIA_DATA;
  let thesisPathId = 'ai-electrification';
  let thesisCustomCagr = null;
  let isRefreshing = false;
  let activeDetailSymbol = null;
  let activeDetailTab = 'financials';
  let showPePriceChannel = false;
  const BENCHMARK_SYMBOLS = ['SPY', 'XLU', 'XLI', 'SMH'];
  const benchmarkCache = {};
  const benchmarkMeta = {};
  let businessProfilesCache = {};
  let earningsCache = {
    events: [],
    bySymbol: {},
    generatedAt: null,
    windowStart: null,
    windowEnd: null,
    loading: false,
    error: null
  };

  const STANDARD_SCORECARD_CRITERIA = [
    'Competitive moat',
    'Barriers to entry',
    'Thesis alignment',
    'Long-term growth',
    'Revenue visibility',
    'Balance sheet',
    'Cash flow quality',
    'Current valuation',
    'Downside protection',
    'Overall appeal'
  ];

  const PERSONAL_THESIS_SECTIONS = [
    ['Competitive Moat', 'What makes this business hard to displace over the next 5–10 years?'],
    ['Catalysts & Demand Drivers', 'What concrete milestones or structural tailwinds drive earnings growth?'],
    ['Key Risks', 'What operational, balance-sheet, policy, or competitive risks could derail the thesis?'],
    ['Opposing Thesis (Bear Case)', 'What is the strongest steel-man argument against owning this stock at today’s price?'],
    ['Entry & Sizing Plan', 'What price zone, catalyst confirmation, or position sizing discipline applies here?']
  ];

  function getBusinessProfile(sym) {
    if (!sym) return null;
    const normObj = S.normalizeSymbol(sym);
    const key = typeof normObj === 'string' ? normObj : normObj && normObj.symbol;
    return (key && businessProfilesCache[key]) || businessProfilesCache[String(sym).trim().toUpperCase()] || null;
  }

  const JOURNAL_CATEGORIES = [
    'Thesis Update',
    'Earnings Call',
    'Valuation / Entry',
    'Risk Check',
    'Buy / Trim Decision'
  ];

  const VIEWS = {
    Overview: ['symbol', 'rank', 'price', 'dayMove', 'off', 'pe', 'discount', 'forward', 'videnScore', 'initial'],
    Businesses: [],
    Earnings: [],
    'Entry Levels': ['symbol', 'currency', 'price', 'initial', 'aggressive', 'liveZone', 'target', 'distance', 'risk', 'researchDate'],
    Valuation: ['symbol', 'currency', 'marketCap', 'price', 'ath', 'off', 'upside', 'pe', 'pe5', 'discount', 'forward', 'peg', 'priceFcf', 'ps', 'ev', 'asOf'],
    'Financial Health': ['symbol', 'growth', 'epsGrowth', 'margin', 'roic', 'fcf', 'debt', 'interestCoverage', 'dividendYield', 'dilutionPct', 'asOf', 'source'],
    Technicals: ['symbol', 'price', 'dayMove', 'low52', 'high52', 'rsi', 'ma20', 'ma50', 'ma100', 'ma200', 'gap', 'relVol', 'alpha3m', 'beta', 'volAnn', 'ytdReturn', 'date'],
    Research: ['symbol', 'rating', 'videnScore', 'signal', 'verdict', 'assessment', 'theme', 'researchDate'],
    Compare: [],
    'Peer Lab': [],
    Visuals: [],
    'Electricity Thesis': [],
    'X-Ray': [],
    'Quant Lab': [],
    Biopharma: []
  };

  // Top-level focused views vs. 1-click depth inside "More ▾"
  const PRIMARY_VIEWS = ['Overview', 'Businesses', 'Biopharma', 'Earnings', 'Entry Levels', 'Valuation'];
  const SECONDARY_VIEW_GROUPS = [
    { group: 'Deep Fundamentals', views: ['Financial Health', 'Technicals', 'Research'] },
    { group: 'Analysis & Thesis', views: ['Compare', 'Peer Lab', 'Visuals', 'Electricity Thesis'] },
    { group: 'Portfolio & Quant Tools', views: ['X-Ray', 'Quant Lab'] }
  ];
  const PRIMARY_SCREENS = [
    { key: 'All', label: 'All' },
    { key: 'In Initial Zone', label: 'Buy Zone' },
    { key: 'Deep Dives', label: 'Deep Dives' },
    { key: 'Pinned', label: 'Pinned' }
  ];
  const SECONDARY_SCREENS = [
    'Growth at a Discount',
    'At / Below Target',
    'Below 200D',
    '≥25% Off ATH',
    'P/E Disc ≥20%'
  ];

  const COL_META = {
    symbol: { title: 'Symbol', type: 'symbol' },
    rank: { title: 'Rank', type: 'int' },
    currency: { title: 'CCY', type: 'text' },
    marketCap: { title: 'Mkt Cap', type: 'mcap' },
    price: { title: 'Price', type: 'num' },
    dayMove: { title: '1D %', type: 'signedPct' },
    ath: { title: 'ATH', type: 'num' },
    off: { title: 'Off ATH', type: 'signedPct' },
    upside: { title: 'To ATH', type: 'pct' },
    pe: { title: 'P/E', type: 'x' },
    pe5: { title: '5Y P/E', type: 'x' },
    discount: { title: 'P/E Disc', type: 'signedPct' },
    forward: { title: 'Fwd P/E', type: 'x' },
    peg: { title: 'PEG', type: 'num' },
    priceFcf: { title: 'P/FCF', type: 'x' },
    ps: { title: 'P/S', type: 'x' },
    ev: { title: 'EV/EBITDA', type: 'x' },
    growth: { title: 'Rev YoY', type: 'signedPct' },
    epsGrowth: { title: 'EPS YoY', type: 'signedPct' },
    margin: { title: 'Op Margin', type: 'pct' },
    roic: { title: 'ROIC', type: 'pct' },
    fcf: { title: 'FCF Yield', type: 'pct' },
    debt: { title: 'Debt/EBITDA', type: 'x' },
    interestCoverage: { title: 'Int Cov', type: 'x' },
    dividendYield: { title: 'Div Yield', type: 'pct' },
    dilutionPct: { title: 'Share Chg', type: 'signedPct' },
    low52: { title: '52w Low', type: 'num' },
    high52: { title: '52w High', type: 'num' },
    rsi: { title: 'RSI-14', type: 'num1' },
    ma20: { title: 'SMA 20', type: 'num' },
    ma50: { title: 'SMA 50', type: 'num' },
    ma100: { title: 'SMA 100', type: 'num' },
    ma200: { title: 'SMA 200', type: 'num' },
    gap: { title: 'vs 200D', type: 'signedPct' },
    relVol: { title: 'Rel Vol', type: 'x' },
    alpha3m: { title: '3M Alpha', type: 'signedPct' },
    beta: { title: 'Beta', type: 'num' },
    volAnn: { title: 'Ann Vol', type: 'pct' },
    m1Return: { title: '1M %', type: 'signedPct' },
    ytdReturn: { title: 'YTD %', type: 'signedPct' },
    y1Return: { title: '1Y %', type: 'signedPct' },
    maxDd: { title: 'Win MaxDD', type: 'signedPct' },
    initial: { title: 'Initial (Snap)', type: 'text' },
    aggressive: { title: 'Aggressive (Snap)', type: 'text' },
    liveZone: { title: 'Recalc Zone', type: 'text' },
    target: { title: 'Target', type: 'num' },
    distance: { title: 'vs Target', type: 'signedPct' },
    risk: { title: 'Risk', type: 'text' },
    rating: { title: 'Snap /10', type: 'num1' },
    videnScore: { title: 'Score /100', type: 'score' },
    signal: { title: 'Signal (Snap)', type: 'text' },
    verdict: { title: 'Health (Snap)', type: 'text' },
    assessment: { title: 'Trend (Snap)', type: 'text' },
    theme: { title: 'Theme', type: 'text' },
    date: { title: 'Price Date', type: 'text' },
    asOf: { title: 'Metrics Date', type: 'text' },
    researchDate: { title: 'Research Date', type: 'text' },
    source: { title: 'Source', type: 'text' }
  };

  function currentList() {
    return state.lists[state.activeListIndex] || state.lists[0];
  }

  function pushUndo(label) {
    undoStack.push({ label, snapshot: JSON.stringify(state) });
    if (undoStack.length > 20) undoStack.shift();
    $('undoBtn').disabled = undoStack.length === 0;
  }

  function setStatus(msg) {
    $('statusBar').textContent = msg || '';
  }

  function persist(msg) {
    const res = S.saveState(state);
    if (!res.ok) setStatus(res.reason);
    else if (msg) setStatus(msg);
    applyThemeAndOfflineUi();
    renderAll();
  }

  // -------------------------------------------------------------------------
  // Enriched Row Derivation (Pure, No Side Effects)
  // -------------------------------------------------------------------------
  function buildRow(sym) {
    const raw = state.data[sym] || { symbol: sym };
    const q = raw.research || {};
    const r = {
      symbol: sym,
      ...raw,
      name: q.name || raw.entityName || sym,
      rank: q.rank ?? null,
      theme: q.theme || '',
      rating: q.rating ?? null,
      signal: q.signal || '',
      verdict: q.verdict || '',
      assessment: q.assessment || '',
      initial: q.initial || '',
      aggressive: q.aggressive || '',
      risk: q.risk || '',
      researchDate: q.date || '',
      currency: raw.currency || q.currency || 'USD'
    };

    const athCheck = M.validateAth(r.ath, r.price, r.high52);
    r.validAth = athCheck.validAth;
    r.athInvalidated = athCheck.invalidated;
    r.off = M.signedDrawdownPct(r.price, r.validAth);
    r.upside = M.recoveryUpsidePct(r.price, r.validAth);
    r.discount = M.peDiscountPct(r.pe, r.pe5);
    r.priceFcf = M.computePriceToFcf(r);
    r.gap = r.price > 0 && r.ma200 > 0 ? Number(((r.price / r.ma200 - 1) * 100).toFixed(2)) : null;
    r.distance = r.price > 0 && r.target > 0 ? Number(((r.price / r.target - 1) * 100).toFixed(2)) : null;

    // Compare strictly across valid distinct trading dates
    const hasDistinctPrior = r.date && r.previousDate && r.date !== r.previousDate;
    r.dayMove =
      r.price > 0 && r.previousClose > 0 && hasDistinctPrior
        ? Number(((r.price / r.previousClose - 1) * 100).toFixed(2))
        : null;

    // Derive full technicals from cached OHLCV when available
    if (Array.isArray(r.ohlcv) && r.ohlcv.length >= 2) {
      const derived = M.computeTechnicalSnapshot(r.ohlcv);
      if (derived) {
        if (r.ma20 == null) r.ma20 = derived.ma20;
        if (r.ma100 == null) r.ma100 = derived.ma100;
        if (!r.macd) r.macd = derived.macd;
        if (!r.bollinger) r.bollinger = derived.bollinger;
        if (r.relativeVolume == null) r.relativeVolume = derived.relativeVolume;
        if (!r.returns) r.returns = derived.returns;
        if (r.windowMaxDrawdownPct == null) r.windowMaxDrawdownPct = derived.windowMaxDrawdownPct;
      }
    }

    r.relVol = r.relativeVolume ?? null;
    r.m1Return = r.returns && typeof r.returns.m1 === 'number' ? r.returns.m1 : null;
    r.ytdReturn = r.returns && typeof r.returns.ytd === 'number' ? r.returns.ytd : null;
    r.y1Return = r.returns && typeof r.returns.y1 === 'number' ? r.returns.y1 : null;
    r.maxDd = typeof r.windowMaxDrawdownPct === 'number' ? r.windowMaxDrawdownPct : null;

    if (benchmarkCache.SPY && Array.isArray(r.ohlcv) && r.ohlcv.length >= 22) {
      r.relRisk = M.computeRelativeStrengthAndRisk(r.ohlcv, benchmarkCache.SPY, 'SPY');
    } else {
      r.relRisk = null;
    }
    r.alpha3m = r.relRisk && r.relRisk.available && r.relRisk.horizons && r.relRisk.horizons.m3 ? r.relRisk.horizons.m3.alphaPct : null;
    r.beta = r.relRisk && r.relRisk.available ? r.relRisk.beta : null;
    r.volAnn = r.relRisk && r.relRisk.available ? r.relRisk.volatilityPct : null;

    r.zonesInfo = M.computeReferenceZones(r);
    r.liveZone = r.zonesInfo.initial
      ? `${r.zonesInfo.initial.label}: ${r.zonesInfo.initial.low.toFixed(2)}–${r.zonesInfo.initial.high.toFixed(2)}`
      : '—';

    r.scoreInfo = M.computeVidenScore(r, state.settings.scoreWeights);
    r.videnScore = r.scoreInfo.score;
    if (typeof r.videnScore === 'number' && state.data[sym]) {
      state.data[sym].lastComputedScore = r.videnScore;
    }
    r.gadInfo = M.evaluateGrowthAtDiscount(r, state.settings.fxRates);
    r.moveInfo = M.explainMoveAndValuation(r);
    r.crossings = M.detectZoneCrossings(r);
    r.researchChanges = M.detectResearchChanges(r);
    return r;
  }

  function isStaleDate(isoDate, maxDays = 10) {
    if (!isoDate || !S.isIsoDate(isoDate)) return true;
    const diff = (Date.now() - Date.parse(isoDate)) / 86400000;
    return diff > maxDays;
  }

  // -------------------------------------------------------------------------
  // Deduplicated In-App Alerts
  // -------------------------------------------------------------------------
  function refreshAlerts(rows) {
    const existingKeys = new Set(state.alerts.map((a) => a.key));
    let added = 0;
    for (const r of rows) {
      const dt = r.date || 'nodate';
      for (const cr of r.crossings) {
        const key = `zone:${r.symbol}:${cr.kind}:${dt}`;
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          state.alerts.unshift({
            key,
            date: dt,
            symbol: r.symbol,
            severity: 'good',
            title: `${r.symbol} · ${cr.summary}`,
            read: false
          });
          added += 1;
        }
      }
      for (const ch of r.researchChanges || []) {
        const key = `chg:${ch.type}:${r.symbol}:${ch.date || dt}`;
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          state.alerts.unshift({
            key,
            date: ch.date || dt,
            symbol: r.symbol,
            severity: ch.severity || 'warn',
            title: `${r.symbol} · ${ch.summary}`,
            read: false
          });
          added += 1;
        }
      }
      if (r.moveInfo.estimateSignal === 'deteriorating') {
        const key = `est:${r.symbol}:${r.asOf || dt}`;
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          state.alerts.unshift({
            key,
            date: r.asOf || dt,
            symbol: r.symbol,
            severity: 'warn',
            title: `${r.symbol} · Forward P/E (${r.forward}x) > Trailing (${r.pe}x)`,
            read: false
          });
          added += 1;
        }
      }
    }
    if (state.alerts.length > 80) state.alerts = state.alerts.slice(0, 80);
    if (added > 0) S.saveState(state);
    const unread = state.alerts.filter((a) => !a.read).length;
    $('alertsCount').textContent = String(unread);
    $('alertsCount').className = unread > 0 ? 'vc-badge vc-badge-warn' : 'vc-badge';
  }

  // -------------------------------------------------------------------------
  // Screens
  // -------------------------------------------------------------------------
  const SCREENS = {
    All: () => true,
    'Growth at a Discount': (r) => r.gadInfo.passed,
    'In Initial Zone': (r) => {
      const snap = M.parseZoneText(r.initial);
      if (snap && r.price > 0 && r.price >= snap.low && r.price <= snap.high) return true;
      return Boolean(r.zonesInfo.initial && r.zonesInfo.initial.inZone);
    },
    'At / Below Target': (r) => r.distance !== null && r.distance <= 0,
    'Below 200D': (r) => r.gap !== null && r.gap < 0,
    '≥25% Off ATH': (r) => r.off !== null && r.off <= -25,
    'P/E Disc ≥20%': (r) => r.discount !== null && r.discount >= 20,
    'Deep Dives': (r) =>
      Boolean(
        (r.research && Array.isArray(r.research.dive) && r.research.dive.length) ||
          (r.userEdits && Array.isArray(r.userEdits.personalDive) && r.userEdits.personalDive.length)
      ),
    Pinned: (r) => Boolean(r.pinned)
  };

  function getFilteredRows() {
    const syms = currentList().symbols || [];
    const q = searchText.trim().toUpperCase();
    return syms
      .map(buildRow)
      .filter((r) => {
        if (activeTag && !(Array.isArray(r.tags) && r.tags.includes(activeTag))) return false;
        if (q) {
          const bp = getBusinessProfile(r.symbol);
          const bpBits = bp
            ? [
                bp.hq,
                bp.thesisRole,
                bp.overview,
                ...(bp.verticals || []),
                ...((bp.segments || []).map((s) => s.name))
              ]
            : [];
          const hay = [r.symbol, r.name, r.theme, r.sector, r.historicalAlias, ...(r.tags || []), ...bpBits]
            .join(' ')
            .toUpperCase();
          if (!hay.includes(q)) return false;
        }
        const fn = SCREENS[activeScreen] || SCREENS.All;
        return fn(r);
      });
  }

  // -------------------------------------------------------------------------
  // Formatting Helpers
  // -------------------------------------------------------------------------
  function formatMcap(val) {
    if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return '—';
    if (val >= 1e12) return (val / 1e12).toFixed(2) + 'T';
    if (val >= 1e9) return (val / 1e9).toFixed(1) + 'B';
    if (val >= 1e6) return (val / 1e6).toFixed(0) + 'M';
    return val.toFixed(0);
  }

  function formatCell(val, type, row) {
    if (val === null || val === undefined || val === '') return '—';
    if (type === 'mcap') return formatMcap(val);
    if (type === 'int') return typeof val === 'number' ? String(Math.round(val)) : String(val);
    if (type === 'num') return typeof val === 'number' ? val.toFixed(2) : String(val);
    if (type === 'num1') return typeof val === 'number' ? val.toFixed(1) : String(val);
    if (type === 'x') return typeof val === 'number' ? val.toFixed(1) + 'x' : String(val);
    if (type === 'pct') return typeof val === 'number' ? val.toFixed(1) + '%' : String(val);
    if (type === 'signedPct') return typeof val === 'number' ? (val > 0 ? '+' : '') + val.toFixed(1) + '%' : String(val);
    if (type === 'score') {
      if (row && row.scoreInfo && row.scoreInfo.withheld) return `— (${row.scoreInfo.coveragePct}%)`;
      return typeof val === 'number' ? val.toFixed(0) : '—';
    }
    return String(val);
  }

  function cellTone(col, val) {
    if (typeof val !== 'number') return '';
    if (col === 'dayMove' || col === 'ytdReturn' || col === 'm1Return' || col === 'y1Return' || col === 'alpha3m') return val > 0 ? 'vc-num-good' : val < 0 ? 'vc-num-bad' : '';
    if (col === 'discount') return val >= 20 ? 'vc-num-good' : val <= -15 ? 'vc-num-warn' : '';
    if (col === 'distance') return val <= 0 ? 'vc-num-good' : '';
    if (col === 'off' || col === 'maxDd') return val <= -25 ? 'vc-num-warn' : '';
    if (col === 'rsi') return val < 35 ? 'vc-num-good' : val > 70 ? 'vc-num-warn' : '';
    if (col === 'videnScore') return val >= 70 ? 'vc-num-good' : val < 45 ? 'vc-num-warn' : '';
    return '';
  }

  // -------------------------------------------------------------------------
  // Render: Morning Summary (Answers all 4 daily questions in <1 min)
  // -------------------------------------------------------------------------
  function renderMorningSummary(allRows) {
    const kpiBox = $('morningKpis');
    const hiBox = $('morningHighlights');
    const filingsBox = $('morningFilings');
    kpiBox.replaceChildren();
    hiBox.replaceChildren();
    if (filingsBox) filingsBox.replaceChildren();

    const priced = allRows.filter((r) => r.price > 0);
    const dates = Array.from(new Set(priced.map((r) => r.date).filter(Boolean))).sort();
    const latestClose = dates.length ? dates[dates.length - 1] : 'No closes yet';
    const staleFundamentals = allRows.filter((r) => r.asOf && isStaleDate(r.asOf, 45)).length;
    const inZoneCount = allRows.filter((r) => SCREENS['In Initial Zone'](r)).length;
    const targetHitCount = allRows.filter((r) => r.distance !== null && r.distance <= 0).length;
    const gadCount = allRows.filter((r) => r.gadInfo.passed).length;
    const deterioratingCount = allRows.filter((r) => r.moveInfo.estimateSignal === 'deteriorating').length;
    const changedScoresCount = allRows.filter((r) => (r.researchChanges || []).length > 0).length;
    const todayIso = new Date().toISOString().slice(0, 10);
    const upcomingEarnings = allRows
      .filter((r) => r.earningsDate && S.isIsoDate(r.earningsDate) && r.earningsDate >= todayIso)
      .sort((a, b) => a.earningsDate.localeCompare(b.earningsDate));
    const secCovered = allRows.filter((r) => r.sec && r.sec.available).length;

    const nextEarn = upcomingEarnings[0] || null;
    const crossingsTotal = allRows.reduce((s, r) => s + r.crossings.length, 0);
    const deepDiveCount = allRows.filter((r) => r.research?.dive?.length || r.userEdits?.personalDive?.length).length;

    const kpis = [
      {
        label: 'Latest Close',
        value: latestClose,
        sub: `${priced.length}/${allRows.length} priced` + (staleFundamentals ? ` · ${staleFundamentals} stale` : secCovered ? ` · ${secCovered} SEC` : ''),
        onClick: () => {
          const md = $('morningDetails');
          if (md) md.open = !md.open;
        }
      },
      {
        label: 'Buy Zones',
        value: `${inZoneCount} in zone`,
        sub: crossingsTotal > 0 ? `${crossingsTotal} new crossing(s) · ${targetHitCount} at target` : `${targetHitCount} at target · ${gadCount} G@D`,
        onClick: () => {
          activeView = activeView === 'Earnings' || activeView === 'Electricity Thesis' || activeView === 'Compare' ? 'Entry Levels' : activeView;
          activeScreen = 'In Initial Zone';
          renderAll();
        }
      },
      {
        label: 'Upcoming Earnings',
        value: `${upcomingEarnings.length} next 45d`,
        sub: nextEarn ? `Next: ${nextEarn.symbol} (${nextEarn.earningsDate.slice(5)})` : 'Click to view calendar',
        onClick: () => {
          activeView = 'Earnings';
          renderAll();
        }
      },
      {
        label: 'Deep Research',
        value: `${deepDiveCount} deep dives`,
        sub: `${allRows.filter((r) => r.research?.scenarios?.length).length} modeled · ${deterioratingCount} est watch`,
        onClick: () => {
          activeView = activeView === 'Earnings' || activeView === 'Electricity Thesis' ? 'Overview' : activeView;
          activeScreen = 'Deep Dives';
          renderAll();
        }
      }
    ];

    for (const k of kpis) {
      const card = el('button', 'vc-kpi-card vc-kpi-btn');
      card.type = 'button';
      card.onclick = k.onClick;
      card.append(el('div', 'vc-kpi-label', k.label), el('div', 'vc-kpi-value', k.value), el('div', 'vc-kpi-sub', k.sub));
      kpiBox.append(card);
    }

    // 3 Highlight Boxes: Biggest Movers, Zone Crossings, Estimate / Score / Earnings Watch
    const movers = allRows
      .filter((r) => typeof r.dayMove === 'number')
      .slice()
      .sort((a, b) => Math.abs(b.dayMove) - Math.abs(a.dayMove))
      .slice(0, 4);

    const b1 = el('div', 'vc-brief-box');
    b1.append(el('h3', '', 'Biggest Moves Since Prior Close'));
    if (movers.length) {
      const ul = el('ul', 'vc-brief-list');
      for (const r of movers) {
        const li = el('li');
        const btn = el('button', '', r.symbol);
        btn.type = 'button';
        btn.onclick = () => openCompanyDetail(r.symbol);
        li.append(
          btn,
          document.createTextNode(
            ` ${r.dayMove > 0 ? '+' : ''}${r.dayMove.toFixed(1)}% (${r.currency} ${r.price.toFixed(2)} · vs ${r.previousDate})`
          )
        );
        ul.append(li);
      }
      b1.append(ul);
    } else {
      b1.append(el('div', 'vc-muted', 'Refresh prices or load demo to compare valid distinct trading closes.'));
    }

    const crossings = allRows.filter((r) => r.crossings.length > 0 || SCREENS['In Initial Zone'](r)).slice(0, 4);
    const b2 = el('div', 'vc-brief-box');
    b2.append(el('h3', '', 'Active Price Zones & Crossings'));
    if (crossings.length) {
      const ul = el('ul', 'vc-brief-list');
      for (const r of crossings) {
        const li = el('li');
        const btn = el('button', '', r.symbol);
        btn.type = 'button';
        btn.onclick = () => openCompanyDetail(r.symbol);
        const note = r.crossings.length ? r.crossings[0].summary : `In zone (${r.initial || r.liveZone})`;
        li.append(btn, document.createTextNode(' · ' + note));
        ul.append(li);
      }
      b2.append(ul);
    } else {
      b2.append(el('div', 'vc-muted', 'No symbols currently inside a verified buy zone or personal target.'));
    }

    const watchItems = [];
    for (const r of upcomingEarnings.slice(0, 4)) {
      const meta = earningsCache.bySymbol[r.symbol] || r.earningsMeta;
      const tod = meta && meta.timeOfDay && meta.timeOfDay !== 'TBD' ? ` ${meta.timeOfDay}` : '';
      const est = meta && meta.epsForecast ? ` · Est ${meta.epsForecast}` : '';
      watchItems.push({ sym: r.symbol, text: `Earnings ${r.earningsDate}${tod}${est}`, isEarnings: true });
    }
    for (const r of allRows) {
      if (watchItems.length >= 5) break;
      if (r.splitWarning) watchItems.push({ sym: r.symbol, text: 'Split requires review' });
      else if (r.athInvalidated) watchItems.push({ sym: r.symbol, text: 'Imported ATH exceeded' });
      else if (r.researchChanges && r.researchChanges.length) watchItems.push({ sym: r.symbol, text: r.researchChanges[0].summary });
      else if (r.moveInfo.estimateSignal === 'deteriorating') watchItems.push({ sym: r.symbol, text: `Fwd P/E (${r.forward}x) > Trailing (${r.pe}x)` });
    }

    const b3 = el('div', 'vc-brief-box');
    const b3Head = el('div', 'vc-between');
    b3Head.append(el('h3', '', 'Upcoming Earnings & Estimate Watch'));
    const bCalJump = el('button', 'vc-btn vc-btn-sm', `Calendar (${upcomingEarnings.length}) →`);
    bCalJump.type = 'button';
    bCalJump.style.cssText = 'min-height:24px;padding:2px 8px;font-size:11px';
    bCalJump.onclick = () => {
      activeView = 'Earnings';
      renderAll();
    };
    b3Head.append(bCalJump);
    b3.append(b3Head);
    if (watchItems.length) {
      const ul = el('ul', 'vc-brief-list');
      for (const w of watchItems.slice(0, 4)) {
        const li = el('li');
        const btn = el('button', '', w.sym);
        btn.type = 'button';
        btn.onclick = () => openCompanyDetail(w.sym, w.isEarnings ? 'business' : 'financials');
        li.append(btn, document.createTextNode(' · ' + w.text));
        ul.append(li);
      }
      b3.append(ul);
    } else {
      b3.append(el('div', 'vc-muted', 'No score shifts, deteriorating P/E alerts, or upcoming earnings dates loaded yet.'));
    }

    hiBox.append(b1, b2, b3);

    // Recent SEC Filings Feed (10-K / 10-Q / 8-K, highlighting 8-K Item 2.02 earnings releases)
    if (filingsBox) {
      const feed = [];
      for (const r of allRows) {
        if (!r.sec || !r.sec.available) continue;
        const list = Array.isArray(r.sec.recentFilings) && r.sec.recentFilings.length
          ? r.sec.recentFilings
          : Array.isArray(r.sec.filings)
            ? r.sec.filings
            : [];
        for (const f of list) {
          if (f && f.filed && f.url) {
            feed.push({
              symbol: r.symbol,
              form: f.form,
              filed: f.filed,
              items: Array.isArray(f.items) ? f.items : [],
              url: f.url
            });
          }
        }
      }
      feed.sort((a, b) => String(b.filed).localeCompare(String(a.filed)));
      if (feed.length) {
        const box = el('div', 'vc-brief-box');
        const head = el('div', 'vc-between');
        head.append(
          el('h3', '', `Recent SEC EDGAR Filings (${Math.min(6, feed.length)} shown · ${secCovered} U.S. symbols loaded)`),
          el('span', 'vc-muted', 'Official sec.gov 10-K, 10-Q & 8-K submissions')
        );
        const grid = el('div', 'vc-filing-grid');
        for (const item of feed.slice(0, 6)) {
          const card = el('div', 'vc-filing-item');
          const left = el('div', 'vc-row');
          const symBtn = el('button', '', item.symbol);
          symBtn.type = 'button';
          symBtn.style.cssText = 'background:none;border:0;padding:0;color:var(--vc-accent);font-weight:700;cursor:pointer;font-size:inherit';
          symBtn.onclick = () => openCompanyDetail(item.symbol);
          const isEarnings8k = item.form === '8-K' && item.items.includes('2.02');
          const badge = el(
            'span',
            'vc-badge ' + (isEarnings8k ? 'vc-badge-good' : item.form === '10-K' ? 'vc-badge-warn' : ''),
            isEarnings8k ? '8-K 2.02 Earnings' : item.form
          );
          left.append(symBtn, badge, el('span', 'vc-muted', item.filed));
          const link = el('a', '', 'SEC ↗');
          link.href = item.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          card.append(left, link);
          grid.append(card);
        }
        box.append(head, grid);
        filingsBox.append(box);
      }
      const sumToggle = $('morningDetailsSummary');
      if (sumToggle) {
        const parts = [];
        if (movers.length) {
          const top = movers[0];
          parts.push(`Top move: ${top.symbol} ${top.dayMove > 0 ? '+' : ''}${top.dayMove.toFixed(1)}%`);
        }
        if (crossingsTotal > 0) parts.push(`${crossingsTotal} zone crossing`);
        else if (inZoneCount > 0) parts.push(`${inZoneCount} in buy zone`);
        if (nextEarn) parts.push(`Next earnings: ${nextEarn.symbol} ${nextEarn.earningsDate.slice(5)}`);
        if (feed.length > 0) parts.push(`${feed.length} SEC filings`);
        sumToggle.textContent = parts.length
          ? `Daily Highlights · ${parts.join(' · ')}`
          : 'Daily Highlights · Movers, Buy Zones, Earnings & SEC Filings';
      }
    }
  }

  // -------------------------------------------------------------------------
  // Render: Controls, Tabs, Screens, Saved Views
  // -------------------------------------------------------------------------
  function renderControls(allRows) {
    // Watchlist selector
    const sel = $('listSelect');
    sel.replaceChildren(
      ...state.lists.map((l, idx) => new Option(`${l.name} (${l.symbols.length})`, String(idx), false, idx === state.activeListIndex))
    );
    $('delListBtn').disabled = state.lists.length <= 1;
    $('moveLeftBtn').disabled = state.activeListIndex <= 0;
    $('moveRightBtn').disabled = state.activeListIndex >= state.lists.length - 1;
    $('undoBtn').disabled = undoStack.length === 0;

    // Primary View tabs (5 focused top-level tabs) + 1-Click "More ▾" Popover for deeper views
    const selectView = (vName) => {
      activeView = vName;
      if (VIEWS[vName] && VIEWS[vName].length && !VIEWS[vName].includes(sortCol)) {
        sortCol = VIEWS[vName].includes('rank') ? 'rank' : 'symbol';
        sortDir = 1;
      }
      const mv = $('moreViewsMenu');
      if (mv) mv.open = false;
      renderAll();
    };

    const vBox = $('viewTabs');
    vBox.replaceChildren();
    for (const vName of PRIMARY_VIEWS) {
      const b = el('button', 'vc-view-tab' + (activeView === vName ? ' active' : ''), vName);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(activeView === vName));
      b.onclick = () => selectView(vName);
      vBox.append(b);
    }

    const morePop = $('moreViewsPop');
    const moreSum = $('moreViewsSummary');
    if (morePop && moreSum) {
      morePop.replaceChildren();
      const isSecondaryActive = !PRIMARY_VIEWS.includes(activeView);
      moreSum.textContent = isSecondaryActive ? `${activeView} ▾` : 'More ▾';
      moreSum.classList.toggle('active', isSecondaryActive);
      SECONDARY_VIEW_GROUPS.forEach((grp, gIdx) => {
        if (gIdx > 0) morePop.append(el('div', 'vc-menu-divider'));
        morePop.append(el('div', 'vc-menu-group', grp.group));
        for (const vName of grp.views) {
          const item = el('button', 'vc-menu-item' + (activeView === vName ? ' is-current' : ''), activeView === vName ? `✓ ${vName}` : vName);
          item.type = 'button';
          item.onclick = () => selectView(vName);
          morePop.append(item);
        }
      });
    }

    // Hide stock filter/screen strip on non-list macro/compare/biopharma views for zero visual clutter
    const hideControls = activeView === 'Electricity Thesis' || activeView === 'Compare' || activeView === 'Biopharma';
    const cRow = $('controlsRow');
    if (cRow) cRow.style.display = hideControls ? 'none' : '';

    // 4 High-Signal Primary Screen Chips + Additional Screens in #moreScreenSelect
    const sBox = $('screenBar');
    sBox.replaceChildren();
    for (const { key, label } of PRIMARY_SCREENS) {
      const count = allRows.filter(SCREENS[key]).length;
      const b = el('button', 'vc-btn vc-pill' + (activeScreen === key ? ' active' : ''), `${label} (${count})`);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(activeScreen === key));
      b.onclick = () => {
        activeScreen = key;
        renderAll();
      };
      sBox.append(b);
    }

    const msSel = $('moreScreenSelect');
    if (msSel) {
      msSel.replaceChildren(new Option('More filters…', ''));
      for (const sName of SECONDARY_SCREENS) {
        const count = allRows.filter(SCREENS[sName]).length;
        msSel.append(new Option(`${sName} (${count})`, sName, false, activeScreen === sName));
      }
      msSel.value = SECONDARY_SCREENS.includes(activeScreen) ? activeScreen : '';
      msSel.classList.toggle('is-active-filter', SECONDARY_SCREENS.includes(activeScreen));
    }

    // Tag filter (auto-hide when no tags exist to reduce mobile clutter)
    const tags = Array.from(new Set(allRows.flatMap((r) => r.tags || []))).sort();
    const tf = $('tagFilter');
    const prevTag = activeTag;
    tf.replaceChildren(new Option('All tags', ''), ...tags.map((t) => new Option('#' + t, t)));
    tf.value = tags.includes(prevTag) ? prevTag : '';
    activeTag = tf.value;
    tf.classList.toggle('is-hidden', tags.length === 0);

    // Sync mobile sort dropdown
    const ms = $('mobileSortSelect');
    if (ms) {
      const val = `${sortCol}:${sortDir}`;
      if (Array.from(ms.options).some((o) => o.value === val)) {
        ms.value = val;
      }
    }

    // Saved views bar
    const svBar = $('savedViewsBar');
    svBar.replaceChildren();
    if (state.savedViews.length) {
      svBar.append(el('span', 'vc-eyebrow', 'Saved views:'));
      state.savedViews.forEach((sv, idx) => {
        const b = el('button', 'vc-btn vc-btn-sm vc-pill', sv.name);
        b.type = 'button';
        b.onclick = () => {
          activeView = sv.view || 'Overview';
          activeScreen = sv.screen || 'All';
          sortCol = sv.sortCol || 'rank';
          sortDir = sv.sortDir || 1;
          searchText = sv.searchText || '';
          $('searchInput').value = searchText;
          renderAll();
          setStatus(`Loaded saved view "${sv.name}".`);
        };
        const del = el('button', 'vc-btn vc-btn-sm', '×');
        del.type = 'button';
        del.title = `Remove saved view ${sv.name}`;
        del.onclick = () => {
          pushUndo('Remove saved view');
          state.savedViews.splice(idx, 1);
          persist('Removed saved view.');
        };
        svBar.append(b, del);
      });
    }

    $('mobileModeToggle').textContent = state.settings.compactMobileCards ? 'Table' : 'Cards';
  }

  // -------------------------------------------------------------------------
  // Render: Main Workspace Content (Table + Mobile Cards / Compare / Visuals / Thesis)
  // -------------------------------------------------------------------------
  function renderWorkspace(allRows, filteredRows) {
    const box = $('workspaceContent');
    box.replaceChildren();

    if (activeView === 'Electricity Thesis') {
      renderElectricityThesisView(box, allRows);
      return;
    }

    if (activeView === 'Biopharma') {
      if (window.VidenBiopharmaUI && typeof window.VidenBiopharmaUI.render === 'function') {
        window.VidenBiopharmaUI.render(box, {
          isOffline: Boolean(state.settings.offlineMode),
          onOpenWatchlist: (listName) => {
            const idx = state.lists.findIndex((l) => String(l.name).toLowerCase() === String(listName).toLowerCase());
            if (idx >= 0) {
              state.activeListIndex = idx;
              activeView = 'Overview';
              persist(`Switched to ${state.lists[idx].name} watchlist.`);
            }
          }
        });
      }
      return;
    }

    if (!allRows.length) {
      renderEmptyState(box);
      return;
    }

    if (activeView === 'Compare') {
      renderCompareView(box, allRows);
      return;
    }

    if (activeView === 'Peer Lab') {
      window.VidenPeers.render(box, filteredRows, openCompanyDetail, {
        benchmarks: benchmarkCache,
        benchmarkMeta,
        onLoadBenchmarks: () => loadBenchmarks(false),
        isOffline: Boolean(state.settings.offlineMode)
      });
      return;
    }

    if (activeView === 'Quant Lab') {
      if (window.VidenQuantUI && typeof window.VidenQuantUI.render === 'function') {
        window.VidenQuantUI.render(box, filteredRows.length ? filteredRows : allRows, openCompanyDetail, {
          benchmarks: benchmarkCache,
          benchmarkMeta,
          weightsMap: state.settings.portfolioWeights || {},
          onEditWeights: () => openPortfolioWeightsModal(filteredRows.length ? filteredRows : allRows),
          onLoadBenchmarks: () => loadBenchmarks(false),
          isOffline: Boolean(state.settings.offlineMode)
        });
      }
      return;
    }

    if (activeView === 'Visuals') {
      renderVisualsView(box, filteredRows);
      return;
    }

    // Sort with MISSING VALUES ALWAYS LAST in both ascending and descending directions!
    const sorted = filteredRows.slice().sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const av = a[sortCol];
      const bv = b[sortCol];
      const aMiss = av === null || av === undefined || av === '';
      const bMiss = bv === null || bv === undefined || bv === '';
      if (aMiss && bMiss) return a.symbol.localeCompare(b.symbol);
      if (aMiss) return 1;
      if (bMiss) return -1;
      if (typeof av === 'string' && typeof bv === 'string') return sortDir * av.localeCompare(bv);
      return sortDir * (Number(av) - Number(bv));
    });

    if (!sorted.length) {
      const msg = el('div', 'vc-empty');
      msg.append(
        el('h3', '', 'No symbols match this screen or filter'),
        el('p', 'vc-muted', 'Note: Unknown or missing metrics never pass strict screens like "Growth at a Discount" silently.'),
        (() => {
          const b = el('button', 'vc-btn', 'Reset Filters');
          b.type = 'button';
          b.onclick = () => {
            activeScreen = 'All';
            searchText = '';
            activeTag = '';
            $('searchInput').value = '';
            renderAll();
          };
          return b;
        })()
      );
      box.append(msg);
      return;
    }

    if (activeView === 'Businesses') {
      renderBusinessesView(box, sorted);
      return;
    }

    if (activeView === 'Earnings') {
      renderEarningsView(box, allRows, sorted);
      return;
    }

    if (activeView === 'X-Ray') {
      renderXrayView(box, allRows, sorted);
      return;
    }

    const cols = (state.customColumns && state.customColumns[activeView]) || VIEWS[activeView] || VIEWS.Overview;

    // 1. Mobile Cards View (tap-anywhere institutional triage cards on <=720px)
    const mWrap = el('div', 'vc-mobile-cards' + (state.settings.compactMobileCards ? ' is-enabled' : ''));
    for (const r of sorted) {
      const card = el('article', 'vc-mcard');
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Open ${r.symbol} (${r.name}) research detail`);
      card.onclick = () => openCompanyDetail(r.symbol);
      card.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openCompanyDetail(r.symbol);
        }
      };

      const top = el('div', 'vc-mcard-top');
      const idCol = el('div', 'vc-mcard-id');
      const symRow = el('div', 'vc-mcard-sym-row');
      symRow.append(el('span', 'vc-mcard-sym', (r.pinned ? '★ ' : '') + r.symbol));
      if (typeof r.rank === 'number') {
        symRow.append(el('span', 'vc-badge', `#${Math.round(r.rank)}`));
      }
      if (SCREENS['In Initial Zone'](r)) {
        symRow.append(el('span', 'vc-badge vc-badge-good', 'In Zone'));
      } else if (r.moveInfo && r.moveInfo.estimateSignal === 'deteriorating') {
        symRow.append(el('span', 'vc-badge vc-badge-warn', 'Est Watch'));
      }
      idCol.append(symRow, el('span', 'vc-mcard-name', r.name + (r.theme ? ` · ${r.theme}` : '')));

      const priceCol = el('div', 'vc-mcard-price-col');
      priceCol.append(
        el('span', 'vc-mcard-price', `${r.currency} ${r.price != null ? r.price.toFixed(2) : '—'}`),
        r.dayMove != null
          ? el('span', 'vc-badge ' + (r.dayMove >= 0 ? 'vc-badge-good' : 'vc-badge-bad'), `${r.dayMove > 0 ? '+' : ''}${r.dayMove.toFixed(1)}%`)
          : el('span', 'vc-muted', r.date || '')
      );
      top.append(idCol, priceCol);

      const metrics = el('div', 'vc-mcard-metrics');
      const statDefs = [
        ['Off ATH', formatCell(r.off, 'signedPct', r), cellTone('off', r.off)],
        ['P/E Disc', formatCell(r.discount, 'signedPct', r), cellTone('discount', r.discount)],
        ['Fwd P/E', formatCell(r.forward, 'x', r), ''],
        ['Score', formatCell(r.videnScore, 'score', r), cellTone('videnScore', r.videnScore)]
      ];
      for (const [lbl, val, tone] of statDefs) {
        const s = el('div', 'vc-mcard-stat');
        s.append(el('small', '', lbl), el('strong', tone || '', val));
        metrics.append(s);
      }

      const foot = el('div', 'vc-mcard-foot');
      const zoneLabel = r.initial && r.initial !== 'n/a' ? `Zone: ${r.initial.split('(')[0].trim()}` : r.liveZone !== '—' ? `Ref: ${r.liveZone}` : 'No buy zone';
      const rsiPart = typeof r.rsi === 'number' ? `RSI ${r.rsi.toFixed(0)} · ` : '';
      foot.append(
        el('span', 'vc-mcard-zone', zoneLabel),
        el('span', 'vc-mcard-chevron', `${rsiPart}Details ›`)
      );

      card.append(top, metrics, foot);
      mWrap.append(card);
    }

    // 2. Desktop / Full Sortable Table with Sticky Symbol & Headers
    const shell = el('div', 'vc-table-shell' + (state.settings.compactMobileCards ? ' hide-on-mobile' : ''));
    const table = el('table', 'vc-table');
    const thead = table.createTHead();
    const hRow = thead.insertRow();
    for (const colKey of cols) {
      const meta = COL_META[colKey] || { title: colKey, type: 'text' };
      const th = document.createElement('th');
      const btn = el(
        'button',
        'vc-sort-btn',
        meta.title + (sortCol === colKey ? (sortDir === 1 ? ' ↑' : ' ↓') : '')
      );
      btn.type = 'button';
      btn.onclick = () => {
        if (sortCol === colKey) sortDir = -sortDir;
        else {
          sortCol = colKey;
          sortDir = 1;
        }
        renderAll();
      };
      th.append(btn);
      hRow.append(th);
    }

    const tbody = table.createTBody();
    for (const r of sorted) {
      const tr = tbody.insertRow();
      for (const colKey of cols) {
        const meta = COL_META[colKey] || { title: colKey, type: 'text' };
        const td = tr.insertCell();
        if (colKey === 'symbol') {
          const btn = el('button', 'vc-sym-btn', (r.pinned ? '★ ' : '') + r.symbol);
          btn.type = 'button';
          btn.onclick = () => openCompanyDetail(r.symbol);
          td.append(btn, el('span', 'vc-sym-sub', r.name));
        } else {
          const val = r[colKey];
          td.textContent = formatCell(val, meta.type, r);
          const tone = cellTone(colKey, val);
          if (tone) td.className = tone;
        }
      }
    }

    shell.append(table);
    box.append(mWrap, shell);
  }

  function renderEmptyState(box) {
    const wrap = el('div', 'vc-empty');
    wrap.append(
      el('div', 'vc-eyebrow', 'Zero-Cost Local Research Terminal'),
      el('h2', '', 'Start Your Viden Capital Workspace'),
      el(
        'p',
        '',
        'Import your private research JSON or All Data CSV locally, add public ticker symbols to fetch daily closes and SEC EDGAR filings, or load a clearly labeled synthetic demo dataset to explore every chart, screen, and DCF tool.'
      )
    );
    const actions = el('div', 'vc-empty-actions');

    const bResearch = el('button', 'vc-btn vc-btn-primary', 'Load Research Watchlist (57 Stocks)');
    bResearch.type = 'button';
    bResearch.onclick = () => loadPublishedResearch(true);

    const bDemo = el('button', 'vc-btn', 'Load Synthetic Demo (6 Fictional)');
    bDemo.type = 'button';
    bDemo.onclick = loadSyntheticDemo;

    const bImport = el('button', 'vc-btn', 'Import JSON / CSV');
    bImport.type = 'button';
    bImport.onclick = () => $('importFile').click();

    const bAdd = el('button', 'vc-btn', '+ Add Ticker Symbols');
    bAdd.type = 'button';
    bAdd.onclick = openAddSymbolsModal;

    const bThesis = el('button', 'vc-btn vc-btn-gold', 'Open U.S. Electricity Thesis Tracker');
    bThesis.type = 'button';
    bThesis.onclick = () => {
      activeView = 'Electricity Thesis';
      renderAll();
    };

    actions.append(bResearch, bDemo, bImport, bAdd, bThesis);
    wrap.append(actions);
    box.append(wrap);
  }

  // -------------------------------------------------------------------------
  // Render: Comparison Matrix (2–10 Instruments with Sector-Aware Highlighting)
  // -------------------------------------------------------------------------
  function renderCompareView(box, allRows) {
    if (!compareSymbols.length) {
      compareSymbols = allRows.slice(0, Math.min(4, allRows.length)).map((r) => r.symbol);
    }
    const validSelected = compareSymbols.filter((s) => allRows.some((r) => r.symbol === s)).slice(0, 10);
    compareSymbols = validSelected;

    const topRow = el('div', 'vc-between');
    topRow.style.marginBottom = '8px';
    topRow.append(el('span', 'vc-eyebrow', `Select 2–10 instruments (${compareSymbols.length}/10 selected · ${allRows.length} available)`));
    const filterInp = el('input', 'vc-input');
    filterInp.type = 'search';
    filterInp.placeholder = 'Filter symbols to compare...';
    filterInp.value = compareFilter;
    filterInp.style.minHeight = '32px';
    filterInp.style.width = '200px';
    filterInp.oninput = (e) => {
      compareFilter = e.target.value;
      renderAll();
    };
    topRow.append(filterInp);
    box.append(topRow);

    const picker = el('div', 'vc-row vc-compare-picker');
    const fq = compareFilter.trim().toUpperCase();
    const candidates = allRows.filter((r) => {
      if (compareSymbols.includes(r.symbol)) return true;
      if (!fq) return true;
      return `${r.symbol} ${r.name} ${r.theme}`.toUpperCase().includes(fq);
    });
    for (const r of candidates) {
      const selected = compareSymbols.includes(r.symbol);
      const btn = el('button', 'vc-btn vc-pill' + (selected ? ' active' : ''), r.symbol);
      btn.type = 'button';
      btn.onclick = () => {
        if (selected) compareSymbols = compareSymbols.filter((s) => s !== r.symbol);
        else if (compareSymbols.length < 10) compareSymbols.push(r.symbol);
        renderAll();
      };
      picker.append(btn);
    }
    box.append(picker);

    const pickedRows = compareSymbols.map((s) => allRows.find((r) => r.symbol === s)).filter(Boolean);
    if (pickedRows.length < 2) {
      box.append(el('p', 'vc-muted', 'Select at least 2 symbols above to compare side-by-side.'));
      return;
    }

    const distinctSectors = Array.from(new Set(pickedRows.map((r) => r.scoreInfo.sectorProfile).filter(Boolean)));
    const distinctCcys = Array.from(new Set(pickedRows.map((r) => r.currency || 'USD')));
    const sameSector = distinctSectors.length <= 1;
    const parity = el('div', 'vc-row');
    parity.style.marginBottom = '10px';
    parity.append(
      el(
        'span',
        'vc-badge ' + (sameSector ? 'vc-badge-good' : 'vc-badge-warn'),
        sameSector
          ? `Sector-matched peers (${distinctSectors[0] || 'General Equity'})`
          : `Mixed sectors (${distinctSectors.join(' vs ')}) — leverage & margin comparisons are sector-sensitive`
      ),
      el(
        'span',
        'vc-badge ' + (distinctCcys.length <= 1 ? '' : 'vc-badge-warn'),
        distinctCcys.length <= 1 ? `Currency: ${distinctCcys[0]}` : `Mixed currencies: ${distinctCcys.join(' / ')} (local units shown)`
      )
    );
    box.append(parity);

    const metrics = [
      { key: 'currency', label: 'Currency', type: 'text', dir: 0 },
      { key: 'theme', label: 'Theme / Sector', type: 'text', dir: 0 },
      { key: 'marketCap', label: 'Market Cap', type: 'mcap', dir: 0 },
      { key: 'price', label: 'Last Close', type: 'num', dir: 0 },
      { key: 'off', label: 'Drawdown off ATH', type: 'signedPct', dir: 0 },
      { key: 'pe', label: 'Trailing P/E', type: 'x', dir: -1, sectorSensitive: true },
      { key: 'forward', label: 'Forward P/E', type: 'x', dir: -1, sectorSensitive: true },
      { key: 'discount', label: 'P/E Discount vs 5Y', type: 'signedPct', dir: 1 },
      { key: 'peg', label: 'PEG', type: 'num', dir: -1 },
      { key: 'priceFcf', label: 'Price / FCF', type: 'x', dir: -1 },
      { key: 'growth', label: 'Revenue YoY', type: 'signedPct', dir: 1 },
      { key: 'epsGrowth', label: 'EPS YoY', type: 'signedPct', dir: 1 },
      { key: 'margin', label: 'Operating Margin', type: 'pct', dir: 1, sectorSensitive: true },
      { key: 'roic', label: 'ROIC', type: 'pct', dir: 1 },
      { key: 'fcf', label: 'FCF Yield', type: 'pct', dir: 1 },
      { key: 'debt', label: 'Debt/EBITDA', type: 'x', dir: -1, sectorSensitive: true },
      { key: 'dividendYield', label: 'Dividend Yield', type: 'pct', dir: 0 },
      { key: 'ytdReturn', label: 'YTD Return', type: 'signedPct', dir: 1 },
      { key: 'alpha3m', label: '3M Alpha vs SPY', type: 'signedPct', dir: 1 },
      { key: 'beta', label: 'Beta vs SPY', type: 'num', dir: 0 },
      { key: 'volAnn', label: 'Annualized Volatility', type: 'pct', dir: -1 },
      { key: 'rsi', label: 'RSI-14', type: 'num1', dir: 0 },
      { key: 'videnScore', label: 'Viden Score /100 (Sector-Calibrated)', type: 'score', dir: 1 },
      { key: 'rating', label: 'Snapshot Rating /10', type: 'num1', dir: 1 }
    ];

    const wrap = el('div', 'vc-compare-grid');
    const tbl = el('table', 'vc-mini-table');
    const head = tbl.createTHead().insertRow();
    head.append(el('th', '', 'Metric'));
    for (const r of pickedRows) {
      const th = document.createElement('th');
      const b = el('button', 'vc-sym-btn', r.symbol);
      b.type = 'button';
      b.onclick = () => openCompanyDetail(r.symbol);
      th.append(b);
      head.append(th);
    }

    const tb = tbl.createTBody();
    for (const m of metrics) {
      const tr = tb.insertRow();
      tr.append(el('td', '', m.label));
      const highlightAllowed = m.dir !== 0 && (sameSector || !m.sectorSensitive);
      const nums = pickedRows.map((r) => (typeof r[m.key] === 'number' ? r[m.key] : null)).filter((v) => v !== null);
      const best = highlightAllowed && nums.length >= 2 ? (m.dir > 0 ? Math.max(...nums) : Math.min(...nums)) : null;
      const worst = highlightAllowed && nums.length >= 2 ? (m.dir > 0 ? Math.min(...nums) : Math.max(...nums)) : null;
      for (const r of pickedRows) {
        const td = tr.insertCell();
        const val = r[m.key];
        td.textContent = formatCell(val, m.type, r);
        if (best !== null && val === best && best !== worst) td.className = 'vc-compare-best';
        else if (worst !== null && val === worst && best !== worst) td.className = 'vc-compare-worst';
      }
    }
    wrap.append(tbl);
    box.append(
      wrap,
      el(
        'p',
        'vc-chart-legend',
        sameSector
          ? 'Green highlights strongest relative peer value; amber flags weakest across this matched sector group.'
          : 'Sector-sensitive multiples (P/E, Margin, Debt/EBITDA) suppress peer highlighting across mixed sectors; Viden Score /100 applies sector-calibrated thresholds.'
      )
    );

    // Pairwise Return Correlation Matrix Heatmap (Diversification Check)
    const corrCard = el('div', 'vc-detail-card');
    corrCard.style.marginTop = '14px';
    corrCard.append(el('h3', '', 'Pairwise Daily Return Correlation Matrix (Diversification Check)'));
    const corrMount = el('div');
    corrCard.append(corrMount);
    box.append(corrCard);

    const initialSeries = pickedRows.map((r) => ({ symbol: r.symbol, ohlcv: r.ohlcv || [] }));
    C.renderCorrelationHeatmap(corrMount, M.computeCorrelationMatrix(initialSeries, 30));

    // Hydrate full IndexedDB OHLCV history in background if any symbol was trimmed in localStorage
    const needsIdb = pickedRows.some((r) => !Array.isArray(r.ohlcv) || r.ohlcv.length < 120);
    if (needsIdb) {
      Promise.all(
        pickedRows.map(async (r) => {
          const hist = await S.getHistoryEntry(r.symbol);
          const full = hist && Array.isArray(hist.ohlcv) && hist.ohlcv.length > (r.ohlcv ? r.ohlcv.length : 0) ? hist.ohlcv : r.ohlcv || [];
          return { symbol: r.symbol, ohlcv: full };
        })
      ).then((hydratedSeries) => {
        if (corrMount.isConnected) {
          C.renderCorrelationHeatmap(corrMount, M.computeCorrelationMatrix(hydratedSeries, 30));
        }
      });
    }
  }

  // -------------------------------------------------------------------------
  // Render: Visuals (Drawdown Heatmap + Valuation Discount vs Growth Scatter)
  // -------------------------------------------------------------------------
  function renderVisualsView(box, rows) {
    const grid = el('div', 'vc-detail-grid');

    const c1 = el('div', 'vc-detail-card');
    c1.append(el('h3', '', 'Drawdown Heatmap (% Off Verified ATH)'));
    const hBox = el('div');
    C.renderDrawdownHeatmap(hBox, rows, openCompanyDetail);
    c1.append(hBox);

    const c2 = el('div', 'vc-detail-card');
    c2.append(el('h3', '', 'Valuation Discount vs Earnings Growth'));
    const sBox = el('div');
    C.renderValuationScatter(sBox, rows, openCompanyDetail);
    c2.append(sBox);

    grid.append(c1, c2);
    box.append(grid);
  }

  // -------------------------------------------------------------------------
  // Render: U.S. Electricity Buildout Thesis Tracker (EIA TWh vs GW vs GWh)
  // -------------------------------------------------------------------------
  function renderElectricityThesisView(box, allRows) {
    const series = thesisData.annualSeries || T.DEFAULT_EIA_DATA.annualSeries;
    const latest = series[series.length - 1];
    const traj = T.projectTrajectory(series, thesisPathId, thesisCustomCagr);

    const topBar = el('div', 'vc-between');
    const titleWrap = el('div');
    titleWrap.append(
      el('div', 'vc-eyebrow', `${thesisData.sourceAgency || 'U.S. EIA'} · Sector Thesis Stress Test · ${thesisData.datasetVersion || 'reference'}`),
      el('h2', '', 'U.S. Electricity Buildout vs. 2030 Trajectories')
    );

    const controls = el('div', 'vc-row');
    const sel = el('select', 'vc-select');
    sel.setAttribute('aria-label', 'Select 2030 electricity growth trajectory');
    for (const p of T.GROWTH_PATHS) {
      sel.append(new Option(p.label, p.id, false, p.id === thesisPathId && thesisCustomCagr === null));
    }
    sel.onchange = () => {
      thesisPathId = sel.value;
      thesisCustomCagr = null;
      renderAll();
    };

    const customInp = el('input', 'vc-input');
    customInp.type = 'number';
    customInp.step = '0.5';
    customInp.min = '-2';
    customInp.max = '20';
    customInp.placeholder = 'Custom CAGR %';
    customInp.style.width = '130px';
    if (thesisCustomCagr !== null) customInp.value = String(thesisCustomCagr);
    customInp.onchange = () => {
      const v = Number(customInp.value);
      thesisCustomCagr = Number.isFinite(v) && customInp.value !== '' ? v : null;
      renderAll();
    };

    const fetchBtn = el('button', 'vc-btn vc-btn-sm', 'Load /api/capital/eia');
    fetchBtn.type = 'button';
    fetchBtn.onclick = async () => {
      if (state.settings.offlineMode) return setStatus('Offline Mode is enabled; using embedded EIA reference series.');
      try {
        const res = await fetch('/api/capital/eia');
        if (res.ok) {
          thesisData = await res.json();
          setStatus('Loaded documented EIA benchmark dataset (' + thesisData.datasetVersion + ').');
          renderAll();
        }
      } catch {
        setStatus('Unable to reach /api/capital/eia; using embedded EIA dataset.');
      }
    };

    const importLbl = el('label', 'vc-file-btn vc-btn-sm', 'Import EIA CSV/JSON');
    importLbl.tabIndex = 0;
    const eiaFile = document.createElement('input');
    eiaFile.type = 'file';
    eiaFile.accept = '.csv,.json';
    eiaFile.hidden = true;
    eiaFile.onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const parsed = T.parseEiaImport(await f.text(), f.name);
        thesisData = parsed;
        setStatus(`Imported local EIA series (${parsed.datasetVersion}).`);
        renderAll();
      } catch (err) {
        setStatus('EIA import failed: ' + (err && err.message ? err.message : 'Invalid file'));
      } finally {
        e.target.value = '';
      }
    };
    importLbl.append(eiaFile);

    controls.append(sel, customInp, fetchBtn, importLbl);
    topBar.append(titleWrap, controls);
    box.append(topBar);

    // Strictly separated unit KPIs: TWh vs GW vs Peak GW vs Battery GW/GWh
    const kpis = el('div', 'vc-thesis-kpis');
    const items = [
      ['Annual Generation (TWh)', `${latest.generationTWh.toLocaleString()} TWh`, `${latest.year} (${latest.status}) · Energy output`],
      ['Installed Summer Capacity (GW)', `${latest.installedSummerCapacityGW.toLocaleString()} GW`, `Planned additions: +${latest.plannedAdditionsGW} GW/yr`],
      ['Summer Peak Demand (GW)', `${latest.nonCoincidentPeakGW.toLocaleString()} GW`, 'Non-coincident grid peak'],
      ['Utility Battery Storage', `${latest.utilityBatteryStorageGW} GW / ${latest.utilityBatteryStorageGWh} GWh`, 'Power (GW) vs Energy (GWh) kept distinct']
    ];
    for (const [l, v, s] of items) {
      const k = el('div', 'vc-kpi-card');
      k.append(el('div', 'vc-kpi-label', l), el('div', 'vc-kpi-value', v), el('div', 'vc-kpi-sub', s));
      kpis.append(k);
    }
    box.append(kpis);

    // Reality Check Banner
    const banner = el('div', 'vc-detail-card');
    banner.style.marginBottom = '12px';
    banner.append(
      el('strong', '', `Path Stress Test: ${traj.cagrPct}% CAGR -> ${traj.target2030TWh.toLocaleString()} TWh by 2030 (${traj.multipleVsBase}x vs ${traj.baseYear}). `),
      document.createTextNode(
        `From ${traj.latestYear}'s ${traj.latestObservedTWh.toLocaleString()} TWh (${traj.latestStatus}), reaching this 2030 target requires ${traj.neededRemainingCagrPct}% annual growth over the remaining years (current tracking gap: ${traj.trackingGapTWh >= 0 ? '+' : ''}${traj.trackingGapTWh.toLocaleString()} TWh).`
      )
    );
    box.append(banner);

    // SVG Chart
    const chartBox = el('div');
    C.renderThesisChart(chartBox, series, traj);
    box.append(chartBox);

    // Structured Annual Observations Table (strictly separated TWh, GW, Peak GW, Storage GW/GWh, Planned GW)
    const obsDet = el('details', 'vc-chart-table-wrap');
    obsDet.append(el('summary', '', `View EIA annual observations table (${series.length} years · TWh / GW / GWh separated)`));
    const obsTbl = el('table', 'vc-mini-table');
    obsTbl.innerHTML = '<thead><tr><th>Year</th><th>Status</th><th>Generation (TWh)</th><th>Installed (GW)</th><th>Summer Peak (GW)</th><th>Battery Power (GW)</th><th>Battery Energy (GWh)</th><th>Planned Add (GW)</th></tr></thead>';
    const otb = obsTbl.createTBody();
    for (const row of series) {
      const tr = otb.insertRow();
      tr.append(
        el('td', '', row.year),
        el('td', '', row.status),
        el('td', '', row.generationTWh.toLocaleString()),
        el('td', '', row.installedSummerCapacityGW ? row.installedSummerCapacityGW.toLocaleString() : '—'),
        el('td', '', row.nonCoincidentPeakGW ? row.nonCoincidentPeakGW.toLocaleString() : '—'),
        el('td', '', row.utilityBatteryStorageGW != null ? row.utilityBatteryStorageGW : '—'),
        el('td', '', row.utilityBatteryStorageGWh != null ? row.utilityBatteryStorageGWh : '—'),
        el('td', '', row.plannedAdditionsGW != null ? row.plannedAdditionsGW : '—')
      );
    }
    const obsWrap = el('div', 'vc-table-scroll');
    obsWrap.append(obsTbl);
    obsDet.append(obsWrap);
    box.append(obsDet);

    // Evidence For & Against
    const evGrid = el('div', 'vc-evidence-grid');
    const mkEvCard = (heading, list, badgeCls) => {
      const card = el('div', 'vc-detail-card');
      card.append(el('h3', '', heading));
      for (const item of list || []) {
        const p = el('p', '');
        p.style.margin = '8px 0';
        p.append(
          el('strong', '', item.point + ' '),
          el('span', 'vc-muted', `${item.metric} `),
          el('span', `vc-badge ${badgeCls}`, `${item.source} · ${item.asOf}`)
        );
        card.append(p);
      }
      return card;
    };
    evGrid.append(
      mkEvCard('Evidence Supporting Buildout Thesis', thesisData.evidenceFor, 'vc-badge-good'),
      mkEvCard('Counter-Evidence & Grid Bottlenecks', thesisData.evidenceAgainst, 'vc-badge-warn')
    );
    box.append(evGrid);

    // Watchlist Exposure & Macro Regime Stress Test tied to EIA 2030 TWh Trajectories
    if (window.VidenQuantUI && typeof window.VidenQuantUI.renderElectricityMacroPanel === 'function') {
      window.VidenQuantUI.renderElectricityMacroPanel(
        box,
        Array.isArray(allRows) ? allRows : [],
        businessProfilesCache,
        series,
        openCompanyDetail,
        state.settings.portfolioWeights || {}
      );
    }

    // Sources
    const srcDiv = el('div', 'vc-chart-legend');
    srcDiv.style.marginTop = '12px';
    srcDiv.textContent = 'Sources: ';
    (thesisData.sourceReferences || []).forEach((sr, i) => {
      if (i > 0) srcDiv.append(document.createTextNode(' · '));
      const a = el('a', '', `${sr.title} (${sr.asOf})`);
      a.href = sr.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.color = 'var(--vc-accent)';
      srcDiv.append(a);
    });
    box.append(srcDiv);
  }

  // -------------------------------------------------------------------------
  // Render: Businesses Directory View (Fidelity-style Summaries & Segment Mix)
  // -------------------------------------------------------------------------
  function renderBusinessesView(box, sorted) {
    const curatedCount = sorted.filter((r) => Boolean(getBusinessProfile(r.symbol))).length;
    const intro = el('div', 'vc-biz-intro');
    intro.append(
      el(
        'div',
        'vc-biz-intro-title',
        `Business & Segment Dossiers (${sorted.length} shown · ${curatedCount} curated profiles)`
      ),
      el(
        'div',
        'vc-muted',
        'Qualitative business summaries, end-market verticals, and top-line segment mix for every watchlist company. Search by vertical or segment (e.g. "HVDC", "liquid cooling", "nuclear", "HBM") and tap any business for its full Segment Economics page.'
      )
    );
    box.append(intro);

    const grid = el('div', 'vc-biz-grid');
    for (const r of sorted) {
      const bp = getBusinessProfile(r.symbol);
      const card = el('article', 'vc-biz-card');
      card.onclick = (e) => {
        if (e.target && e.target.closest && e.target.closest('button, a')) return;
        openCompanyDetail(r.symbol, 'business');
      };

      const top = el('div', 'vc-biz-card-head');
      const left = el('div', 'vc-biz-card-id');
      const symLine = el('div', 'vc-mcard-sym-row');
      symLine.append(el('span', 'vc-mcard-sym', (r.pinned ? '★ ' : '') + r.symbol));
      if (typeof r.rank === 'number') symLine.append(el('span', 'vc-badge', `#${Math.round(r.rank)}`));
      if (bp && bp.segments && bp.segments.length) {
        symLine.append(el('span', 'vc-badge', `${bp.segments.length} segs`));
      }
      const subMeta = [r.name, bp && bp.hq ? bp.hq : r.theme].filter(Boolean).join(' · ');
      left.append(symLine, el('div', 'vc-biz-card-sub', subMeta));

      const right = el('div', 'vc-mcard-price-col');
      right.append(
        el('span', 'vc-mcard-price', `${r.currency} ${r.price != null ? r.price.toFixed(2) : '—'}`),
        r.dayMove != null
          ? el('span', 'vc-badge ' + (r.dayMove >= 0 ? 'vc-badge-good' : 'vc-badge-bad'), `${r.dayMove > 0 ? '+' : ''}${r.dayMove.toFixed(1)}%`)
          : el('span', 'vc-muted', r.theme || '')
      );
      top.append(left, right);

      const summaryTxt =
        (bp && bp.overview) ||
        (r.note ? `Personal Note: ${r.note}` : M.generateDeterministicSummary(r));
      const overviewP = el('p', 'vc-biz-overview', summaryTxt);

      const vertRow = el('div', 'vc-vert-row');
      const verts = bp && Array.isArray(bp.verticals) && bp.verticals.length
        ? bp.verticals.slice(0, 4)
        : [r.theme, r.sector].filter(Boolean);
      for (const v of verts) {
        vertRow.append(el('span', 'vc-vert-pill', v));
      }

      const segWrap = el('div', 'vc-biz-seg-preview');
      if (bp && Array.isArray(bp.segments) && bp.segments.length) {
        C.renderSegmentMixChart(segWrap, bp.segments, { compact: true });
      } else {
        segWrap.append(
          el('div', 'vc-seg-pre-rev', 'Custom ticker — open Business Page to view SEC margin/cost profile or add segment notes.')
        );
      }

      const foot = el('div', 'vc-biz-card-foot');
      const thesisSpan = el(
        'span',
        'vc-biz-thesis-snip',
        (bp && bp.thesisRole) || (r.theme ? `Watchlist theme: ${r.theme}` : 'Watchlist research candidate')
      );
      const actGroup = el('div', 'vc-biz-card-actions');
      const bFin = el('button', 'vc-btn vc-btn-sm', 'Financials');
      bFin.type = 'button';
      bFin.onclick = () => openCompanyDetail(r.symbol, 'financials');
      const bBiz = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Business Page ›');
      bBiz.type = 'button';
      bBiz.onclick = () => openCompanyDetail(r.symbol, 'business');
      actGroup.append(bFin, bBiz);
      foot.append(thesisSpan, actGroup);

      card.append(top, overviewP, vertRow, segWrap, foot);
      grid.append(card);
    }
    box.append(grid);
  }

  // -------------------------------------------------------------------------
  // Render: Earnings Calendar & Pre-Call Catalyst Checklist (#3)
  // -------------------------------------------------------------------------
  function daysUntilIso(dateIso) {
    if (!dateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return null;
    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
    const d1 = new Date(`${todayStr}T12:00:00Z`).getTime();
    const d2 = new Date(`${dateIso}T12:00:00Z`).getTime();
    return Math.round((d2 - d1) / (86400 * 1000));
  }

  function renderEarningsView(box, allRows, filteredRows) {
    const todayIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());

    const activeSet = new Set(filteredRows.map((r) => r.symbol));
    const bySym = Object.fromEntries(allRows.map((r) => [r.symbol, r]));
    const upcoming = [];

    for (const r of filteredRows) {
      const apiEv = earningsCache.bySymbol[r.symbol] || r.earningsMeta || null;
      const dt = r.earningsDate || (apiEv && apiEv.earningsDate) || null;
      if (!dt || !S.isIsoDate(dt) || dt < todayIso) continue;
      const dLeft = daysUntilIso(dt);
      upcoming.push({
        row: r,
        earningsDate: dt,
        daysLeft: dLeft,
        timeOfDay: (apiEv && apiEv.timeOfDay) || 'TBD',
        fiscalQuarter: (apiEv && apiEv.fiscalQuarter) || null,
        epsForecast: (apiEv && apiEv.epsForecast) || null,
        lastYearEps: (apiEv && apiEv.lastYearEps) || null,
        numEstimates: (apiEv && apiEv.numEstimates) || null,
        source: r.userEdits && r.userEdits.earningsDate ? 'Manual Entry' : (apiEv && apiEv.source) || 'Imported'
      });
    }
    upcoming.sort((a, b) =>
      a.earningsDate !== b.earningsDate ? a.earningsDate.localeCompare(b.earningsDate) : a.row.symbol.localeCompare(b.row.symbol)
    );

    const head = el('div', 'vc-biz-intro');
    const headTop = el('div', 'vc-between');
    const titleWrap = el('div');
    titleWrap.append(
      el(
        'div',
        'vc-biz-intro-title',
        `Upcoming Earnings Calendar & Pre-Call Checklists (${upcoming.length} scheduled in ${currentList().name})`
      ),
      el(
        'div',
        'vc-muted',
        earningsCache.generatedAt
          ? `Window: ${earningsCache.windowStart} → ${earningsCache.windowEnd} · Source: Nasdaq Earnings Calendar (6h edge cache) + Manual dates. Check off each company's 3 Key Fundamental Drivers during earnings calls.`
          : 'Live 45-day upcoming earnings calendar paired with each company’s 3 Key Fundamental Drivers as an interactive pre-call checklist.'
      )
    );
    const bRefreshEarn = el(
      'button',
      'vc-btn vc-btn-primary vc-btn-sm',
      earningsCache.loading ? 'Scanning Calendar...' : 'Refresh Earnings'
    );
    bRefreshEarn.type = 'button';
    bRefreshEarn.disabled = earningsCache.loading;
    bRefreshEarn.onclick = () => loadEarningsCalendar(true);
    headTop.append(titleWrap, bRefreshEarn);
    head.append(headTop);
    if (earningsCache.error) {
      head.append(el('div', 'vc-num-bad', earningsCache.error));
    }
    box.append(head);

    if (!upcoming.length) {
      const empty = el('div', 'vc-empty');
      empty.append(
        el('h3', '', earningsCache.loading ? 'Loading 45-day earnings calendar...' : 'No upcoming earnings dates matched in the current filter'),
        el(
          'p',
          'vc-muted',
          state.settings.offlineMode
            ? 'Offline Mode is active. Switch to Online Mode to fetch live Nasdaq earnings dates, or add manual dates via Edit Notes on any stock.'
            : 'Click "Refresh Earnings" to scan the next 45 days on Nasdaq, or switch watchlists / clear search filters.'
        )
      );
      box.append(empty);
    } else {
      const buckets = [
        ['Next 14 Days · Immediate Catalyst Watch', upcoming.filter((x) => x.daysLeft !== null && x.daysLeft <= 14)],
        ['Days 15–45 · Upcoming Reporting Season', upcoming.filter((x) => x.daysLeft !== null && x.daysLeft > 14 && x.daysLeft <= 45)],
        ['Beyond 45 Days / Custom Scheduled', upcoming.filter((x) => x.daysLeft === null || x.daysLeft > 45)]
      ];

      if (!state.settings.earningsChecklist || typeof state.settings.earningsChecklist !== 'object') {
        state.settings.earningsChecklist = {};
      }

      for (const [bucketTitle, items] of buckets) {
        if (!items.length) continue;
        const sec = el('div', 'vc-earn-bucket');
        sec.append(el('h3', 'vc-earn-bucket-title', `${bucketTitle} (${items.length})`));
        const grid = el('div', 'vc-biz-grid');

        for (const item of items) {
          const r = item.row;
          const bp = getBusinessProfile(r.symbol);
          const card = el('article', 'vc-biz-card vc-earn-card');

          const top = el('div', 'vc-biz-card-head');
          const left = el('div', 'vc-biz-card-id');
          const symRow = el('div', 'vc-mcard-sym-row');
          symRow.append(el('span', 'vc-mcard-sym', (r.pinned ? '★ ' : '') + r.symbol));
          if (typeof r.rank === 'number') symRow.append(el('span', 'vc-badge', `#${Math.round(r.rank)}`));
          const countLabel = item.daysLeft === 0 ? 'TODAY' : item.daysLeft === 1 ? 'Tomorrow' : `In ${item.daysLeft}d`;
          const todLabel = item.timeOfDay === 'BMO' ? 'Pre-Mkt' : item.timeOfDay === 'AMC' ? 'After Close' : 'TBD';
          symRow.append(
            el(
              'span',
              'vc-badge ' + (item.daysLeft !== null && item.daysLeft <= 7 ? 'vc-badge-warn' : 'vc-badge-good'),
              `${countLabel} · ${todLabel}`
            )
          );
          if (SCREENS['In Initial Zone'](r)) {
            symRow.append(el('span', 'vc-badge vc-badge-good', 'In Buy Zone'));
          }
          left.append(symRow, el('div', 'vc-biz-card-sub', `${r.name}${r.theme ? ` · ${r.theme}` : ''}`));

          const right = el('div', 'vc-mcard-price-col');
          right.append(
            el('span', 'vc-mcard-price', item.earningsDate),
            el('span', 'vc-muted', item.fiscalQuarter ? `Qtr ${item.fiscalQuarter}` : item.source)
          );
          top.append(left, right);

          // Consensus EPS & Current Valuation Strip
          const stats = el('div', 'vc-prov-strip');
          stats.style.marginTop = '0';
          if (item.epsForecast) {
            stats.append(el('span', 'vc-badge', `EPS Est: ${item.epsForecast}${item.numEstimates ? ` (${item.numEstimates} ests)` : ''}`));
          }
          if (item.lastYearEps) {
            stats.append(el('span', 'vc-badge', `Prior Yr EPS: ${item.lastYearEps}`));
          }
          if (r.price != null) {
            stats.append(el('span', 'vc-badge', `${r.currency} ${r.price.toFixed(2)}`));
          }
          if (r.forward != null) {
            stats.append(el('span', 'vc-badge', `Fwd P/E ${r.forward.toFixed(1)}x`));
          }
          if (r.off != null) {
            stats.append(el('span', 'vc-badge', `${r.off.toFixed(1)}% off ATH`));
          }

          // Interactive Pre-Call Catalyst Checklist (pulled from Business Profile Key Drivers)
          const chkBox = el('div', 'vc-earn-checklist');
          const drivers = bp && Array.isArray(bp.keyDrivers) && bp.keyDrivers.length
            ? bp.keyDrivers
            : ['Verify revenue & margin trajectory vs. thesis', 'Check forward guidance & estimate revisions', 'Review cash conversion, capex & capital allocation'];
          const checkKey = `${r.symbol}:${item.earningsDate}`;
          const savedMap = state.settings.earningsChecklist[checkKey] || {};
          const doneCount = drivers.filter((_, i) => Boolean(savedMap[i])).length;

          chkBox.append(
            el('div', 'vc-eyebrow', `Pre-Call Catalyst Checklist (${doneCount}/${drivers.length} verified)`)
          );
          drivers.forEach((drv, idx) => {
            const lbl = el('label', 'vc-earn-check-item' + (savedMap[idx] ? ' is-checked' : ''));
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = Boolean(savedMap[idx]);
            cb.onchange = () => {
              const nextMap = { ...(state.settings.earningsChecklist[checkKey] || {}), [idx]: cb.checked };
              state.settings.earningsChecklist[checkKey] = nextMap;
              S.saveState(state);
              renderAll();
            };
            lbl.append(cb, el('span', '', drv));
            chkBox.append(lbl);
          });

          const foot = el('div', 'vc-biz-card-foot');
          foot.append(
            el('span', 'vc-biz-thesis-snip', (bp && bp.thesisRole) || `Source: ${item.source}`),
            (() => {
              const acts = el('div', 'vc-biz-card-actions');
              const bFin = el('button', 'vc-btn vc-btn-sm', 'Financials');
              bFin.type = 'button';
              bFin.onclick = () => openCompanyDetail(r.symbol, 'financials');
              const bBiz = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Business & Segs');
              bBiz.type = 'button';
              bBiz.onclick = () => openCompanyDetail(r.symbol, 'business');
              acts.append(bFin, bBiz);
              return acts;
            })()
          );

          card.append(top, stats, chkBox, foot);
          grid.append(card);
        }
        sec.append(grid);
        box.append(sec);
      }
    }

    // Recent SEC 8-K Item 2.02 (Results of Operations / Earnings Releases) from loaded SEC EDGAR data
    const recent8k = [];
    for (const r of allRows) {
      if (!activeSet.has(r.symbol)) continue;
      if (!r.sec || !r.sec.available) continue;
      const list = Array.isArray(r.sec.recentFilings) ? r.sec.recentFilings : [];
      for (const f of list) {
        if (f && f.form === '8-K' && Array.isArray(f.items) && f.items.includes('2.02') && f.url) {
          recent8k.push({ symbol: r.symbol, name: r.name, filed: f.filed, url: f.url });
        }
      }
    }
    if (recent8k.length) {
      recent8k.sort((a, b) => String(b.filed).localeCompare(String(a.filed)));
      const secCard = el('div', 'vc-detail-card');
      secCard.style.marginTop = '14px';
      secCard.append(el('h3', '', `Recent SEC 8-K Item 2.02 Earnings Releases (${recent8k.length} loaded)`));
      const fGrid = el('div', 'vc-filing-grid');
      for (const f of recent8k.slice(0, 12)) {
        const row = el('div', 'vc-filing-item');
        const left = el('div', 'vc-row');
        const btn = el('button', '', f.symbol);
        btn.type = 'button';
        btn.style.cssText = 'background:none;border:0;padding:0;color:var(--vc-accent);font-weight:700;cursor:pointer;font-size:inherit';
        btn.onclick = () => openCompanyDetail(f.symbol, 'financials');
        left.append(btn, el('span', 'vc-badge vc-badge-good', '8-K 2.02'), el('span', 'vc-muted', f.filed));
        const a = el('a', '', 'Filing ↗');
        a.href = f.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        row.append(left, a);
        fGrid.append(row);
      }
      secCard.append(fGrid);
      box.append(secCard);
    } else if (Object.keys(bySym).length > 0) {
      const hint = el('div', 'vc-chart-legend');
      hint.style.marginTop = '12px';
      hint.textContent = 'Tip: Run Data & Sync → Refresh SEC (US Filings & Forensics) to pull official SEC 8-K Item 2.02 earnings release links directly into this calendar.';
      box.append(hint);
    }
  }

  // -------------------------------------------------------------------------
  // Render: Watchlist Exposure & Hidden-Factor X-Ray (#4)
  // -------------------------------------------------------------------------
  function openPortfolioWeightsModal(rows) {
    const weights = { ...(state.settings.portfolioWeights || {}) };
    openModal(`Custom Portfolio Weights (%) · ${currentList().name}`, (body, close) => {
      body.append(
        el(
          'p',
          'vc-muted',
          'Optional: enter target or actual position weights (%) to weight the Exposure X-Ray. Leave blank or click "Use Equal Weight" to analyze all companies equally. Stored locally and included in Encrypted Sync.'
        )
      );
      const sumBadge = el('span', 'vc-badge vc-badge-good', 'Sum: 0%');
      const topBar = el('div', 'vc-between');
      topBar.style.marginBottom = '10px';
      const bClearAll = el('button', 'vc-btn vc-btn-sm', 'Clear All (Equal Weight)');
      bClearAll.type = 'button';
      topBar.append(sumBadge, bClearAll);
      body.append(topBar);

      const inputs = {};
      const recomputeSum = () => {
        const s = Object.values(inputs).reduce((a, inp) => a + (Number(inp.value) > 0 ? Number(inp.value) : 0), 0);
        sumBadge.textContent = s > 0 ? `Entered Sum: ${s.toFixed(1)}% (auto-normalized to 100%)` : 'Mode: Equal Weight';
      };

      const grid = el('div', 'vc-form-grid');
      grid.style.maxHeight = '48vh';
      grid.style.overflowY = 'auto';
      for (const r of rows) {
        const f = el('label', 'vc-field', `${r.symbol} · ${(r.name || '').slice(0, 14)}`);
        const inp = el('input', 'vc-input');
        inp.type = 'number';
        inp.min = '0';
        inp.max = '100';
        inp.step = '0.5';
        inp.placeholder = '0%';
        inp.value = weights[r.symbol] > 0 ? String(weights[r.symbol]) : '';
        inp.oninput = recomputeSum;
        f.append(inp);
        grid.append(f);
        inputs[r.symbol] = inp;
      }
      bClearAll.onclick = () => {
        for (const inp of Object.values(inputs)) inp.value = '';
        recomputeSum();
      };
      recomputeSum();
      body.append(grid);

      const acts = el('div', 'vc-row');
      acts.style.marginTop = '12px';
      const bSave = el('button', 'vc-btn vc-btn-primary', 'Apply Position Weights');
      bSave.type = 'button';
      bSave.onclick = () => {
        pushUndo('Update X-Ray portfolio weights');
        const nextW = { ...(state.settings.portfolioWeights || {}) };
        for (const r of rows) {
          const val = Number(inputs[r.symbol].value);
          if (Number.isFinite(val) && val > 0) nextW[r.symbol] = Number(val.toFixed(2));
          else delete nextW[r.symbol];
        }
        state.settings.portfolioWeights = nextW;
        close();
        persist('Updated Exposure X-Ray position weights.');
      };
      const bCancel = el('button', 'vc-btn', 'Cancel');
      bCancel.type = 'button';
      bCancel.onclick = close;
      acts.append(bSave, bCancel);
      body.append(acts);
    });
  }

  function renderXrayView(box, allRows, filteredRows) {
    const targetRows = filteredRows.length ? filteredRows : allRows;
    const customW = state.settings.portfolioWeights || {};
    const xray = M.computeWatchlistExposureXray(targetRows, businessProfilesCache, customW, { clusterThreshold: 0.72 });

    const intro = el('div', 'vc-biz-intro');
    const headTop = el('div', 'vc-between');
    const titleBox = el('div');
    titleBox.append(
      el(
        'div',
        'vc-biz-intro-title',
        `Watchlist Exposure & Hidden-Factor X-Ray · ${currentList().name} (${xray.count} active)`
      ),
      el(
        'div',
        'vc-muted',
        xray.mode === 'custom'
          ? `Weighted by your custom position weights (raw sum ${xray.rawWeightSum}%, normalized to 100%). Reveals hidden end-market factor overlaps and high-correlation clusters (r ≥ 0.72).`
          : `Equal-weighted across ${xray.count} companies (${(100 / (xray.count || 1)).toFixed(1)}% each). Add optional position weights to inspect true portfolio risk & hidden factor overlaps.`
      )
    );
    const actBtns = el('div', 'vc-row');
    const bWeights = el('button', 'vc-btn vc-btn-primary vc-btn-sm', xray.mode === 'custom' ? 'Edit Weights (%)' : 'Set Position Weights');
    bWeights.type = 'button';
    bWeights.onclick = () => openPortfolioWeightsModal(targetRows);
    actBtns.append(bWeights);
    if (xray.mode === 'custom') {
      const bReset = el('button', 'vc-btn vc-btn-sm', 'Equal Weight');
      bReset.type = 'button';
      bReset.onclick = () => {
        pushUndo('Reset X-Ray weights to equal');
        const nextW = { ...(state.settings.portfolioWeights || {}) };
        for (const r of targetRows) delete nextW[r.symbol];
        state.settings.portfolioWeights = nextW;
        persist('Switched Exposure X-Ray back to Equal Weight.');
      };
      actBtns.append(bReset);
    }
    headTop.append(titleBox, actBtns);
    intro.append(headTop);
    box.append(intro);

    // 1. Top X-Ray KPI Grid
    const kpiGrid = el('div', 'vc-thesis-kpis');
    const kpiDefs = [
      ['Effective Diversification', `${xray.effectiveN} / ${xray.count}`, xray.mode === 'custom' ? 'Effective N (1 / HHI) · Custom Wts' : 'Equal-weighted positions'],
      ['Buy-Zone Exposure', `${xray.weightedStats.inZoneWeightPct ?? 0}%`, `${(xray.valuationBuckets[0]?.count) || 0} companies in initial/aggr zone`],
      ['Correlation Clusters', `${xray.correlationClusters.length} clusters`, 'Connected groups moving together (r ≥ 0.72)'],
      ['Wtd Fwd P/E · Off ATH', `${xray.weightedStats.avgFwdPe != null ? xray.weightedStats.avgFwdPe + 'x' : '—'} · ${xray.weightedStats.avgOffAth != null ? xray.weightedStats.avgOffAth + '%' : '—'}`, `Wtd Viden Score: ${xray.weightedStats.avgScore != null ? xray.weightedStats.avgScore + '/100' : '—'}`]
    ];
    for (const [lbl, val, sub] of kpiDefs) {
      const k = el('div', 'vc-kpi-card');
      k.append(el('div', 'vc-kpi-label', lbl), el('div', 'vc-kpi-value', val), el('div', 'vc-kpi-sub', sub));
      kpiGrid.append(k);
    }
    box.append(kpiGrid);

    // Helper for clean horizontal bar exposure cards
    const renderBarsCard = (eyebrow, title, note, items, maxCap, tone) => {
      const card = el('div', 'vc-detail-card');
      card.append(el('div', 'vc-eyebrow', eyebrow), el('h3', '', title));
      if (note) card.append(el('p', 'vc-muted', note));
      if (!items || !items.length) {
        card.append(el('p', 'vc-muted', 'No exposure data available for current filter.'));
        return card;
      }
      const listEl = el('div', 'vc-xray-list');
      for (const it of items) {
        const row = el('div', 'vc-xray-row');
        const rTop = el('div', 'vc-between');
        rTop.style.fontSize = '12.5px';
        rTop.append(
          el('span', 'vc-xray-lbl', it.label),
          el('strong', '', `${it.weightPct.toFixed(1)}% (${it.count})`)
        );
        const track = el('div', 'vc-meter-bar');
        const fill = el('div', 'vc-meter-fill' + (tone ? ` vc-xray-fill-${tone}` : ''));
        const wPct = Math.min(100, (it.weightPct / (maxCap || 100)) * 100);
        fill.style.width = `${wPct}%`;
        track.append(fill);

        const chips = el('div', 'vc-xray-chips');
        for (const sym of (it.symbols || []).slice(0, 10)) {
          const ch = el('button', 'vc-xray-chip', sym);
          ch.type = 'button';
          ch.onclick = () => openCompanyDetail(sym, 'business');
          chips.append(ch);
        }
        if ((it.symbols || []).length > 10) {
          chips.append(el('span', 'vc-muted', `+${it.symbols.length - 10} more`));
        }
        row.append(rTop, track, chips);
        listEl.append(row);
      }
      card.append(listEl);
      return card;
    };

    // 2. Hidden End-Market Macro Factors + Correlation Clusters (2-col grid)
    const topGrid = el('div', 'vc-detail-grid');
    topGrid.append(
      renderBarsCard(
        'Look-Through Sensitivity (Non-Exclusive)',
        'Hidden End-Market Factor Exposure',
        'Derived from each company’s Business Profile verticals & segments — companies can touch multiple macro drivers simultaneously (so totals exceed 100%).',
        xray.macroFactorBreakdown,
        100,
        'teal'
      )
    );

    // Correlation Clusters & Top Pairs Card
    const clCard = el('div', 'vc-detail-card');
    clCard.append(
      el('div', 'vc-eyebrow', '260-Day Daily Return Co-Movement (No Benchmarks Required)'),
      el('h3', '', `Hidden Correlation Clusters (r ≥ 0.72)`)
    );
    if (xray.correlationClusters.length) {
      clCard.append(
        el(
          'p',
          'vc-muted',
          'Stocks moving with daily correlation r ≥ 0.72 behave like a single concentrated macro bet during market drawdowns. Tap any symbol to inspect.'
        )
      );
      for (const cl of xray.correlationClusters) {
        const boxCl = el('div', 'vc-xray-cluster');
        const cTop = el('div', 'vc-between');
        cTop.append(
          el('strong', '', `${cl.label} Cluster (${cl.symbols.length} stocks)`),
          el('span', 'vc-badge vc-badge-warn', `${cl.combinedWeightPct}% wt · avg r=${cl.avgR.toFixed(2)}`)
        );
        const chips = el('div', 'vc-xray-chips');
        for (const sym of cl.symbols) {
          const ch = el('button', 'vc-xray-chip', sym);
          ch.type = 'button';
          ch.onclick = () => openCompanyDetail(sym, 'financials');
          chips.append(ch);
        }
        boxCl.append(cTop, chips);
        clCard.append(boxCl);
      }
    } else {
      clCard.append(
        el(
          'p',
          'vc-muted',
          'No pairs in this view exceed r ≥ 0.72 on >=40 overlapping trading days (good diversification, or refresh prices to populate 260-day history).'
        )
      );
    }

    if (xray.topCorrelatedPairs.length) {
      clCard.append(el('div', 'vc-eyebrow', 'Highest Correlated Pairs (r ≥ 0.65)'));
      const pTbl = el('table', 'vc-mini-table');
      pTbl.innerHTML = '<thead><tr><th>Pair</th><th>Daily Corr (r)</th><th>Signal</th></tr></thead>';
      const ptb = pTbl.createTBody();
      for (const p of xray.topCorrelatedPairs.slice(0, 8)) {
        const tr = ptb.insertRow();
        const tdPair = tr.insertCell();
        const bA = el('button', 'vc-xray-chip', p.a);
        bA.type = 'button';
        bA.onclick = () => openCompanyDetail(p.a, 'financials');
        const bB = el('button', 'vc-xray-chip', p.b);
        bB.type = 'button';
        bB.onclick = () => openCompanyDetail(p.b, 'financials');
        tdPair.append(bA, document.createTextNode(' ↔ '), bB);
        tr.append(
          el('td', p.r >= 0.78 ? 'vc-num-bad' : 'vc-num-warn', p.r.toFixed(2)),
          el('td', 'vc-muted', p.r >= 0.8 ? 'Very High Overlap' : p.r >= 0.72 ? 'Clustered Bet' : 'Moderate Overlap')
        );
      }
      const pWrap = el('div', 'vc-table-scroll');
      pWrap.append(pTbl);
      clCard.append(pWrap);
    }
    topGrid.append(clCard);
    box.append(topGrid);

    // 3. Theme Breakdown + Valuation & Triage Mix (2-col grid)
    const midGrid = el('div', 'vc-detail-grid');
    midGrid.append(
      renderBarsCard('Primary Sector / Theme', 'Watchlist Theme Allocation', null, xray.themeBreakdown, 100, 'navy'),
      renderBarsCard('Actionability & Risk Distribution', 'Valuation & Buy-Zone Mix', null, xray.valuationBuckets, 100, 'gold')
    );
    box.append(midGrid);

    // 4. Currency + HQ Geography (2-col grid)
    const geoGrid = el('div', 'vc-detail-grid');
    geoGrid.append(
      renderBarsCard('FX Listing Exposure', 'Currency Breakdown', null, xray.currencyBreakdown, 100, 'teal'),
      renderBarsCard('Jurisdiction Mix (from Business Profiles)', 'Headquarters Geography', null, xray.hqRegionBreakdown, 100, 'navy')
    );
    box.append(geoGrid);
  }

  // -------------------------------------------------------------------------
  // Helper: 1-Click Collapsible Depth Card (Shows live headline metric on bar)
  // -------------------------------------------------------------------------
  function makeDepthCard({ title, meta, open = false, eyebrow = null }) {
    const det = el('details', 'vc-depth-card');
    det.open = Boolean(open);
    const sum = el('summary', 'vc-depth-summary');
    const left = el('div', 'vc-depth-title-col');
    if (eyebrow) left.append(el('span', 'vc-eyebrow', eyebrow));
    left.append(el('strong', 'vc-depth-title', title));
    sum.append(left);
    if (meta) sum.append(el('span', 'vc-depth-meta', meta));
    const inner = el('div', 'vc-depth-body');
    det.append(sum, inner);
    return { det, inner };
  }

  // -------------------------------------------------------------------------
  // Timestamped Investment Decision Journal (Per-Company Card)
  // -------------------------------------------------------------------------
  function renderDecisionJournalCard(container, r, sym, opts = {}) {
    const entries = Array.isArray(r.userEdits?.journal)
      ? r.userEdits.journal
      : Array.isArray(r.journal)
        ? r.journal
        : [];
    const latest = entries[0];
    const metaTxt = entries.length
      ? `${entries.length} logged · Latest ${latest.date || ''}`
      : `0 logged · Stamps ${r.currency} ${r.price != null ? r.price.toFixed(2) : '—'}`;

    let rootEl;
    let bodyTarget;
    if (opts.collapsible) {
      const { det, inner } = makeDepthCard({
        eyebrow: 'Personal Decision Log',
        title: `Investment Decision Journal · ${sym}`,
        meta: metaTxt,
        open: Boolean(opts.open)
      });
      rootEl = det;
      bodyTarget = inner;
    } else {
      const card = el('div', 'vc-detail-card');
      card.style.marginTop = '14px';
      const head = el('div', 'vc-between');
      head.append(el('div', '', ''), el('span', 'vc-badge', `${entries.length} logged`));
      head.firstChild.append(
        el('div', 'vc-eyebrow', 'Timestamped Research & Decision Log (Stored Locally + Synced)'),
        el('h3', '', `Investment Decision Journal · ${sym}`)
      );
      card.append(head);
      rootEl = card;
      bodyTarget = card;
    }

    // Inline Quick-Log Form (auto-stamps current date & price!)
    const form = el('div', 'vc-journal-form');
    const catSel = el('select', 'vc-select');
    catSel.setAttribute('aria-label', 'Journal entry category');
    for (const c of JOURNAL_CATEGORIES) {
      catSel.append(new Option(c, c));
    }
    const textInp = el('input', 'vc-input vc-journal-input');
    textInp.placeholder = `Log thesis update, earnings takeaway, or buy/trim trigger at ${r.currency} ${r.price != null ? r.price.toFixed(2) : '—'}...`;
    const bLog = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Log Entry');
    bLog.type = 'button';

    const submitEntry = () => {
      const txt = textInp.value.trim();
      if (!txt) return;
      pushUndo(`Log journal entry for ${sym}`);
      const cur = state.data[sym] || { symbol: sym };
      const existing = Array.isArray(cur.userEdits?.journal)
        ? cur.userEdits.journal.slice()
        : Array.isArray(cur.journal)
          ? cur.journal.slice()
          : [];
      const nowIso = new Date().toISOString();
      existing.unshift({
        id: `j-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: nowIso.slice(0, 10),
        createdAt: nowIso,
        category: catSel.value,
        price: typeof r.price === 'number' ? Number(r.price.toFixed(2)) : null,
        currency: r.currency || 'USD',
        text: txt
      });
      cur.userEdits = { ...(cur.userEdits || {}), journal: existing };
      cur.journal = existing;
      state.data[sym] = cur;
      persist(`Logged journal entry for ${sym}.`);
      if (activeDetailSymbol === sym) openCompanyDetail(sym, activeDetailTab);
    };
    bLog.onclick = submitEntry;
    textInp.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitEntry();
      }
    };
    form.append(catSel, textInp, bLog);
    bodyTarget.append(form);

    if (entries.length) {
      const list = el('div', 'vc-journal-list');
      entries.forEach((item, idx) => {
        const row = el('div', 'vc-journal-item');
        const rHead = el('div', 'vc-between');
        const left = el('div', 'vc-row');
        left.append(
          el('span', 'vc-badge vc-badge-good', item.category || 'Note'),
          el('span', 'vc-muted', item.date || ''),
          item.price != null ? el('span', 'vc-badge', `@ ${item.currency || r.currency} ${Number(item.price).toFixed(2)}`) : document.createTextNode('')
        );
        const bDel = el('button', 'vc-btn vc-btn-sm', '×');
        bDel.type = 'button';
        bDel.title = 'Delete journal entry';
        bDel.style.cssText = 'min-height:24px;padding:1px 7px';
        bDel.onclick = () => {
          pushUndo(`Delete journal entry for ${sym}`);
          const cur = state.data[sym] || { symbol: sym };
          const nextJ = entries.filter((_, i) => i !== idx);
          cur.userEdits = { ...(cur.userEdits || {}), journal: nextJ };
          cur.journal = nextJ;
          state.data[sym] = cur;
          persist(`Removed journal entry for ${sym}.`);
          if (activeDetailSymbol === sym) openCompanyDetail(sym, activeDetailTab);
        };
        rHead.append(left, bDel);
        row.append(rHead, el('p', 'vc-journal-text', item.text));
        list.append(row);
      });
      bodyTarget.append(list);
    } else {
      bodyTarget.append(
        el(
          'p',
          'vc-muted',
          'No journal entries logged yet. Every entry stamps today’s date and share price so you can audit past decisions cleanly.'
        )
      );
    }

    container.append(rootEl);
    return rootEl;
  }

  // -------------------------------------------------------------------------
  // Dedicated Company Business & Segments Page (Inside Detail Drawer)
  // -------------------------------------------------------------------------
  function renderBusinessProfilePage(content, r, q, sym) {
    const bp = getBusinessProfile(sym);
    const jumpBar = el('div', 'vc-hstrip vc-jump-bar');
    jumpBar.setAttribute('aria-label', 'Jump to business section');
    const addJump = (label, node) => {
      const chip = el('button', 'vc-jump-chip', label);
      chip.type = 'button';
      chip.onclick = () => {
        if (node.tagName === 'DETAILS') node.open = true;
        node.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      jumpBar.append(chip);
    };
    content.append(jumpBar);

    if (!bp) {
      // Deterministic Fallback for Custom Newly Added Tickers
      const fbCard = el('div', 'vc-detail-card');
      fbCard.style.marginBottom = '14px';
      addJump('Profile', fbCard);
      fbCard.append(
        el('div', 'vc-eyebrow', 'Auto-Generated Business & Cost Snapshot (Custom Ticker)'),
        el('h3', '', `${r.name || sym} — Qualitative & Fundamental Overview`),
        el(
          'p',
          'vc-biz-full-overview',
          `${r.name || sym} (${sym}) is tracked on your Viden Capital watchlist${r.theme ? ` under ${r.theme}` : ''}. No pre-authored segment profile is stored for this custom ticker yet—quantitative cost and margin signals below are derived directly from your imported metrics and SEC EDGAR filings.`
        )
      );
      if (r.note) {
        const np = el('div', 'vc-callout-trough');
        np.append(el('strong', '', 'Your Business Notes: '), document.createTextNode(r.note));
        fbCard.append(np);
      }
      const metricsStrip = el('div', 'vc-tech-grid');
      const secTtm = r.sec && r.sec.ttm ? r.sec.ttm : {};
      const fmtB = (v) => (typeof v === 'number' ? `$${(v / 1e9).toFixed(2)}B` : '—');
      const cells = [
        ['Market Cap', r.marketCap ? `${r.currency} ${formatMcap(r.marketCap)}` : '—'],
        ['SEC TTM Rev', fmtB(secTtm.revenue)],
        ['Rev Growth YoY', formatCell(r.growth, 'signedPct')],
        ['Op Margin', formatCell(r.margin, 'pct')],
        ['ROIC', formatCell(r.roic, 'pct')],
        ['FCF Yield', formatCell(r.fcf, 'pct')]
      ];
      for (const [lbl, val] of cells) {
        const c = el('div', 'vc-tech-cell');
        c.append(el('small', '', lbl), el('strong', '', val));
        metricsStrip.append(c);
      }
      fbCard.append(metricsStrip);

      const acts = el('div', 'vc-row');
      acts.style.marginTop = '12px';
      const bAddNote = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Add Personal Business Summary / Notes');
      bAddNote.type = 'button';
      bAddNote.onclick = () => openEditRecordModal(sym);
      const bFetchSec = el('button', 'vc-btn vc-btn-sm', 'Fetch SEC EDGAR Filing');
      bFetchSec.type = 'button';
      bFetchSec.onclick = async () => {
        if (state.settings.offlineMode) return setStatus('Offline Mode is active.');
        bFetchSec.disabled = true;
        bFetchSec.textContent = 'Fetching SEC...';
        await fetchSecForSymbol(sym);
        openCompanyDetail(sym, 'business');
      };
      acts.append(bAddNote, bFetchSec);
      fbCard.append(acts);
      content.append(fbCard);
      const jCardFb = renderDecisionJournalCard(content, r, sym, { collapsible: true, open: false });
      addJump('Journal', jCardFb);
      return;
    }

    // 1. Fidelity-Style Company Overview, Metadata & Watchlist Thesis Role (Top Level — Always Open)
    const profCard = el('div', 'vc-detail-card');
    profCard.style.marginBottom = '12px';
    addJump('Overview', profCard);

    const metaStrip = el('div', 'vc-prov-strip');
    metaStrip.style.marginTop = '0';
    metaStrip.style.marginBottom = '10px';
    if (bp.hq) metaStrip.append(el('span', 'vc-badge', `HQ: ${bp.hq}`));
    if (bp.founded) metaStrip.append(el('span', 'vc-badge', `Founded: ${bp.founded}`));
    if (bp.fiscalYearEnd) metaStrip.append(el('span', 'vc-badge', `FY End: ${bp.fiscalYearEnd}`));
    if (r.theme) metaStrip.append(el('span', 'vc-badge vc-badge-good', r.theme));
    if (bp.basis) metaStrip.append(el('span', 'vc-badge', bp.basis));

    profCard.append(
      el('div', 'vc-eyebrow', 'Business Profile · Qualitative Company Summary'),
      el('h3', '', `What ${bp.name || r.name} Does`),
      metaStrip,
      el('p', 'vc-biz-full-overview', bp.overview)
    );

    if (bp.thesisRole) {
      const thesisBox = el('div', 'vc-callout-trough');
      thesisBox.style.marginTop = '10px';
      thesisBox.append(el('strong', '', 'Watchlist Role & Justification: '), document.createTextNode(bp.thesisRole));
      profCard.append(thesisBox);
    }

    if (Array.isArray(bp.verticals) && bp.verticals.length) {
      const vWrap = el('div');
      vWrap.style.marginTop = '12px';
      vWrap.append(el('div', 'vc-eyebrow', 'Core End-Market Verticals'));
      const vRow = el('div', 'vc-vert-row');
      for (const v of bp.verticals) {
        vRow.append(el('span', 'vc-vert-pill vc-vert-pill-lg', v));
      }
      vWrap.append(vRow);
      profCard.append(vWrap);
    }
    content.append(profCard);

    // 2. Top-Line vs. Bottom-Line Segment Contribution Visual (Always Open)
    const segs = Array.isArray(bp.segments) ? bp.segments : [];
    const mixCard = el('div', 'vc-detail-card');
    mixCard.style.marginBottom = '12px';
    addJump('Segment Mix', mixCard);
    mixCard.append(
      el('div', 'vc-eyebrow', 'Revenue vs. Profit Engine Analysis'),
      el('h3', '', `Segment Contribution Breakdown (${segs.length} Operating Units)`),
      el(
        'p',
        'vc-muted',
        `Top-line revenue share vs. segment operating profit / EBITDA (${bp.basis || 'latest reported mix'}).`
      )
    );
    const mixMount = el('div');
    C.renderSegmentMixChart(mixMount, segs, { compact: false });
    mixCard.append(mixMount);
    content.append(mixCard);

    // 3. Key Fundamental Drivers & Business Model (Always Open)
    const modelGrid = el('div', 'vc-detail-grid');
    modelGrid.style.marginBottom = '12px';
    addJump('Drivers & Model', modelGrid);

    const drvCard = el('div', 'vc-detail-card');
    drvCard.append(
      el('div', 'vc-eyebrow', 'What Moves Intrinsic Value Over 2–5 Years'),
      el('h3', '', 'Key Fundamental Drivers to Track')
    );
    const ul = el('ul', 'vc-biz-driver-list');
    for (const d of bp.keyDrivers || []) {
      ul.append(el('li', '', d));
    }
    drvCard.append(ul);

    if (r.note) {
      const np = el('div', 'vc-callout-neutral');
      np.style.marginTop = '10px';
      np.append(el('strong', '', 'Your Personal Note: '), document.createTextNode(r.note));
      drvCard.append(np);
    }

    const ctaRow = el('div', 'vc-row');
    ctaRow.style.marginTop = '12px';
    const bGoFin = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Valuation, Charts & Lab →');
    bGoFin.type = 'button';
    bGoFin.onclick = () => openCompanyDetail(sym, 'financials');
    const bScoreThesis = el('button', 'vc-btn vc-btn-sm', 'Scorecard & Thesis');
    bScoreThesis.type = 'button';
    bScoreThesis.onclick = () => openScorecardThesisModal(sym);
    const bEditNotes = el('button', 'vc-btn vc-btn-sm', 'Edit Notes');
    bEditNotes.type = 'button';
    bEditNotes.onclick = () => openEditRecordModal(sym);
    ctaRow.append(bGoFin, bScoreThesis, bEditNotes);
    drvCard.append(ctaRow);

    const bmCard = el('div', 'vc-detail-card');
    bmCard.append(
      el('div', 'vc-eyebrow', 'How the Business Makes Money & Spends Capital'),
      el('h3', '', 'Business Model & Cost Structure'),
      (() => {
        const p = el('p', '');
        p.style.margin = '0 0 10px';
        p.append(el('strong', '', 'Business Model: '), document.createTextNode(bp.businessModel || '—'));
        return p;
      })(),
      (() => {
        const p = el('p', '');
        p.style.margin = '0 0 10px';
        p.append(el('strong', '', 'Cost Structure & Capex: '), document.createTextNode(bp.costStructure || '—'));
        return p;
      })()
    );
    const quantStrip = el('div', 'vc-prov-strip');
    if (r.marketCap) quantStrip.append(el('span', 'vc-badge', `Mkt Cap: ${r.currency} ${formatMcap(r.marketCap)}`));
    if (r.growth != null) quantStrip.append(el('span', 'vc-badge', `Rev YoY: ${formatCell(r.growth, 'signedPct')}`));
    if (r.margin != null) quantStrip.append(el('span', 'vc-badge', `Op Margin: ${formatCell(r.margin, 'pct')}`));
    if (r.roic != null) quantStrip.append(el('span', 'vc-badge', `ROIC: ${formatCell(r.roic, 'pct')}`));
    if (r.fcf != null) quantStrip.append(el('span', 'vc-badge', `FCF Yield: ${formatCell(r.fcf, 'pct')}`));
    if (r.debt != null) quantStrip.append(el('span', 'vc-badge', `Debt/EBITDA: ${formatCell(r.debt, 'x')}`));
    if (quantStrip.childNodes.length) bmCard.append(quantStrip);

    modelGrid.append(drvCard, bmCard);
    content.append(modelGrid);

    // 4. Segment Economics Table + Unit Cards (1-Click Depth Card — open on desktop, collapsed on mobile)
    if (segs.length) {
      const palette = C.SEGMENT_PALETTE || ['#12655d', '#1e3a5f', '#c5a059', '#3b7a57', '#6d5b97', '#b06d2c'];
      const topSeg = segs.slice().sort((a, b) => (b.revenueSharePct || 0) - (a.revenueSharePct || 0))[0];
      const econMeta = topSeg && typeof topSeg.revenueSharePct === 'number'
        ? `${segs.length} units · Lead: ${topSeg.name} (${topSeg.revenueSharePct}% rev)`
        : `${segs.length} operating units · Margin, growth & cost drivers`;
      const { det: econDet, inner: econInner } = makeDepthCard({
        eyebrow: 'Unit-by-Unit Economics',
        title: 'Segment Economics & Operating Drivers',
        meta: econMeta,
        open: window.innerWidth > 720
      });
      addJump('Segment Econ', econDet);

      const segTbl = el('table', 'vc-mini-table vc-seg-table');
      segTbl.innerHTML =
        '<thead><tr><th>Segment</th><th>Rev Mix</th><th>Profit Mix</th><th>Margin Profile</th><th>Growth Trajectory</th><th>Primary Cost Drivers</th></tr></thead>';
      const stb = segTbl.createTBody();
      segs.forEach((seg, idx) => {
        const tr = stb.insertRow();
        const tdName = tr.insertCell();
        const dot = el('span', 'vc-seg-dot');
        dot.style.background = palette[idx % palette.length];
        dot.style.marginRight = '6px';
        tdName.append(dot, el('strong', '', seg.name));

        const revTxt = typeof seg.revenueSharePct === 'number' ? `${seg.revenueSharePct}%` : 'Pre-rev';
        const profTxt = typeof seg.profitSharePct === 'number' ? `${seg.profitSharePct}%` : 'n/d';
        const profCls =
          typeof seg.profitSharePct === 'number'
            ? seg.profitSharePct < 0
              ? 'vc-num-bad'
              : seg.profitSharePct >= 50
                ? 'vc-num-good'
                : ''
            : 'vc-muted';
        tr.append(
          el('td', '', revTxt),
          el('td', profCls, profTxt),
          el('td', '', seg.marginLabel || '—'),
          el('td', '', seg.growthProfile || '—'),
          el('td', '', seg.costProfile || '—')
        );
      });
      const segScroll = el('div', 'vc-table-scroll');
      segScroll.append(segTbl);
      econInner.append(segScroll);

      const segCardsGrid = el('div', 'vc-seg-cards-grid');
      segs.forEach((seg, idx) => {
        const sc = el('div', 'vc-seg-card');
        sc.style.borderLeftColor = palette[idx % palette.length];
        const scHead = el('div', 'vc-seg-card-head');
        scHead.append(el('strong', '', seg.name));
        const badges = el('div', 'vc-seg-card-badges');
        badges.append(
          el('span', 'vc-badge', typeof seg.revenueSharePct === 'number' ? `Rev ${seg.revenueSharePct}%` : 'Pre-rev')
        );
        if (typeof seg.profitSharePct === 'number') {
          badges.append(
            el(
              'span',
              'vc-badge ' + (seg.profitSharePct < 0 ? 'vc-badge-bad' : seg.profitSharePct >= 50 ? 'vc-badge-good' : ''),
              `Profit ${seg.profitSharePct}%`
            )
          );
        }
        scHead.append(badges);

        const descP = el('p', 'vc-seg-card-desc', seg.description || '');
        const metaDl = el('div', 'vc-seg-card-meta');
        if (seg.marginLabel) {
          const d = el('div');
          d.append(el('span', 'vc-seg-meta-k', 'Margin: '), document.createTextNode(seg.marginLabel));
          metaDl.append(d);
        }
        if (seg.growthProfile) {
          const d = el('div');
          d.append(el('span', 'vc-seg-meta-k', 'Growth: '), document.createTextNode(seg.growthProfile));
          metaDl.append(d);
        }
        if (seg.costProfile) {
          const d = el('div');
          d.append(el('span', 'vc-seg-meta-k', 'Costs: '), document.createTextNode(seg.costProfile));
          metaDl.append(d);
        }
        sc.append(scHead, descP, metaDl);
        segCardsGrid.append(sc);
      });
      econInner.append(segCardsGrid);
      content.append(econDet);
    }

    // 5. Imported Deep Dive Moat / Risks / Opposing Thesis (1-Click Depth Card)
    if (Array.isArray(q.dive) && q.dive.length) {
      const { det: diveDet, inner: diveInner } = makeDepthCard({
        eyebrow: `Imported Deep Dive · ${q.detailDate || q.date || 'Dated Snapshot'}`,
        title: 'Competitive Moat, Catalysts, Risks & Opposing Thesis',
        meta: `${q.dive.length} sections`,
        open: false
      });
      addJump('Deep Dive', diveDet);
      for (const [secTitle, secBody] of q.dive) {
        const det = el('details');
        det.open = /moat|segment|catalyst|risk|opposing|bull|bear/i.test(secTitle);
        det.style.marginBottom = '8px';
        const sum = el('summary', '', secTitle);
        sum.style.fontWeight = '600';
        sum.style.cursor = 'pointer';
        det.append(sum, el('p', 'vc-muted', secBody));
        diveInner.append(det);
      }
      content.append(diveDet);
    }

    // 6. Investment Decision Journal (1-Click Depth Card)
    const jCardBiz = renderDecisionJournalCard(content, r, sym, { collapsible: true, open: false });
    addJump('Journal', jCardBiz);
  }

  // -------------------------------------------------------------------------
  // Full-Screen Company Detail Drawer (Business & Segments + Financials & Lab)
  // -------------------------------------------------------------------------
  async function openCompanyDetail(sym, requestedTab) {
    activeDetailSymbol = sym;
    if (requestedTab === 'business' || requestedTab === 'financials') {
      activeDetailTab = requestedTab;
    } else if (activeView === 'Businesses') {
      activeDetailTab = 'business';
    } else {
      activeDetailTab = 'financials';
    }

    const dlg = $('detailDialog');
    const body = $('detailContent');
    body.replaceChildren();

    // Hydrate IndexedDB OHLCV & SEC history if present
    const hist = await S.getHistoryEntry(sym);
    if (hist) {
      const rec = state.data[sym] || { symbol: sym };
      if (hist.ohlcv && (!rec.ohlcv || hist.ohlcv.length > rec.ohlcv.length)) rec.ohlcv = hist.ohlcv;
      if (hist.sec && !rec.sec) rec.sec = hist.sec;
      state.data[sym] = rec;
    }

    const r = buildRow(sym);
    const q = r.research || {};
    const bp = getBusinessProfile(sym);

    // Compact Sticky Header (Pinned top-right Close + Mode Switcher + Action Strip)
    const head = el('div', 'vc-detail-head');
    const topRow = el('div', 'vc-detail-top-row');
    const hLeft = el('div');
    hLeft.style.minWidth = '0';
    const eyebrowText = [
      r.symbol,
      r.historicalAlias ? `Alias: ${r.historicalAlias}` : null,
      r.theme || 'Equity Research',
      bp && bp.hq ? bp.hq : null
    ]
      .filter(Boolean)
      .join(' · ');
    const priceLine = el(
      'div',
      'vc-detail-price-line',
      `${r.currency} ${r.price != null ? r.price.toFixed(2) : '—'}` +
        (r.dayMove != null ? ` (${r.dayMove > 0 ? '+' : ''}${r.dayMove.toFixed(2)}% 1D)` : '') +
        ` · ${r.date || 'n/a'}`
    );
    hLeft.append(el('div', 'vc-eyebrow', eyebrowText), el('h2', '', r.name || r.symbol), priceLine);

    const bClose = el('button', 'vc-header-btn vc-detail-close-btn', '✕');
    bClose.type = 'button';
    bClose.setAttribute('aria-label', 'Close company detail');
    bClose.onclick = () => {
      activeDetailSymbol = null;
      dlg.close();
    };
    topRow.append(hLeft, bClose);

    // Drawer Page Mode Switcher: [ Business & Segs ] | [ Financials & Lab ]
    const modeBar = el('div', 'vc-detail-mode-tabs');
    modeBar.setAttribute('role', 'tablist');
    modeBar.setAttribute('aria-label', 'Company page mode');

    const segCountTxt = bp && Array.isArray(bp.segments) && bp.segments.length ? ` (${bp.segments.length})` : '';
    const tabBiz = el(
      'button',
      'vc-detail-mode-tab' + (activeDetailTab === 'business' ? ' is-active' : ''),
      `Business & Segs${segCountTxt}`
    );
    tabBiz.type = 'button';
    tabBiz.setAttribute('role', 'tab');
    tabBiz.setAttribute('aria-selected', String(activeDetailTab === 'business'));
    tabBiz.onclick = () => openCompanyDetail(sym, 'business');

    const tabFin = el(
      'button',
      'vc-detail-mode-tab' + (activeDetailTab === 'financials' ? ' is-active' : ''),
      'Financials & Lab'
    );
    tabFin.type = 'button';
    tabFin.setAttribute('role', 'tab');
    tabFin.setAttribute('aria-selected', String(activeDetailTab === 'financials'));
    tabFin.onclick = () => openCompanyDetail(sym, 'financials');

    modeBar.append(tabBiz, tabFin);

    const hActions = el('div', 'vc-hstrip vc-detail-actions-strip');
    const bPin = el('button', 'vc-header-btn', r.pinned ? '★ Pinned' : '☆ Pin');
    bPin.type = 'button';
    bPin.onclick = () => {
      const cur = state.data[sym] || { symbol: sym };
      cur.pinned = !cur.pinned;
      cur.userEdits = { ...(cur.userEdits || {}), pinned: cur.pinned };
      state.data[sym] = cur;
      persist();
      openCompanyDetail(sym, activeDetailTab);
    };

    const bEdit = el('button', 'vc-header-btn', 'Edit Notes');
    bEdit.type = 'button';
    bEdit.onclick = () => openEditRecordModal(sym);

    const bQuote = el('button', 'vc-header-btn', 'Refresh 5Y');
    bQuote.type = 'button';
    bQuote.onclick = async () => {
      if (state.settings.offlineMode) return setStatus('Offline Mode is active.');
      bQuote.disabled = true;
      bQuote.textContent = 'Fetching...';
      await refreshSingleSymbol(sym, '5y');
      openCompanyDetail(sym, activeDetailTab);
    };

    const bSec = el('button', 'vc-header-btn', 'Fetch SEC');
    bSec.type = 'button';
    bSec.onclick = async () => {
      if (state.settings.offlineMode) return setStatus('Offline Mode is active.');
      bSec.disabled = true;
      bSec.textContent = 'Fetching SEC...';
      await fetchSecForSymbol(sym);
      openCompanyDetail(sym, activeDetailTab);
    };

    hActions.append(bPin, bEdit, bQuote, bSec);
    head.append(topRow, modeBar, hActions);

    const content = el('div', 'vc-detail-body');

    if (activeDetailTab === 'business') {
      renderBusinessProfilePage(content, r, q, sym);
      body.append(head, content);
      if (!dlg.open) dlg.showModal();
      return;
    }

    const jumpBar = el('div', 'vc-hstrip vc-jump-bar');
    jumpBar.setAttribute('aria-label', 'Jump to section');
    const addJump = (label, node) => {
      const chip = el('button', 'vc-jump-chip', label);
      chip.type = 'button';
      chip.onclick = () => {
        if (node.tagName === 'DETAILS') node.open = true;
        node.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      jumpBar.append(chip);
    };
    content.append(jumpBar);

    // =========================================================================
    // TOP LEVEL (Always Visible): Brief + Charts + Viden Score & Buy Zones
    // =========================================================================

    // 1. Concise Research Brief + Valuation/Estimate Signal + 1-Click Provenance
    const summaryCard = el('div', 'vc-detail-card');
    addJump('Brief', summaryCard);
    summaryCard.style.marginBottom = '12px';
    summaryCard.append(
      el('div', 'vc-eyebrow', 'Research Brief · Valuation & Estimate Signal'),
      el('p', '', M.generateDeterministicSummary(r))
    );
    const q3Box = el('div', 'vc-brief-signal');
    q3Box.append(
      el(
        'span',
        'vc-badge ' + (r.moveInfo.estimateSignal === 'deteriorating' ? 'vc-badge-bad' : r.moveInfo.estimateSignal === 'improving' ? 'vc-badge-good' : ''),
        `Estimate Signal: ${r.moveInfo.estimateSignal}`
      ),
      document.createTextNode(' ' + r.moveInfo.valuationDriver + ' ' + r.moveInfo.estimateNote)
    );
    if (r.earningsDate) {
      q3Box.append(document.createTextNode(' '), el('span', 'vc-badge vc-badge-good', `Next Earnings: ${r.earningsDate}`));
    }
    if (r.athInvalidated) {
      q3Box.append(document.createTextNode(' '), el('span', 'vc-badge vc-badge-bad', 'Imported ATH exceeded'));
    }
    if (r.splitWarning) {
      q3Box.append(document.createTextNode(' '), el('span', 'vc-badge vc-badge-bad', r.splitWarning));
    }
    summaryCard.append(q3Box);

    if (r.note) {
      const np = el('p', '');
      np.style.margin = '8px 0 0';
      np.append(el('strong', '', 'Personal Note: '), document.createTextNode(r.note));
      summaryCard.append(np);
    }

    // Tuck secondary provenance badges into a sleek 1-click inline drawer
    const provDet = el('details', 'vc-inline-prov');
    const isStale = Boolean(r.asOf && isStaleDate(r.asOf, 45));
    provDet.append(
      el(
        'summary',
        '',
        `Data Provenance & Coverage · ${r.scoreInfo.coveragePct}% coverage · Price ${r.date || 'n/a'}${isStale ? ' · Stale metrics' : ''}`
      )
    );
    const provStrip = el('div', 'vc-prov-strip');
    provStrip.append(
      el('span', 'vc-badge', `Price: ${r.priceSource || 'Import'} (${r.date || 'n/a'} · Reported)`),
      el('span', 'vc-badge', `Metrics: ${r.source || 'Import'} (${r.asOf || 'n/a'} · Reported/Est)`),
      el('span', 'vc-badge', `Coverage: ${r.scoreInfo.coveragePct}%`)
    );
    if (r.retrievedAt) {
      provStrip.append(el('span', 'vc-badge', `Retrieved: ${String(r.retrievedAt).slice(0, 16).replace('T', ' ')} UTC`));
    }
    if (isStale) {
      provStrip.append(el('span', 'vc-badge vc-badge-warn', 'Stale fundamentals (>45d)'));
    }
    provDet.append(provStrip);
    summaryCard.append(provDet);
    content.append(summaryCard);

    // 2. Price Chart (with optional Median / ±1σ P/E Channel) + Quarterly Rolling P/E Bands & Peak-Cycle Check
    const peStats = M.computeHistoricalPeStats(
      r.sec && r.sec.annualHistory,
      r.ohlcv,
      r.sec && r.sec.quarterlyTtmHistory
    );
    const chartGrid = el('div', 'vc-detail-grid');
    chartGrid.style.marginBottom = '12px';
    addJump('Charts', chartGrid);
    const pCard = el('div', 'vc-detail-card');
    const pHead = el('div', 'vc-between');
    pHead.style.marginBottom = '6px';
    pHead.append(el('h3', '', 'Historical Price, Moving Averages & Entry Zones'));
    const pChart = el('div');
    const renderP = () => {
      const overlay =
        showPePriceChannel && peStats && peStats.medianPe > 0
          ? {
              medianPe: peStats.medianPe,
              minus1SigmaPe: peStats.minus1SigmaPe,
              plus1SigmaPe: peStats.plus1SigmaPe,
              ttmEps: (r.sec && r.sec.ttm && r.sec.ttm.epsDiluted) || r.ttmEps || (r.price > 0 && r.pe > 0 ? r.price / r.pe : null),
              points: peStats.points
            }
          : null;
      C.renderPriceChart(pChart, r, r.zonesInfo, overlay);
    };
    if (peStats && peStats.medianPe > 0) {
      const togLbl = el('label', 'vc-toggle-inline');
      const tog = document.createElement('input');
      tog.type = 'checkbox';
      tog.checked = showPePriceChannel;
      tog.onchange = () => {
        showPePriceChannel = tog.checked;
        renderP();
      };
      togLbl.append(tog, document.createTextNode('Overlay Median / ±1σ P/E Channel'));
      pHead.append(togLbl);
    }
    pCard.append(pHead, pChart);
    renderP();

    const vCard = el('div', 'vc-detail-card');
    vCard.append(
      el(
        'h3',
        '',
        peStats && peStats.frequency === 'quarterly-rolling-ttm'
          ? 'Quarterly Rolling 10-Q TTM P/E Bands (±1σ)'
          : 'Historical Point-in-Time P/E Bands'
      )
    );
    const vChart = el('div');
    C.renderValuationBandsChart(vChart, peStats, r.pe, r.pe5);
    vCard.append(vChart);

    const cycle = M.computePeakCycleCheck(r);
    if (cycle && cycle.available) {
      const cCls =
        cycle.status === 'peak-caution'
          ? 'vc-callout-peak'
          : cycle.status === 'trough-opportunity'
            ? 'vc-callout-trough'
            : 'vc-callout-neutral';
      const cBox = el('div', cCls);
      cBox.append(el('strong', '', `${cycle.label}: `), document.createTextNode(cycle.summary));
      vCard.append(cBox);
    }
    chartGrid.append(pCard, vCard);
    content.append(chartGrid);

    // 3. Viden Score Breakdown + Clean Buy Zones Card (Always Visible)
    const analyticsGrid = el('div', 'vc-detail-grid');
    analyticsGrid.style.marginBottom = '12px';
    addJump('Score & Zones', analyticsGrid);

    const scCard = el('div', 'vc-detail-card');
    scCard.append(
      el(
        'h3',
        '',
        r.scoreInfo.withheld
          ? `Viden Score: Withheld (${r.scoreInfo.coveragePct}% coverage)`
          : `Viden Score: ${r.scoreInfo.score} / 100 (${r.scoreInfo.sectorProfile})`
      )
    );
    if (r.scoreInfo.withheld) {
      scCard.append(el('p', 'vc-muted', r.scoreInfo.withheldReason));
    }
    for (const p of r.scoreInfo.breakdown) {
      const rowDiv = el('div');
      rowDiv.style.marginBottom = '7px';
      const lbl = el('div', 'vc-between');
      lbl.style.fontSize = '12px';
      lbl.append(
        el('span', '', `${p.label} (${p.weightPct}% wt)`),
        el('strong', '', p.pillarScore !== null ? `${p.pillarScore}/100 (+${p.contribution})` : 'Missing')
      );
      const meter = el('div', 'vc-meter-bar');
      const fill = el('div', 'vc-meter-fill');
      fill.style.width = `${p.pillarScore !== null ? p.pillarScore : 0}%`;
      meter.append(fill);
      rowDiv.append(lbl, meter);
      scCard.append(rowDiv);
    }

    const zCard = el('div', 'vc-detail-card');
    zCard.append(
      el('h3', '', 'Entry Zones (Snapshot vs. Live Reference)'),
      el('p', 'vc-muted', `Imported Snapshot (${q.date || 'n/a'}): Initial ${q.initial || '—'} · Aggressive ${q.aggressive || '—'}`),
      el(
        'p',
        '',
        'Recalculated Reference: ' +
          (r.zonesInfo.zones.length
            ? r.zonesInfo.zones
                .map((z, i) => `${i === 0 ? 'Initial' : 'Aggressive'} (${z.label}): ${z.low.toFixed(2)}–${z.high.toFixed(2)}${z.cappedAtPrice ? ' [capped]' : ''}`)
                .join(' / ')
            : 'No eligible anchor within 103% of price.')
      )
    );
    if (r.zonesInfo.missing.length) {
      zCard.append(el('p', 'vc-muted', 'Missing anchors: ' + r.zonesInfo.missing.join(', ')));
    }
    const zQuick = el('div', 'vc-prov-strip');
    zQuick.style.marginTop = '10px';
    zQuick.append(
      el(
        'span',
        'vc-badge ' + (r.gadInfo.passed ? 'vc-badge-good' : r.gadInfo.passedCount >= 6 ? 'vc-badge-warn' : ''),
        `Growth at a Discount: ${r.gadInfo.passedCount}/${r.gadInfo.totalChecks} checks`
      )
    );
    if (r.target != null) {
      zQuick.append(el('span', 'vc-badge', `Personal Target: ${r.currency} ${Number(r.target).toFixed(2)}`));
    }
    if (r.rsi != null) {
      zQuick.append(el('span', 'vc-badge', `RSI-14: ${r.rsi.toFixed(1)}`));
    }
    if (r.vs200 != null) {
      zQuick.append(el('span', 'vc-badge', `vs 200D: ${r.vs200 > 0 ? '+' : ''}${r.vs200.toFixed(1)}%`));
    }
    zCard.append(zQuick);
    analyticsGrid.append(scCard, zCard);
    content.append(analyticsGrid);

    // =========================================================================
    // 1-CLICK DEPTH SECTIONS (Collapsed with Live Headline Summaries)
    // =========================================================================

    // Depth 1: Scenario Lab, FY2030 Cases, DCF & Reverse DCF (Answers Q4!)
    const impScen = Array.isArray(q.scenarios) ? q.scenarios : [];
    const baseCase = impScen.find((sc) => /base/i.test(String(sc[0] || ''))) || impScen[0];
    const scenMeta = impScen.length
      ? `${impScen.length} FY2030 cases${baseCase && baseCase[5] != null ? ` · ${baseCase[0]}: ${r.currency} ${Number(baseCase[5]).toFixed(2)}` : ''}`
      : 'Interactive Exit P/E, DCF & Reverse DCF';
    const { det: labDet, inner: labInner } = makeDepthCard({
      eyebrow: 'Question 4 · Implied Assumptions',
      title: 'Scenario Lab, FY2030 Cases, DCF & Reverse DCF',
      meta: scenMeta,
      open: false
    });
    addJump('Scenario Lab', labDet);
    renderScenarioLabSection(labInner, r);
    content.append(labDet);

    // Depth 2: Technicals, 52W Range & Relative Strength vs. SPY / Sector ETF
    const pos52 = M.computeRange52wPositionPct(r.price, r.low52, r.high52);
    const sectorBench = M.pickSectorBenchmark(r.theme || r.sector);
    const rsSpy = benchmarkCache.SPY ? M.computeRelativeStrengthAndRisk(r.ohlcv, benchmarkCache.SPY, 'SPY') : null;
    const rsSector =
      sectorBench !== 'SPY' && benchmarkCache[sectorBench]
        ? M.computeRelativeStrengthAndRisk(r.ohlcv, benchmarkCache[sectorBench], sectorBench)
        : null;
    const techSummaryParts = [
      r.rsi != null ? `RSI ${r.rsi.toFixed(1)}` : null,
      pos52 != null ? `52W ${pos52}%` : null,
      r.vs200 != null ? `${r.vs200 > 0 ? '+' : ''}${r.vs200.toFixed(1)}% vs 200D` : null,
      rsSpy && rsSpy.available && rsSpy.beta != null ? `Beta ${rsSpy.beta.toFixed(2)}` : null
    ].filter(Boolean);
    const { det: techDet, inner: techInner } = makeDepthCard({
      eyebrow: 'Price Action & Risk',
      title: `Technicals, 52W Range & Relative Strength vs. SPY${sectorBench !== 'SPY' ? ` / ${sectorBench}` : ''}`,
      meta: techSummaryParts.join(' · ') || 'Moving averages, MACD, returns & beta',
      open: false
    });
    addJump('Technicals', techDet);

    if (pos52 !== null) {
      const rw = el('div', 'vc-range-wrap');
      const rHead = el('div', 'vc-between');
      rHead.style.fontSize = '12px';
      rHead.append(
        el('span', 'vc-muted', `52W Low: ${r.currency} ${r.low52.toFixed(2)}`),
        el('strong', '', `52-Week Position: ${pos52}%`),
        el('span', 'vc-muted', `52W High: ${r.currency} ${r.high52.toFixed(2)}`)
      );
      const track = el('div', 'vc-range-track');
      const fill = el('div', 'vc-range-fill');
      fill.style.width = `${Math.max(0, Math.min(100, pos52))}%`;
      const dot = el('div', 'vc-range-dot');
      dot.style.left = `${Math.max(0, Math.min(100, pos52))}%`;
      track.append(fill, dot);
      rw.append(rHead, track);
      techInner.append(rw);
    }
    const techGrid = el('div', 'vc-tech-grid');
    const techCells = [
      ['SMA 20 / 50', `${r.ma20 != null ? r.ma20.toFixed(1) : '—'} / ${r.ma50 != null ? r.ma50.toFixed(1) : '—'}`],
      ['SMA 100 / 200', `${r.ma100 != null ? r.ma100.toFixed(1) : '—'} / ${r.ma200 != null ? r.ma200.toFixed(1) : '—'}`],
      ['Wilder RSI-14', r.rsi != null ? r.rsi.toFixed(1) : '—'],
      ['MACD (12/26/9)', r.macd ? `${r.macd.macdLine.toFixed(2)} / ${r.macd.signalLine.toFixed(2)} (${r.macd.histogram >= 0 ? '+' : ''}${r.macd.histogram.toFixed(2)})` : '—'],
      ['Bollinger %B', r.bollinger ? `${r.bollinger.percentB}% (BW ${r.bollinger.bandwidthPct}%)` : '—'],
      ['Rel Vol (20D)', r.relVol != null ? `${r.relVol.toFixed(2)}x` : '—'],
      ['Market Cap', r.marketCap ? `${r.currency} ${formatMcap(r.marketCap)}` : '—'],
      ['Price / FCF', r.priceFcf != null ? `${r.priceFcf.toFixed(1)}x` : '—'],
      ['1W / 1M Ret', `${formatCell(r.returns?.w1, 'signedPct')} / ${formatCell(r.returns?.m1, 'signedPct')}`],
      ['3M / 6M Ret', `${formatCell(r.returns?.m3, 'signedPct')} / ${formatCell(r.returns?.m6, 'signedPct')}`],
      ['YTD / 1Y Ret', `${formatCell(r.returns?.ytd, 'signedPct')} / ${formatCell(r.returns?.y1, 'signedPct')}`],
      ['Win Max DD', formatCell(r.maxDd, 'signedPct')]
    ];
    for (const [lbl, val] of techCells) {
      const c = el('div', 'vc-tech-cell');
      c.append(el('small', '', lbl), el('strong', '', val));
      techGrid.append(c);
    }
    techInner.append(techGrid);

    // Relative Strength & Beta Sub-block inside Technicals Depth Card
    const rsSection = el('div', 'vc-depth-sub');
    const rsHead = el('div', 'vc-between');
    rsHead.append(el('h4', 'vc-depth-subhead', `Relative Strength, Beta & Volatility vs. SPY${sectorBench !== 'SPY' ? ` & ${sectorBench}` : ''}`));
    if (!rsSpy || !rsSpy.available) {
      const bLoadBench = el('button', 'vc-btn vc-btn-sm', 'Load Benchmarks (SPY/XLU/XLI/SMH)');
      bLoadBench.type = 'button';
      bLoadBench.onclick = async () => {
        bLoadBench.disabled = true;
        bLoadBench.textContent = 'Loading...';
        await loadBenchmarks(false);
        if (activeDetailSymbol === sym) openCompanyDetail(sym, 'financials');
      };
      rsHead.append(bLoadBench);
    }
    rsSection.append(rsHead);
    const activeRsList = [rsSpy, rsSector].filter((x) => x && x.available);
    if (activeRsList.length) {
      const lead = rsSector && rsSector.available ? rsSector : rsSpy;
      const diagCls = lead.tone === 'warn' ? 'vc-callout-peak' : lead.tone === 'good' ? 'vc-callout-trough' : 'vc-callout-neutral';
      const diag = el('div', diagCls);
      diag.style.marginBottom = '10px';
      diag.append(el('strong', '', 'Pullback Diagnostic: '), document.createTextNode(lead.diagnostic));
      rsSection.append(diag);

      const rsTbl = el('table', 'vc-mini-table');
      rsTbl.innerHTML = '<thead><tr><th>Benchmark</th><th>1M Alpha</th><th>3M Alpha</th><th>6M Alpha</th><th>1Y Alpha</th><th>Beta</th><th>Ann Vol</th><th>Corr (r)</th><th>Overlap</th></tr></thead>';
      const rtb = rsTbl.createTBody();
      for (const rs of activeRsList) {
        const tr = rtb.insertRow();
        const fmtA = (h) => (h ? `${h.alphaPct > 0 ? '+' : ''}${h.alphaPct.toFixed(1)}%` : '—');
        tr.append(
          el('td', '', rs.benchmark),
          el('td', rs.horizons.m1 ? (rs.horizons.m1.alphaPct >= 0 ? 'vc-num-good' : 'vc-num-bad') : '', fmtA(rs.horizons.m1)),
          el('td', rs.horizons.m3 ? (rs.horizons.m3.alphaPct >= 0 ? 'vc-num-good' : 'vc-num-bad') : '', fmtA(rs.horizons.m3)),
          el('td', rs.horizons.m6 ? (rs.horizons.m6.alphaPct >= 0 ? 'vc-num-good' : 'vc-num-bad') : '', fmtA(rs.horizons.m6)),
          el('td', rs.horizons.y1 ? (rs.horizons.y1.alphaPct >= 0 ? 'vc-num-good' : 'vc-num-bad') : '', fmtA(rs.horizons.y1)),
          el('td', '', rs.beta != null ? rs.beta.toFixed(2) : '—'),
          el('td', '', rs.volatilityPct != null ? `${rs.volatilityPct.toFixed(1)}%` : '—'),
          el('td', '', rs.correlation != null ? rs.correlation.toFixed(2) : '—'),
          el('td', '', `${rs.overlapDays}d`)
        );
      }
      const rsWrap = el('div', 'vc-table-scroll');
      rsWrap.append(rsTbl);
      rsSection.append(rsWrap);
    } else {
      rsSection.append(
        el('p', 'vc-muted', 'Load SPY, XLU, XLI, and SMH benchmarks to align daily returns and measure alpha, beta, and volatility.')
      );
    }
    techInner.append(rsSection);
    content.append(techDet);

    // Depth 3: Growth at a Discount Audit & SEC EDGAR Earnings Forensics
    const secLoaded = Boolean(r.sec && r.sec.available);
    const auditMeta = `G@D ${r.gadInfo.passedCount}/${r.gadInfo.totalChecks} · ${
      secLoaded ? `SEC Filed ${r.sec.latestFiledDate || 'Loaded'}` : 'SEC Not Loaded'
    }`;
    const { det: auditDet, inner: auditInner } = makeDepthCard({
      eyebrow: 'Screen Audit & Official Filings',
      title: 'Growth at a Discount Audit & SEC EDGAR Forensics',
      meta: auditMeta,
      open: false
    });
    addJump('Audit & SEC', auditDet);

    auditInner.append(el('h4', 'vc-depth-subhead', `Growth at a Discount Audit (${r.gadInfo.passedCount}/${r.gadInfo.totalChecks} checks)`));
    const gadTbl = el('table', 'vc-mini-table');
    const gtb = gadTbl.createTBody();
    for (const chk of r.gadInfo.checks) {
      const tr = gtb.insertRow();
      const bCls = chk.status === 'pass' ? 'vc-badge-good' : chk.status === 'fail' ? 'vc-badge-bad' : 'vc-badge-warn';
      tr.append(
        el('td', '', chk.label),
        el('td', '', chk.actual),
        (() => {
          const td = document.createElement('td');
          td.append(el('span', `vc-badge ${bCls}`, chk.status.toUpperCase()));
          return td;
        })()
      );
    }
    const gadWrap = el('div', 'vc-table-scroll');
    gadWrap.append(gadTbl);
    auditInner.append(gadWrap);

    const secSub = el('div', 'vc-depth-sub');
    const secHead = el('div', 'vc-between');
    secHead.append(el('h4', 'vc-depth-subhead', `SEC EDGAR Earnings Quality, Forensics & Filings (${(r.sec && r.sec.entityName) || sym})`));
    if (!secLoaded) {
      const bPullSec = el('button', 'vc-btn vc-btn-sm vc-btn-primary', 'Fetch SEC EDGAR');
      bPullSec.type = 'button';
      bPullSec.onclick = async () => {
        if (state.settings.offlineMode) return setStatus('Offline Mode is active.');
        bPullSec.disabled = true;
        bPullSec.textContent = 'Fetching SEC...';
        await fetchSecForSymbol(sym);
        openCompanyDetail(sym, 'financials');
      };
      secHead.append(bPullSec);
    }
    secSub.append(secHead);

    if (r.sec && !r.sec.available) {
      secSub.append(el('p', 'vc-muted', r.sec.reason || 'SEC EDGAR facts unavailable for this listing.'));
    } else if (secLoaded) {
      const ttm = r.sec.ttm || {};
      const fq = M.computeForensicsQuality(r);
      const fmtB = (v) => (typeof v === 'number' ? `${v < 0 ? '-' : ''}$${(Math.abs(v) / 1e9).toFixed(2)}B` : '—');
      secSub.append(
        el(
          'p',
          'vc-muted',
          `As-of Period: ${r.sec.asOfPeriod || '—'} · Latest Filed: ${r.sec.latestFiledDate || '—'} · Method: ${ttm.periodMethod || '—'} · Currency: ${r.sec.currency || 'USD'}`
        )
      );

      if (fq.available && fq.flags.length) {
        const fBar = el('div', 'vc-forensics-flags');
        for (const fl of fq.flags) {
          const cls = fl.severity === 'good' ? 'vc-badge-good' : fl.severity === 'bad' ? 'vc-badge-bad' : 'vc-badge-warn';
          fBar.append(el('span', `vc-badge ${cls}`, fl.label));
        }
        secSub.append(fBar);
      }

      const fGrid = el('div', 'vc-tech-grid');
      const fCells = [
        ['TTM Revenue', `${fmtB(ttm.revenue)} (${ttm.revenueYoYPct != null ? (ttm.revenueYoYPct > 0 ? '+' : '') + ttm.revenueYoYPct + '%' : '—'})`],
        ['TTM FCF / Diluted EPS', `${fmtB(ttm.fcf)} / ${ttm.epsDiluted != null ? ttm.epsDiluted.toFixed(2) : '—'}`],
        ['FCF / Net Income', fq.fcfConversionPct != null ? `${fq.fcfConversionPct}%` : '—'],
        ['SBC (% Rev / % FCF)', `${fq.sbcPctRevenue != null ? fq.sbcPctRevenue + '%' : '—'} / ${fq.sbcPctFcf != null ? fq.sbcPctFcf + '%' : '—'}`],
        ['True FCF (ex-SBC)', fq.trueFcfExSbc != null ? `${fmtB(fq.trueFcfExSbc)}${fq.trueFcfYieldPct != null ? ' (' + fq.trueFcfYieldPct + '% yld)' : ''}` : '—'],
        ['Share Count CAGR', fq.shareCountCagrPct != null ? `${fq.shareCountCagrPct > 0 ? '+' : ''}${fq.shareCountCagrPct}%/yr (${fq.shareCountSpanYears || '?'}Y)` : '—'],
        ['Gross / Op / Net Margin', `${fq.grossMarginPct != null ? fq.grossMarginPct + '%' : '—'} / ${fq.operatingMarginPct != null ? fq.operatingMarginPct + '%' : '—'} / ${fq.netMarginPct != null ? fq.netMarginPct + '%' : '—'}`],
        ['Net Debt / Int Cov', `${fmtB(fq.netDebt)} / ${fq.interestCoverage != null ? fq.interestCoverage + 'x' : '—'}`]
      ];
      for (const [lbl, val] of fCells) {
        const c = el('div', 'vc-tech-cell');
        c.append(el('small', '', lbl), el('strong', '', val));
        fGrid.append(c);
      }
      secSub.append(fGrid);

      if (Array.isArray(r.sec.annualHistory) && r.sec.annualHistory.length >= 2) {
        const histDet = el('details', 'vc-chart-table-wrap');
        histDet.open = true;
        histDet.append(el('summary', '', `Multi-Year Margin, SBC & Share Trajectory (${r.sec.annualHistory.length} fiscal years · SEC 10-K)`));
        const hTbl = el('table', 'vc-mini-table');
        hTbl.innerHTML = '<thead><tr><th>FY</th><th>Revenue</th><th>Gross %</th><th>Op %</th><th>Net %</th><th>FCF</th><th>SBC</th><th>Diluted Shs</th></tr></thead>';
        const htb = hTbl.createTBody();
        for (const fy of r.sec.annualHistory) {
          const tr = htb.insertRow();
          tr.append(
            el('td', '', `FY${fy.fiscalYear}`),
            el('td', '', fmtB(fy.revenue)),
            el('td', '', fy.grossMarginPct != null ? `${fy.grossMarginPct}%` : '—'),
            el('td', '', fy.operatingMarginPct != null ? `${fy.operatingMarginPct}%` : '—'),
            el('td', '', fy.netMarginPct != null ? `${fy.netMarginPct}%` : '—'),
            el('td', '', fmtB(fy.fcf)),
            el('td', '', fmtB(fy.sbc)),
            el('td', '', fy.dilutedShares ? `${(fy.dilutedShares / 1e6).toFixed(1)}M` : '—')
          );
        }
        const hWrap = el('div', 'vc-table-scroll');
        hWrap.append(hTbl);
        histDet.append(hWrap);
        secSub.append(histDet);
      }

      const filingLinks =
        Array.isArray(r.sec.recentFilings) && r.sec.recentFilings.length
          ? r.sec.recentFilings
          : Array.isArray(r.sec.filings)
            ? r.sec.filings
            : [];
      if (filingLinks.length) {
        const fRow = el('div', 'vc-row');
        fRow.style.marginTop = '10px';
        fRow.append(el('span', 'vc-eyebrow', 'Direct SEC Filings:'));
        for (const f of filingLinks.slice(0, 6)) {
          const isEarnings8k = f.form === '8-K' && Array.isArray(f.items) && f.items.includes('2.02');
          const label = isEarnings8k ? `8-K 2.02 (${f.filed}) ↗` : `${f.form} (${f.filed}) ↗`;
          const a = el('a', 'vc-btn vc-btn-sm' + (isEarnings8k ? ' vc-btn-gold' : ''), label);
          a.href = f.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          fRow.append(a);
        }
        secSub.append(fRow);
      }
    } else {
      secSub.append(
        el('p', 'vc-muted', 'Click "Fetch SEC EDGAR" to pull official 10-K/10-Q/8-K filings, FCF conversion, stock-based comp dilution, and multi-year margin history.')
      );
    }
    auditInner.append(secSub);
    content.append(auditDet);

    // Depth 4: Deep Dive & 10-Criterion Scorecard (Personal Local + Imported Judgments)
    const pDive = Array.isArray(r.userEdits?.personalDive) ? r.userEdits.personalDive.filter((x) => x && x[1]) : [];
    const pScores = Array.isArray(r.userEdits?.personalScorecard) ? r.userEdits.personalScorecard : [];
    const impDive = Array.isArray(q.dive) ? q.dive : [];
    const impScores = Array.isArray(q.scores) ? q.scores : [];
    const activeScoreList = pScores.length ? pScores : impScores;
    const scoreAvg =
      q.scorecardSummary && q.scorecardSummary.average != null && !pScores.length
        ? q.scorecardSummary.average
        : activeScoreList.length
          ? Number((activeScoreList.reduce((a, [, v]) => a + Number(v || 0), 0) / activeScoreList.length).toFixed(1))
          : null;
    const deepMetaParts = [
      scoreAvg != null ? `Scorecard ${scoreAvg}/10` : null,
      impDive.length + pDive.length > 0 ? `${impDive.length + pDive.length} thesis sections` : 'Build personal thesis'
    ].filter(Boolean);

    const { det: deepDet, inner: deepInner } = makeDepthCard({
      eyebrow: 'Qualitative Thesis & Conviction',
      title: 'Deep Dive Thesis & 10-Criterion Scorecard',
      meta: deepMetaParts.join(' · '),
      open: false
    });
    addJump('Deep Dive', deepDet);

    const resGrid = el('div', 'vc-detail-grid');

    // Left Card: Deep Dive & Thesis (Personal + Imported)
    const dCard = el('div', 'vc-detail-card');
    const dHead = el('div', 'vc-between');
    dHead.style.marginBottom = '8px';
    dHead.append(
      el(
        'h3',
        '',
        impDive.length
          ? `Deep Dive & Thesis · ${q.detailDate || q.date || 'Dated Snapshot'}`
          : 'Personal Deep Dive & Thesis Builder'
      )
    );
    const bEditThesis = el(
      'button',
      'vc-btn vc-btn-primary vc-btn-sm',
      pDive.length || pScores.length ? 'Edit Personal Thesis / Scorecard' : 'Build Scorecard & Thesis'
    );
    bEditThesis.type = 'button';
    bEditThesis.onclick = () => openScorecardThesisModal(sym);
    dHead.append(bEditThesis);
    dCard.append(dHead);

    if (pDive.length) {
      dCard.append(el('div', 'vc-eyebrow', `Personal Thesis Notes · ${r.userEdits.personalThesisUpdatedAt || 'Local'} (Your Judgment)`));
      for (const [secTitle, secBody] of pDive) {
        const det = el('details');
        det.open = true;
        det.style.marginBottom = '8px';
        const sum = el('summary', '', secTitle);
        sum.style.fontWeight = '600';
        sum.style.cursor = 'pointer';
        det.append(sum, el('p', '', secBody));
        dCard.append(det);
      }
    }

    if (impDive.length) {
      const srcTag = q.detailSource || 'Imported Judgment';
      dCard.append(el('div', 'vc-eyebrow', `${srcTag} · ${q.detailDate || q.date || 'Dated Snapshot'}`));
      for (const [secTitle, secBody] of impDive) {
        const det = el('details');
        det.open = !pDive.length && /overview|summary|moat|opposing|catalyst|risk|bull|bear/i.test(secTitle);
        det.style.marginBottom = '8px';
        const sum = el('summary', '', secTitle);
        sum.style.fontWeight = '600';
        sum.style.cursor = 'pointer';
        det.append(sum, el('p', 'vc-muted', secBody));
        dCard.append(det);
      }
    } else if (!pDive.length) {
      dCard.append(
        el(
          'p',
          'vc-muted',
          'No structured deep dive recorded for this ticker yet. Click "Build Scorecard & Thesis" to author your own Moat, Catalysts, Key Risks, Opposing Thesis, and 10-Criterion Scorecard (stored locally and included in JSON backups).'
        )
      );
    }
    resGrid.append(dCard);

    // Right Card: 10-Criterion Scorecard (Personal + Imported)
    const sCard = el('div', 'vc-detail-card');
    const sHead = el('div', 'vc-between');
    sHead.style.marginBottom = '8px';
    sHead.append(el('h3', '', '10-Criterion Institutional Scorecard'));
    const bScoreBtn = el(
      'button',
      'vc-btn vc-btn-sm',
      pScores.length ? 'Edit My Scores' : impScores.length ? 'Customize / Clone' : 'Score This Business'
    );
    bScoreBtn.type = 'button';
    bScoreBtn.onclick = () => openScorecardThesisModal(sym);
    sHead.append(bScoreBtn);
    sCard.append(sHead);

    const renderScoreList = (label, list, summaryObj, isPersonal) => {
      const box = el('div');
      box.style.marginBottom = '12px';
      const avg =
        summaryObj && summaryObj.average != null
          ? summaryObj.average
          : list.length
            ? Number((list.reduce((a, [, v]) => a + Number(v || 0), 0) / list.length).toFixed(1))
            : null;
      const sumRow = el('div', 'vc-row');
      sumRow.style.marginBottom = '8px';
      sumRow.append(el('span', 'vc-badge ' + (isPersonal ? 'vc-badge-good' : ''), label));
      if (avg != null) sumRow.append(el('span', 'vc-badge vc-badge-good', `Avg: ${avg} / 10`));
      if (summaryObj && summaryObj.convictionRating != null) {
        sumRow.append(el('span', 'vc-badge', `Master Conviction: ${summaryObj.convictionRating} / 10`));
      }
      box.append(sumRow);
      for (const [crit, val] of list) {
        const rowDiv = el('div');
        rowDiv.style.marginBottom = '6px';
        const lbl = el('div', 'vc-between');
        lbl.style.fontSize = '12.5px';
        lbl.append(el('span', '', crit), el('strong', '', `${val} / 10`));
        const meter = el('div', 'vc-meter-bar');
        const fill = el('div', 'vc-meter-fill');
        fill.style.width = `${Math.min(100, Number(val) * 10)}%`;
        meter.append(fill);
        rowDiv.append(lbl, meter);
        box.append(rowDiv);
      }
      sCard.append(box);
    };

    if (pScores.length) {
      renderScoreList(`Personal Scorecard (${r.userEdits.personalThesisUpdatedAt || 'Local'})`, pScores, null, true);
    }
    if (impScores.length) {
      renderScoreList(
        q.detailSource ? `${q.detailSource}` : `Imported Scorecard · ${q.date || 'Snapshot'}`,
        impScores,
        q.scorecardSummary,
        false
      );
    }
    if (!pScores.length && !impScores.length) {
      sCard.append(
        el(
          'p',
          'vc-muted',
          'Rate all 10 criteria (Moat, Barriers, Thesis Alignment, Growth, Visibility, Balance Sheet, Cash Flow, Valuation, Downside Protection, Overall Appeal) on a 0–10 scale to track conviction independently of market price.'
        )
      );
    }
    resGrid.append(sCard);
    deepInner.append(resGrid);
    content.append(deepDet);

    // Depth 5: Investment Decision Journal (1-Click Depth Card)
    const jCardFin = renderDecisionJournalCard(content, r, sym, { collapsible: true, open: false });
    addJump('Journal', jCardFin);

    body.append(head, content);
    if (!dlg.open) dlg.showModal();
  }

  // -------------------------------------------------------------------------
  // Interactive Scenario Lab + Sensitivity + DCF + Reverse DCF inside Company Detail
  // -------------------------------------------------------------------------
  function renderScenarioLabSection(container, r) {
    container.replaceChildren();
    const q = r.research || {};
    const importedScenarios = Array.isArray(q.scenarios) ? q.scenarios : [];

    const labHeader = el('div', 'vc-between');
    const labTitle = el('div');
    labTitle.append(
      el('div', 'vc-eyebrow', 'Question 4 · What Assumptions Justify Buying at This Price?'),
      el('h3', '', 'Scenario Lab, Sensitivity Matrix, DCF & Reverse DCF')
    );
    const fxSyncBtn = el('button', 'vc-btn vc-btn-sm', 'Sync ECB FX');
    fxSyncBtn.type = 'button';
    fxSyncBtn.onclick = async () => {
      if (state.settings.offlineMode) return setStatus('Offline Mode active; using local FX table.');
      try {
        const res = await fetch('/api/capital/fx');
        if (res.ok) {
          const fxPayload = await res.json();
          if (fxPayload && fxPayload.ratesToUsd) {
            state.settings.fxRates = { ...state.settings.fxRates, ...fxPayload.ratesToUsd };
            S.saveState(state);
            if (inputs.fxToUsd && state.settings.fxRates[r.currency]) {
              inputs.fxToUsd.value = String(state.settings.fxRates[r.currency]);
              recomputeLab();
            }
            setStatus(`FX updated from ${fxPayload.source}${fxPayload.asOfDate ? ' (' + fxPayload.asOfDate + ')' : ''}.`);
          }
        }
      } catch {
        setStatus('Unable to reach /api/capital/fx; keeping local FX rates.');
      }
    };
    labHeader.append(labTitle, fxSyncBtn);
    container.append(labHeader);

    // Imported FY2030 Cases (kept intact + Clone buttons + Editable Probability Weights!)
    if (importedScenarios.length) {
      const sub = el('p', 'vc-muted', `Imported FY2030 Cases (${q.date || 'Snapshot'} — immutable imported judgments; adjust probabilities or click Clone to customize):`);
      const tbl = el('table', 'vc-mini-table');
      tbl.innerHTML = '<thead><tr><th>Case</th><th>Rev ($B)</th><th>Net Margin</th><th>EPS</th><th>Exit P/E</th><th>Target</th><th>Prob %</th><th>Action</th></tr></thead>';
      const tb = tbl.createTBody();
      const defaultWeights = M.suggestScenarioWeights(importedScenarios);
      const weightInputs = [];
      const pwOut = el('p', 'vc-chart-legend');

      const recomputeImportedPw = () => {
        const rowsForPw = importedScenarios.map((sc, idx) => ({
          name: sc[0],
          targetPrice: sc[5],
          currentPrice: r.price,
          horizonYears: 4,
          weightPct: Number(weightInputs[idx].value) || 0
        }));
        const pw = M.computeProbabilityWeighted(rowsForPw);
        if (pw.valid) {
          pwOut.textContent =
            `Probability-Weighted (${importedScenarios.length} cases · sum ${pw.weightSum}%): Expected Target ${r.currency} ${pw.expectedTargetPrice.toFixed(2)}` +
            (pw.expectedReturnPct != null ? ` (${pw.expectedReturnPct > 0 ? '+' : ''}${pw.expectedReturnPct}% total · ${pw.expectedCagrPct}% CAGR)` : '') +
            (pw.normalizedWarning ? ` · ${pw.normalizedWarning}` : '');
        } else {
          pwOut.textContent = pw.error || 'Enter positive probability weights.';
        }
      };

      importedScenarios.forEach((sc, idx) => {
        const [name, revB, marginFrac, eps, exitPe, target] = sc;
        const tr = tb.insertRow();
        tr.append(
          el('td', '', name),
          el('td', '', revB != null ? Number(revB).toFixed(2) : '—'),
          el('td', '', marginFrac != null ? (Number(marginFrac) * 100).toFixed(1) + '%' : '—'),
          el('td', '', eps != null ? Number(eps).toFixed(2) : '—'),
          el('td', '', exitPe != null ? Number(exitPe).toFixed(1) + 'x' : '—'),
          el('td', '', target != null ? Number(target).toFixed(2) : '—')
        );
        const tdW = tr.insertCell();
        const wInp = el('input', 'vc-input vc-weight-input');
        wInp.type = 'number';
        wInp.min = '0';
        wInp.max = '100';
        wInp.step = '5';
        wInp.value = String(defaultWeights[idx] ?? 0);
        wInp.setAttribute('aria-label', `Probability weight for ${name}`);
        wInp.oninput = recomputeImportedPw;
        weightInputs.push(wInp);
        tdW.append(wInp);

        const tdAct = tr.insertCell();
        const bClone = el('button', 'vc-btn vc-btn-sm', 'Clone');
        bClone.type = 'button';
        bClone.onclick = () => {
          const impliedSharesM = revB > 0 && marginFrac > 0 && eps > 0 ? (revB * marginFrac * 1000) / eps : 250;
          const baseRev = r.sec?.ttm?.revenue > 0 ? Number((r.sec.ttm.revenue / 1e9).toFixed(2)) : revB > 0 ? Number((revB / Math.pow(1.1, 4)).toFixed(2)) : 10;
          const impliedCagr = baseRev > 0 && revB > 0 ? Number(((Math.pow(revB / baseRev, 0.25) - 1) * 100).toFixed(1)) : 10;
          slotSelect.value = /bull/i.test(name) ? 'Bull' : /bear/i.test(name) ? 'Bear' : /base/i.test(name) ? 'Base' : 'Custom';
          customNameInput.value = `My ${name}`;
          fillInputs({
            baseRevenueB: baseRev,
            revenueCagrPct: impliedCagr,
            exitNetMarginPct: marginFrac > 0 ? Number((marginFrac * 100).toFixed(1)) : 18,
            dilutedSharesM: Number(impliedSharesM.toFixed(1)),
            exitPe: exitPe || 20
          });
        };
        tdAct.append(bClone);
      });
      const tblWrap = el('div', 'vc-table-scroll');
      tblWrap.append(tbl);
      container.append(sub, tblWrap, pwOut);
      recomputeImportedPw();
    }

    // Editable Scenario Form
    const defaultSharesM = r.dilutedShares > 0 ? Number((r.dilutedShares / 1e6).toFixed(1)) : 250;
    const defaultRevB = r.sec?.ttm?.revenue > 0 ? Number((r.sec.ttm.revenue / 1e9).toFixed(2)) : 10;
    const defaultFcfM = r.sec?.ttm?.fcf > 0 ? Number((r.sec.ttm.fcf / 1e6).toFixed(0)) : r.fcfDollar > 0 ? Number((r.fcfDollar / 1e6).toFixed(0)) : 800;
    const fxDefault = (state.settings.fxRates && state.settings.fxRates[r.currency]) || 1;

    // Save Personal Scenario Bar (Bear / Base / Bull / Custom)
    const saveBar = el('div', 'vc-row');
    saveBar.style.marginTop = '12px';
    const slotSelect = el('select', 'vc-select');
    slotSelect.style.minHeight = '32px';
    slotSelect.style.fontSize = '12.5px';
    for (const slot of ['Bear', 'Base', 'Bull', 'Custom']) {
      slotSelect.append(new Option(slot, slot));
    }
    slotSelect.value = 'Base';
    const customNameInput = el('input', 'vc-input');
    customNameInput.placeholder = 'Scenario label (optional)';
    customNameInput.style.minHeight = '32px';
    customNameInput.style.width = '180px';
    const probInput = el('input', 'vc-input vc-weight-input');
    probInput.type = 'number';
    probInput.min = '0';
    probInput.max = '100';
    probInput.value = '50';
    probInput.title = 'Probability weight (%)';
    const bSaveScen = el('button', 'vc-btn vc-btn-sm vc-btn-primary', 'Save Personal Scenario');
    bSaveScen.type = 'button';
    saveBar.append(
      el('span', 'vc-eyebrow', 'Save as:'),
      slotSelect,
      customNameInput,
      el('span', 'vc-muted', 'Prob %'),
      probInput,
      bSaveScen
    );
    container.append(saveBar);

    const formGrid = el('div', 'vc-form-grid');
    formGrid.style.marginTop = '10px';

    const fields = {
      baseRevenueB: ['Base Revenue ($B)', defaultRevB],
      revenueCagrPct: ['Rev CAGR %', r.growth != null ? Number(r.growth.toFixed(1)) : 12],
      exitNetMarginPct: ['Exit Net Margin %', r.margin != null && r.margin > 0 ? Number((r.margin * 0.78).toFixed(1)) : 18],
      dilutedSharesM: ['Diluted Shares (M)', defaultSharesM],
      annualBuybackPct: ['Annual Buyback %', 1.0],
      exitPe: ['Exit P/E (x)', r.pe5 > 0 ? Number(r.pe5.toFixed(1)) : 20],
      horizonYears: ['Horizon (Yrs)', 4],
      investment: ['Investment ($)', 10000],
      annualDividendYieldPct: ['Div Yield %', r.dividendYield || 0],
      fxToUsd: [`FX (${r.currency}->USD)`, fxDefault],
      baseFcfM: ['Base FCF (M)', defaultFcfM],
      discountRatePct: ['DCF Discount %', 10],
      terminalGrowthPct: ['Terminal Growth %', 3],
      cashM: ['Cash (M)', r.sec?.balanceSheet?.cashAndEquivalents > 0 ? Math.round(r.sec.balanceSheet.cashAndEquivalents / 1e6) : 500],
      debtM: ['Total Debt (M)', r.sec?.balanceSheet?.totalDebt > 0 ? Math.round(r.sec.balanceSheet.totalDebt / 1e6) : 1000]
    };

    const inputs = {};
    for (const [k, [label, initVal]] of Object.entries(fields)) {
      const wrap = el('label', 'vc-field', label);
      const inp = el('input', 'vc-input');
      inp.type = 'number';
      inp.step = 'any';
      inp.value = String(initVal);
      inp.style.minHeight = '32px';
      inp.style.padding = '5px 8px';
      inp.oninput = recomputeLab;
      wrap.append(inp);
      formGrid.append(wrap);
      inputs[k] = inp;
    }

    const savedScenBox = el('div');
    const outBox = el('div');

    function currentParams() {
      return {
        currentPrice: r.price,
        currency: r.currency,
        baseRevenueB: Number(inputs.baseRevenueB.value),
        revenueCagrPct: Number(inputs.revenueCagrPct.value),
        exitNetMarginPct: Number(inputs.exitNetMarginPct.value),
        dilutedSharesM: Number(inputs.dilutedSharesM.value),
        annualBuybackPct: Number(inputs.annualBuybackPct.value),
        exitPe: Number(inputs.exitPe.value),
        horizonYears: Number(inputs.horizonYears.value),
        investment: Number(inputs.investment.value),
        annualDividendYieldPct: Number(inputs.annualDividendYieldPct.value),
        fxToUsd: Number(inputs.fxToUsd.value)
      };
    }

    bSaveScen.onclick = () => {
      const params = currentParams();
      const proj = M.runScenarioProjection(params);
      if (!proj.valid) return setStatus(proj.error);
      const label = customNameInput.value.trim() || slotSelect.value;
      const weightPct = Math.max(0, Math.min(100, Number(probInput.value) || 0));
      const cur = state.data[r.symbol] || { symbol: r.symbol };
      const existing = Array.isArray(cur.userEdits?.customScenarios) ? cur.userEdits.customScenarios.slice() : [];
      const entry = {
        id: 'sc-' + Date.now(),
        slot: slotSelect.value,
        name: label,
        weightPct,
        savedAt: new Date().toISOString().slice(0, 10),
        ...params,
        targetPrice: proj.targetPrice,
        cagrPct: proj.cagrPct,
        totalReturnPct: proj.totalReturnPct
      };
      const sameIdx = existing.findIndex((x) => x.name.toLowerCase() === label.toLowerCase());
      if (sameIdx >= 0) existing[sameIdx] = entry;
      else existing.push(entry);

      cur.userEdits = { ...(cur.userEdits || {}), customScenarios: existing };
      cur.customScenarios = existing;
      state.data[r.symbol] = cur;
      S.saveState(state);
      r.customScenarios = existing;
      setStatus(`Saved personal scenario "${label}" for ${r.symbol}.`);
      renderSavedScenarios();
    };

    function renderSavedScenarios() {
      savedScenBox.replaceChildren();
      const list = Array.isArray(r.customScenarios) ? r.customScenarios : [];
      if (!list.length) return;
      savedScenBox.style.marginTop = '10px';
      savedScenBox.append(el('div', 'vc-eyebrow', `Saved Personal Scenarios (${list.length} · Stored Locally Separate from Imports)`));
      const tbl = el('table', 'vc-mini-table');
      tbl.innerHTML = '<thead><tr><th>Scenario</th><th>Slot</th><th>Rev CAGR</th><th>Margin</th><th>Exit P/E</th><th>Target</th><th>CAGR</th><th>Prob %</th><th>Action</th></tr></thead>';
      const tb = tbl.createTBody();
      list.forEach((sc, idx) => {
        const tr = tb.insertRow();
        tr.append(
          el('td', '', sc.name),
          el('td', '', sc.slot || 'Custom'),
          el('td', '', `${sc.revenueCagrPct}%`),
          el('td', '', `${sc.exitNetMarginPct}%`),
          el('td', '', `${sc.exitPe}x`),
          el('td', '', sc.targetPrice != null ? `${r.currency} ${Number(sc.targetPrice).toFixed(2)}` : '—'),
          el('td', '', sc.cagrPct != null ? `${Number(sc.cagrPct).toFixed(1)}%` : '—'),
          el('td', '', `${sc.weightPct ?? 0}%`)
        );
        const tdAct = tr.insertCell();
        const bLoad = el('button', 'vc-btn vc-btn-sm', 'Load');
        bLoad.type = 'button';
        bLoad.onclick = () => {
          slotSelect.value = sc.slot || 'Custom';
          customNameInput.value = sc.name;
          probInput.value = String(sc.weightPct ?? 25);
          fillInputs(sc);
        };
        const bDel = el('button', 'vc-btn vc-btn-sm vc-btn-danger', '×');
        bDel.type = 'button';
        bDel.style.marginLeft = '4px';
        bDel.onclick = () => {
          const cur = state.data[r.symbol] || { symbol: r.symbol };
          const next = list.filter((_, i) => i !== idx);
          cur.userEdits = { ...(cur.userEdits || {}), customScenarios: next };
          cur.customScenarios = next;
          state.data[r.symbol] = cur;
          r.customScenarios = next;
          S.saveState(state);
          renderSavedScenarios();
        };
        tdAct.append(bLoad, bDel);
      });
      const savedWrap = el('div', 'vc-table-scroll');
      savedWrap.append(tbl);
      savedScenBox.append(savedWrap);

      const pw = M.computeProbabilityWeighted(
        list.map((sc) => ({
          name: sc.name,
          targetPrice: sc.targetPrice,
          currentPrice: r.price,
          horizonYears: sc.horizonYears || 4,
          weightPct: sc.weightPct || 0
        }))
      );
      if (pw.valid) {
        savedScenBox.append(
          el(
            'p',
            'vc-chart-legend',
            `Personal Probability-Weighted (${list.length} saved cases): Expected Target ${r.currency} ${pw.expectedTargetPrice.toFixed(2)}` +
              (pw.expectedReturnPct != null ? ` (${pw.expectedReturnPct > 0 ? '+' : ''}${pw.expectedReturnPct}% · ${pw.expectedCagrPct}% CAGR)` : '') +
              (pw.normalizedWarning ? ` · ${pw.normalizedWarning}` : '')
          )
        );
      }
    }

    function fillInputs(vals) {
      for (const [k, v] of Object.entries(vals)) {
        if (inputs[k] && v !== undefined && v !== null) inputs[k].value = String(v);
      }
      recomputeLab();
    }

    function recomputeLab() {
      outBox.replaceChildren();
      const params = currentParams();
      const proj = M.runScenarioProjection(params);
      const dcf = M.runDcf({
        currentPrice: r.price,
        baseFcfM: Number(inputs.baseFcfM.value),
        fcfGrowthPct: Number(inputs.revenueCagrPct.value),
        discountRatePct: Number(inputs.discountRatePct.value),
        terminalGrowthPct: Number(inputs.terminalGrowthPct.value),
        years: Number(inputs.horizonYears.value),
        cashM: Number(inputs.cashM.value),
        debtM: Number(inputs.debtM.value),
        dilutedSharesM: Number(inputs.dilutedSharesM.value)
      });
      const revDcf = M.runReverseDcf({
        currentPrice: r.price,
        dilutedSharesM: Number(inputs.dilutedSharesM.value),
        baseFcfM: Number(inputs.baseFcfM.value),
        discountRatePct: Number(inputs.discountRatePct.value),
        terminalGrowthPct: Number(inputs.terminalGrowthPct.value),
        years: Number(inputs.horizonYears.value),
        cashM: Number(inputs.cashM.value),
        debtM: Number(inputs.debtM.value)
      });

      const resGrid = el('div', 'vc-morning-highlights');

      // Card A: Exit P/E Scenario Output
      const cA = el('div', 'vc-brief-box');
      cA.append(el('h3', '', 'Editable Exit-Multiple Scenario'));
      if (proj.valid) {
        cA.append(
          el('div', '', `Target: ${proj.currency} ${proj.targetPrice.toFixed(2)}` + (proj.currency !== 'USD' && proj.usdTargetPrice ? ` (USD ${proj.usdTargetPrice.toFixed(2)})` : '')),
          el('div', '', `Total Return: ${proj.totalReturnPct > 0 ? '+' : ''}${proj.totalReturnPct}% · ${proj.horizonYears}Y CAGR: ${proj.cagrPct}%`),
          el('div', 'vc-muted', `Exit Rev ${proj.exitRevenueB}B · Exit EPS ${proj.exitEps} · $${Number(inputs.investment.value).toLocaleString()} -> $${proj.endingInvestmentValue.toLocaleString()}`)
        );
      } else {
        cA.append(el('div', 'vc-num-warn', proj.error));
      }

      // Card B: DCF (Explicit EV vs Equity Value!)
      const cB = el('div', 'vc-brief-box');
      cB.append(el('h3', '', 'DCF Valuation (EV vs Equity Value)'));
      if (dcf.valid) {
        cB.append(
          el('div', '', `Intrinsic / Share: ${r.currency} ${dcf.intrinsicPerShare.toFixed(2)}` + (dcf.marginOfSafetyPct != null ? ` (${dcf.marginOfSafetyPct > 0 ? '+' : ''}${dcf.marginOfSafetyPct}% MoS)` : '')),
          el('div', '', `Enterprise Value: ${dcf.enterpriseValueM.toLocaleString()}M · Net Debt: ${dcf.netDebtM.toLocaleString()}M`),
          el('div', 'vc-muted', `Equity Value: ${dcf.equityValueM.toLocaleString()}M · Terminal Value share of EV: ${dcf.terminalShareOfEvPct}%`)
        );
      } else {
        cB.append(el('div', 'vc-num-warn', dcf.error));
      }

      // Card C: Reverse DCF (Implied Expectations)
      const cC = el('div', 'vc-brief-box');
      cC.append(el('h3', '', 'Reverse DCF (Market-Implied Growth)'));
      if (revDcf.valid) {
        cC.append(
          el('div', 'vc-num-good', `Implied FCF CAGR: ${revDcf.impliedFcfCagrPct}% / yr`),
          el('div', 'vc-muted', revDcf.summary)
        );
      } else {
        cC.append(el('div', 'vc-num-warn', revDcf.error));
      }

      resGrid.append(cA, cB, cC);
      outBox.append(resGrid);

      // 2D Sensitivity Matrix (Revenue CAGR x Exit P/E)
      if (proj.valid) {
        const mat = M.buildSensitivityMatrix(params);
        const det = el('details');
        det.style.marginTop = '10px';
        det.append(el('summary', '', '2D Sensitivity Table (Revenue CAGR % vs Exit P/E -> Target Price / CAGR)'));
        const sTbl = el('table', 'vc-mini-table');
        const sh = sTbl.createTHead().insertRow();
        sh.append(el('th', '', 'Rev CAGR \\ Exit P/E'));
        for (const pe of mat.exitPes) sh.append(el('th', '', `${pe}x`));
        const stb = sTbl.createTBody();
        for (const rowObj of mat.rows) {
          const tr = stb.insertRow();
          tr.append(el('td', '', `${rowObj.revenueCagrPct}%`));
          for (const cell of rowObj.cells) {
            const td = tr.insertCell();
            td.textContent = cell.targetPrice != null ? `${cell.targetPrice.toFixed(0)} (${cell.cagrPct}%)` : '—';
            if (cell.cagrPct >= 15) td.className = 'vc-num-good';
            else if (cell.cagrPct < 0) td.className = 'vc-num-bad';
          }
        }
        const sensWrap = el('div', 'vc-table-scroll');
        sensWrap.append(sTbl);
        det.append(sensWrap);
        outBox.append(det);
      }
    }

    container.append(formGrid, savedScenBox, outBox);
    renderSavedScenarios();
    recomputeLab();
  }

  // -------------------------------------------------------------------------
  // Live Price Refresh & SEC EDGAR Fetch (Bounded Concurrency + Offline Guard)
  // -------------------------------------------------------------------------
  async function refreshSingleSymbol(sym, range = '2y') {
    const res = await fetch(`/api/capital?symbol=${encodeURIComponent(sym)}&range=${range}`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `HTTP ${res.status}`);
    }
    const payload = await res.json();
    const prev = state.data[sym] || { symbol: sym };

    if (prev.currency && payload.currency && prev.currency !== payload.currency) {
      throw new Error(`Currency mismatch (${prev.currency} vs ${payload.currency}); preserved existing snapshot.`);
    }
    const prevDate = prev.date || '';
    const newSplits = (payload.splits || []).filter((sd) => prevDate && sd > prevDate);
    if (newSplits.length) {
      prev.splitWarning = `Split on ${newSplits.join(', ')} detected; review ATH & EPS before trusting old snapshot ratios.`;
      state.data[sym] = prev;
      persist();
      throw new Error(`New split detected (${newSplits.join(', ')}); preserved previous snapshot for review.`);
    }

    const tech = M.computeTechnicalSnapshot(payload.ohlcv || payload.bars.map((b) => [b[0], b[1], b[3], b[2], b[1], null]));
    if (!tech) throw new Error('No completed closes returned.');

    const updated = {
      ...prev,
      symbol: sym,
      currency: payload.currency,
      price: tech.close,
      previousClose: tech.previousClose ?? prev.price ?? null,
      previousDate: tech.previousDate ?? prev.date ?? null,
      date: tech.date,
      priceSource: payload.provider || 'Public Chart API',
      retrievedAt: payload.retrievedAt,
      low52: tech.low52,
      high52: tech.high52,
      ma20: tech.ma20,
      ma50: tech.ma50,
      ma100: tech.ma100,
      ma200: tech.ma200,
      rsi: tech.rsi14,
      macd: tech.macd,
      bollinger: tech.bollinger,
      relativeVolume: tech.relativeVolume,
      returns: tech.returns,
      windowMaxDrawdownPct: tech.windowMaxDrawdownPct,
      priceBasis: payload.priceBasis || 'split-adjusted-close',
      adjustedBasis: payload.adjustedBasis || null,
      series: (payload.ohlcv || []).map((b) => b[4]).slice(-90),
      ohlcv: (payload.ohlcv || []).slice(-260),
      adjSeries: Array.isArray(payload.adjSeries) ? payload.adjSeries.slice(-260) : [],
      provenance: { ...(prev.provenance || {}), ...(payload.provenance || {}) }
    };
    if (updated.ath && (updated.price > updated.ath * 1.0001 || updated.high52 > updated.ath * 1.0001)) {
      updated.athInvalidatedReason = 'Observed price exceeded imported ATH.';
      delete updated.ath;
    }

    state.data[sym] = updated;
    await S.saveHistoryEntry(sym, {
      ohlcv: payload.ohlcv,
      adjSeries: Array.isArray(payload.adjSeries) ? payload.adjSeries : [],
      priceBasis: payload.priceBasis || 'split-adjusted-close',
      adjustedBasis: payload.adjustedBasis || null
    });
    persist();
    return payload;
  }

  async function fetchSecForSymbol(sym, quiet) {
    const res = await fetch(`/api/capital/fundamentals?symbol=${encodeURIComponent(sym)}`);
    if (!res.ok) {
      if (!quiet) setStatus(`SEC EDGAR lookup for ${sym} returned HTTP ${res.status}; local fundamentals preserved.`);
      return { ok: false, available: false };
    }
    const sec = await res.json();
    const cur = state.data[sym] || { symbol: sym };
    cur.sec = sec;
    if (sec.available) {
      cur.entityName = sec.entityName;
      if (sec.ttm) {
        if (sec.ttm.epsDiluted != null) cur.ttmEps = sec.ttm.epsDiluted;
        if (sec.ttm.fcf != null) cur.fcfDollar = sec.ttm.fcf;
        if (sec.ttm.revenueYoYPct != null && cur.growth == null) cur.growth = sec.ttm.revenueYoYPct;
        if (sec.ttm.epsYoYPct != null && cur.epsGrowth == null) cur.epsGrowth = sec.ttm.epsYoYPct;
        if (sec.ttm.operatingMarginPct != null && cur.margin == null) cur.margin = sec.ttm.operatingMarginPct;
        if (sec.ttm.grossMarginPct != null) cur.grossMargin = sec.ttm.grossMarginPct;
        if (sec.ttm.netMarginPct != null) cur.netMargin = sec.ttm.netMarginPct;
      }
      if (sec.forensics) {
        if (sec.forensics.shareCountCagrPct != null) cur.dilutionPct = sec.forensics.shareCountCagrPct;
      }
      if (sec.balanceSheet) {
        if (sec.balanceSheet.dilutedShares > 0) {
          cur.dilutedShares = sec.balanceSheet.dilutedShares;
          if (cur.price > 0) {
            cur.marketCap = M.computeMarketCap(cur.price, cur.dilutedShares);
            const fx = (state.settings.fxRates && state.settings.fxRates[cur.currency || 'USD']) || 1;
            cur.marketCapUsd = cur.marketCap ? Math.round(cur.marketCap * fx) : null;
          }
        }
        if (sec.balanceSheet.roicPct != null && cur.roic == null) cur.roic = sec.balanceSheet.roicPct;
        if (sec.balanceSheet.interestCoverage != null) cur.interestCoverage = sec.balanceSheet.interestCoverage;
      }
      cur.provenance = { ...(cur.provenance || {}), sec: sec.provenance };
      if (!quiet) setStatus(`Loaded SEC EDGAR facts for ${sym} (as of ${sec.asOfPeriod}).`);
    } else if (!quiet) {
      setStatus(`${sym}: ${sec.reason || 'Not covered by SEC EDGAR.'}`);
    }
    state.data[sym] = cur;
    await S.saveHistoryEntry(sym, { sec });
    if (!quiet) persist();
    return { ok: true, available: Boolean(sec.available) };
  }

  function isLikelyForeignListing(sym) {
    // Allow U.S. share-class suffixes like BRK.B / BF.A; skip non-US exchange suffixes (.DE, .PA, .L, .TO, .T, .HK, etc.)
    const m = String(sym || '').toUpperCase().match(/\.([A-Z]{1,4})$/);
    if (!m) return false;
    return !['A', 'B'].includes(m[1]);
  }

  async function refreshSecActiveList() {
    if (isRefreshing) return;
    if (state.settings.offlineMode) {
      setStatus('Offline Mode is enabled. Switch to Online Mode to fetch official SEC EDGAR filings.');
      return;
    }
    const syms = currentList().symbols || [];
    if (!syms.length) {
      setStatus('Add U.S. ticker symbols or import a watchlist before fetching SEC EDGAR facts.');
      return;
    }
    const usSyms = syms.filter((s) => !isLikelyForeignListing(s));
    const skippedForeign = syms.length - usSyms.length;
    if (!usSyms.length) {
      setStatus(`All ${skippedForeign} symbol(s) in this list are non-U.S. listings without SEC EDGAR XBRL coverage.`);
      return;
    }
    isRefreshing = true;
    const secBtn = $('refreshSecBtn');
    if (secBtn) secBtn.disabled = true;
    let ok = 0;
    let unavailable = 0;
    let fail = 0;

    for (let i = 0; i < usSyms.length; i += 1) {
      const s = usSyms[i];
      $('syncStatus').textContent = `SEC EDGAR ${i + 1}/${usSyms.length} (${s})...`;
      try {
        const res = await fetchSecForSymbol(s, true);
        if (res.ok && res.available) ok += 1;
        else if (res.ok) unavailable += 1;
        else fail += 1;
      } catch {
        fail += 1;
      }
      // Respect SEC EDGAR fair-access pacing (~3 req/s client-side, plus server pacer)
      if (i < usSyms.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 280));
      }
    }

    isRefreshing = false;
    if (secBtn) secBtn.disabled = false;
    S.saveState(state);
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('syncStatus').textContent = `SEC sync ${stamp} · ${ok} loaded, ${unavailable} non-filer, ${skippedForeign} foreign skipped.`;
    setStatus(
      `SEC EDGAR batch complete: ${ok} U.S. symbols updated` +
        (unavailable ? `, ${unavailable} unavailable` : '') +
        (fail ? `, ${fail} failed` : '') +
        (skippedForeign ? `, ${skippedForeign} non-U.S. skipped.` : '.')
    );
    renderAll();
  }

  async function hydrateBenchmarksFromIdb() {
    let loaded = 0;
    for (const b of BENCHMARK_SYMBOLS) {
      const entry = await S.getHistoryEntry(`__BENCH_${b}`);
      if (entry && Array.isArray(entry.ohlcv) && entry.ohlcv.length >= 22) {
        benchmarkCache[b] = entry.ohlcv;
        benchmarkMeta[b] = {
          symbol: b,
          currency: entry.currency || 'USD',
          priceBasis: entry.priceBasis || 'split-adjusted-close',
          adjustedBasis: entry.adjustedBasis || null,
          adjSeries: Array.isArray(entry.adjSeries) ? entry.adjSeries : []
        };
        loaded += 1;
      }
    }
    // Also hydrate full IndexedDB OHLCV/adjSeries/SEC for active list symbols (so Peer Lab & Quant Lab have >90 bars offline!)
    const syms = (currentList() && currentList().symbols) || [];
    let histLoaded = 0;
    for (const sym of syms) {
      const entry = await S.getHistoryEntry(sym);
      const rec = state.data[sym];
      if (!entry || !rec) continue;
      if (Array.isArray(entry.ohlcv) && entry.ohlcv.length > (Array.isArray(rec.ohlcv) ? rec.ohlcv.length : 0)) {
        rec.ohlcv = entry.ohlcv;
        histLoaded += 1;
      }
      if (Array.isArray(entry.adjSeries) && entry.adjSeries.length && (!Array.isArray(rec.adjSeries) || entry.adjSeries.length > rec.adjSeries.length)) {
        rec.adjSeries = entry.adjSeries;
      }
      if (entry.priceBasis && !rec.priceBasis) rec.priceBasis = entry.priceBasis;
      if (entry.adjustedBasis && !rec.adjustedBasis) rec.adjustedBasis = entry.adjustedBasis;
      if (entry.sec && !rec.sec) rec.sec = entry.sec;
    }
    if (loaded > 0 || histLoaded > 0) renderAll();
  }

  async function loadBenchmarks() {
    if (isRefreshing) return;
    if (state.settings.offlineMode) {
      setStatus('Offline Mode is enabled. Switch to Online Mode to fetch SPY/XLU/XLI/SMH benchmarks.');
      return;
    }
    isRefreshing = true;
    const btn = $('loadBenchBtn');
    if (btn) btn.disabled = true;
    let ok = 0;
    let fail = 0;

    for (let i = 0; i < BENCHMARK_SYMBOLS.length; i += 1) {
      const b = BENCHMARK_SYMBOLS[i];
      $('syncStatus').textContent = `Benchmarks ${i + 1}/${BENCHMARK_SYMBOLS.length} (${b})...`;
      try {
        const res = await fetch(`/api/capital?symbol=${encodeURIComponent(b)}&range=2y`);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const payload = await res.json();
        if (Array.isArray(payload.ohlcv) && payload.ohlcv.length >= 22) {
          benchmarkCache[b] = payload.ohlcv;
          benchmarkMeta[b] = {
            symbol: b,
            currency: payload.currency || 'USD',
            priceBasis: payload.priceBasis || 'split-adjusted-close',
            adjustedBasis: payload.adjustedBasis || null,
            adjSeries: Array.isArray(payload.adjSeries) ? payload.adjSeries : []
          };
          await S.saveHistoryEntry(`__BENCH_${b}`, {
            ohlcv: payload.ohlcv,
            currency: payload.currency || 'USD',
            priceBasis: payload.priceBasis || 'split-adjusted-close',
            adjustedBasis: payload.adjustedBasis || null,
            adjSeries: Array.isArray(payload.adjSeries) ? payload.adjSeries : []
          });
          ok += 1;
        } else {
          fail += 1;
        }
      } catch {
        fail += 1;
      }
    }

    isRefreshing = false;
    if (btn) btn.disabled = false;
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('syncStatus').textContent = `Benchmarks ${stamp} · ${ok}/${BENCHMARK_SYMBOLS.length} loaded (${BENCHMARK_SYMBOLS.join('/')}).`;
    setStatus(`Loaded ${ok}/${BENCHMARK_SYMBOLS.length} benchmark ETFs for alpha, beta, volatility, and correlation.` + (fail ? ` (${fail} failed)` : ''));
    renderAll();
  }

  function expectedLatestUsCloseDate(nowMs = Date.now()) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(new Date(nowMs));
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    const wd = get('weekday');
    const mins = (Number(get('hour')) % 24) * 60 + Number(get('minute'));
    const curIso = `${get('year')}-${get('month')}-${get('day')}`;
    const d = new Date(`${curIso}T12:00:00Z`);
    let stepBack = 0;
    if (wd === 'Sat') stepBack = 1;
    else if (wd === 'Sun') stepBack = 2;
    else if (mins < 16 * 60 + 20) stepBack = wd === 'Mon' ? 3 : 1;
    if (stepBack > 0) d.setUTCDate(d.getUTCDate() - stepBack);
    return d.toISOString().slice(0, 10);
  }

  function applySnapshotQuote(sym, q) {
    if (!q || typeof q.price !== 'number' || !q.date) return false;
    const prev = state.data[sym] || { symbol: sym };
    if (prev.currency && q.currency && prev.currency !== q.currency) return false;

    const next = { ...prev, symbol: sym };
    if (prev.price && prev.date && prev.date !== q.date) {
      next.previousSnapshot = {
        date: prev.date,
        price: prev.price,
        initial: prev.research?.initial || '',
        aggressive: prev.research?.aggressive || '',
        liveZones: M.computeReferenceZones(prev).zones
      };
    }

    next.price = q.price;
    next.prevClose = q.prevClose ?? next.prevClose;
    next.date = q.date;
    next.currency = q.currency || next.currency || 'USD';
    next.priceSource = q.provider || 'Post-Close Snapshot';
    next.priceBasis = q.priceBasis || next.priceBasis || 'split-adjusted-close';
    next.retrievedAt = new Date().toISOString();
    next.isPartialSession = Boolean(q.isPartialSession);
    if (q.low52 != null) next.low52 = q.low52;
    if (q.high52 != null) next.high52 = q.high52;
    if (q.ma20 != null) next.ma20 = q.ma20;
    if (q.ma50 != null) next.ma50 = q.ma50;
    if (q.ma100 != null) next.ma100 = q.ma100;
    if (q.ma200 != null) next.ma200 = q.ma200;
    if (q.rsi != null) next.rsi = q.rsi;
    if (q.gap != null) next.gap = q.gap;
    if (q.relVol != null) next.relVol = q.relVol;
    if (Array.isArray(q.splits) && q.splits.length) {
      const prevSplits = Array.isArray(prev.splits) ? prev.splits : [];
      if (prevSplits.length && q.splits[q.splits.length - 1] !== prevSplits[prevSplits.length - 1]) {
        next.splitWarning = `Split on ${q.splits[q.splits.length - 1]} — verify historical ATH & zones`;
      }
      next.splits = q.splits;
    }
    if (Array.isArray(q.ohlcv) && q.ohlcv.length) {
      if (q.ohlcv.length >= 2) {
        const prevBar = q.ohlcv[q.ohlcv.length - 2];
        if (prevBar && prevBar[0] && prevBar[0] < q.date && typeof prevBar[4] === 'number' && prevBar[4] > 0) {
          next.previousDate = prevBar[0];
          next.previousClose = prevBar[4];
        }
      }
      next.ohlcv = q.ohlcv.slice(-260);
      S.saveHistoryEntry(sym, { ohlcv: q.ohlcv, priceBasis: next.priceBasis });
    }
    state.data[sym] = next;
    return true;
  }

  async function syncPostCloseSnapshot(options) {
    const opts = options || {};
    if (state.settings.offlineMode || isRefreshing) return { ok: 0, skipped: true };

    const syms = currentList().symbols || [];
    if (!syms.length) return { ok: 0, skipped: true };

    const expectedClose = expectedLatestUsCloseDate();
    if (opts.autoOnBoot) {
      const dates = syms
        .map((s) => state.data[s] && state.data[s].date)
        .filter((d) => typeof d === 'string' && S.isIsoDate(d))
        .sort();
      const newestLocal = dates.length ? dates[dates.length - 1] : null;
      if (newestLocal && newestLocal >= expectedClose) {
        return { ok: 0, skipped: true, reason: 'up-to-date' };
      }
    }

    try {
      const isDefaultList = syms.every((s) => Boolean(getBusinessProfile(s)) || s === 'SPCX' || s === 'ANT');
      const url = isDefaultList
        ? `/api/capital/snapshot${opts.force ? '?force=1' : ''}`
        : `/api/capital/snapshot?symbols=${encodeURIComponent(syms.join(','))}${opts.force ? '&force=1' : ''}`;
      if (!opts.silent) {
        $('syncStatus').textContent = 'Syncing latest post-close snapshot...';
      }
      const res = await fetch(url, { cache: opts.force ? 'no-store' : 'default' });
      if (!res.ok) return { ok: 0, failed: true };
      const payload = await res.json();
      const quotes = payload && payload.quotes ? payload.quotes : {};
      let updated = 0;
      const missing = [];
      for (const s of syms) {
        if (quotes[s]) {
          if (applySnapshotQuote(s, quotes[s])) updated += 1;
        } else if (s !== 'SPCX' && s !== 'ANT') {
          missing.push(s);
        }
      }
      if (updated > 0) {
        S.saveState(state);
        const dtLabel = payload.latestMarketDate || expectedClose;
        $('syncStatus').textContent = `Post-close synced (${dtLabel}) · ${updated}/${syms.length} updated.`;
        if (!opts.silent) {
          setStatus(`Synced latest completed close (${dtLabel}) for ${updated} symbols.`);
        }
        renderAll();
      }
      return { ok: updated, missing, latestMarketDate: payload.latestMarketDate || null };
    } catch {
      return { ok: 0, failed: true };
    }
  }

  async function refreshActiveList() {
    if (isRefreshing) return;
    if (state.settings.offlineMode) {
      setStatus('Offline Mode is enabled. Switch to Online Mode to refresh public daily prices.');
      return;
    }
    const syms = currentList().symbols || [];
    if (!syms.length) {
      setStatus('Add ticker symbols or import data before refreshing.');
      return;
    }
    isRefreshing = true;
    $('refreshBtn').disabled = true;

    // Fast path: edge-cached batch post-close snapshot endpoint
    $('syncStatus').textContent = `Fetching batch daily close snapshot (${syms.length} symbols)...`;
    const batch = await syncPostCloseSnapshot({ force: false, silent: true });
    let ok = batch.ok || 0;
    let fail = 0;
    const remaining = Array.isArray(batch.missing) && batch.ok > 0 ? batch.missing : batch.ok > 0 ? [] : syms;

    if (remaining.length) {
      let idx = 0;
      const concurrency = 3;
      async function worker() {
        while (idx < remaining.length) {
          const s = remaining[idx++];
          $('syncStatus').textContent = `Refreshing ${ok + fail + 1}/${syms.length}...`;
          try {
            await refreshSingleSymbol(s, '2y');
            ok += 1;
          } catch {
            fail += 1;
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, remaining.length) }, worker));
    }

    isRefreshing = false;
    $('refreshBtn').disabled = false;
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('syncStatus').textContent =
      `Last refresh ${stamp}${batch.latestMarketDate ? ` (close ${batch.latestMarketDate})` : ''} · ${ok} updated` +
      (fail ? `, ${fail} preserved on error.` : '.');
    setStatus(`Price refresh complete: ${ok} updated, ${fail} failed (previous snapshots preserved).`);
    renderAll();
  }

  // -------------------------------------------------------------------------
  // Modals: Merge Preview, Add Tickers, Edit Record, Scorecard Builder, Alerts
  // -------------------------------------------------------------------------
  function openModal(title, builderFn) {
    $('modalTitle').textContent = title;
    const body = $('modalBody');
    body.replaceChildren();
    builderFn(body, () => $('modalDialog').close());
    $('modalDialog').showModal();
  }

  function openScorecardThesisModal(sym) {
    const rec = state.data[sym] || { symbol: sym };
    const r = buildRow(sym);
    const q = r.research || {};
    const existingScores = Array.isArray(rec.userEdits?.personalScorecard)
      ? Object.fromEntries(rec.userEdits.personalScorecard)
      : {};
    const importedScores = Array.isArray(q.scores) ? Object.fromEntries(q.scores) : {};
    const existingDive = Array.isArray(rec.userEdits?.personalDive)
      ? Object.fromEntries(rec.userEdits.personalDive)
      : {};

    openModal(`10-Criterion Scorecard & Thesis · ${sym}`, (body, close) => {
      body.append(
        el(
          'p',
          'vc-muted',
          'Stored locally under your personal edits (separate from imported research, preserved across price refreshes and JSON backups).'
        )
      );

      const avgBadge = el('span', 'vc-badge vc-badge-good', 'Personal Avg: — / 10');
      const topRow = el('div', 'vc-between');
      topRow.style.marginBottom = '10px';
      topRow.append(el('strong', '', '10-Criterion Conviction Scorecard (0–10)'), avgBadge);

      const scoreInputs = {};
      const recomputeAvg = () => {
        const vals = Object.values(scoreInputs)
          .map((inp) => Number(inp.value))
          .filter((v) => Number.isFinite(v) && v >= 0 && v <= 10);
        avgBadge.textContent = vals.length
          ? `Personal Avg: ${(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)} / 10`
          : 'Personal Avg: — / 10';
      };

      if (Object.keys(importedScores).length) {
        const bClone = el('button', 'vc-btn vc-btn-sm', 'Pre-fill from Imported Scorecard');
        bClone.type = 'button';
        bClone.style.marginBottom = '10px';
        bClone.onclick = () => {
          for (const crit of STANDARD_SCORECARD_CRITERIA) {
            if (importedScores[crit] != null && scoreInputs[crit]) {
              scoreInputs[crit].value = String(importedScores[crit]);
            }
          }
          recomputeAvg();
        };
        body.append(bClone);
      }

      body.append(topRow);
      const grid = el('div', 'vc-form-grid');
      for (const crit of STANDARD_SCORECARD_CRITERIA) {
        const f = el('label', 'vc-field', crit);
        const inp = el('input', 'vc-input');
        inp.type = 'number';
        inp.min = '0';
        inp.max = '10';
        inp.step = '0.5';
        const initVal = existingScores[crit] != null ? existingScores[crit] : importedScores[crit] != null ? importedScores[crit] : '';
        inp.value = initVal !== '' ? String(initVal) : '';
        inp.placeholder = '0–10';
        inp.oninput = recomputeAvg;
        f.append(inp);
        grid.append(f);
        scoreInputs[crit] = inp;
      }
      recomputeAvg();
      body.append(grid);

      body.append(el('h3', '', 'Structured Personal Thesis & Deep Dive Notes'));
      const diveInputs = {};
      for (const [secTitle, placeholder] of PERSONAL_THESIS_SECTIONS) {
        const f = el('label', 'vc-field', secTitle);
        f.style.marginBottom = '8px';
        const ta = el('textarea', 'vc-input');
        ta.rows = 2;
        ta.placeholder = placeholder;
        ta.value = existingDive[secTitle] || '';
        f.append(ta);
        body.append(f);
        diveInputs[secTitle] = ta;
      }

      const acts = el('div', 'vc-row');
      acts.style.marginTop = '12px';
      const bSave = el('button', 'vc-btn vc-btn-primary', 'Save Scorecard & Thesis');
      bSave.type = 'button';
      bSave.onclick = () => {
        pushUndo(`Update scorecard & thesis for ${sym}`);
        const cur = state.data[sym] || { symbol: sym };
        const scoredPairs = [];
        for (const crit of STANDARD_SCORECARD_CRITERIA) {
          const raw = scoreInputs[crit].value.trim();
          if (raw === '') continue;
          const n = Math.max(0, Math.min(10, Number(raw)));
          if (Number.isFinite(n)) scoredPairs.push([crit, Number(n.toFixed(1))]);
        }
        const divePairs = [];
        for (const [secTitle] of PERSONAL_THESIS_SECTIONS) {
          const txt = diveInputs[secTitle].value.trim();
          if (txt) divePairs.push([secTitle, txt]);
        }
        const todayIso = new Date().toISOString().slice(0, 10);
        cur.userEdits = {
          ...(cur.userEdits || {}),
          personalScorecard: scoredPairs.length ? scoredPairs : undefined,
          personalDive: divePairs.length ? divePairs : undefined,
          personalThesisUpdatedAt: todayIso
        };
        if (scoredPairs.length) {
          const avg = Number((scoredPairs.reduce((a, [, v]) => a + v, 0) / scoredPairs.length).toFixed(1));
          cur.conviction = avg;
          cur.userEdits.conviction = avg;
        }
        state.data[sym] = cur;
        close();
        persist(`Saved personal scorecard & thesis for ${sym}.`);
        if (activeDetailSymbol === sym) openCompanyDetail(sym, activeDetailTab);
      };

      const bClear = el('button', 'vc-btn vc-btn-danger', 'Clear Personal Overrides');
      bClear.type = 'button';
      bClear.onclick = () => {
        pushUndo(`Clear personal scorecard for ${sym}`);
        const cur = state.data[sym] || { symbol: sym };
        if (cur.userEdits) {
          delete cur.userEdits.personalScorecard;
          delete cur.userEdits.personalDive;
          delete cur.userEdits.personalThesisUpdatedAt;
        }
        state.data[sym] = cur;
        close();
        persist(`Cleared personal scorecard & thesis overrides for ${sym}.`);
        if (activeDetailSymbol === sym) openCompanyDetail(sym, activeDetailTab);
      };

      acts.append(bSave, bClear);
      body.append(acts);
    });
  }

  function openMergePreviewModal(incomingObj, filename) {
    let overwriteEdits = false;
    openModal(`Import Merge Preview · ${filename}`, (body, close) => {
      const renderPreview = () => {
        body.replaceChildren();
        let preview;
        try {
          preview = S.previewImportMerge(state, incomingObj, { overwriteUserEdits: overwriteEdits });
        } catch (err) {
          body.append(el('p', 'vc-num-bad', err.message));
          return;
        }

        const ul = el('ul');
        ul.style.paddingLeft = '18px';
        const items = [
          `Incoming records: ${preview.totalIncoming}`,
          `New symbols to add: ${preview.added}`,
          `Existing symbols to update (newer or matching dates): ${preview.updated}`,
          `Newer local records preserved untouched: ${preview.preservedOlder}`,
          `Deep dives included: ${preview.deepDivesIncluded} · Scenario cases: ${preview.scenariosIncluded}`,
          `Currency mismatches skipped: ${preview.currencyMismatches}`
        ];
        for (const t of items) ul.append(el('li', '', t));
        body.append(ul);

        if (preview.warnings.length) {
          const wBox = el('div', 'vc-detail-card');
          wBox.style.marginBottom = '10px';
          wBox.append(el('strong', 'vc-num-warn', `Validation notices (${preview.warnings.length}):`));
          for (const w of preview.warnings.slice(0, 6)) wBox.append(el('div', 'vc-muted', '• ' + w));
          body.append(wBox);
        }

        const chkLbl = el('label', 'vc-row');
        chkLbl.style.margin = '10px 0';
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = overwriteEdits;
        chk.onchange = () => {
          overwriteEdits = chk.checked;
          renderPreview();
        };
        chkLbl.append(chk, document.createTextNode('Overwrite existing personal notes & manual targets if present in import'));
        body.append(chkLbl);

        const acts = el('div', 'vc-row');
        const bApply = el('button', 'vc-btn vc-btn-primary', 'Confirm & Merge Locally');
        bApply.type = 'button';
        bApply.onclick = () => {
          pushUndo('Import ' + filename);
          const applied = S.applyImportMerge(state, incomingObj, { overwriteUserEdits: overwriteEdits });
          state = applied.state;
          close();
          persist(`Merged ${applied.preview.totalIncoming} records (${applied.preview.added} new, ${applied.preview.updated} updated).`);
        };
        const bCancel = el('button', 'vc-btn', 'Cancel');
        bCancel.type = 'button';
        bCancel.onclick = close;
        acts.append(bApply, bCancel);
        body.append(acts);
      };
      renderPreview();
    });
  }

  function openAddSymbolsModal() {
    openModal('Add Ticker Symbols', (body, close) => {
      const p = el('p', 'vc-muted', 'Paste one or more ticker symbols separated by commas, spaces, or newlines (e.g. MSFT, NVDA, ENR.DE).');
      const ta = el('textarea', 'vc-textarea');
      ta.rows = 4;
      ta.placeholder = 'MSFT, AAPL, ENR.DE';
      const acts = el('div', 'vc-row');
      acts.style.marginTop = '12px';
      const bSave = el('button', 'vc-btn vc-btn-primary', 'Add to ' + currentList().name);
      bSave.type = 'button';
      bSave.onclick = () => {
        const parts = ta.value.split(/[\s,;]+/).filter(Boolean);
        if (!parts.length) return;
        const parsed = [];
        for (const raw of parts) {
          try {
            parsed.push(S.normalizeSymbol(raw).symbol);
          } catch (err) {
            setStatus(err.message);
            return;
          }
        }
        pushUndo('Add symbols');
        const cur = currentList();
        cur.symbols = Array.from(new Set([...cur.symbols, ...parsed]));
        for (const s of parsed) {
          if (!state.data[s]) state.data[s] = { symbol: s };
        }
        close();
        persist(`Added ${parsed.length} symbol(s) to ${cur.name}.`);
      };
      acts.append(bSave);
      body.append(p, ta, acts);
    });
  }

  function openEditRecordModal(sym) {
    const r = state.data[sym] || { symbol: sym };
    openModal(`Edit Personal Research · ${sym}`, (body, close) => {
      const fTarget = el('label', 'vc-field', `Personal Target Price (${r.currency || 'USD'})`);
      const iTarget = el('input', 'vc-input');
      iTarget.type = 'number';
      iTarget.step = 'any';
      iTarget.value = r.target != null ? String(r.target) : '';
      fTarget.append(iTarget);

      const fConv = el('label', 'vc-field', 'Personal Conviction (1–10, overrides imported rating in Score)');
      const iConv = el('input', 'vc-input');
      iConv.type = 'number';
      iConv.min = '0';
      iConv.max = '10';
      iConv.step = '0.5';
      iConv.value = r.personalConviction != null ? String(r.personalConviction) : '';
      fConv.append(iConv);

      const fTags = el('label', 'vc-field', 'Tags (comma-separated, e.g. Core, Watch, Grid)');
      const iTags = el('input', 'vc-input');
      iTags.value = Array.isArray(r.tags) ? r.tags.join(', ') : '';
      fTags.append(iTags);

      const fEarn = el('label', 'vc-field', 'Upcoming Earnings Date (YYYY-MM-DD, optional)');
      const iEarn = el('input', 'vc-input');
      iEarn.type = 'date';
      iEarn.value = r.earningsDate || '';
      fEarn.append(iEarn);

      const fNote = el('label', 'vc-field', 'Personal Research Note (stored separately from imported fields)');
      const iNote = el('textarea', 'vc-textarea');
      iNote.rows = 5;
      iNote.value = r.note || '';
      fNote.append(iNote);

      const acts = el('div', 'vc-between');
      acts.style.marginTop = '12px';
      const bSave = el('button', 'vc-btn vc-btn-primary', 'Save Locally');
      bSave.type = 'button';
      bSave.onclick = () => {
        const tgt = iTarget.value.trim() ? Number(iTarget.value) : null;
        if (tgt !== null && !(Number.isFinite(tgt) && tgt > 0)) return setStatus('Target price must be positive.');
        const conv = iConv.value.trim() ? Number(iConv.value) : null;
        if (conv !== null && !(Number.isFinite(conv) && conv >= 0 && conv <= 10)) return setStatus('Conviction must be 0–10.');
        const earn = iEarn.value.trim();
        if (earn && !S.isIsoDate(earn)) return setStatus('Earnings date must be a valid YYYY-MM-DD date.');
        const tags = iTags.value.split(',').map((t) => t.trim()).filter(Boolean);
        pushUndo('Edit ' + sym);
        const cur = state.data[sym] || { symbol: sym };
        cur.userEdits = {
          ...(cur.userEdits || {}),
          target: tgt,
          personalConviction: conv,
          tags,
          earningsDate: earn,
          note: iNote.value.trim().slice(0, 5000)
        };
        cur.target = cur.userEdits.target;
        cur.personalConviction = cur.userEdits.personalConviction;
        cur.tags = cur.userEdits.tags;
        cur.earningsDate = cur.userEdits.earningsDate;
        cur.note = cur.userEdits.note;
        state.data[sym] = cur;
        close();
        persist(`Saved personal edits for ${sym}.`);
        if (activeDetailSymbol === sym) openCompanyDetail(sym);
      };

      const bRem = el('button', 'vc-btn vc-btn-danger', 'Remove from Current List');
      bRem.type = 'button';
      bRem.onclick = () => {
        pushUndo('Remove ' + sym);
        currentList().symbols = currentList().symbols.filter((s) => s !== sym);
        close();
        if (activeDetailSymbol === sym) $('detailDialog').close();
        persist(`Removed ${sym} from ${currentList().name}. Shared research retained.`);
      };

      acts.append(bSave, bRem);
      body.append(fTarget, fConv, fTags, fEarn, fNote, acts);
    });
  }

  function openScoreWeightsModal() {
    openModal('Configure Viden 100-Point Score Weights', (body, close) => {
      const w = { ...state.settings.scoreWeights };
      const grid = el('div', 'vc-form-grid');
      const labels = {
        valuation: 'Valuation (%)',
        quality: 'Quality (%)',
        growth: 'Growth (%)',
        technicals: 'Technicals (%)',
        historicalDiscount: 'Historical Discount (%)',
        conviction: 'Personal Conviction (%)'
      };
      const inps = {};
      for (const [k, lbl] of Object.entries(labels)) {
        const f = el('label', 'vc-field', lbl);
        const i = el('input', 'vc-input');
        i.type = 'number';
        i.min = '0';
        i.max = '100';
        i.value = String(w[k]);
        f.append(i);
        grid.append(f);
        inps[k] = i;
      }
      const bSave = el('button', 'vc-btn vc-btn-primary', 'Apply Weights');
      bSave.type = 'button';
      bSave.onclick = () => {
        pushUndo('Update score weights');
        for (const k of Object.keys(labels)) {
          state.settings.scoreWeights[k] = Math.max(0, Number(inps[k].value) || 0);
        }
        close();
        persist('Updated Viden Score pillar weights.');
      };
      const bReset = el('button', 'vc-btn', 'Reset Defaults (25/20/20/15/10/10)');
      bReset.type = 'button';
      bReset.onclick = () => {
        state.settings.scoreWeights = { ...M.DEFAULT_SCORE_WEIGHTS };
        close();
        persist('Restored default Viden Score weights.');
      };
      const acts = el('div', 'vc-row');
      acts.append(bSave, bReset);
      body.append(el('p', 'vc-muted', 'Scores are withheld automatically when weighted input coverage is below 50%.'), grid, acts);
    });
  }

  function openColumnsModal() {
    if (!VIEWS[activeView] || !VIEWS[activeView].length) {
      setStatus('Column selection applies to tabular research views.');
      return;
    }
    openModal(`Choose Columns · ${activeView}`, (body, close) => {
      const currentCols = new Set((state.customColumns && state.customColumns[activeView]) || VIEWS[activeView]);
      const grid = el('div', 'vc-form-grid');
      const checks = {};
      for (const [k, meta] of Object.entries(COL_META)) {
        const lbl = el('label', 'vc-row');
        lbl.style.fontSize = '12.5px';
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.checked = currentCols.has(k);
        if (k === 'symbol') c.disabled = true;
        lbl.append(c, document.createTextNode(meta.title));
        grid.append(lbl);
        checks[k] = c;
      }
      const bSave = el('button', 'vc-btn vc-btn-primary', 'Apply Columns');
      bSave.type = 'button';
      bSave.onclick = () => {
        const chosen = ['symbol', ...Object.keys(COL_META).filter((k) => k !== 'symbol' && checks[k].checked)];
        state.customColumns[activeView] = chosen;
        close();
        persist(`Updated visible columns for ${activeView}.`);
      };
      const bReset = el('button', 'vc-btn', 'Reset View Defaults');
      bReset.type = 'button';
      bReset.onclick = () => {
        delete state.customColumns[activeView];
        close();
        persist(`Restored default columns for ${activeView}.`);
      };
      const acts = el('div', 'vc-row');
      acts.style.marginTop = '12px';
      acts.append(bSave, bReset);
      body.append(grid, acts);
    });
  }

  function openAlertsModal() {
    openModal('In-App Research Alerts', (body, close) => {
      if (!state.alerts.length) {
        body.append(el('p', 'vc-muted', 'No alerts yet. Zone entries (against fixed prior bands), target hits, and deteriorating estimate alerts appear here.'));
        return;
      }
      const bRead = el('button', 'vc-btn vc-btn-sm', 'Mark All Read');
      bRead.type = 'button';
      bRead.onclick = () => {
        state.alerts.forEach((a) => (a.read = true));
        persist('Marked alerts read.');
        close();
      };
      body.append(bRead);
      const ul = el('ul', 'vc-brief-list');
      ul.style.marginTop = '10px';
      for (const a of state.alerts) {
        const li = el('li');
        li.style.padding = '8px 0';
        li.style.borderBottom = '1px solid var(--vc-border)';
        const btn = el('button', '', a.title);
        btn.type = 'button';
        btn.onclick = () => {
          a.read = true;
          persist();
          close();
          openCompanyDetail(a.symbol);
        };
        li.append(btn, el('span', 'vc-muted', ` · ${a.date}`));
        ul.append(li);
      }
      body.append(ul);
    });
  }

  function openGlobalJournalModal() {
    let activeCat = 'All';
    openModal('Investment Decision Journal · All Companies', (body, close) => {
      const allEntries = [];
      for (const [sym, rec] of Object.entries(state.data || {})) {
        const list = Array.isArray(rec?.userEdits?.journal)
          ? rec.userEdits.journal
          : Array.isArray(rec?.journal)
            ? rec.journal
            : [];
        for (const item of list) {
          if (item && item.text) {
            allEntries.push({ symbol: sym, name: rec.research?.name || rec.name || sym, ...item });
          }
        }
      }
      allEntries.sort((a, b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || '')));

      const filterBar = el('div', 'vc-hstrip');
      filterBar.style.marginBottom = '10px';
      const listMount = el('div', 'vc-journal-list');

      const renderList = () => {
        filterBar.replaceChildren();
        for (const cat of ['All', ...JOURNAL_CATEGORIES]) {
          const b = el('button', 'vc-pill' + (activeCat === cat ? ' is-active' : ''), cat);
          b.type = 'button';
          b.onclick = () => {
            activeCat = cat;
            renderList();
          };
          filterBar.append(b);
        }
        listMount.replaceChildren();
        const filtered = activeCat === 'All' ? allEntries : allEntries.filter((e) => e.category === activeCat);
        if (!filtered.length) {
          listMount.append(
            el(
              'p',
              'vc-muted',
              allEntries.length
                ? `No journal entries under "${activeCat}".`
                : 'No decision journal entries logged yet. Open any stock to log timestamped thesis updates, earnings takeaways, or entry decisions.'
            )
          );
          return;
        }
        for (const item of filtered) {
          const row = el('div', 'vc-journal-item');
          const rHead = el('div', 'vc-between');
          const left = el('div', 'vc-row');
          const symBtn = el('button', 'vc-xray-chip', item.symbol);
          symBtn.type = 'button';
          symBtn.onclick = () => {
            close();
            openCompanyDetail(item.symbol, 'financials');
          };
          left.append(
            symBtn,
            el('span', 'vc-badge vc-badge-good', item.category || 'Note'),
            el('span', 'vc-muted', item.date || ''),
            item.price != null ? el('span', 'vc-badge', `@ ${item.currency || 'USD'} ${Number(item.price).toFixed(2)}`) : document.createTextNode('')
          );
          rHead.append(left);
          row.append(rHead, el('p', 'vc-journal-text', item.text));
          listMount.append(row);
        }
      };

      renderList();
      body.append(
        el('p', 'vc-muted', `${allEntries.length} timestamped entries across your research watchlist. All entries are stored locally and carried over in Encrypted Sync Codes.`),
        filterBar,
        listMount
      );
    });
  }

  function openEncryptedSyncModal() {
    openModal('Zero-Login Encrypted Sync (Phone ↔ Desktop)', (body, close) => {
      const delta = S.extractPersonalSyncDelta(state);
      const st = delta.stats || {};

      body.append(
        el(
          'p',
          'vc-muted',
          'End-to-end AES-256-GCM encryption (PBKDF2-SHA256, 210,000 iterations) directly in your browser. Zero accounts, zero servers, zero Google Drive. Syncs ONLY your personal edits (notes, targets, custom lists, scorecards, journal, checklists, weights) while keeping live market quotes intact.'
        )
      );

      // Summary of personal delta
      const statStrip = el('div', 'vc-prov-strip');
      statStrip.style.marginBottom = '12px';
      statStrip.append(
        el('span', 'vc-badge', `${st.lists || 0} lists`),
        el('span', 'vc-badge', `${st.notes || 0} notes`),
        el('span', 'vc-badge', `${st.targets || 0} targets`),
        el('span', 'vc-badge', `${st.scorecards || 0} scorecards`),
        el('span', 'vc-badge', `${st.journalEntries || 0} journal`),
        el('span', 'vc-badge', `${st.checklistItems || 0} checklist`),
        el('span', 'vc-badge', `${st.portfolioWeights || 0} weights`)
      );
      body.append(statStrip);

      // Section 1: Generate Encrypted Sync Code
      const expCard = el('div', 'vc-detail-card');
      expCard.style.marginBottom = '12px';
      expCard.append(el('h3', '', '1 · Export Encrypted Sync Code (From This Device)'));

      const fPass1 = el('label', 'vc-field', 'Passphrase (min 6 characters — remember this for your other device)');
      const pass1 = el('input', 'vc-input');
      pass1.type = 'password';
      pass1.autocomplete = 'new-password';
      pass1.placeholder = 'Enter a personal sync passphrase...';
      fPass1.append(pass1);

      const outTa = el('textarea', 'vc-input vc-sync-code-box');
      outTa.rows = 3;
      outTa.readOnly = true;
      outTa.placeholder = 'Encrypted VIDEN-SYNC-V1:... code will appear here.';

      const expMsg = el('div', 'vc-muted', '');
      expMsg.style.marginTop = '6px';

      const expActs = el('div', 'vc-row');
      expActs.style.marginTop = '8px';
      const bGen = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Encrypt & Generate Code');
      bGen.type = 'button';
      const bCopy = el('button', 'vc-btn vc-btn-sm', 'Copy Code');
      bCopy.type = 'button';
      bCopy.disabled = true;
      const bDl = el('button', 'vc-btn vc-btn-sm', 'Download .txt');
      bDl.type = 'button';
      bDl.disabled = true;

      bGen.onclick = async () => {
        expMsg.className = 'vc-muted';
        expMsg.textContent = 'Encrypting with AES-256-GCM...';
        bGen.disabled = true;
        try {
          const freshDelta = S.extractPersonalSyncDelta(state);
          const code = await S.encryptSyncDelta(freshDelta, pass1.value);
          outTa.value = code;
          bCopy.disabled = false;
          bDl.disabled = false;
          expMsg.className = 'vc-num-good';
          expMsg.textContent = `Encrypted (${code.length.toLocaleString()} chars). Paste into Notes/Signal/email to yourself and decrypt on your other device.`;
        } catch (err) {
          expMsg.className = 'vc-num-bad';
          expMsg.textContent = err && err.message ? err.message : 'Encryption failed.';
        } finally {
          bGen.disabled = false;
        }
      };

      bCopy.onclick = async () => {
        if (!outTa.value) return;
        try {
          await navigator.clipboard.writeText(outTa.value);
          expMsg.className = 'vc-num-good';
          expMsg.textContent = 'Copied encrypted sync code to clipboard.';
        } catch {
          outTa.select();
          expMsg.textContent = 'Selected sync code — press Ctrl/Cmd+C to copy.';
        }
      };

      bDl.onclick = () => {
        if (!outTa.value) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([outTa.value + '\n'], { type: 'text/plain' }));
        a.download = `viden-capital-sync-${new Date().toISOString().slice(0, 10)}.viden-sync.txt`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      };

      expActs.append(bGen, bCopy, bDl);
      expCard.append(fPass1, expActs, outTa, expMsg);
      body.append(expCard);

      // Section 2: Decrypt & Merge Incoming Sync Code
      const impCard = el('div', 'vc-detail-card');
      impCard.append(el('h3', '', '2 · Decrypt & Merge Sync Code (On Target Device)'));

      const fCode = el('label', 'vc-field', 'Paste VIDEN-SYNC-V1:... Code');
      const inTa = el('textarea', 'vc-input vc-sync-code-box');
      inTa.rows = 3;
      inTa.placeholder = 'Paste encrypted VIDEN-SYNC-V1:... sync code here...';
      fCode.append(inTa);

      const fPass2 = el('label', 'vc-field', 'Passphrase');
      fPass2.style.marginTop = '8px';
      const pass2 = el('input', 'vc-input');
      pass2.type = 'password';
      pass2.autocomplete = 'current-password';
      pass2.placeholder = 'Enter the same passphrase...';
      fPass2.append(pass2);

      const impMsg = el('div', 'vc-muted', '');
      impMsg.style.marginTop = '6px';
      const previewBox = el('div');

      const impActs = el('div', 'vc-row');
      impActs.style.marginTop = '8px';
      const bDecrypt = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Decrypt & Preview Merge');
      bDecrypt.type = 'button';

      const fileLbl = el('label', 'vc-btn vc-btn-sm', 'Load .txt File');
      const fileInp = document.createElement('input');
      fileInp.type = 'file';
      fileInp.accept = '.txt';
      fileInp.hidden = true;
      fileInp.onchange = async (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) inTa.value = (await f.text()).trim();
        e.target.value = '';
      };
      fileLbl.append(fileInp);

      bDecrypt.onclick = async () => {
        previewBox.replaceChildren();
        impMsg.className = 'vc-muted';
        impMsg.textContent = 'Decrypting and verifying AES-GCM authentication tag...';
        bDecrypt.disabled = true;
        try {
          const decoded = await S.decryptSyncDelta(inTa.value, pass2.value);
          const ds = decoded.stats || {};
          impMsg.className = 'vc-num-good';
          impMsg.textContent = `Decrypted snapshot from ${(decoded.exportedAt || '').slice(0, 16).replace('T', ' ')} UTC.`;

          const pCard = el('div', 'vc-callout-trough');
          pCard.style.marginTop = '8px';
          pCard.append(
            el('strong', '', 'Ready to merge: '),
            document.createTextNode(
              `${ds.lists || 0} lists · ${ds.symbolsWithEdits || 0} symbols with edits (${ds.notes || 0} notes, ${ds.targets || 0} targets, ${ds.scorecards || 0} scorecards, ${ds.journalEntries || 0} journal entries, ${ds.checklistItems || 0} checklist items, ${ds.portfolioWeights || 0} portfolio weights). Live market quotes remain untouched.`
            )
          );
          const bApply = el('button', 'vc-btn vc-btn-primary vc-btn-sm', 'Apply & Merge Into This Device');
          bApply.type = 'button';
          bApply.style.marginTop = '8px';
          bApply.onclick = () => {
            pushUndo('Apply Encrypted Sync');
            const res = S.mergePersonalSyncDelta(state, decoded);
            state = res.state;
            close();
            persist(`Encrypted sync merged (${res.mergedSymbols} symbols updated · personal edits & checklists synced).`);
          };
          previewBox.append(pCard, bApply);
        } catch (err) {
          impMsg.className = 'vc-num-bad';
          impMsg.textContent = err && err.message ? err.message : 'Decryption failed.';
        } finally {
          bDecrypt.disabled = false;
        }
      };

      impActs.append(bDecrypt, fileLbl);
      impCard.append(fCode, fPass2, impActs, impMsg, previewBox);
      body.append(impCard);
    });
  }

  async function loadBusinessProfiles() {
    try {
      const res = await fetch('/capital/business-profiles.json?v=20261228a', { cache: 'no-cache' });
      if (!res.ok) return false;
      const payload = await res.json();
      if (!payload || !payload.profiles || typeof payload.profiles !== 'object') return false;
      const next = {};
      for (const [k, v] of Object.entries(payload.profiles)) {
        const normObj = S.normalizeSymbol(k);
        const key = typeof normObj === 'string' ? normObj : normObj && normObj.symbol;
        if (key) next[key] = v;
      }
      businessProfilesCache = next;
      if (activeView === 'Businesses' || activeView === 'Earnings' || activeView === 'X-Ray' || activeView === 'Electricity Thesis') renderAll();
      if (activeDetailSymbol && $('detailDialog') && $('detailDialog').open) {
        openCompanyDetail(activeDetailSymbol, activeDetailTab);
      }
      return true;
    } catch {
      return false;
    }
  }

  async function loadEarningsCalendar(force) {
    if (state.settings.offlineMode) return false;
    if (earningsCache.loading) return false;
    earningsCache.loading = true;
    earningsCache.error = null;
    if (activeView === 'Earnings') renderAll();
    try {
      const res = await fetch(`/api/capital/earnings${force ? '?force=1' : ''}`, {
        cache: force ? 'no-store' : 'default'
      });
      if (!res.ok) {
        earningsCache.error = 'Earnings calendar provider temporarily unavailable.';
        return false;
      }
      const payload = await res.json();
      earningsCache = {
        events: Array.isArray(payload.events) ? payload.events : [],
        bySymbol: payload.bySymbol || {},
        generatedAt: payload.generatedAt || new Date().toISOString(),
        windowStart: payload.windowStart || null,
        windowEnd: payload.windowEnd || null,
        loading: false,
        error: null
      };
      // Hydrate earningsDate on records where user has NOT manually set a custom earningsDate
      let hydrated = 0;
      for (const ev of earningsCache.events) {
        const rec = state.data[ev.symbol];
        if (!rec) continue;
        rec.earningsMeta = ev;
        if (!(rec.userEdits && rec.userEdits.earningsDate)) {
          rec.earningsDate = ev.earningsDate;
          hydrated += 1;
        }
      }
      if (hydrated > 0) S.saveState(state);
      renderAll();
      return true;
    } catch {
      earningsCache.error = 'Could not reach /api/capital/earnings.';
      return false;
    } finally {
      earningsCache.loading = false;
      if (activeView === 'Earnings') renderAll();
    }
  }

  async function loadPublishedResearch(forceReload) {
    try {
      const curEmpty = !(currentList() && currentList().symbols && currentList().symbols.length > 0);
      if (forceReload || curEmpty) setStatus('Loading Viden Capital research watchlist...');
      const res = await fetch('/capital/research-data.json?v=20261228a', { cache: 'no-cache' });
      if (!res.ok) return false;
      const payload = await res.json();
      if (!payload || !Array.isArray(payload.records) || !payload.records.length) return false;

      const researchVersion = `${payload.marketDate || 'loaded'}::${payload.top20EnrichedAt || 'v1'}::n${payload.records.length}`;
      const hasResearchList = state.lists.some((l) => l.name === 'Research Watchlist' && l.symbols.length > 0);
      const hasBiopharmaList = state.lists.some(
        (l) => l.name === 'Biopharma' && l.symbols.includes('REGN') && l.symbols.includes('LLY')
      );
      if (!forceReload && state.builtInResearchDate === researchVersion && hasResearchList && hasBiopharmaList) {
        return false;
      }

      if (forceReload) pushUndo('Reload Research Watchlist');
      const prevListName = currentList() ? currentList().name : '';
      const prevWasEmpty = !(currentList() && currentList().symbols && currentList().symbols.length > 0);
      const applied = S.applyImportMerge(state, payload, { overwriteUserEdits: false });
      state = applied.state;
      state.builtInResearchDate = researchVersion;

      // Switch to Research Watchlist on initial load, empty list, synthetic demo, or explicit reload
      const resIdx = state.lists.findIndex((l) => l.name === 'Research Watchlist');
      if (resIdx >= 0 && (forceReload || prevWasEmpty || prevListName === 'My Watchlist' || prevListName === 'Synthetic Demo Watchlist')) {
        state.activeListIndex = resIdx;
      }

      // Persist full OHLCV + adjSeries for all records into IndexedDB for charts, Peer Lab & Quant Lab
      for (const rec of payload.records) {
        if (rec && rec.symbol && Array.isArray(rec.ohlcv) && rec.ohlcv.length) {
          S.saveHistoryEntry(rec.symbol, {
            ohlcv: rec.ohlcv,
            adjSeries: Array.isArray(rec.adjSeries) ? rec.adjSeries : [],
            priceBasis: rec.priceBasis || 'split-adjusted-close',
            adjustedBasis: rec.adjustedBasis || null
          });
        }
      }

      persist(
        `Loaded Viden Capital watchlists (${payload.records.length} stocks · Research, Top Priorities & Biopharma).`
      );
      return true;
    } catch {
      if (forceReload) setStatus('Could not load /capital/research-data.json.');
      return false;
    }
  }

  function loadSyntheticDemo() {
    const demo = S.buildSyntheticDemoPayload();
    pushUndo('Load Synthetic Demo');
    const applied = S.applyImportMerge(state, demo, { overwriteUserEdits: false });
    state = applied.state;
    const idx = state.lists.findIndex((l) => l.name === 'Synthetic Demo Watchlist');
    if (idx >= 0) state.activeListIndex = idx;
    // Persist full 2Y OHLCV, adjSeries & SEC demo snapshots to IndexedDB and seed synthetic benchmarks
    for (const rec of demo.records || []) {
      if (rec && rec.symbol) {
        if (state.data[rec.symbol]) {
          state.data[rec.symbol].ohlcv = rec.ohlcv;
          state.data[rec.symbol].adjSeries = rec.adjSeries;
          state.data[rec.symbol].priceBasis = rec.priceBasis;
          state.data[rec.symbol].adjustedBasis = rec.adjustedBasis;
        }
        S.saveHistoryEntry(rec.symbol, {
          ohlcv: rec.ohlcv,
          adjSeries: rec.adjSeries,
          priceBasis: rec.priceBasis,
          adjustedBasis: rec.adjustedBasis,
          ...(rec.sec ? { sec: rec.sec } : {})
        });
      }
    }
    if (typeof S.buildSyntheticBenchmarkOhlcv === 'function') {
      for (const b of BENCHMARK_SYMBOLS) {
        const bars = S.buildSyntheticBenchmarkOhlcv(b);
        const adjSeries = bars.map((pt) => [pt[0], pt[4]]);
        benchmarkCache[b] = bars;
        benchmarkMeta[b] = {
          symbol: b,
          currency: 'USD',
          priceBasis: 'adjusted-synthetic',
          adjustedBasis: 'adjusted-synthetic',
          adjSeries
        };
        S.saveHistoryEntry(`__BENCH_${b}`, {
          ohlcv: bars,
          currency: 'USD',
          priceBasis: 'adjusted-synthetic',
          adjustedBasis: 'adjusted-synthetic',
          adjSeries
        });
      }
    }
    persist('Loaded Synthetic Public Demo (6 fictional companies + synthetic SPY/XLI/XLU/SMH benchmarks — zero private data).');
  }

  // -------------------------------------------------------------------------
  // Theme, Offline Mode & Weekday 4:30 PM ET Auto-Refresh Check
  // -------------------------------------------------------------------------
  function applyThemeAndOfflineUi() {
    document.documentElement.setAttribute('data-theme', state.settings.darkMode ? 'dark' : 'light');
    $('themeToggle').textContent = state.settings.darkMode ? 'Light' : 'Dark';
    $('themeToggle').setAttribute('aria-pressed', String(state.settings.darkMode));

    const off = Boolean(state.settings.offlineMode);
    $('offlineToggle').textContent = off ? 'Offline' : 'Online';
    $('offlineToggle').classList.toggle('is-offline', off);
    $('offlineToggle').setAttribute('aria-pressed', String(off));
    $('autoRefreshCheck').checked = Boolean(state.settings.autoRefreshWeekday);

    const originLabel = location.hostname.includes('vercel.app')
      ? 'Preview storage (separate from prod)'
      : 'Local browser storage · No tracking';
    $('storageScopeBadge').textContent = originLabel;
  }

  function maybeAutoRefreshWeekday() {
    if (!state.settings.autoRefreshWeekday || state.settings.offlineMode || isRefreshing) return;
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(new Date());
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    const wd = get('weekday');
    if (['Sat', 'Sun'].includes(wd)) return;
    const minutes = (Number(get('hour')) % 24) * 60 + Number(get('minute'));
    const nyToday = `${get('year')}-${get('month')}-${get('day')}`;
    if (minutes >= 16 * 60 + 30 && currentList().lastAutoCheck !== nyToday) {
      currentList().lastAutoCheck = nyToday;
      S.saveState(state);
      refreshActiveList();
    }
  }

  // -------------------------------------------------------------------------
  // Wire Event Handlers
  // -------------------------------------------------------------------------
  // Auto-close popover menus when choosing an item, clicking outside, or pressing Escape
  document.addEventListener('click', (e) => {
    const clickedItem = e.target.closest && e.target.closest('.vc-menu-item');
    if (clickedItem) {
      const parentMenu = clickedItem.closest('details.vc-menu');
      if (parentMenu) parentMenu.open = false;
      return;
    }
    document.querySelectorAll('details.vc-menu[open]').forEach((menu) => {
      if (!menu.contains(e.target)) menu.open = false;
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('details.vc-menu[open]').forEach((menu) => (menu.open = false));
    }
  });

  $('modalCloseBtn').onclick = () => $('modalDialog').close();

  $('themeToggle').onclick = () => {
    state.settings.darkMode = !state.settings.darkMode;
    persist();
  };

  $('offlineToggle').onclick = () => {
    state.settings.offlineMode = !state.settings.offlineMode;
    persist(
      state.settings.offlineMode
        ? 'Offline Mode enabled: all outbound quote and SEC requests are blocked.'
        : 'Online Mode enabled.'
    );
  };

  $('autoRefreshCheck').onchange = (e) => {
    state.settings.autoRefreshWeekday = Boolean(e.target.checked);
    persist();
    maybeAutoRefreshWeekday();
  };

  $('alertsBtn').onclick = openAlertsModal;
  $('refreshBtn').onclick = refreshActiveList;
  if ($('refreshSecBtn')) $('refreshSecBtn').onclick = refreshSecActiveList;
  if ($('loadBenchBtn')) $('loadBenchBtn').onclick = () => loadBenchmarks(false);
  if ($('loadResearchBtn')) $('loadResearchBtn').onclick = () => loadPublishedResearch(true);
  if ($('encryptedSyncBtn')) $('encryptedSyncBtn').onclick = openEncryptedSyncModal;
  if ($('journalBtn')) $('journalBtn').onclick = openGlobalJournalModal;
  $('addSymbolsBtn').onclick = openAddSymbolsModal;
  $('demoBtn').onclick = loadSyntheticDemo;
  $('scoreWeightsBtn').onclick = openScoreWeightsModal;
  $('columnsBtn').onclick = openColumnsModal;

  if ($('mobileSortSelect')) {
    $('mobileSortSelect').onchange = (e) => {
      const [col, dir] = String(e.target.value || 'rank:1').split(':');
      sortCol = col || 'rank';
      sortDir = Number(dir) === -1 ? -1 : 1;
      renderAll();
    };
  }

  $('mobileModeToggle').onclick = () => {
    state.settings.compactMobileCards = !state.settings.compactMobileCards;
    persist();
  };

  $('listSelect').onchange = (e) => {
    state.activeListIndex = Number(e.target.value) || 0;
    searchText = '';
    $('searchInput').value = '';
    persist();
  };

  $('searchInput').oninput = (e) => {
    searchText = e.target.value;
    renderAll();
  };

  if ($('moreScreenSelect')) {
    $('moreScreenSelect').onchange = (e) => {
      activeScreen = e.target.value || 'All';
      renderAll();
    };
  }

  $('tagFilter').onchange = (e) => {
    activeTag = e.target.value;
    renderAll();
  };

  $('newListBtn').onclick = () => {
    openModal('Create New Watchlist', (body, close) => {
      const i = el('input', 'vc-input');
      i.placeholder = 'e.g. Grid Infrastructure';
      i.style.width = '100%';
      const b = el('button', 'vc-btn vc-btn-primary', 'Create List');
      b.type = 'button';
      b.style.marginTop = '10px';
      b.onclick = () => {
        const name = i.value.trim();
        if (!name || state.lists.some((l) => l.name === name)) return setStatus('Choose a unique list name.');
        pushUndo('Create list');
        state.lists.push({ id: 'list-' + Date.now(), name, symbols: [] });
        state.activeListIndex = state.lists.length - 1;
        close();
        persist(`Created watchlist "${name}".`);
      };
      body.append(i, b);
    });
  };

  $('renameListBtn').onclick = () => {
    const cur = currentList();
    openModal('Rename Watchlist', (body, close) => {
      const i = el('input', 'vc-input');
      i.value = cur.name;
      i.style.width = '100%';
      const b = el('button', 'vc-btn vc-btn-primary', 'Save Name');
      b.type = 'button';
      b.style.marginTop = '10px';
      b.onclick = () => {
        const name = i.value.trim();
        if (!name || (name !== cur.name && state.lists.some((l) => l.name === name))) return setStatus('Choose a unique list name.');
        pushUndo('Rename list');
        cur.name = name;
        close();
        persist(`Renamed list to "${name}".`);
      };
      body.append(i, b);
    });
  };

  $('dupListBtn').onclick = () => {
    const cur = currentList();
    pushUndo('Duplicate list');
    const copyName = `${cur.name} (Copy)`;
    state.lists.push({ id: 'list-' + Date.now(), name: copyName, symbols: cur.symbols.slice() });
    state.activeListIndex = state.lists.length - 1;
    persist(`Duplicated "${cur.name}".`);
  };

  $('moveLeftBtn').onclick = () => {
    if (state.activeListIndex <= 0) return;
    pushUndo('Reorder list');
    const i = state.activeListIndex;
    [state.lists[i - 1], state.lists[i]] = [state.lists[i], state.lists[i - 1]];
    state.activeListIndex = i - 1;
    persist('Moved list left.');
  };

  $('moveRightBtn').onclick = () => {
    if (state.activeListIndex >= state.lists.length - 1) return;
    pushUndo('Reorder list');
    const i = state.activeListIndex;
    [state.lists[i + 1], state.lists[i]] = [state.lists[i], state.lists[i + 1]];
    state.activeListIndex = i + 1;
    persist('Moved list right.');
  };

  $('delListBtn').onclick = () => {
    if (state.lists.length <= 1) return;
    const removed = currentList().name;
    pushUndo('Delete list ' + removed);
    state.lists.splice(state.activeListIndex, 1);
    state.activeListIndex = Math.max(0, state.activeListIndex - 1);
    persist(`Deleted list "${removed}". Shared company research retained. Click Undo to restore.`);
  };

  $('undoBtn').onclick = () => {
    const prev = undoStack.pop();
    if (!prev) return;
    state = JSON.parse(prev.snapshot);
    persist(`Undid: ${prev.label}.`);
  };

  $('saveViewBtn').onclick = () => {
    openModal('Save Current View & Filter', (body, close) => {
      const i = el('input', 'vc-input');
      i.placeholder = `${activeView} · ${activeScreen}`;
      i.style.width = '100%';
      const b = el('button', 'vc-btn vc-btn-primary', 'Save View');
      b.type = 'button';
      b.style.marginTop = '10px';
      b.onclick = () => {
        const name = i.value.trim() || `${activeView} · ${activeScreen}`;
        pushUndo('Save view');
        state.savedViews.push({ name, view: activeView, screen: activeScreen, sortCol, sortDir, searchText });
        close();
        persist(`Saved view "${name}".`);
      };
      body.append(i, b);
    });
  };

  function openCsvDateModal(csvText, filename) {
    openModal(`CSV Market Close Date · ${filename}`, (body, close) => {
      const p = el(
        'p',
        'vc-muted',
        'Supply the true market close date (YYYY-MM-DD) for this CSV snapshot before previewing the merge.'
      );
      const f = el('label', 'vc-field', 'Market Close Date (ISO YYYY-MM-DD)');
      const i = el('input', 'vc-input');
      i.type = 'date';
      i.value = new Date().toISOString().slice(0, 10);
      f.append(i);
      const errP = el('p', 'vc-num-bad', '');
      const acts = el('div', 'vc-row');
      acts.style.marginTop = '12px';
      const bNext = el('button', 'vc-btn vc-btn-primary', 'Preview Merge');
      bNext.type = 'button';
      bNext.onclick = () => {
        const dt = i.value.trim();
        if (!S.isIsoDate(dt)) {
          errP.textContent = 'Enter a valid ISO date (YYYY-MM-DD).';
          return;
        }
        try {
          const payload = S.parseCsvToImportPayload(csvText, dt);
          close();
          openMergePreviewModal(payload, filename);
        } catch (err) {
          errP.textContent = err && err.message ? err.message : 'Invalid CSV file.';
        }
      };
      const bCancel = el('button', 'vc-btn', 'Cancel');
      bCancel.type = 'button';
      bCancel.onclick = close;
      acts.append(bNext, bCancel);
      body.append(p, f, errP, acts);
    });
  }

  // File Import (JSON or CSV) -> Always opens Merge Preview Modal first!
  $('importFile').onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.csv')) {
        openCsvDateModal(text, file.name);
      } else {
        const parsed = JSON.parse(text);
        openMergePreviewModal(parsed, file.name);
      }
    } catch (err) {
      setStatus('Import failed: ' + (err && err.message ? err.message : 'Invalid file'));
    } finally {
      e.target.value = '';
    }
  };

  // File System Access API local sync handoff (works with daily-refresh.mjs output!)
  $('syncFileBtn').onclick = async () => {
    if (typeof window.showOpenFilePicker === 'function') {
      try {
        const [handle] = await window.showOpenFilePicker({
          types: [{ description: 'Viden Capital JSON Snapshot', accept: { 'application/json': ['.json'] } }]
        });
        const file = await handle.getFile();
        const parsed = JSON.parse(await file.text());
        openMergePreviewModal(parsed, file.name);
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    // Fallback to standard file input
    $('importFile').click();
  };

  // Export Full JSON Backup
  $('exportJsonBtn').onclick = () => {
    const payload = {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      lists: state.lists,
      records: Object.entries(state.data).map(([symbol, r]) => ({ symbol, ...r })),
      savedViews: state.savedViews,
      customColumns: state.customColumns,
      settings: state.settings
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    a.download = `viden-capital-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    setStatus('Exported full local JSON backup.');
  };

  // Export Self-Contained Private Offline HTML Dossier (Zero Network Requests!)
  $('exportHtmlBtn').onclick = () => {
    const html = S.buildOfflineHtmlExport(state, M);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    a.download = `viden-capital-offline-${new Date().toISOString().slice(0, 10)}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    setStatus('Exported private self-contained offline HTML report (zero network requests).');
  };

  // -------------------------------------------------------------------------
  // Master Render
  // -------------------------------------------------------------------------
  function renderAll() {
    const allRows = (currentList().symbols || []).map(buildRow);
    refreshAlerts(allRows);
    renderMorningSummary(allRows);
    renderControls(allRows);
    const filtered = getFilteredRows();
    renderWorkspace(allRows, filtered);
  }

  // Initial Boot
  applyThemeAndOfflineUi();
  renderAll();
  loadBusinessProfiles();
  loadPublishedResearch(false).finally(() => {
    hydrateBenchmarksFromIdb();
    if (!state.settings.offlineMode) {
      syncPostCloseSnapshot({ autoOnBoot: true, silent: true });
      loadEarningsCalendar(false);
    }
  });
  if (boot.migratedFromV1) {
    setStatus(`Migrated viden.capital.v1 safely (backup stored at ${boot.backupKey}).`);
  } else if (boot.storageUnavailable) {
    setStatus('Browser storage unavailable; export JSON to preserve session edits.');
  }
  maybeAutoRefreshWeekday();
  setInterval(maybeAutoRefreshWeekday, 15 * 60 * 1000);
})();
