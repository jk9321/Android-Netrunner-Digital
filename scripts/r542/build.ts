/* eslint-disable */
/* R-542 part 2b: a full hand goes on the table. Whole games in pairs, today's AIs on both sides. Where the Runner's own pick is a draw or a credit click (arm `build`), or also a
   plain run (arm `buildrun`, never one at a remote with an advanced card), and its hand holds h or more cards, the install or event it ranks best itself goes in that click's place:
   payable, nothing trashed for it, no run begun by it, ranked above ending the turn. Reads only the Runner's own ranking and hand. No src change.
   ARGS="from=75000000 per=16 h=5 arms=build,buildrun" SHARD=0/256 */
import { cardDef, executeAction, createInitialGameState, getLegalActions, activePrompt } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { createAgent } from '../../src/ai'; import { GameRunner } from '../../src/ai/playout';
import { memoryLimit } from '../../src/core/engine/cardEffects';
import { STANDARD_POOL_DECKS, STANDARD_HELD_BACK } from '../../src/data/testDecks/standardPool'; import { clearBuildTargets } from '../../src/ai/valueModel';
const src=`${process.env.ARGS??''} ${process.argv.slice(2).join(' ')}`; const arg=(k:string,d:string)=>src.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1]??d;
const [sh,of]=(process.env.SHARD??'0/1').split('/').map(Number); const from=+arg('from','75000000'),per=+arg('per','160'),max=+arg('max','1e9'),held=arg('held','')==='1',only=arg('only','').split(',').filter(Boolean);
const P=STANDARD_POOL_DECKS as any[]; const T=(c:any)=>cardDef(c).title; const back=(d:any)=>STANDARD_HELD_BACK.includes(d.id);
const H=+arg('h','5'),ARMS=arg('arms','build,buildrun').split(',');
const holds=(r:any)=>{const s:any=createInitialGameState(deckGameSetup(1,P.find(d=>d.side==='corp'),r));return [...s.runner.grip,...s.runner.stack].filter((c:any)=>T(c)==='Coalescence').length;};
const runners=P.filter(d=>d.side==='runner'&&(only.length?only.includes(d.id):true)&&back(d)===held),corps=P.filter(d=>d.side==='corp'&&!back(d));
if(sh===0)console.log(JSON.stringify({decks:runners.map(r=>[r.id,0]),corps:corps.length}));
const deals:any[]=[];for(let k=0;k<per;k++)for(const c of corps)for(const r of runners)deals.push([c,r]);
function play(arm:string,seed:number,corp:any,runner:any){clearBuildTargets();
 const ra:any=createAgent('runner','normal');const orig=ra.chooseAction.bind(ra);const rk=ra.rankMainActions.bind(ra);let R:any[]=[];ra.rankMainActions=(s:any,l:any)=>(R=rk(s,l));
 const o:any={draw:0,cred:0,run:0,opp:0};const what:any={};
 ra.chooseAction=(s:any)=>{R=[];const a=orig(s);if(s.activeRun||activePrompt(s)||s.activePlayer!=='runner'||s.runner.grip.length<H||!R.length)return a;
  const k=a?.type==='DRAW_CARD'?'draw':a?.type==='GAIN_CREDIT'?'cred':a?.type==='INITIATE_RUN'?'run':'';if(!k)return a;
  if(k==='run'&&s.corp.servers[a.targetServerId]?.root.some((c:any)=>c.advancementCounters&&!c.isRezzed))return a;
  const end=R.find(x=>x.action.type==='END_TURN')?.score??-Infinity;const kept=(x:any)=>x.score>Math.max(end,-1e6)&&s.runner.grip.some((c:any)=>c.instanceId===x.action.cardInstanceId)&&!x.action.trashFirst?.length;
  const x=R.find(y=>kept(y)&&(y.action.type==='INSTALL_CARD'||y.action.type==='PLAY_OPERATION_OR_EVENT')&&!runs(s,y.action));if(!x)return a;o.opp++;
  if(arm==='base'||(k==='run'&&arm!=='buildrun'))return a;o[k]++;const n=T(s.runner.grip.find((c:any)=>c.instanceId===x.action.cardInstanceId));what[n]=(what[n]??0)+1;return x.action;};
 const g:any=new GameRunner({...createInitialGameState(deckGameSetup(seed,corp,runner)),stops:{corp:'ai',runner:'ai'}} as any,{corp:createAgent('corp','normal'),runner:ra});
 let q=0,turns=0,cr=0,hand=0,last=-1,inst=0,nr=0,blank=0,disc=0,rs=0,full=0,held=0;
 while(!g.state.winner&&q++<20000){const b=g.state;if(b.activePlayer==='runner'&&b.turnNumber!==last){last=b.turnNumber;turns++;cr+=b.runner.credits;hand+=b.runner.grip.length;if(MU(b)<=0)full++;if(b.runner.grip.some((c:any)=>/^(LilyPAD|DZMZ Optimizer)$/.test(T(c))))held++;}
  if(!g.step())break;const m:any=g.last,n=g.state;
  if(m?.player==='runner'&&m.type==='INSTALL_CARD')inst++;if(n.activeRun&&!b.activeRun){nr++;rs=n.runner.score;}if(!n.activeRun&&b.activeRun&&n.runner.score===rs)blank++;
  if(m?.player==='runner'&&!b.activeRun&&n.activePlayer!==b.activePlayer)disc+=Math.max(0,b.runner.grip.length-n.runner.grip.length);}
 const e=g.state,z=Math.max(1,turns);return{win:e.winner,rp:e.runner.score,cp:e.corp.score,T:e.turnNumber,death:e.winner==='corp'&&/flatline|damage/i.test(e.winReason??''),why:e.winReason,cr:+(cr/z).toFixed(2),hand:+(hand/z).toFixed(2),inst,nr,blank,disc,full,held,turns,...o,what};}
const MU=(s:any)=>memoryLimit(s)-s.runner.rig.programs.reduce((n:number,x:any)=>n+(cardDef(x).memory_cost??0),0);
const runs=(s:any,a:any)=>{try{return !!executeAction(s,a).activeRun;}catch{return true;}};
let done=0;for(let i=0;i<deals.length;i++){if(i%of!==sh)continue;if(done++>=max)break;const [c,r]=deals[i];const seed=from+i;const t=Date.now();
 const out:any={seed,corp:c.id,runner:r.id};for(const arm of ['base',...ARMS])out[arm]=play(arm,seed,c,r);out.ms=Date.now()-t;console.log(JSON.stringify(out));}
