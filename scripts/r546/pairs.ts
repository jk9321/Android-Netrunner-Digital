/* eslint-disable */
/* R-546, R-547: Trickster Taka and Paladin Poemu paid until their upkeep first comes due, and DreamNet's credit. Whole games in pairs on the same deals, today's AIs on both
   sides. Arms, by the card entries each side prices with: base = beta 80564f2e's, D = DreamNet's new one, B = all three new, C = the Corp on B and the Runner on base.
   D is played on lists with DreamNet, B on lists with a companion (a list without one has B = D). ARGS="from=79000000 per=14 arms=base,D,B,C" SHARD=0/256; `again` = base once more. */
import { cardDef, createInitialGameState } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { createAgent } from '../../src/ai'; import { GameRunner } from '../../src/ai/playout';
import { CARDS } from '../../src/ai/cards'; import { turnsToUpkeep } from '../../src/ai/effectValues'; import { cardRate, clearBuildTargets, perTurn } from '../../src/ai/valueModel';
import { STANDARD_POOL_DECKS, STANDARD_HELD_BACK } from '../../src/data/testDecks/standardPool';
const src=`${process.env.ARGS??''} ${process.argv.slice(2).join(' ')}`; const arg=(k:string,d:string)=>src.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1]??d;
const [sh,of]=(process.env.SHARD??'0/1').split('/').map(Number); const from=+arg('from','79000000'),per=+arg('per','14'),max=+arg('max','1e9'),only=arg('only','').split(',').filter(Boolean),ARMS=arg('arms','base,D,B,C').split(',');
const TAKA='26009',POEMU='26073',NET='26095',W=[TAKA,POEMU,NET];const C:any=CARDS;const NEW:any={},OLD:any={
 [TAKA]:(s:any,_:any,c:any)=>perTurn(s,1,'runner',0,turnsToUpkeep(c)),[POEMU]:(s:any,_:any,c:any)=>perTurn(s,0.8,'runner',0,turnsToUpkeep(c)),[NET]:(s:any)=>perTurn(s,0.6*cardRate(s,'runner','later'),'runner')};
for(const k of W)NEW[k]=C[k].runner;
const use=(arm:string,side:string)=>{const a=arm==='C'?(side==='corp'?'B':'base'):arm;for(const k of W)C[k].runner=a==='B'||(a==='D'&&k===NET)?NEW[k]:OLD[k];};
const P=STANDARD_POOL_DECKS as any[],back=(d:any)=>STANDARD_HELD_BACK.includes(d.id);const corps=P.filter(d=>d.side==='corp'&&!back(d));
const zones=(s:any)=>[...s.runner.grip,...s.runner.stack];const codes=(r:any)=>new Set(zones(createInitialGameState(deckGameSetup(1,corps[0],r))).map((c:any)=>c.cardCode));
const runners=P.filter(d=>d.side==='runner'&&!back(d)&&(!only.length||only.includes(d.id))).map(d=>{const h=codes(d);return{d,net:h.has(NET),comp:h.has(TAKA)||h.has(POEMU)};}).filter(r=>r.net||r.comp);
if(sh===0)console.log(JSON.stringify({decks:runners.map(r=>[r.d.id,r.net,r.comp]),corps:corps.length}));
const deals:any[]=[];for(let k=0;k<per;k++)for(const c of corps)for(const r of runners)deals.push([c,r]);
const rig=(s:any)=>[...s.runner.rig.programs,...s.runner.rig.hardware,...s.runner.rig.resources];const hosted=(c:any)=>c?.tokens?.credit??0;
function play(arm:string,seed:number,corp:any,runner:any){clearBuildTargets();const st:any={};for(const k of W)st[k]={drawn:0,down:0,paid:0};const seen=new Set<string>();
 // each agent prices with its own arm's entries, set as it is asked
 const as=(side:'corp'|'runner')=>{const a:any=createAgent(side,'normal');return new Proxy(a,{get(t,p){const v=t[p];return typeof v!=='function'?v:(...x:any[])=>{use(arm,side);return v.apply(t,x);};}});};
 const g:any=new GameRunner({...createInitialGameState(deckGameSetup(seed,corp,runner)),stops:{corp:'ai',runner:'ai'}} as any,{corp:as('corp'),runner:as('runner')});
 let q=0,nr=0,h=0;const t0=performance.now();
 while(!g.state.winner&&q++<20000){const b=g.state;if(!g.step())break;const m:any=g.last,n=g.state;h=(Math.imul(h,31)+(m?.type?.length??0)*7+n.runner.credits*3+n.corp.credits+n.runner.grip.length*11+(m?.targetServerId?.length??0))|0;if(n.activeRun&&!b.activeRun)nr++;
  for(const c of n.runner.grip)if(st[c.cardCode]&&!seen.has('g'+c.instanceId)){seen.add('g'+c.instanceId);st[c.cardCode].drawn++;}
  const now=new Map(rig(n).map((c:any)=>[c.instanceId,c]));for(const c of now.values() as any)if(st[c.cardCode]&&!seen.has('r'+c.instanceId)){seen.add('r'+c.instanceId);st[c.cardCode].down++;}
  for(const c of rig(b))if(st[c.cardCode]&&now.has(c.instanceId)){const x=hosted(c)-hosted(now.get(c.instanceId));if(x>0)st[c.cardCode].paid+=x;}}
 const e=g.state;return{win:e.winner,rp:e.runner.score,cp:e.corp.score,T:e.turnNumber,death:e.winner==='corp'&&/flatline|damage/i.test(e.winReason??''),nr,steps:q,h,ms:Math.round(performance.now()-t0),taka:Object.values(st[TAKA]),poemu:Object.values(st[POEMU]),net:Object.values(st[NET])};}
let done=0;for(let i=0;i<deals.length;i++){if(i%of!==sh)continue;if(done++>=max)break;const [c,r]=deals[i],seed=from+i,out:any={seed,corp:c.id,runner:r.d.id,net:r.net,comp:r.comp};
 const list=ARMS.filter(a=>(a!=='D'||r.net)&&(a!=='B'||r.comp));const k=Math.floor(i/of)%list.length;for(const a of [...list.slice(k),...list.slice(0,k)])out[a]=play(a,seed,c,r.d);console.log(JSON.stringify(out));}
