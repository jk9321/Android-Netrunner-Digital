/* eslint-disable */
/* R-542 part 2a (R-435): Coalescence instead of the 1-credit click, whole games in pairs. Both arms are today's AIs; in the `rule` arm, where the Runner's own pick is the basic
   click for a credit and a Coalescence in the hand can be installed with nothing trashed, it is installed and both counters are taken at once (2 credits net for the click, 3
   where DZMZ Optimizer takes 1 off). The rule reads only the Runner's own cards. No src change. ARGS="from=74000000 per=160 only=std-the-emerald-tablet" SHARD=0/256 */
import { cardDef, createInitialGameState, getLegalActions, activePrompt } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { createAgent } from '../../src/ai'; import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS, STANDARD_HELD_BACK } from '../../src/data/testDecks/standardPool'; import { clearBuildTargets } from '../../src/ai/valueModel';
const src=`${process.env.ARGS??''} ${process.argv.slice(2).join(' ')}`; const arg=(k:string,d:string)=>src.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1]??d;
const [sh,of]=(process.env.SHARD??'0/1').split('/').map(Number); const from=+arg('from','74000000'),per=+arg('per','160'),max=+arg('max','1e9'),held=arg('held','')==='1',only=arg('only','').split(',').filter(Boolean);
const P=STANDARD_POOL_DECKS as any[]; const T=(c:any)=>cardDef(c).title; const back=(d:any)=>STANDARD_HELD_BACK.includes(d.id);
const holds=(r:any)=>{const s:any=createInitialGameState(deckGameSetup(1,P.find(d=>d.side==='corp'),r));return [...s.runner.grip,...s.runner.stack].filter((c:any)=>T(c)==='Coalescence').length;};
const runners=P.filter(d=>d.side==='runner'&&(only.length?only.includes(d.id):true)&&back(d)===held&&holds(d)>0),corps=P.filter(d=>d.side==='corp'&&!back(d));
if(sh===0)console.log(JSON.stringify({decks:runners.map(r=>[r.id,holds(r)]),corps:corps.length}));
const deals:any[]=[];for(let k=0;k<per;k++)for(const c of corps)for(const r of runners)deals.push([c,r]);
function play(arm:string,seed:number,corp:any,runner:any){clearBuildTargets();
 const ra:any=createAgent('runner','normal');const orig=ra.chooseAction.bind(ra);let open='';const o={used:0,dzmz:0,early:0};
 let clicks=0,could=0;
 ra.chooseAction=(s:any)=>{const L=()=>getLegalActions(s,'runner') as any[];
  if(open&&!s.activeRun&&!activePrompt(s)&&s.activePlayer==='runner'){const u=L().find(a=>a.type==='USE_ABILITY'&&a.cardInstanceId===open);if(u)return u;}open='';
  const a=orig(s);if(a?.type!=='GAIN_CREDIT')return a;clicks++;
  const x=L().find(y=>y.type==='INSTALL_CARD'&&!y.trashFirst?.length&&!y.hostInstanceId&&s.runner.grip.some((q:any)=>q.instanceId===y.cardInstanceId&&T(q)==='Coalescence'));if(!x)return a;could++;
  if(arm!=='rule')return a;o.used++;if(s.turnNumber<=4)o.early++;open=x.cardInstanceId;return x;};
 const g:any=new GameRunner({...createInitialGameState(deckGameSetup(seed,corp,runner)),stops:{corp:'ai',runner:'ai'}} as any,{corp:createAgent('corp','normal'),runner:ra});
 let q=0,turns=0,cr=0,last=-1,inst=0,room=0,steps=0;
 while(!g.state.winner&&q++<20000){const b=g.state;if(b.activePlayer==='runner'&&b.turnNumber!==last){last=b.turnNumber;turns++;cr+=b.runner.credits;}
  if(!g.step())break;const m:any=g.last,n=g.state;steps++;
  if(m?.type==='INSTALL_CARD'&&m.player==='runner'){const c=b.runner.grip.find((z:any)=>z.instanceId===m.cardInstanceId);if(c&&T(c)==='Coalescence'){inst++;if(open===m.cardInstanceId&&b.runner.credits-n.runner.credits===1)o.dzmz++;}if(m.trashFirst?.length)room++;}}
 const e=g.state;return{win:e.winner,rp:e.runner.score,cp:e.corp.score,T:e.turnNumber,death:e.winner==='corp'&&/flatline|damage/i.test(e.winReason??''),why:e.winReason,cr:+(cr/Math.max(1,turns)).toFixed(2),clicks,could,inst,room,...o};}
let done=0;for(let i=0;i<deals.length;i++){if(i%of!==sh)continue;if(done++>=max)break;const [c,r]=deals[i];const seed=from+i;const t=Date.now();
 const base=play('base',seed,c,r);const rule=base.could?play('rule',seed,c,r):null;console.log(JSON.stringify({seed,corp:c.id,runner:r.id,base,rule:rule??base,same:!rule,ms:Date.now()-t}));}
