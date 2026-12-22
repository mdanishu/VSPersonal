'use strict';
const el=id=>document.getElementById(id);
const make=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node};
const key='viden.capital.v1';
function restore(){try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}}
let state=restore()||{lists:[{name:'My watchlist',symbols:[]}],data:{},index:0};
const current=()=>state.lists[state.index];
const shared=['symbol','price','date'];
const views={
  Overview:['symbol','rank','currency','price','off','pe','pe5','forward','rsi','rating','date','asOf','name'],
  Entries:['symbol','currency','price','initial','aggressive','risk','researchDate','target','distance'],
  Research:['symbol','signal','rating','verdict','assessment','researchDate','theme'],
  Valuation:[...shared,'ath','off','upside','pe','pe5','discount','forward','peg','ps','ev','asOf'],
  Financials:['symbol','growth','epsGrowth','fcf','debt','margin','roic','asOf','source'],
  Technical:[...shared,'low52','high52','rsi','ma20','ma50','ma200','gap','priceSource'],
  Targets:[...shared,'target','distance','note']
};
const titles={name:'Company',rank:'Rank',theme:'Theme',currency:'CCY',rating:'Rating /10',signal:'Snapshot signal',initial:'Initial · snapshot',aggressive:'Aggressive · snapshot',risk:'Risk',researchDate:'Research date',assessment:'Snapshot trend',verdict:'Snapshot health',low52:'52w low',high52:'52w high',symbol:'Symbol',price:'Price',date:'Price date',off:'vs ATH',pe:'P/E',pe5:'5Y avg P/E',forward:'Fwd P/E',rsi:'RSI 14',target:'Target',distance:'vs target',ath:'ATH',upside:'To ATH',discount:'P/E discount',peg:'PEG',ps:'P/S',ev:'EV/EBITDA',growth:'Revenue YoY',epsGrowth:'EPS YoY',fcf:'FCF yield',debt:'Debt/EBITDA',margin:'Operating margin',roic:'ROIC',asOf:'Metrics date',source:'Metrics source',ma20:'SMA 20',ma50:'SMA 50',ma200:'SMA 200',gap:'vs SMA 200',priceSource:'Price source',note:'Research note'};
const percentages='off upside distance discount growth epsGrowth fcf margin roic gap'.split(' ');
const metrics='pe pe5 forward peg ps ev growth epsGrowth fcf debt margin roic'.split(' ');
const technical='low52 high52 price rsi ma20 ma50 ma200'.split(' ');
const symbol=s=>{
  const t=String(s??'').trim().toUpperCase();
  if(!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(t))throw Error('Check ticker symbols and try again.');
  return t;
};
function merge(data,input){
  const id=symbol(input.symbol), r=data[id]||{};
  const date=input.date, asOf=input.asOf||date;
  const valid=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  for(const [keys,d,field,source] of [[technical,date,'date','priceSource'],[metrics,asOf,'asOf','source']]){
    if(!keys.some(k=>Number.isFinite(input[k])))continue;
    if(!valid(d))throw Error('Include an ISO date for '+id);
    if(r[field]&&r[field]>d)continue;
    if(r[field]!==d)keys.forEach(k=>delete r[k]);
    if(field==='date'&&r.date!==d)delete r.series;
    r[field]=d;
    r[source]=String(input[source]||input.source||'Import').slice(0,70);
    for(const k of keys)if(Number.isFinite(input[k]))r[k]=input[k];
  }
  if(input.ath>0&&Number.isFinite(input.ath)&&(!r.athDate||date>=r.athDate)){r.ath=input.ath;r.athDate=input.athDate||date}
  if(r.ath&&(r.price>r.ath||r.high52>r.ath))delete r.ath;
  if(Number.isFinite(input.target)&&input.target>0)r.target=input.target;
  if(typeof input.note==='string')r.note=input.note.slice(0,3000);
  if(input.research && typeof input.research==='object' && input.research.date>=(r.research?.date||''))r.research={...r.research,...input.research,detailDate:input.research.detailDate||(input.research.dive?input.research.date:r.research?.detailDate)};
  if(input.currency)r.currency=String(input.currency);
  if(Array.isArray(input.series)&&input.date===r.date)r.series=input.series.filter(Number.isFinite).slice(-90);
  data[id]=r;
  return id;
}
function row(id){
  const r={symbol:id,...state.data[id]};
  if(r.research){
    const {rank,theme,name,currency,rating,signal,initial,aggressive,risk,date,assessment,verdict}=r.research;
    Object.assign(r,{rank,theme,name,currency,rating,signal,initial,aggressive,risk,researchDate:date,assessment,verdict});
  }
  const change=(a,b)=>a>0&&b>0?100*(a/b-1):null;
  r.off=change(r.price,r.ath);
  r.upside=change(r.ath,r.price);
  r.discount=r.pe>0&&r.pe5>0?100*(1-r.pe/r.pe5):null;
  r.gap=change(r.price,r.ma200);
  r.distance=change(r.price,r.target);
  return r;
}
let view='Overview',sort='rank',order=1;
const filter=make('input','');
filter.id='filter';filter.placeholder='Ticker or theme';filter.oninput=render;
for(const name of Object.keys(views)){
  const b=make('button',name);
  b.onclick=()=>{view=name;sort=views[name].includes('rank')?'rank':'symbol';order=1;render()};
  el('views').append(b);
}
el('views').append(filter);
function render(){
  document.querySelectorAll('#views button').forEach(b=>b.classList.toggle('active',b.textContent===view));
  el('lists').replaceChildren(...state.lists.map((l,i)=>new Option(l.name,i,false,i===state.index)));
  const rows=current().symbols.map(row).filter(r=>[r.symbol,r.name,r.theme].join(' ').toUpperCase().includes(filter.value.trim().toUpperCase())&&screens[screenName](r));
  const dates=Array.from(new Set(rows.map(r=>r.date).filter(Boolean))).sort();
  el('summary').textContent=dates.length?'Price dates · '+dates[0]+(dates.length>1?' to '+dates.at(-1):'')+'   /   '+rows.filter(r=>r.research?.dive).length+' deep dives   /   '+rows.filter(r=>r.signal?.startsWith('Green')).length+' green at snapshot':'Import a snapshot or add tickers and refresh daily prices.';
  document.querySelectorAll('#screens button').forEach(b=>b.classList.toggle('active',b.textContent===screenName));
  const priced=rows.filter(r=>r.price>0);
  const cards=[['Symbols',rows.length],['With prices',priced.length],['RSI below 30',rows.filter(r=>r.rsi<30&&r.rsi!=null).length],['At or below target',rows.filter(r=>r.distance!=null&&r.distance<=0).length]];
  el('cards').replaceChildren(...cards.map(([label,n])=>{
    const box=make('section','');box.append(make('small',label),make('strong',n));return box;
  }));
  rows.sort((a,b)=>a[sort]==null?Number(b[sort]!=null):b[sort]==null?-1:order*(typeof a[sort]==='string'?a[sort].localeCompare(b[sort]):a[sort]-b[sort]));
  const table=make('table',''),head=table.createTHead().insertRow();
  for(const k of views[view]){
    const th=make('th',''),b=make('button',titles[k]+(sort===k?order===1?' ↑':' ↓':''));
    b.onclick=()=>{order=sort===k?-order:1;sort=k;render()};
    th.append(b);head.append(th);
  }
  const body=table.createTBody();
  for(const r of rows){
    const tr=body.insertRow();
    for(const k of views[view]){
      const cell=tr.insertCell(),v=r[k];
      if(k==='symbol'){
        const b=make('button',v);b.onclick=()=>report(v);cell.append(b);
      }else cell.textContent=typeof v==='number'?v.toFixed(k==='rank'?0:2)+(percentages.includes(k)?'%':''):v||'—';
      if(v!=null&&((k==='distance'&&v<=0)||(k==='discount'&&v>=25)))cell.className='good';
      if(v!=null&&((k==='off'&&v<=-30)||(k==='rsi'&&v<30)))cell.className='warn';
    }
  }
  el('sheet').replaceChildren(table);
  if(!rows.length)el('sheet').append(make('section',filter.value?'No matching symbols.':'Add symbols or import a research snapshot to begin.'));
}
function save(message='Saved in this browser'){
  render();
  try{localStorage.setItem(key,JSON.stringify(state));el('status').textContent=message}
  catch{el('status').textContent='Storage unavailable. Export to keep changes.'}
}
el('lists').onchange=e=>{state.index=Number(e.target.value);filter.value='';save(current().name)};
function form(title,fields,submit){
  el('heading').textContent=title;
  el('remove').hidden=true;
  el('fields').replaceChildren();
  const inputs=fields.map(([label,value,type])=>{
    const box=make('label',label),input=make(type==='area'?'textarea':'input','');
    if(type!=='area')input.type=type||'text';
    input.value=value??'';box.append(input);el('fields').append(box);return input;
  });
  el('form').onsubmit=e=>{
    e.preventDefault();
    try{submit(...inputs.map(i=>i.value.trim()));el('modal').close();el('fields').replaceChildren()}
    catch(err){alert(err.message)}
  };
  el('modal').showModal();
}
el('cancel').onclick=()=>el('modal').close();
function edit(id){
  const r=state.data[id]||{};
  form(id,[['Target price',r.target],['Research note',r.note,'area']],(price,note)=>{
    if(price&&!(Number.isFinite(+price)&&+price>0))throw Error('Enter a positive price');
    state.data[id]={...r,target:price?+price:null,note};save();
  });
  el('remove').hidden=false;
  el('remove').onclick=()=>{current().symbols=current().symbols.filter(s=>s!==id);el('modal').close();save('Removed from list. Shared research retained.')};
}
el('new').onclick=()=>form('New watchlist',[['Name']],name=>{
  if(!name||state.lists.some(l=>l.name===name))throw Error('Choose a unique name.');
  state.index=state.lists.push({name,symbols:[]})-1;filter.value='';save();
});
const union=(a,b)=>Array.from(new Set([...a,...b]));
el('add').onclick=()=>form('Add symbols',[['Separate tickers with commas or spaces','','area']],s=>{
  current().symbols=union(current().symbols,s.split(/[\s,]+/).filter(Boolean).map(symbol));filter.value='';save();
});
el('save').onclick=()=>{
  const a=make('a','');
  const records=Object.entries(state.data).map(([symbol,r])=>({symbol,...r}));
  a.href=URL.createObjectURL(new Blob([JSON.stringify({lists:state.lists,records},null,2)],{type:'application/json'}));
  a.download='viden-watchlists.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
};
el('upload').onchange=async e=>{
  try{
    const file=e.target.files[0];if(!file)return;
    const raw=await file.text(),obj=file.name?.endsWith('.csv')?fromCSV(raw):JSON.parse(raw),copy=structuredClone(state);
    const records=Array.isArray(obj)?obj:obj.records;
    const ids=records.map(r=>merge(copy.data,r));
    if(Array.isArray(obj))copy.lists[copy.index].symbols=union(copy.lists[copy.index].symbols,ids);
    else for(const l of obj.lists){
      if(typeof l.name!=='string'||!l.name.trim())throw Error('Invalid list name');
      let dest=copy.lists.find(d=>d.name===l.name);
      if(!dest){dest={name:l.name,symbols:[]};copy.lists.push(dest)}
      dest.symbols=union(dest.symbols,l.symbols.map(symbol));
      copy.index=copy.lists.indexOf(dest);
    }
    state=copy;filter.value='';save('Imported '+ids.length+' records. Review the dates before using prices.');
  }catch(err){el('status').textContent='Import failed. '+err.message}
  finally{e.target.value=''}
};
const screens={
  All:()=>true,
  'In initial zone':r=>{const a=String(r.initial).split('(')[0].match(/[\d.]+/g);return a?.length===2&&r.price>=+a[0]&&r.price<=+a[1]},
  'Below 200D':r=>r.gap<0,
  '30% off high':r=>r.off<=-30,
  'P/E discount ≥25%':r=>r.discount>=25,
  'Deep dives':r=>!!r.research?.dive
};
let screenName='All';
for(const name of Object.keys(screens)){
  const button=make('button',name);
  button.onclick=()=>{screenName=name;render()};
  el('screens').append(button);
}
function fromCSV(raw){
  const date=prompt('Date of this All Data export (YYYY-MM-DD)');
  if(!date)throw Error('Date required');
  const rows=[];let line=[],cell='',quoted=false;
  for(let i=0;i<=raw.length;i++){
    const c=raw[i]??'\n';
    if(c==='"'){
      if(quoted&&raw[i+1]==='"'){cell+='"';i++}else quoted=!quoted;
    }else if(!quoted&&(c===','||c==='\n')){
      line.push(cell.trim());cell='';
      if(c==='\n'){if(line.some(Boolean))rows.push(line);line=[]}
    }else cell+=c;
  }
  if(quoted||rows[0]?.[1]!=='Ticker'||rows[0]?.[30]!=='Risk Level')throw Error('Export the All Data tab as CSV.');
  const num=(s,pct=false)=>{
    const n=s?.replace(/[$€,%]/g,'');
    if(n&&Number.isFinite(+n))return +n*(pct&&!s.includes('%')?100:1);
  };
  return rows.slice(1).map(a=>({
    symbol:a[1].match(/\(([^)]+)\)/)?.[1]||a[1],date,source:'All Data CSV',
    price:num(a[6]),ath:num(a[7]),pe:num(a[11]),pe5:num(a[12]),forward:num(a[13]),peg:num(a[15]),
    growth:num(a[16],true),epsGrowth:num(a[17],true),fcf:num(a[18],true),debt:num(a[19]),
    rsi:num(a[20]),ma50:num(a[21]),ma200:num(a[22]),
    research:{date,base:num(a[6]),rank:num(a[0]),name:a[3],theme:a[4],currency:a[5],rating:num(a[24]),
      signal:a[25],verdict:a[26],assessment:a[27],initial:a[28],aggressive:a[29],risk:a[30]}
  }));
}
function bands(r){
  const levels=[[r.ma200,'200D'],[r.low52,'52w low']];
  if(r.pe>0&&r.pe5>0&&r.research?.base>0&&r.asOf===r.research.date)
    levels.push([r.research.base*r.pe5/r.pe,'5Y P/E']);
  const selected=[];
  for(const [x,label] of levels.sort((a,b)=>(b[0]||0)-(a[0]||0))){
    if(x>0&&x<=r.price*1.03&&x*.98<=r.price&&selected.every(v=>v[0]/x>1.03))
      selected.push([x,label]);
  }
  return selected.slice(0,2).map(([x,label])=>label+' · '+(x*.98).toFixed(2)+' – '+Math.min(r.price,x*1.02).toFixed(2));
}
el('closeReport').onclick=()=>el('report').close();
function report(id){
  const body=el('reportBody'),r=row(id),q=r.research||{};
  body.replaceChildren();
  const add=(tag,t)=>{const item=make(tag,t);body.append(item);return item};
  add('small',id+'  /  '+(r.theme||'Research'));
  add('h2',r.name||id);
  add('p',[r.currency,r.price?.toFixed(2),r.date,r.priceSource].filter(Boolean).join(' · '));
  const editButton=add('button','Edit target & notes');
  editButton.onclick=()=>{el('report').close();edit(id)};
  if(r.note)add('p',r.note);
  if(r.series?.length>1){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),line=document.createElementNS(ns,'polyline');
    const low=Math.min(...r.series),range=Math.max(...r.series)-low||1;
    svg.setAttribute('viewBox','0 0 600 100');
    line.setAttribute('points',r.series.map((v,i)=>[i*600/(r.series.length-1),95-90*(v-low)/range].join(',')).join(' '));
    line.setAttribute('stroke','#12655d');line.setAttribute('stroke-width','3');line.setAttribute('fill','none');
    svg.append(line);body.append(svg);add('small',r.series.length+' daily closes');
  }
  if(q.date){
    add('h3','Research snapshot · '+q.date);
    add('p',[q.signal,q.risk,q.verdict].filter(Boolean).join(' / '));
    add('p','Initial '+q.initial+' · Aggressive '+q.aggressive);
  }
  add('h3','Recalculated reference levels');
  add('p',bands(r).join('   /   ')||'No eligible anchor. Refresh history for the 52-week low.');
  add('small','Uses available anchors only. The historical P/E anchor uses snapshot earnings.');
  if(q.dive?.length){
    add('h3','Research · '+(q.detailDate||q.date));
    for(const [name,value] of q.dive){
      const item=add('details','');item.append(make('summary',name),make('p',value));
    }
    add('h3','Scorecard · out of 10');
    for(const [name,value] of q.scores){
      add('p',name+' · '+value);const meter=add('meter','');meter.max=10;meter.value=Number(value);
    }
  }
  if(q.scenarios?.length){
    add('h3','2030 scenarios · '+(q.detailDate||q.date)+' assumptions');
    const box=add('div','');box.style.overflow='auto';
    const table=make('table','');box.append(table);
    const head=table.createTHead().insertRow();
    for(const t of ['Case','Revenue $B','Margin','EPS','Exit P/E','Target','vs price'])head.append(make('th',t));
    const tbody=table.createTBody();
    for(const [name,rev,margin,eps,pe,target] of q.scenarios){
      const tr=tbody.insertRow();
      for(const value of [name,rev,(margin*100).toFixed(1)+'%',eps,pe,target,r.price?((target/r.price-1)*100).toFixed(1)+'%':'—'])tr.insertCell().textContent=value;
    }
  }
  add('h3','Model an outcome');
  add('p','Edit the assumptions below. Returns exclude dividends, taxes and fees.');
  const inputs=add('div','');inputs.className='row';
  const base=q.scenarios?.find(s=>/^base/i.test(s[0]));
  const fields=['Exit EPS','Exit P/E','Years','Investment'].map((k,i)=>{
    const label=make('label',k),input=make('input','');input.type='number';input.step='any';
    input.value=[base?.[3]??'',base?.[4]??'',4,10000][i];label.append(input);inputs.append(label);return input;
  });
  const output=add('p','');
  inputs.oninput=()=>{
    const [eps,multiple,years,amount]=fields.map(x=>+x.value),exit=eps*multiple;
    output.textContent=Math.min(eps,multiple,years,amount)>0&&r.price>0?
      'Exit '+exit.toFixed(2)+' · CAGR '+(100*((exit/r.price)**(1/years)-1)).toFixed(1)+'% · End value '+(amount*exit/r.price).toFixed(2):
      'A current price and positive assumptions are required.';
  };
  inputs.oninput();el('report').showModal();el('report').scrollTop=0;
}
function snapshot({symbol,currency,bars}){
  const closes=bars.map(b=>b[1]),[date,price]=bars.at(-1);
  const patch={symbol,currency,date,price,series:closes.slice(-90),priceSource:'Yahoo Finance daily'};
  for(const n of [20,50,200])if(closes.length>=n)patch['ma'+n]=closes.slice(-n).reduce((a,b)=>a+b)/n;
  if(closes.length>=15){
    let gain=0,loss=0;
    for(let i=1;i<closes.length;i++){
      const d=closes[i]-closes[i-1];
      gain=(i<=14?gain:gain*13/14)+Math.max(0,d)/14;
      loss=(i<=14?loss:loss*13/14)+Math.max(0,-d)/14;
    }
    if(gain+loss>0)patch.rsi=100*gain/(gain+loss);
  }
  const cutoff=Date.parse(date)-364*86400000;
  if(Date.parse(bars[0][0])<=cutoff){
    const recent=bars.filter(b=>Date.parse(b[0])>cutoff);
    if(recent.every(b=>b[2]>0&&b[3]>0)){
      patch.low52=Math.min(...recent.map(b=>b[2]));patch.high52=Math.max(...recent.map(b=>b[3]));
    }
  }
  return patch;
}
async function refresh(){
  if(el('refresh').disabled)return;
  const ids=[...current().symbols],failed=[];
  el('refresh').disabled=true;
  let n=0;
  try{
    for(const id of ids){
      el('sync').textContent='Checking '+id+' · '+(n+failed.length+1)+' of '+ids.length;
      const response=await fetch('/api/capital?symbol='+encodeURIComponent(id),{redirect:'error'});
      if(response.status===429)throw Error('Rate limited. Try later.');
      if(!response.ok){
        failed.push(id);
        if(!n&&failed.length>=3)throw Error('Daily data unavailable. Saved prices retained.');
        continue;
      }
      const data=await response.json(),r=row(id);
      if(id!==data.symbol||r.currency&&r.currency!==data.currency||data.splits.some(d=>r.date&&d>r.date)){
        failed.push(id);continue;
      }
      const patch=snapshot(data);
      if(r.date&&patch.date<r.date){failed.push(id);continue}
      if(r.ath&&data.bars.some(b=>b[3]>r.ath)){delete state.data[id].ath;state.data[id].athDate=patch.date}
      merge(state.data,patch);n++;
    }
    el('sync').textContent=n+' checked. '+(failed.length?'Skipped or unavailable: '+failed.join(', '):'Review source dates.');
  }catch(e){el('sync').textContent=e.message+' '+n+' checked.'}
  finally{el('refresh').disabled=false;save('Daily prices and technicals only. Research remains dated.')}
}
el('refresh').onclick=refresh;
el('auto').checked=!!state.auto;
el('auto').onchange=()=>{state.auto=el('auto').checked;save();checkTime()};
function checkTime(){
  if(!state.auto||el('refresh').disabled||!current().symbols.length)return;
  const now=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const t=Object.fromEntries(now.formatToParts(new Date()).map(p=>[p.type,p.value]));
  const stamp=t.year+t.month+t.day;
  if(!['Sat','Sun'].includes(t.weekday)&&t.hour+t.minute>='1630'&&current().checked!==stamp){
    current().checked=stamp;refresh();
  }
}
render();
el('status').textContent='Daily snapshots · Check price and metrics dates separately.';
setInterval(checkTime,60000);checkTime();
