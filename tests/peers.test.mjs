import test from 'node:test';
import assert from 'node:assert/strict';
import peers from '../public/capital/peers.js';
import storage from '../public/capital/storage.js';
import math from '../public/capital/math.js';

const row=(symbol,dayMove,previousDate='2026-12-22')=>({symbol,dayMove,previousDate,date:'2026-12-23'});
const data=[row('A',-1),row('B',0),row('C',40),row('D',null),row('E',2,'2026-12-21')];
const run=(rows,exclude=false,key)=>peers.summarize(rows,'sector','dayMove',exclude,key).results[0];
test('align both closes, retain zeros, separate mean and median',()=>{
  const g=run(data);
  assert.deepEqual([g.name,g.n,g.positive,g.median,g.mean],['Unclassified',3,1,0,13]);
  assert.equal(run(data,false,'2026-12-23 / 2026-12-21').mean,2);
});
test('exclusion is per group, deterministic and non-mutating',()=>{
  const g=run(data,true);
  assert.equal(g.removed.symbol,'C');
  assert.equal(g.median,-0.5);
  assert.equal(run(data).n,3);
  assert.equal(run([row('Z',2),row('A',-2)],true).removed.symbol,'A');
  assert.equal(run([row('A',2)],true).mean,null);
});
test('reject bad periods and nonfinite values',()=>{
  assert.equal(run([row('A',Infinity),row('B',5,'2026-02-30'),row('C',3,'2026-12-24'),row('D',1,'2026-12-23')]).n,0);
});
test('Viden demo uses existing P/E math and reports missing coverage',()=>{
  const rows=storage.buildSyntheticDemoPayload().records.map(r=>({...r,discount:math.peDiscountPct(r.pe,r.pe5)}));
  const g=peers.summarize(rows,'all','discount',false).results[0];
  assert.deepEqual([g.n,g.members.length,g.positive],[4,6,3]);
  assert.equal(peers.summarize(rows,'currency','discount',true).results.length,2);
});
