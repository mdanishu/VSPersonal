// Public daily history only. No user credentials or client-selected URLs.
export default async function handler(req,res){
  if(req.method!=='GET')return res.status(405).end();
  const {symbol}=req.query;
  if(typeof symbol!=='string'||!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol))return res.status(400).end();
  try{
    const url='https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol)+'?range=2y&interval=1d&events=splits';
    const response=await fetch(url,{signal:AbortSignal.timeout(7500),redirect:'error'});
    if(!response.ok)return res.status(response.status===429?429:502).end();
    const result=(await response.json()).chart.result[0];
    const {meta,timestamp,indicators,events}=result;
    if(meta.symbol!==symbol||!meta.currency||!timestamp?.length)return res.status(404).end();
    const quotes=indicators.quote[0], today=Date.now()/1000;
    const day=t=>new Date(t*1000).toISOString().slice(0,10);
    const market=meta.currentTradingPeriod?.regular;
    const bars=[];
    timestamp.forEach((t,i)=>{
      if(!Number.isFinite(t)||t>today||!(quotes.close[i]>0))return;
      if(market&&today<market.end&&day(t)===day(market.start))return;
      bars.push([day(t),quotes.close[i],quotes.low[i],quotes.high[i]]);
    });
    if(!bars.length)return res.status(404).end();
    const splits=Object.values(events?.splits||{}).map(s=>day(s.date));
    res.setHeader('Cache-Control','public, s-maxage=900, stale-while-revalidate=900');
    return res.json({symbol,currency:meta.currency,bars,splits});
  }catch{return res.status(502).end()}
}
