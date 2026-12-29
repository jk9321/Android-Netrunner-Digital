/* eslint-disable */
// The pins: the whole Runner turn from Jeff's boards, each tree, V variants
import { readFileSync } from 'node:fs';
const all=JSON.parse(readFileSync('/tmp/r525/states.json','utf8'));const [k,of]=process.env.SHARD!.split('/').map(Number);
const T:any={};for(const t of['src','srca','srcb'])T[t]={A:await import(`${process.cwd()}/${t}/ai/index.ts`),P:await import(`${process.cwd()}/${t}/ai/playout.ts`),H:await import(`${process.cwd()}/${t}/ai/hiddenPool.ts`)};
const J=[[144,16],[144,17],[146,4],[146,6],[146,5],[146,7],[146,3]].flatMap(([g,t])=>['src','srca','srcb'].flatMap(x=>Array.from({length:8},(_,v)=>[g,t,x,v]))).filter((_,i)=>i%of===k);
for(const [g,t,x,v] of J as any){const st=structuredClone(all.find((q:any)=>q.game===g&&q.turn===t).start);if(v)st.id+='-v'+v;const {A,P,H}=T[x];const r1=st.corp.servers['remote-1'],b=H.rootAgendaChance(st,H.onePool(st,'runner'),r1.root.find((c:any)=>!c.isRezzed),'belief');
 const p0=st.runner.score,T0=st.turnNumber;const G:any=new P.GameRunner(st,{corp:T.src.A.createAgent('corp','normal'),runner:A.createAgent('runner','normal')});const did:string[]=[];let n=0;
 while(!G.state.winner&&G.state.turnNumber===T0&&G.state.activePlayer==='runner'&&n++<400){const q=G.state;if(!G.step())break;for(const l of G.state.log.slice(q.log.length))if(/^Runner (initiated|accessed and stole|played|paid .* to install|spent|used)|run was ended|Biawak/i.test(l.message))did.push(l.message.replace(/^Runner /,'').slice(0,46));}
 console.log(`#${g} T${String(t).padStart(2)} ${x.padEnd(4)} v${v} ${b.toFixed(2)} r1 ${did.some(y=>/initiated.*Server 1\b/.test(y))?'RUN':'no '} +${G.state.runner.score-p0} ${G.state.runner.credits}c | ${did.join(' / ').slice(0,330)}`);}
