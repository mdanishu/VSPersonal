import { timingSafeEqual } from 'node:crypto';

function indicators(rows) {
  const closes = rows.map(row => row.close);
  const result = {};
  for (const n of [20, 50, 200]) {
    if (closes.length >= n) result['ma'+n] = closes.slice(-n).reduce((a,b)=>a+b,0)/n;
  }
  if (closes.length >= 15) {
    let gain=0, loss=0;
    for(let i=1;i<closes.length;i++){
      const diff=closes[i]-closes[i-1];
      gain=(i<=14?gain:gain*13/14)+Math.max(0,diff)/14;
      loss=(i<=14?loss:loss*13/14)+Math.max(0,-diff)/14;
    }
    if(gain+loss>0) result.rsi=100*gain/(gain+loss);
  }
  return result;
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  if(req.method!=='GET') return res.status(405).end();
  const { CAPITAL_REFRESH_KEY, FMP_API_KEY }=process.env;
  if(!FMP_API_KEY || !CAPITAL_REFRESH_KEY || CAPITAL_REFRESH_KEY.length<24) return res.status(503).end();
  const actual=Buffer.from(req.headers.authorization||'');
  const expected=Buffer.from('Bearer '+CAPITAL_REFRESH_KEY);
  if(actual.length!==expected.length || !timingSafeEqual(actual,expected)) return res.status(401).end();
  const { symbol }=req.query;
  if(typeof symbol!=='string'|| !/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol))return res.status(400).end();
  try {
    const url=new URL('https://financialmodelingprep.com/stable/historical-price-eod/full');
    url.searchParams.set('symbol',symbol);
    url.searchParams.set('from',new Date(Date.now()-500*86400000).toISOString().slice(0,10));
    url.searchParams.set('apikey',FMP_API_KEY);
    const response=await fetch(url,{signal:AbortSignal.timeout(8000),redirect:'error'});
    if(!response.ok)return res.status(response.status===429?429:502).end();
    const rows=(await response.json()).filter(r=>r.symbol===symbol && Number.isFinite(r.close) && r.close>0 && /^\d{4}-\d\d-\d\d$/.test(r.date))
      .sort((a,b)=>a.date.localeCompare(b.date)).slice(-300);
    if(!rows.length)return res.status(404).end();
    const {date,close}=rows[rows.length-1];
    return res.json({symbol,date,price:close,priceSource:'FMP daily',...indicators(rows)});
  }catch{return res.status(502).end()}
}
