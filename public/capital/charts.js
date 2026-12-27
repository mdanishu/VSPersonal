/* global module */
/**
 * Viden Capital — Zero-Dependency Responsive SVG Charts
 * Includes Drawdown Heatmap, Valuation Discount vs Growth Scatterplot,
 * Historical Price + Moving Averages + Zones + Target, Historical P/E Bands,
 * and U.S. Electricity Thesis 2030 Trajectory.
 * Every chart exposes visible units, accessible ARIA labels, click drill-down,
 * and text-table equivalents.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.VidenCharts = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs, text) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function make(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = String(text);
    return el;
  }

  // -------------------------------------------------------------------------
  // 1. Interactive Drawdown Heatmap
  // -------------------------------------------------------------------------
  function renderDrawdownHeatmap(container, rows, onSelectSymbol) {
    container.replaceChildren();
    const valid = rows
      .filter((r) => typeof r.off === 'number' && Number.isFinite(r.off))
      .slice()
      .sort((a, b) => a.off - b.off);

    if (!valid.length) {
      container.append(make('p', 'vc-muted', 'No verified ATH drawdowns available in this list yet.'));
      return;
    }

    const grid = make('div', 'vc-heatmap-grid');
    grid.setAttribute('role', 'list');
    grid.setAttribute('aria-label', 'Drawdown off verified all-time high heatmap');

    for (const r of valid) {
      const dd = r.off; // <= 0
      const severity = dd <= -40 ? 'deep' : dd <= -25 ? 'discount' : dd <= -10 ? 'moderate' : 'near';
      const tile = make('button', `vc-heat-tile vc-heat-${severity}`);
      tile.type = 'button';
      tile.setAttribute('role', 'listitem');
      tile.setAttribute(
        'aria-label',
        `${r.symbol}: ${dd.toFixed(1)}% off all-time high, price ${r.currency || 'USD'} ${r.price != null ? r.price.toFixed(2) : 'unknown'}`
      );
      tile.onclick = () => onSelectSymbol && onSelectSymbol(r.symbol);

      const top = make('div', 'vc-heat-top');
      top.append(make('strong', '', r.symbol));
      top.append(make('span', 'vc-heat-ccy', r.currency || 'USD'));
      const val = make('div', 'vc-heat-val', `${dd.toFixed(1)}%`);
      const sub = make(
        'div',
        'vc-heat-sub',
        `${r.price != null ? r.price.toFixed(2) : '—'} · ${r.discount != null ? 'P/E ' + (r.discount >= 0 ? '-' : '+') + Math.abs(r.discount).toFixed(0) + '%' : (r.theme || 'Research').slice(0, 18)}`
      );
      tile.append(top, val, sub);
      grid.append(tile);
    }

    const legend = make(
      'div',
      'vc-chart-legend',
      'Units: % off verified split-adjusted ATH (signed drawdown = price / ATH − 1). Deeper tiles indicate larger pullbacks; click any tile for company detail.'
    );
    container.append(grid, legend);
  }

  // -------------------------------------------------------------------------
  // 2. Valuation Discount vs Earnings Growth Scatterplot
  // -------------------------------------------------------------------------
  function renderValuationScatter(container, rows, onSelectSymbol) {
    container.replaceChildren();
    const pts = rows.filter(
      (r) =>
        typeof r.epsGrowth === 'number' &&
        Number.isFinite(r.epsGrowth) &&
        typeof r.discount === 'number' &&
        Number.isFinite(r.discount)
    );

    if (pts.length < 2) {
      container.append(
        make(
          'p',
          'vc-muted',
          'Need at least 2 symbols with both EPS YoY growth (%) and positive P/E vs 5Y avg discount (%) to plot.'
        )
      );
      return;
    }

    const W = 720;
    const H = 340;
    const pad = { top: 24, right: 28, bottom: 44, left: 56 };
    const xs = pts.map((p) => Math.max(-50, Math.min(80, p.epsGrowth)));
    const ys = pts.map((p) => Math.max(-60, Math.min(60, p.discount)));
    const minX = Math.min(-10, Math.floor(Math.min(...xs) / 10) * 10);
    const maxX = Math.max(30, Math.ceil(Math.max(...xs) / 10) * 10);
    const minY = Math.min(-20, Math.floor(Math.min(...ys) / 10) * 10);
    const maxY = Math.max(35, Math.ceil(Math.max(...ys) / 10) * 10);

    const sx = (v) => pad.left + ((v - minX) / (maxX - minX || 1)) * (W - pad.left - pad.right);
    const sy = (v) => H - pad.bottom - ((v - minY) / (maxY - minY || 1)) * (H - pad.top - pad.bottom);

    const svg = svgEl('svg', {
      viewBox: `0 0 ${W} ${H}`,
      class: 'vc-svg-chart',
      role: 'img',
      'aria-label': 'Scatterplot of P/E discount versus 5-year average against EPS YoY growth'
    });

    // Sweet-spot quadrant shading (EPS Growth > 15%, P/E Discount > 20%)
    const qx = sx(Math.min(maxX, 15));
    const qy = sy(Math.min(maxY, 20));
    if (maxX > 15 && maxY > 20) {
      svg.append(
        svgEl('rect', {
          x: qx,
          y: pad.top,
          width: Math.max(0, W - pad.right - qx),
          height: Math.max(0, qy - pad.top),
          fill: 'rgba(18, 101, 93, 0.09)'
        })
      );
      svg.append(
        svgEl(
          'text',
          { x: W - pad.right - 8, y: pad.top + 16, 'text-anchor': 'end', class: 'vc-svg-quad-label' },
          'Growth at a Discount (EPS > 15%, Disc > 20%)'
        )
      );
    }

    // Zero reference axes
    if (minX <= 0 && maxX >= 0) {
      svg.append(svgEl('line', { x1: sx(0), y1: pad.top, x2: sx(0), y2: H - pad.bottom, class: 'vc-svg-axis-zero' }));
    }
    if (minY <= 0 && maxY >= 0) {
      svg.append(svgEl('line', { x1: pad.left, y1: sy(0), x2: W - pad.right, y2: sy(0), class: 'vc-svg-axis-zero' }));
    }

    // Outer frame
    svg.append(
      svgEl('rect', {
        x: pad.left,
        y: pad.top,
        width: W - pad.left - pad.right,
        height: H - pad.top - pad.bottom,
        fill: 'none',
        class: 'vc-svg-frame'
      })
    );

    // Axis ticks
    for (let i = 0; i <= 4; i += 1) {
      const xv = minX + ((maxX - minX) * i) / 4;
      const yv = minY + ((maxY - minY) * i) / 4;
      svg.append(
        svgEl('text', { x: sx(xv), y: H - pad.bottom + 18, 'text-anchor': 'middle', class: 'vc-svg-tick' }, `${Math.round(xv)}%`)
      );
      svg.append(
        svgEl('text', { x: pad.left - 8, y: sy(yv) + 4, 'text-anchor': 'end', class: 'vc-svg-tick' }, `${Math.round(yv)}%`)
      );
    }

    svg.append(
      svgEl('text', { x: W / 2, y: H - 6, 'text-anchor': 'middle', class: 'vc-svg-axis-title' }, 'EPS Growth YoY (%)')
    );
    svg.append(
      svgEl(
        'text',
        {
          x: 16,
          y: H / 2,
          'text-anchor': 'middle',
          transform: `rotate(-90 16 ${H / 2})`,
          class: 'vc-svg-axis-title'
        },
        'P/E Discount vs 5Y Avg (%)'
      )
    );

    // Points (with lightweight label collision avoidance)
    const placedLabels = [];
    for (const r of pts) {
      const cx = sx(Math.max(minX, Math.min(maxX, r.epsGrowth)));
      const cy = sy(Math.max(minY, Math.min(maxY, r.discount)));
      const sweet = r.epsGrowth > 15 && r.discount > 20;
      const g = svgEl('g', { class: 'vc-svg-dot-group', tabindex: '0', role: 'button' });
      g.setAttribute('aria-label', `${r.symbol}: EPS growth ${r.epsGrowth}%, P/E discount ${r.discount}%`);
      const circle = svgEl('circle', {
        cx,
        cy,
        r: sweet ? 7 : 5.5,
        fill: sweet ? '#12655d' : r.discount < 0 ? '#a14c17' : '#2c5282',
        stroke: '#ffffff',
        'stroke-width': 1.5
      });
      let ly = cy + 4;
      let lx = cx + 9;
      let anchor = 'start';
      if (cx > W - pad.right - 70) {
        lx = cx - 9;
        anchor = 'end';
      }
      for (const prev of placedLabels) {
        if (Math.abs(prev.x - lx) < 55 && Math.abs(prev.y - ly) < 13) {
          ly = prev.y < cy ? cy + 16 : cy - 10;
        }
      }
      placedLabels.push({ x: lx, y: ly });
      const lbl = svgEl('text', { x: lx, y: ly, 'text-anchor': anchor, class: 'vc-svg-pt-label' }, r.symbol);
      g.append(circle, lbl);
      g.addEventListener('click', () => onSelectSymbol && onSelectSymbol(r.symbol));
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelectSymbol && onSelectSymbol(r.symbol);
        }
      });
      svg.append(g);
    }

    container.append(svg);

    // Accessible text-table equivalent
    const det = make('details', 'vc-chart-table-wrap');
    det.append(make('summary', '', `View accessible data table (${pts.length} plotted symbols)`));
    const tbl = make('table', 'vc-mini-table');
    tbl.innerHTML = '<thead><tr><th>Symbol</th><th>EPS YoY %</th><th>P/E Discount %</th><th>Price</th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const r of pts) {
      const tr = document.createElement('tr');
      tr.append(
        make('td', '', r.symbol),
        make('td', '', r.epsGrowth.toFixed(1) + '%'),
        make('td', '', r.discount.toFixed(1) + '%'),
        make('td', '', (r.currency || 'USD') + ' ' + (r.price != null ? r.price.toFixed(2) : '—'))
      );
      tb.append(tr);
    }
    tbl.append(tb);
    det.append(tbl);
    container.append(det);
  }

  // -------------------------------------------------------------------------
  // 3. Historical Price + Moving Averages + Entry Zones + Optional P/E Channel
  // -------------------------------------------------------------------------
  function renderPriceChart(container, record, zonesResult, peOverlay) {
    container.replaceChildren();
    const ohlcv = Array.isArray(record.ohlcv) && record.ohlcv.length >= 2
      ? record.ohlcv
      : Array.isArray(record.series) && record.series.length >= 2
        ? record.series.map((c, idx) => [`#${idx + 1}`, c, c, c, c, null])
        : [];

    if (ohlcv.length < 2) {
      container.append(
        make('p', 'vc-muted', 'No daily close series loaded yet. Click "Refresh Quote (5Y)" (when online) to fetch history.')
      );
      return;
    }

    const closes = ohlcv.map((b) => b[4]);
    const dates = ohlcv.map((b) => b[0]);
    const W = 720;
    const H = 260;
    const pad = { top: 18, right: 64, bottom: 32, left: 16 };

    const extraVals = [];
    if (record.ma50 > 0) extraVals.push(record.ma50);
    if (record.ma200 > 0) extraVals.push(record.ma200);
    if (record.target > 0) extraVals.push(record.target);
    if (zonesResult && zonesResult.zones) {
      for (const z of zonesResult.zones) {
        extraVals.push(z.low, z.high);
      }
    }

    // Optional point-in-time P/E price channel (Median P/E & ±1σ * TTM EPS)
    let peSeries = null;
    if (peOverlay && peOverlay.medianPe > 0) {
      const qPts = Array.isArray(peOverlay.points)
        ? peOverlay.points
            .filter((p) => p && p.filedDate && typeof p.eps === 'number' && p.eps > 0)
            .slice()
            .sort((a, b) => String(a.filedDate).localeCompare(String(b.filedDate)))
        : [];
      const fallbackEps = typeof peOverlay.ttmEps === 'number' && peOverlay.ttmEps > 0 ? peOverlay.ttmEps : null;
      const medArr = [];
      const loArr = [];
      const hiArr = [];
      for (let i = 0; i < dates.length; i += 1) {
        const dt = dates[i];
        let eps = fallbackEps;
        if (qPts.length) {
          let matched = null;
          for (let j = 0; j < qPts.length; j += 1) {
            if (qPts[j].filedDate <= dt) matched = qPts[j].eps;
            else break;
          }
          if (matched !== null) eps = matched;
          else eps = qPts[0].eps;
        }
        if (eps && eps > 0) {
          medArr.push(eps * peOverlay.medianPe);
          loArr.push(peOverlay.minus1SigmaPe > 0 ? eps * peOverlay.minus1SigmaPe : null);
          hiArr.push(peOverlay.plus1SigmaPe > 0 ? eps * peOverlay.plus1SigmaPe : null);
        } else {
          medArr.push(null);
          loArr.push(null);
          hiArr.push(null);
        }
      }
      if (medArr.some((v) => v !== null)) {
        peSeries = { medArr, loArr, hiArr };
        const minClose = Math.min(...closes);
        const maxClose = Math.max(...closes);
        for (const v of medArr) {
          if (v !== null && v >= minClose * 0.4 && v <= maxClose * 2.2) extraVals.push(v);
        }
      }
    }

    const allY = closes.concat(extraVals);
    const minY = Math.min(...allY) * 0.96;
    const maxY = Math.max(...allY) * 1.04;

    const sx = (i) => pad.left + (i / (closes.length - 1)) * (W - pad.left - pad.right);
    const sy = (v) => H - pad.bottom - ((v - minY) / (maxY - minY || 1)) * (H - pad.top - pad.bottom);
    const clampY = (v) => Math.max(pad.top, Math.min(H - pad.bottom, sy(v)));

    const svg = svgEl('svg', {
      viewBox: `0 0 ${W} ${H}`,
      class: 'vc-svg-chart',
      role: 'img',
      'aria-label': `Historical close chart for ${record.symbol} in ${record.currency || 'USD'}`
    });

    // Optional P/E ±1σ valuation channel shading & median price line
    if (peSeries) {
      const upperPoly = [];
      const lowerPoly = [];
      const medLine = [];
      for (let i = 0; i < closes.length; i += 1) {
        const x = sx(i).toFixed(1);
        if (peSeries.medArr[i] !== null) {
          medLine.push(`${x},${clampY(peSeries.medArr[i]).toFixed(1)}`);
        }
        if (peSeries.hiArr[i] !== null && peSeries.loArr[i] !== null) {
          upperPoly.push(`${x},${clampY(peSeries.hiArr[i]).toFixed(1)}`);
          lowerPoly.unshift(`${x},${clampY(peSeries.loArr[i]).toFixed(1)}`);
        }
      }
      if (upperPoly.length > 1 && lowerPoly.length > 1) {
        svg.append(
          svgEl('polygon', {
            points: upperPoly.concat(lowerPoly).join(' '),
            fill: 'rgba(44, 82, 130, 0.10)'
          })
        );
        svg.append(
          svgEl('polyline', {
            points: upperPoly.join(' '),
            fill: 'none',
            stroke: '#4a6fa5',
            'stroke-width': 1,
            'stroke-dasharray': '3,3',
            opacity: '0.7'
          })
        );
        svg.append(
          svgEl('polyline', {
            points: lowerPoly.slice().reverse().join(' '),
            fill: 'none',
            stroke: '#4a6fa5',
            'stroke-width': 1,
            'stroke-dasharray': '3,3',
            opacity: '0.7'
          })
        );
      }
      if (medLine.length > 1) {
        svg.append(
          svgEl('polyline', {
            points: medLine.join(' '),
            fill: 'none',
            stroke: '#7c5cbf',
            'stroke-width': 1.6,
            'stroke-dasharray': '4,2'
          })
        );
      }
    }

    // Entry zone shading
    if (zonesResult && zonesResult.zones) {
      zonesResult.zones.forEach((z, idx) => {
        const yTop = sy(z.high);
        const yBot = sy(z.low);
        svg.append(
          svgEl('rect', {
            x: pad.left,
            y: yTop,
            width: W - pad.left - pad.right,
            height: Math.max(2, yBot - yTop),
            fill: idx === 0 ? 'rgba(18, 101, 93, 0.14)' : 'rgba(197, 160, 89, 0.18)'
          })
        );
      });
    }

    // Horizontal grid & price ticks on right axis
    for (let i = 0; i <= 4; i += 1) {
      const val = minY + ((maxY - minY) * i) / 4;
      const y = sy(val);
      svg.append(svgEl('line', { x1: pad.left, y1: y, x2: W - pad.right, y2: y, class: 'vc-svg-grid' }));
      svg.append(svgEl('text', { x: W - pad.right + 6, y: y + 4, class: 'vc-svg-tick' }, val.toFixed(1)));
    }

    // Rolling SMA helper
    const drawSma = (period, stroke) => {
      if (closes.length < period) return;
      const pts = [];
      let sum = 0;
      for (let i = 0; i < closes.length; i += 1) {
        sum += closes[i];
        if (i >= period) sum -= closes[i - period];
        if (i >= period - 1) pts.push(`${sx(i).toFixed(1)},${sy(sum / period).toFixed(1)}`);
      }
      if (pts.length > 1) {
        svg.append(
          svgEl('polyline', {
            points: pts.join(' '),
            fill: 'none',
            stroke,
            'stroke-width': 1.5,
            'stroke-dasharray': period === 200 ? '5,3' : ''
          })
        );
      }
    };
    drawSma(50, '#C5A059');
    drawSma(200, '#5a6e82');

    // Target line
    if (record.target > 0) {
      const ty = sy(record.target);
      svg.append(
        svgEl('line', {
          x1: pad.left,
          y1: ty,
          x2: W - pad.right,
          y2: ty,
          stroke: '#086c59',
          'stroke-width': 1.5,
          'stroke-dasharray': '3,3'
        })
      );
      svg.append(
        svgEl('text', { x: pad.left + 6, y: ty - 4, class: 'vc-svg-quad-label' }, `Target ${record.target.toFixed(2)}`)
      );
    }

    // Price polyline
    const pricePts = closes.map((c, i) => `${sx(i).toFixed(1)},${sy(c).toFixed(1)}`).join(' ');
    svg.append(svgEl('polyline', { points: pricePts, fill: 'none', stroke: '#12655d', 'stroke-width': 2.4 }));

    // X-axis date labels (start, mid, end)
    [0, Math.floor((dates.length - 1) / 2), dates.length - 1].forEach((idx) => {
      svg.append(
        svgEl('text', { x: sx(idx), y: H - 10, 'text-anchor': idx === 0 ? 'start' : idx === dates.length - 1 ? 'end' : 'middle', class: 'vc-svg-tick' }, dates[idx])
      );
    });

    const legendText =
      `${closes.length} daily closes (${record.currency || 'USD'}) · Teal: Close · Gold: SMA-50 · Slate dashed: SMA-200` +
      (peSeries
        ? ` · Purple dashed: Median P/E (${peOverlay.medianPe}x) & ±1σ (${peOverlay.minus1SigmaPe}x–${peOverlay.plus1SigmaPe}x) channel.`
        : ' · Shaded bands: Reference entry zones.');

    container.append(svg, make('div', 'vc-chart-legend', legendText));
  }

  // -------------------------------------------------------------------------
  // 4. Historical P/E Bands Chart (Quarterly Rolling 10-Q TTM w/ ±1σ OR Annual 10-K)
  // -------------------------------------------------------------------------
  function renderValuationBandsChart(container, peStats, currentPe, importedPe5) {
    container.replaceChildren();
    if (!peStats || !peStats.points || peStats.points.length < 2) {
      container.append(
        make(
          'p',
          'vc-muted',
          (peStats && peStats.note) || 'Fetch SEC EDGAR facts and 5-year price history to calculate point-in-time historical P/E bands.'
        )
      );
      return;
    }

    const pts = peStats.points;
    const isQuarterly = peStats.frequency === 'quarterly-rolling-ttm' && pts.length >= 4;
    const W = 680;
    const H = 206;
    const pad = { top: 18, right: 74, bottom: 30, left: 38 };

    const vals = pts.map((p) => p.pe);
    if (currentPe > 0) vals.push(currentPe);
    if (peStats.plus1SigmaPe > 0) vals.push(peStats.plus1SigmaPe);
    if (peStats.minus1SigmaPe > 0) vals.push(peStats.minus1SigmaPe);
    const minY = Math.max(0, Math.min(...vals) * 0.85);
    const maxY = Math.max(...vals, importedPe5 || 0) * 1.12;
    const sy = (v) => H - pad.bottom - ((v - minY) / (maxY - minY || 1)) * (H - pad.top - pad.bottom);

    const svg = svgEl('svg', {
      viewBox: `0 0 ${W} ${H}`,
      class: 'vc-svg-chart',
      role: 'img',
      'aria-label': isQuarterly
        ? 'Quarterly rolling 10-Q TTM P/E valuation bands with median and ±1 standard deviation channel'
        : 'Point-in-time annual P/E history compared to average'
    });

    // Horizontal gridlines & left axis ticks
    for (let i = 0; i <= 3; i += 1) {
      const v = minY + ((maxY - minY) * i) / 3;
      const y = sy(v);
      svg.append(svgEl('line', { x1: pad.left, y1: y, x2: W - pad.right, y2: y, class: 'vc-svg-grid' }));
      svg.append(svgEl('text', { x: pad.left - 6, y: y + 3, 'text-anchor': 'end', class: 'vc-svg-tick' }, `${v.toFixed(0)}x`));
    }

    if (isQuarterly) {
      const sx = (i) => pad.left + (i / (pts.length - 1)) * (W - pad.left - pad.right);

      // ±1σ shaded band
      if (peStats.minus1SigmaPe > 0 && peStats.plus1SigmaPe > 0) {
        const yTop = sy(peStats.plus1SigmaPe);
        const yBot = sy(peStats.minus1SigmaPe);
        svg.append(
          svgEl('rect', {
            x: pad.left,
            y: yTop,
            width: W - pad.left - pad.right,
            height: Math.max(2, yBot - yTop),
            fill: 'rgba(18, 101, 93, 0.11)'
          })
        );
        svg.append(svgEl('line', { x1: pad.left, y1: yTop, x2: W - pad.right, y2: yTop, stroke: '#5a6e82', 'stroke-width': 1, 'stroke-dasharray': '3,3' }));
        svg.append(svgEl('line', { x1: pad.left, y1: yBot, x2: W - pad.right, y2: yBot, stroke: '#5a6e82', 'stroke-width': 1, 'stroke-dasharray': '3,3' }));
        svg.append(svgEl('text', { x: W - pad.right + 4, y: yTop + 3, class: 'vc-svg-tick' }, `+1σ ${peStats.plus1SigmaPe}x`));
        svg.append(svgEl('text', { x: W - pad.right + 4, y: yBot + 3, class: 'vc-svg-tick' }, `-1σ ${peStats.minus1SigmaPe}x`));
      }

      // Median P/E reference line
      if (peStats.medianPe > 0) {
        const my = sy(peStats.medianPe);
        svg.append(svgEl('line', { x1: pad.left, y1: my, x2: W - pad.right, y2: my, stroke: '#C5A059', 'stroke-width': 1.8, 'stroke-dasharray': '5,3' }));
        svg.append(svgEl('text', { x: W - pad.right + 4, y: my + 3, class: 'vc-svg-tick' }, `Med ${peStats.medianPe}x`));
      }

      // Current P/E horizontal line
      if (currentPe > 0) {
        const cy = sy(currentPe);
        svg.append(svgEl('line', { x1: pad.left, y1: cy, x2: W - pad.right, y2: cy, stroke: '#12655d', 'stroke-width': 2 }));
        svg.append(svgEl('text', { x: W - pad.right + 4, y: cy + 3, class: 'vc-svg-quad-label' }, `Now ${currentPe.toFixed(1)}x`));
      }

      // Rolling TTM P/E polyline + markers
      const linePts = pts.map((p, i) => `${sx(i).toFixed(1)},${sy(p.pe).toFixed(1)}`).join(' ');
      svg.append(svgEl('polyline', { points: linePts, fill: 'none', stroke: '#2c5282', 'stroke-width': 2.2 }));
      pts.forEach((p, i) => {
        const dot = svgEl('circle', {
          cx: sx(i),
          cy: sy(p.pe),
          r: 3.5,
          fill: '#2c5282',
          stroke: '#ffffff',
          'stroke-width': 1.2
        });
        dot.append(svgEl('title', {}, `${p.label} (filed ${p.filedDate}): ${p.pe.toFixed(1)}x (Price ${p.price.toFixed(2)} / TTM EPS ${p.eps.toFixed(2)})`));
        svg.append(dot);
      });

      // X-axis quarter ticks (up to 5 evenly spaced)
      const step = Math.max(1, Math.floor((pts.length - 1) / 4));
      for (let i = 0; i < pts.length; i += step) {
        svg.append(
          svgEl(
            'text',
            { x: sx(i), y: H - 10, 'text-anchor': i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle', class: 'vc-svg-tick' },
            pts[i].label
          )
        );
      }
      if ((pts.length - 1) % step !== 0) {
        const last = pts.length - 1;
        svg.append(svgEl('text', { x: sx(last), y: H - 10, 'text-anchor': 'end', class: 'vc-svg-tick' }, pts[last].label));
      }
    } else {
      // Annual 10-K filing-aligned bar chart fallback
      const barSpace = (W - pad.left - pad.right) / pts.length;
      pts.forEach((p, idx) => {
        const bx = pad.left + idx * barSpace + barSpace * 0.2;
        const bw = Math.max(18, barSpace * 0.6);
        const by = sy(p.pe);
        svg.append(
          svgEl('rect', {
            x: bx,
            y: by,
            width: bw,
            height: Math.max(2, H - pad.bottom - by),
            rx: 4,
            fill: '#2c5282'
          })
        );
        svg.append(
          svgEl('text', { x: bx + bw / 2, y: by - 5, 'text-anchor': 'middle', class: 'vc-svg-tick' }, `${p.pe.toFixed(1)}x`)
        );
        svg.append(
          svgEl('text', { x: bx + bw / 2, y: H - 10, 'text-anchor': 'middle', class: 'vc-svg-tick' }, p.label || `FY${p.fiscalYear}`)
        );
      });

      if (peStats.averagePe > 0) {
        const ay = sy(peStats.averagePe);
        svg.append(svgEl('line', { x1: pad.left, y1: ay, x2: W - pad.right, y2: ay, stroke: '#C5A059', 'stroke-width': 2, 'stroke-dasharray': '4,3' }));
        svg.append(svgEl('text', { x: W - pad.right + 4, y: ay + 4, class: 'vc-svg-tick' }, `Avg ${peStats.averagePe}x`));
      }
      if (currentPe > 0) {
        const cy = sy(currentPe);
        svg.append(svgEl('line', { x1: pad.left, y1: cy, x2: W - pad.right, y2: cy, stroke: '#12655d', 'stroke-width': 2 }));
        svg.append(svgEl('text', { x: W - pad.right + 4, y: cy + 4, class: 'vc-svg-quad-label' }, `Now ${currentPe.toFixed(1)}x`));
      }
    }

    const statsSummary = isQuarterly
      ? `Median ${peStats.medianPe}x · Avg ${peStats.averagePe}x · ±1σ [${peStats.minus1SigmaPe}x – ${peStats.plus1SigmaPe}x] · ${peStats.note}. Distinct from imported 5Y avg P/E (${importedPe5 != null ? importedPe5 + 'x' : 'n/a'}).`
      : `Recalculated (${peStats.note}). Distinct from imported 5Y avg P/E (${importedPe5 != null ? importedPe5 + 'x' : 'n/a'}).`;

    container.append(svg, make('div', 'vc-chart-legend', statsSummary));

    // Accessible point-in-time data table
    const det = make('details', 'vc-chart-table-wrap');
    det.append(make('summary', '', `View point-in-time P/E samples (${pts.length} ${isQuarterly ? 'quarters' : 'fiscal years'})`));
    const wrap = make('div', 'vc-table-scroll');
    const tbl = make('table', 'vc-mini-table');
    tbl.innerHTML = '<thead><tr><th>Period</th><th>Filed Date</th><th>Close</th><th>EPS</th><th>P/E</th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const p of pts.slice().reverse()) {
      const tr = document.createElement('tr');
      tr.append(
        make('td', '', p.label || `FY${p.fiscalYear}`),
        make('td', '', p.filedDate || '—'),
        make('td', '', p.price != null ? p.price.toFixed(2) : '—'),
        make('td', '', p.eps != null ? p.eps.toFixed(2) : '—'),
        make('td', '', `${p.pe.toFixed(1)}x`)
      );
      tb.append(tr);
    }
    tbl.append(tb);
    wrap.append(tbl);
    det.append(wrap);
    container.append(det);
  }

  // -------------------------------------------------------------------------
  // 5. Pairwise Return Correlation Matrix Heatmap (Compare View)
  // -------------------------------------------------------------------------
  function renderCorrelationHeatmap(container, corrData) {
    container.replaceChildren();
    if (!corrData || !Array.isArray(corrData.symbols) || corrData.symbols.length < 2) {
      container.append(make('p', 'vc-muted', 'Select at least 2 symbols with daily price history to compute pairwise return correlations.'));
      return;
    }

    const { symbols, matrix, highPairs, minOverlap } = corrData;
    const hasAnyPair = matrix.some((row, i) => row.some((v, j) => i !== j && v !== null));
    if (!hasAnyPair) {
      container.append(
        make(
          'p',
          'vc-muted',
          `Need at least ${minOverlap || 30} overlapping daily closes across selected instruments. Click "Refresh Prices" to populate daily history.`
        )
      );
      return;
    }

    const wrap = make('div', 'vc-table-scroll');
    const tbl = make('table', 'vc-mini-table vc-corr-table');
    tbl.setAttribute('aria-label', 'Pairwise daily return correlation matrix');
    const thead = tbl.createTHead();
    const hRow = thead.insertRow();
    hRow.append(make('th', '', 'Pair (1Y Daily r)'));
    for (const s of symbols) hRow.append(make('th', '', s));

    const tb = tbl.createTBody();
    for (let i = 0; i < symbols.length; i += 1) {
      const tr = tb.insertRow();
      tr.append(make('td', '', symbols[i]));
      for (let j = 0; j < symbols.length; j += 1) {
        const v = matrix[i][j];
        const td = tr.insertCell();
        if (i === j) {
          td.textContent = '1.00';
          td.className = 'vc-corr-diag';
        } else if (v === null || v === undefined) {
          td.textContent = '—';
          td.title = `Fewer than ${minOverlap || 30} overlapping trading sessions`;
        } else {
          td.textContent = v.toFixed(2);
          td.className = v >= 0.75 ? 'vc-corr-high' : v <= 0.25 ? 'vc-corr-low' : 'vc-corr-mid';
          td.title = `${symbols[i]} vs ${symbols[j]}: r = ${v.toFixed(2)}`;
        }
      }
    }
    wrap.append(tbl);
    container.append(wrap);

    if (Array.isArray(highPairs) && highPairs.length) {
      const pairsStr = highPairs
        .slice(0, 5)
        .map((p) => `${p.a} ↔ ${p.b} (${p.r.toFixed(2)})`)
        .join(', ');
      const warn = make(
        'div',
        'vc-callout-peak',
        `High return correlation (r ≥ 0.75): ${pairsStr}. Owning highly correlated names can concentrate the same macro/factor bet.`
      );
      container.append(warn);
    } else {
      container.append(
        make(
          'div',
          'vc-chart-legend',
          'No pairs exceed r = 0.75 across overlapping trading sessions. Amber ≥ 0.75 (crowded overlap) · Teal ≤ 0.25 (diversifying).'
        )
      );
    }
  }

  // -------------------------------------------------------------------------
  // 6. U.S. Electricity Thesis 2030 Trajectory Chart (TWh Generation ONLY)
  // -------------------------------------------------------------------------
  function renderThesisChart(container, annualSeries, trajectory) {
    container.replaceChildren();
    const W = 720;
    const H = 260;
    const pad = { top: 24, right: 32, bottom: 38, left: 64 };

    const years = Array.from(
      new Set([
        ...annualSeries.map((a) => a.year),
        ...trajectory.projection.map((p) => p.year)
      ])
    ).sort((a, b) => a - b);

    const maxTWh = Math.max(
      ...annualSeries.map((a) => a.generationTWh),
      ...trajectory.projection.map((p) => p.requiredTWh)
    ) * 1.08;
    const minTWh = 3500;

    const sx = (yr) => pad.left + ((yr - years[0]) / (years[years.length - 1] - years[0] || 1)) * (W - pad.left - pad.right);
    const sy = (v) => H - pad.bottom - ((v - minTWh) / (maxTWh - minTWh || 1)) * (H - pad.top - pad.bottom);

    const svg = svgEl('svg', {
      viewBox: `0 0 ${W} ${H}`,
      class: 'vc-svg-chart',
      role: 'img',
      'aria-label': `U.S. annual electricity generation in TWh versus ${trajectory.pathLabel}`
    });

    for (let i = 0; i <= 4; i += 1) {
      const val = minTWh + ((maxTWh - minTWh) * i) / 4;
      const y = sy(val);
      svg.append(svgEl('line', { x1: pad.left, y1: y, x2: W - pad.right, y2: y, class: 'vc-svg-grid' }));
      svg.append(svgEl('text', { x: pad.left - 8, y: y + 4, 'text-anchor': 'end', class: 'vc-svg-tick' }, `${Math.round(val).toLocaleString()} TWh`));
    }

    // Required trajectory dashed line
    const reqPts = trajectory.projection.map((p) => `${sx(p.year).toFixed(1)},${sy(p.requiredTWh).toFixed(1)}`).join(' ');
    svg.append(svgEl('polyline', { points: reqPts, fill: 'none', stroke: '#C5A059', 'stroke-width': 2.4, 'stroke-dasharray': '6,4' }));

    // Observed actual/estimated series solid line + dots
    const obsPts = annualSeries.map((a) => `${sx(a.year).toFixed(1)},${sy(a.generationTWh).toFixed(1)}`).join(' ');
    svg.append(svgEl('polyline', { points: obsPts, fill: 'none', stroke: '#12655d', 'stroke-width': 2.8 }));

    for (const a of annualSeries) {
      svg.append(
        svgEl('circle', {
          cx: sx(a.year),
          cy: sy(a.generationTWh),
          r: 4,
          fill: a.status === 'reported' ? '#12655d' : '#ffffff',
          stroke: '#12655d',
          'stroke-width': 2
        })
      );
    }

    // 2030 target endpoint label
    const lastP = trajectory.projection[trajectory.projection.length - 1];
    svg.append(
      svgEl(
        'text',
        { x: sx(lastP.year) - 4, y: sy(lastP.requiredTWh) - 8, 'text-anchor': 'end', class: 'vc-svg-quad-label' },
        `2030 Path: ${lastP.requiredTWh.toLocaleString()} TWh (${trajectory.cagrPct}% CAGR)`
      )
    );

    years.forEach((yr, idx) => {
      if (idx % 2 === 0 || idx === years.length - 1) {
        svg.append(svgEl('text', { x: sx(yr), y: H - 12, 'text-anchor': 'middle', class: 'vc-svg-tick' }, String(yr)));
      }
    });

    const legend = make(
      'div',
      'vc-chart-legend',
      'Units: Annual U.S. utility-scale net generation in TWh (strictly separated from installed GW and battery GWh below). Solid teal = EIA observed; dashed gold = selected 2030 path.'
    );
    container.append(svg, legend);
  }

  // -------------------------------------------------------------------------
  // 7. Business Segment Mix Chart (Top-Line Revenue % vs Bottom-Line Profit %)
  // -------------------------------------------------------------------------
  const SEGMENT_PALETTE = ['#12655d', '#1e3a5f', '#c5a059', '#3b7a57', '#6d5b97', '#b06d2c'];

  function renderSegmentMixChart(container, segments, options) {
    container.replaceChildren();
    const opts = options || {};
    const compact = Boolean(opts.compact);
    const list = Array.isArray(segments) ? segments : [];

    if (!list.length) {
      container.append(make('div', 'vc-muted', 'No structured segment breakdown available yet.'));
      return;
    }

    const revSegs = list.filter((s) => typeof s.revenueSharePct === 'number' && s.revenueSharePct > 0);
    const profSegs = list.filter((s) => typeof s.profitSharePct === 'number');
    const posProfSegs = profSegs.filter((s) => s.profitSharePct > 0);
    const negProfSegs = profSegs.filter((s) => s.profitSharePct < 0);

    if (compact) {
      if (!revSegs.length) {
        container.append(
          make('div', 'vc-seg-pre-rev', 'Pre-revenue / Development Stage — see Business Page for planned verticals & cost structure.')
        );
        return;
      }
      const totalRev = revSegs.reduce((a, b) => a + b.revenueSharePct, 0) || 100;
      const bar = make('div', 'vc-seg-bar vc-seg-bar-compact');
      bar.setAttribute('role', 'img');
      bar.setAttribute(
        'aria-label',
        'Top-line revenue mix: ' + revSegs.map((s) => `${s.name} ${s.revenueSharePct}%`).join(', ')
      );
      const legend = make('div', 'vc-seg-legend vc-seg-legend-compact');

      list.forEach((seg, idx) => {
        const color = SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length];
        if (typeof seg.revenueSharePct === 'number' && seg.revenueSharePct > 0) {
          const slice = make('div', 'vc-seg-slice');
          slice.style.width = `${(seg.revenueSharePct / totalRev) * 100}%`;
          slice.style.background = color;
          slice.title = `${seg.name}: ${seg.revenueSharePct}% of revenue`;
          bar.append(slice);
        }
        const item = make('span', 'vc-seg-leg-item');
        const dot = make('span', 'vc-seg-dot');
        dot.style.background = color;
        const shortName = seg.name.split('(')[0].trim();
        const revTxt = typeof seg.revenueSharePct === 'number' ? `${seg.revenueSharePct}%` : 'Eq/Pre';
        item.append(dot, document.createTextNode(`${shortName} ${revTxt}`));
        legend.append(item);
      });
      container.append(bar, legend);
      return;
    }

    // Full mode: Top-Line Revenue Contribution vs Bottom-Line Operating/Profit Contribution
    const wrap = make('div', 'vc-seg-full');
    const barsGrid = make('div', 'vc-seg-bars-grid');

    // A. Top-Line Revenue Bar
    const revBox = make('div', 'vc-seg-bar-block');
    revBox.append(make('div', 'vc-seg-bar-title', 'Top-Line Contribution (% of Revenue)'));
    if (revSegs.length) {
      const totalRev = revSegs.reduce((a, b) => a + b.revenueSharePct, 0) || 100;
      const bar = make('div', 'vc-seg-bar');
      bar.setAttribute('role', 'img');
      bar.setAttribute(
        'aria-label',
        'Top-line revenue mix: ' + revSegs.map((s) => `${s.name} ${s.revenueSharePct}%`).join(', ')
      );
      list.forEach((seg, idx) => {
        if (typeof seg.revenueSharePct !== 'number' || seg.revenueSharePct <= 0) return;
        const color = SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length];
        const pct = (seg.revenueSharePct / totalRev) * 100;
        const slice = make('div', 'vc-seg-slice', seg.revenueSharePct >= 12 ? `${seg.revenueSharePct}%` : '');
        slice.style.width = `${pct}%`;
        slice.style.background = color;
        slice.title = `${seg.name}: ${seg.revenueSharePct}% of revenue`;
        bar.append(slice);
      });
      revBox.append(bar);
    } else {
      revBox.append(
        make('div', 'vc-seg-pre-rev', 'Pre-revenue / development-stage business — no commercial segment revenue split yet.')
      );
    }
    barsGrid.append(revBox);

    // B. Bottom-Line Profit / Operating Contribution Bar
    const profBox = make('div', 'vc-seg-bar-block');
    profBox.append(
      make(
        'div',
        'vc-seg-bar-title',
        negProfSegs.length
          ? 'Bottom-Line Contribution (% of Segment Profit · Excl. Loss Drags Shown Below)'
          : 'Bottom-Line Contribution (% of Segment Profit / EBITDA)'
      )
    );
    if (posProfSegs.length) {
      const totalPos = posProfSegs.reduce((a, b) => a + b.profitSharePct, 0) || 100;
      const bar = make('div', 'vc-seg-bar');
      bar.setAttribute('role', 'img');
      bar.setAttribute(
        'aria-label',
        'Bottom-line profit mix: ' + profSegs.map((s) => `${s.name} ${s.profitSharePct}%`).join(', ')
      );
      list.forEach((seg, idx) => {
        if (typeof seg.profitSharePct !== 'number' || seg.profitSharePct <= 0) return;
        const color = SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length];
        const widthPct = (seg.profitSharePct / totalPos) * 100;
        const slice = make('div', 'vc-seg-slice', widthPct >= 14 ? `${seg.profitSharePct}%` : '');
        slice.style.width = `${widthPct}%`;
        slice.style.background = color;
        slice.title = `${seg.name}: ${seg.profitSharePct}% of net segment profit`;
        bar.append(slice);
      });
      profBox.append(bar);
    } else {
      profBox.append(
        make(
          'div',
          'vc-seg-pre-rev',
          'Segment operating profit split is not disclosed or business is pre-profit / private.'
        )
      );
    }
    barsGrid.append(profBox);
    wrap.append(barsGrid);

    // Loss-making / Investment Drag Callout (honest visual treatment for negative profit contributors)
    if (negProfSegs.length) {
      const dragBox = make('div', 'vc-callout-peak');
      dragBox.style.marginTop = '10px';
      const dragText = negProfSegs
        .map((s) => `${s.name} (${s.profitSharePct}% of net segment profit — ${s.marginLabel || 'Loss-making'})`)
        .join('; ');
      dragBox.append(
        make('strong', '', 'Loss / Investment Drag: '),
        document.createTextNode(
          `${dragText}. Profitable core segments therefore contribute >100% of consolidated net segment profit.`
        )
      );
      wrap.append(dragBox);
    }

    // Color-coded legend pairing Rev % and Profit % per segment
    const legend = make('div', 'vc-seg-legend');
    list.forEach((seg, idx) => {
      const color = SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length];
      const item = make('span', 'vc-seg-leg-item');
      const dot = make('span', 'vc-seg-dot');
      dot.style.background = color;
      const revStr = typeof seg.revenueSharePct === 'number' ? `Rev ${seg.revenueSharePct}%` : 'Pre-rev';
      const profStr =
        typeof seg.profitSharePct === 'number'
          ? ` · Profit ${seg.profitSharePct > 0 ? '' : ''}${seg.profitSharePct}%`
          : '';
      item.append(dot, document.createTextNode(`${seg.name} (${revStr}${profStr})`));
      legend.append(item);
    });
    wrap.append(legend);
    container.append(wrap);
  }

  // -------------------------------------------------------------------------
  // 8. Backtest Equity Curve (Strategy Net of Costs vs Benchmark + IS/OOS Split)
  // -------------------------------------------------------------------------
  function renderBacktestCurveChart(container, backtest) {
    container.replaceChildren();
    if (!backtest || !backtest.valid || !Array.isArray(backtest.equityCurve) || backtest.equityCurve.length < 2) {
      container.append(make('p', 'vc-muted', 'Run a valid backtest to plot the cumulative equity curve.'));
      return;
    }

    const pts = backtest.equityCurve;
    const W = 720;
    const H = 232;
    const pad = { top: 20, right: 78, bottom: 32, left: 46 };
    const hasBench = pts.every((p) => typeof p.benchmark === 'number');

    const vals = pts.map((p) => p.strategy);
    if (hasBench) {
      for (const p of pts) vals.push(p.benchmark);
    }
    const minY = Math.min(...vals, 100) * 0.96;
    const maxY = Math.max(...vals, 100) * 1.04;
    const sx = (i) => pad.left + (i / (pts.length - 1)) * (W - pad.left - pad.right);
    const sy = (v) => H - pad.bottom - ((v - minY) / (maxY - minY || 1)) * (H - pad.top - pad.bottom);

    const svg = svgEl('svg', {
      viewBox: `0 0 ${W} ${H}`,
      class: 'vc-svg-chart',
      role: 'img',
      'aria-label': `Backtest cumulative equity curve (indexed to 100) for ${backtest.strategy.label}`
    });

    // Horizontal gridlines & ticks
    for (let i = 0; i <= 4; i += 1) {
      const v = minY + ((maxY - minY) * i) / 4;
      const y = sy(v);
      svg.append(svgEl('line', { x1: pad.left, y1: y, x2: W - pad.right, y2: y, class: 'vc-svg-grid' }));
      svg.append(svgEl('text', { x: pad.left - 6, y: y + 3, 'text-anchor': 'end', class: 'vc-svg-tick' }, v.toFixed(0)));
    }

    // 100 baseline
    const y100 = sy(100);
    svg.append(svgEl('line', { x1: pad.left, y1: y100, x2: W - pad.right, y2: y100, class: 'vc-svg-axis-zero' }));

    // Out-of-Sample shaded region & vertical split divider
    const splitIdx = backtest.splitDate ? pts.findIndex((p) => p.date >= backtest.splitDate) : -1;
    if (splitIdx > 0 && splitIdx < pts.length - 1) {
      const xSplit = sx(splitIdx);
      svg.append(
        svgEl('rect', {
          x: xSplit,
          y: pad.top,
          width: W - pad.right - xSplit,
          height: H - pad.top - pad.bottom,
          fill: 'rgba(197, 160, 89, 0.09)'
        })
      );
      svg.append(
        svgEl('line', {
          x1: xSplit,
          y1: pad.top,
          x2: xSplit,
          y2: H - pad.bottom,
          stroke: '#C5A059',
          'stroke-width': 1.5,
          'stroke-dasharray': '4,3'
        })
      );
      svg.append(
        svgEl('text', { x: xSplit + 4, y: pad.top + 11, class: 'vc-svg-tick', fill: '#a65416' }, `OOS (${backtest.splitDate})`)
      );
    }

    // Benchmark curve
    if (hasBench) {
      const bLine = pts.map((p, i) => `${sx(i).toFixed(1)},${sy(p.benchmark).toFixed(1)}`).join(' ');
      svg.append(svgEl('polyline', { points: bLine, fill: 'none', stroke: '#C5A059', 'stroke-width': 1.8, 'stroke-dasharray': '5,3' }));
      const bLast = pts[pts.length - 1].benchmark;
      svg.append(
        svgEl('text', { x: W - pad.right + 5, y: sy(bLast) + 3, class: 'vc-svg-tick' }, `${backtest.params.benchmarkSymbol} ${bLast.toFixed(0)}`)
      );
    }

    // Strategy curve (net of transaction costs)
    const sLine = pts.map((p, i) => `${sx(i).toFixed(1)},${sy(p.strategy).toFixed(1)}`).join(' ');
    svg.append(svgEl('polyline', { points: sLine, fill: 'none', stroke: '#12655d', 'stroke-width': 2.4 }));
    const sLast = pts[pts.length - 1].strategy;
    svg.append(svgEl('text', { x: W - pad.right + 5, y: sy(sLast) + 3, class: 'vc-svg-quad-label' }, `Net ${sLast.toFixed(0)}`));

    // X-axis date ticks
    const step = Math.max(1, Math.floor((pts.length - 1) / 4));
    for (let i = 0; i < pts.length; i += step) {
      svg.append(
        svgEl(
          'text',
          { x: sx(i), y: H - 10, 'text-anchor': i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle', class: 'vc-svg-tick' },
          pts[i].date.slice(0, 7)
        )
      );
    }
    if ((pts.length - 1) % step !== 0) {
      const last = pts.length - 1;
      svg.append(svgEl('text', { x: sx(last), y: H - 10, 'text-anchor': 'end', class: 'vc-svg-tick' }, pts[last].date.slice(0, 7)));
    }

    container.append(svg);
    container.append(
      make(
        'div',
        'vc-chart-legend',
        `Indexed to 100 (${pts[0].date} → ${pts[pts.length - 1].date}) · Solid teal: Strategy net of ${backtest.params.costBps} bps one-way cost` +
          (hasBench ? ` · Dashed gold: ${backtest.params.benchmarkSymbol} benchmark` : '') +
          (backtest.splitDate ? ` · Shaded right: Out-of-Sample from ${backtest.splitDate}` : '')
      )
    );
  }

  return {
    SEGMENT_PALETTE,
    renderDrawdownHeatmap,
    renderValuationScatter,
    renderPriceChart,
    renderValuationBandsChart,
    renderCorrelationHeatmap,
    renderThesisChart,
    renderSegmentMixChart,
    renderBacktestCurveChart
  };
});
