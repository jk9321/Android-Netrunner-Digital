/* eslint-disable */
import { readFileSync } from 'node:fs';
import * as C0 from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { createAgent } from '../../src/ai'; import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
const C=C0 as any;const G=globalThis as any;const [f,a,b]=process.argv.slice(2);const r0=JSON.parse(readFileSync(f,'utf8'));const r=r0.game??r0.record??r0;
const by=(x:any)=>typeof x==='string'?(STANDARD_POOL_DECKS as any[]).find(d=>d.id===x||d.name===x):x;
const cf=r.config??r;let s:any=C.createInitialGameState(deckGameSetup(cf.seed,by(cf.corp??cf.corpDeck),by(cf.runner??cf.runnerDeck)));s={...s,stops:r.startStops??s.stops};const hist=[s];
const show=(x:any,m:any)=>m.type+' '+(m.targetServerId??(m.cardInstanceId?C.cardDef(C.findCardAnywhere(x,m.cardInstanceId)).title:''));
for(const m of r.moves){if(s.winner)break;
 if(s.activePlayer==='runner'&&!s.activeRun&&!C.activePrompt(s)&&m.player==='runner'&&s.runner.score>=4&&s.turnNumber>=+a&&s.turnNumber<=+b){const o:string[]=[];
  for(const p of [0,20,40]){G.winPlus=p;const ag:any=createAgent('runner','normal');for(const h of hist)ag.observe(h);o.push(show(s,ag.chooseAction(structuredClone(s))));}G.winPlus=0;
  console.log(`T${s.turnNumber} ${s.runner.score}-${s.corp.score} cl${s.runner.clicks} cr${s.runner.credits} played ${show(s,m)} | +0 ${o[0]} | +20 ${o[1]} | +40 ${o[2]}`);}
 s=C.executeAction(s,m);hist.push(s);}
