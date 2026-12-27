/* Local cross-sectional analysis. Input is the current filtered buildRow output. */
(function () {
  'use strict';
  const metrics = {
    dayMove: 'Close-to-close return',
    gap: 'Distance from 200D average',
    discount: 'P/E discount vs own 5Y average',
    off: 'Drawdown from verified high'
  };
  function dateOK(s) {
    return typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
      Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
  }
  function period(r, metric) {
    if (!dateOK(r.date)) return '';
    if (metric !== 'dayMove') return r.date;
    return dateOK(r.previousDate) && r.previousDate < r.date ? r.date + ' / ' + r.previousDate : '';
  }
  function summarize(rows, by, metric, exclude, selected) {
    const periods = new Set();
    const groups = new Map();
    for (const r of rows) {
      const name = by === 'all' ? 'All filtered stocks' : String(r[by] || '').trim() || 'Unclassified';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(r);
      const key = period(r, metric);
      if (key && Number.isFinite(r[metric])) periods.add(key);
    }
    const choices = Array.from(periods).sort().reverse();
    const key = periods.has(selected) ? selected : choices[0];
    const results = Array.from(groups, ([name, members]) => {
      const eligible = members.filter(r => period(r, metric) === key && Number.isFinite(r[metric]))
        .sort((a,b) => Math.abs(b[metric]) - Math.abs(a[metric]) || a.symbol.localeCompare(b.symbol));
      const removed = exclude ? eligible.shift() : null;
      const values = eligible.map(r => r[metric]).sort((a,b) => a-b);
      const n = values.length;
      const median = n ? (values[Math.floor(n/2)] + values[Math.floor((n-1)/2)]) / 2 : null;
      const mean = n ? values.reduce((a,b) => a+b,0) / n : null;
      const positive = values.filter(v => v > 0).length;
      return {name, members, eligible, removed, median, mean, positive, n};
    }).sort((a,b) => (b.median ?? -Infinity) - (a.median ?? -Infinity) || a.name.localeCompare(b.name));
    return {choices, key, results};
  }
  const pct = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%';
  const ui = {by:'all', metric:'discount', exclude:false};
  function render(box, rows, open) {
    function add(parent, tag, label, cls) {
      const node = document.createElement(tag);
      node.textContent = label;
      if (cls) node.className = cls;
      parent.append(node);
      return node;
    }
    const panel = add(box,'div','','vc-detail-card');
    add(panel,'h3','Peer Lab');
    const controls = add(panel,'div','');
    controls.style.cssText = 'display:flex;flex-wrap:wrap;gap:12px;align-items:end';
    function picker(title, values, current, change) {
      const label = add(controls,'label',title);
      label.style.maxWidth = '100%';
      const select = add(label,'select','','vc-select');
      select.style.cssText = 'display:block;max-width:100%;margin-top:4px';
      for (const [value,name] of Object.entries(values)) add(select,'option',name).value = value;
      select.value = current;
      select.onchange = () => { change(select.value); draw(); };
      return select;
    }
    let chosen;
    picker('Group by',{sector:'Sector',theme:'Theme',currency:'Currency',all:'All filtered stocks'},ui.by,v => ui.by=v);
    picker('Metric',metrics,ui.metric,v => { ui.metric=v; chosen=undefined; });
    const dates = picker('Price period',{},'',v => chosen=v);
    const label = add(controls,'label','');
    const check = add(label,'input','');
    check.type='checkbox';
    check.checked=ui.exclude;
    check.onchange=() => { ui.exclude=check.checked; draw(); };
    label.append(' Exclude largest absolute value per group');
    const output = add(panel,'div','');
    output.setAttribute('aria-live','polite');
    function draw() {
      const {choices,results} = summarize(rows,ui.by,ui.metric,ui.exclude,chosen);
      dates.replaceChildren();
      for (const key of choices) add(dates,'option',key.split(' / ').reverse().join(' → ')).value=key;
      if (chosen) dates.value=chosen;
      dates.disabled=!choices.length;
      output.replaceChildren();
      if (!choices.length) {
        add(output,'p',rows.length ? 'No comparable dated values. Refresh prices or choose another metric.' : 'No stocks match the current filters.');
        return;
      }
      add(output,'p',rows.length+' filtered stocks · Equal weight, local currency. Coverage counts included stocks over all group members. Expand a group to inspect omissions.' +
        (ui.metric==='discount' ? ' Positive means cheaper than its own history. Earnings inputs may have different reporting dates.' : ''),'vc-muted');
      for (const g of results) {
        const item = add(output,'details','');
        item.style.cssText='padding:14px 0;border-top:1px solid var(--vc-border)';
        const title = add(item,'summary','');
        title.style.cssText='cursor:pointer;overflow-wrap:anywhere';
        add(title,'strong',g.name+' · '+g.n+'/'+g.members.length);
        add(title,'span','   Median '+pct(g.median)+'   ·   Mean '+pct(g.mean));
        if (g.n && ui.metric!=='off') {
          add(title,'span',' · '+g.positive+'/'+g.n+' above zero');
          const bar=add(title,'div','');
          bar.style.cssText='height:5px;margin-top:9px;border-radius:4px;background:var(--vc-border)';
          add(bar,'div','').style.cssText='height:100%;background:var(--vc-accent);width:'+100*g.positive/g.n+'%';
        }
        if (g.removed) add(title,'small',' · Removed '+g.removed.symbol+' '+pct(g.removed[ui.metric]));
        for (const r of [...g.eligible,...g.members.filter(m => !g.eligible.includes(m))]) {
          const line=add(item,'div','','vc-between');
          line.style.marginTop='8px';
          const button=add(line,'button',r.symbol,'vc-btn vc-btn-sm');
          button.type='button';
          button.onclick=()=>open(r.symbol);
          const reason=g.eligible.includes(r) ? pct(r[ui.metric]) : r===g.removed ? 'Excluded by toggle' :
            !Number.isFinite(r[ui.metric]) ? 'Missing metric' : period(r,ui.metric) || 'Invalid or missing dates';
          add(line,'span',reason,'vc-muted');
        }
      }
    }
    draw();
  }
  if (typeof module !== 'undefined') module.exports={summarize,render};
  else window.VidenPeers={render};
})();
