'use strict';
const el=id=>document.getElementById(id);
const make=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node};
const key='viden.capital.v1';
let state=JSON.parse(localStorage.getItem(key)||'null')||{lists:[{name:'My watchlist',symbols:[]}],data:{},index:0};
const current=()=>state.lists[state.index];
const shared=['symbol','price','date'];
const views={
  Overview:[...shared,'off','pe','pe5','forward','rsi','target','distance','asOf'],
  Valuation:[...shared,'ath','off','upside','pe','pe5','discount','forward','peg','ps','ev','asOf'],
  Financials:['symbol','growth','epsGrowth','fcf','debt','margin','roic','asOf','source'],
  Technical:[...shared,'rsi','ma20','ma50','ma200','gap','priceSource'],
  Targets:[...shared,'target','distance','note']
};
const titles={symbol:'Symbol',price:'Price',date:'Price date',off:'vs ATH',pe:'P/E',pe5:'5Y avg P/E',forward:'Fwd P/E',rsi:'RSI 14',target:'Target',distance:'vs target',ath:'ATH',upside:'To ATH',discount:'P/E discount',peg:'PEG',ps:'P/S',ev:'EV/EBITDA',growth:'Revenue YoY',epsGrowth:'EPS YoY',fcf:'FCF yield',debt:'Debt/EBITDA',margin:'Operating margin',roic:'ROIC',asOf:'Metrics date',source:'Metrics source',ma20:'SMA 20',ma50:'SMA 50',ma200:'SMA 200',gap:'vs SMA 200',priceSource:'Price source',note:'Research note'};
const percentages='off upside distance discount growth epsGrowth fcf margin roic gap'.split(' ');
const metrics='pe pe5 forward peg ps ev growth epsGrowth fcf debt margin roic'.split(' ');
const technical='price rsi ma20 ma50 ma200'.split(' ');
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
    r[field]=d;
    r[source]=String(input[source]||input.source||'Import').slice(0,70);
    for(const k of keys)if(Number.isFinite(input[k]))r[k]=input[k];
  }
  if(input.ath>0&&Number.isFinite(input.ath))r.ath=input.ath;
  if(r.ath&&r.price>r.ath)delete r.ath;
  if(Number.isFinite(input.target)&&input.target>0)r.target=input.target;
  if(typeof input.note==='string')r.note=input.note.slice(0,3000);
  data[id]=r;
  return id;
}
function row(id){
  const r={symbol:id,...state.data[id]};
  const change=(a,b)=>a>0&&b>0?100*(a/b-1):null;
  r.off=change(r.price,r.ath);
  r.upside=change(r.ath,r.price);
  r.discount=r.pe>0&&r.pe5>0?100*(1-r.pe/r.pe5):null;
  r.gap=change(r.price,r.ma200);
  r.distance=change(r.price,r.target);
  return r;
}
let view='Overview',sort='symbol',order=1;
const filter=make('input','');
filter.id='filter';filter.placeholder='Search symbols';filter.oninput=render;
for(const name of Object.keys(views)){
  const b=make('button',name);
  b.onclick=()=>{view=name;sort='symbol';order=1;render()};
  el('views').append(b);
}
el('views').append(filter);
function render(){
  document.querySelectorAll('#views button').forEach(b=>b.classList.toggle('active',b.textContent===view));
  el('lists').replaceChildren(...state.lists.map((l,i)=>new Option(l.name,i,false,i===state.index)));
  const rows=current().symbols.filter(t=>t.includes(filter.value.trim().toUpperCase())).map(row);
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
        const b=make('button',v);b.onclick=()=>edit(v);cell.append(b);
      }else cell.textContent=typeof v==='number'?v.toFixed(2)+(percentages.includes(k)?'%':''):v||'—';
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
    const obj=JSON.parse(await file.text()),copy=structuredClone(state);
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
el('refresh').onclick=()=>form('Refresh daily prices',[['Site refresh key • never a brokerage password','','password']],async token=>{
  const ids=[...current().symbols],failed=[];
  el('refresh').disabled=true;
  let n=0;
  try{
    for(const symbol of ids){
      el('status').textContent='Refreshing '+symbol+' · '+(n+1)+' of '+ids.length;
      const result=await fetch('/api/capital?symbol='+encodeURIComponent(symbol),{headers:{Authorization:'Bearer '+token},redirect:'error'});
      if(result.status===503)throw Error('Set CAPITAL_REFRESH_KEY and FMP_API_KEY in Vercel to enable refresh.');
      if(result.status===401)throw Error('Check your site refresh key.');
      if(result.status===429)throw Error('Market data rate limit reached.');
      if(!result.ok){failed.push(symbol);continue}
      merge(state.data,await result.json());n++;
    }
    save(n+' prices refreshed. '+(failed.length?'Unchanged: '+failed.join(', '):'Check dates for the latest available close.'));
  }catch(err){save(n+' refreshed. '+err.message)}
  finally{el('refresh').disabled=false}
});
render();
el('status').textContent='Daily snapshots · Check price and metrics dates separately.';
