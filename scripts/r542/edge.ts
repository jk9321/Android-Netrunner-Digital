/* eslint-disable */
/* R-542 part 1: where a person's edge appears. From the board at the start of each Runner turn of a recorded game, today's AIs play the rest for both sides.
   What the board holds stays (HQ, facedown cards); the order of R&D and the stack is dealt again. The Runner remembers what it has seen. Under our own play the win
   chance stays level from turn to turn on average (the `ai*` groups are that check), so what it gains from turn to turn in a person's game is that person's play, and luck.
   GAMES=file N=16 K0=0 SHARD=0/256. One JSON line a playout. */
import { readFileSync } from 'node:fs';
import * as C0 from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool'; import { createAgent } from '../../src/ai'; import { GameRunner } from '../../src/ai/playout';
const C=C0 as any; for(const kv of `${process.env.ARGS??''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x=>x.includes('=')))process.env[kv.split('=')[0]]=kv.split('=')[1];
const [sh,of]=(process.env.SHARD??'0/1').split('/').map(Number); const N=+(process.env.N??16), K0=+(process.env.K0??0), LIM=+(process.env.LIM??1e9);
const by=(x:any)=>typeof x==='string'?(STANDARD_POOL_DECKS as any[]).find(d=>d.id===x||d.name===x):x;
const rows=readFileSync(process.env.GAMES??'scripts/r542/games.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)); const jobs:any[]=[]; const cache:any={};
function load(i:number){if(cache[i])return cache[i];const r=rows[i];let s:any=C.createInitialGameState(deckGameSetup(r.config.seed,by(r.config.corp??r.config.corpDeck),by(r.config.runner??r.config.runnerDeck)));s={...s,stops:r.startStops??s.stops};
 const hist:any[]=[s];const at:Record<number,number>={};
 for(const m of r.moves){if(s.winner)break;if(s.activePlayer==='runner'&&m.player==='runner'&&!C.activePrompt(s)&&!s.activeRun&&at[s.turnNumber]===undefined)at[s.turnNumber]=hist.length-1;try{s=C.executeAction(s,m);}catch{console.log(JSON.stringify({err:1,f:r.f,at:hist.length}));break;}hist.push(s);}
 return (cache[i]={hist,at});}
for(let i=0;i<rows.length;i++)for(const t of Object.keys(load(i).at))jobs.push([i,+t]);
const all:any[]=[];for(let k=K0;k<K0+N;k++)for(const [i,t] of jobs)all.push([i,t,k]);
let j=0,n0=0;
for(const [i,t,k] of all){if(j++%of!==sh)continue;if(n0++>=LIM)break;const {hist,at}=load(i);const s:any=structuredClone(hist[at[t]]);s.stops={corp:'ai',runner:'ai'};s.id+='-e'+k;
 let h=(k*7919+13+t*104729+i*15485863)&0x7fffffff;const rnd=()=>{h=(Math.imul(h,1103515245)+12345)&0x7fffffff;return (h>>>8)/0x7fffff;};
 for(const z of [s.corp.rd,s.runner.stack])for(let a=z.length-1;a>0;a--){const q=Math.min(a,Math.floor(rnd()*(a+1)));[z[a],z[q]]=[z[q],z[a]];}
 for(const key of Object.keys(s.rng??{}))if(typeof s.rng[key]==='number')s.rng[key]=(s.rng[key]+k*1000003)>>>0;
 const runner:any=createAgent('runner','normal');for(let a=0;a<=at[t];a++)runner.observe(hist[a]);
 const g:any=new GameRunner(s,{corp:createAgent('corp','normal'),runner});const t1=Date.now();let n=0;while(!g.state.winner&&n++<20000&&g.step());
 const e=g.state,b=hist[at[t]];console.log(JSON.stringify({f:rows[i].f,g:rows[i].group,t,k,last:Math.max(...Object.keys(at).map(Number)),win:e.winner,why:e.winReason??'',rp0:b.runner.score,cp0:b.corp.score,rp:e.runner.score,cp:e.corp.score,T:e.turnNumber,ms:Date.now()-t1}));}
