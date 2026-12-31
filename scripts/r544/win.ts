/* eslint-disable */
/* R-544: the steal that wins the game, priced at what it is worth. Whole games in pairs, today's AIs on both sides; the arm's Runner counts its own winning steal `plus` more
   (valueModel.ts stealWinWorth, `winPlus`; the Corp's decisions read beta's price). ARGS="from=76000000 per=15 arms=25" SHARD=0/256; arms: the added worth; `again` = base once more. */
import { createInitialGameState } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { createAgent } from '../../src/ai'; import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS, STANDARD_HELD_BACK } from '../../src/data/testDecks/standardPool'; import { clearBuildTargets } from '../../src/ai/valueModel';
const src=`${process.env.ARGS??''} ${process.argv.slice(2).join(' ')}`; const arg=(k:string,d:string)=>src.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1]??d;
const [sh,of]=(process.env.SHARD??'0/1').split('/').map(Number); const from=+arg('from','76000000'),per=+arg('per','160'),max=+arg('max','1e9'),held=arg('held','')==='1',only=arg('only','').split(',').filter(Boolean);
const P=STANDARD_POOL_DECKS as any[]; const back=(d:any)=>STANDARD_HELD_BACK.includes(d.id);
const ARMS=arg('arms','25').split(',');
const runners=P.filter(d=>d.side==='runner'&&(only.length?only.includes(d.id):true)&&back(d)===held),corps=P.filter(d=>d.side==='corp'&&!back(d));
if(sh===0)console.log(JSON.stringify({decks:runners.map(r=>[r.id,0]),corps:corps.length}));
const deals:any[]=[];for(let k=0;k<per;k++)for(const c of corps)for(const r of runners)deals.push([c,r]);
const G=globalThis as any;
function play(arm:string,seed:number,corp:any,runner:any){clearBuildTargets();G.winPlus=Number(arm)||0;
 const g:any=new GameRunner({...createInitialGameState(deckGameSetup(seed,corp,runner)),stops:{corp:'ai',runner:'ai'}} as any,{corp:createAgent('corp','normal'),runner:createAgent('runner','normal')});
 let q=0,turns=0,near=0,last=-1,nr=0,nearCentral=0,nearRemote=0,h=0;
 while(!g.state.winner&&q++<20000){const b=g.state;if(b.activePlayer==='runner'&&b.turnNumber!==last){last=b.turnNumber;turns++;if(b.runner.score>=4)near++;}
  if(!g.step())break;const m:any=g.last,n=g.state;h=(Math.imul(h,31)+(m?.type?.length??0)*7+n.runner.credits*3+n.corp.credits+n.runner.grip.length*11+(m?.targetServerId?.length??0))|0;
  if(n.activeRun&&!b.activeRun){nr++;if(b.runner.score>=4){if(String(m?.targetServerId??'').startsWith('remote'))nearRemote++;else nearCentral++;}}}
 G.winPlus=0;const e=g.state;return{win:e.winner,rp:e.runner.score,cp:e.corp.score,T:e.turnNumber,death:e.winner==='corp'&&/flatline|damage/i.test(e.winReason??''),why:e.winReason,nr,near,nearCentral,nearRemote,turns,steps:q,h};}
let done=0;for(let i=0;i<deals.length;i++){if(i%of!==sh)continue;if(done++>=max)break;const [c,r]=deals[i];const seed=from+i;const t=Date.now();
 const out:any={seed,corp:c.id,runner:r.id};for(const arm of ['base',...ARMS])out[arm]=play(arm,seed,c,r);out.ms=Date.now()-t;console.log(JSON.stringify(out));}
