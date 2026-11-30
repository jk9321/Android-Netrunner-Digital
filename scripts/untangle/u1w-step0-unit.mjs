// Untangle U1w step 0: the revised unit (10e + q + w/3, X accounting) read on u1w-step0.ts records. node scripts/untangle/u1w-step0-unit.mjs <dir>
import { readFileSync, readdirSync } from 'node:fs';
const dir = process.argv[2];
const D = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) for (const l of readFileSync(dir + '/' + f, 'utf8').split('\n')) { if (!l.startsWith('{"kind":"dec"')) continue; const x = JSON.parse(l); if (x.ms !== null) D.push(x); }
const LA = D.filter(x => x.m && x.m[2][0]+x.m[2][1]+x.m[2][2] > 0);
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.ceil(p * s.length) - 1]; };
const f = x=>10*x.m[1][0]+x.m[1][1]+x.w[1]/3;
const v=LA.map(f); console.log('p50',Math.round(q(v,.5)),'p90',Math.round(q(v,.9)),'p99',Math.round(q(v,.99)),'p99.9',Math.round(q(v,.999)),'max',Math.round(Math.max(...v)));
const cap=70000; const hit=LA.filter(x=>f(x)>cap); console.log('cap',cap,'touch',hit.length,(hit.length/LA.length*100).toFixed(2)+'%', 'of all', (hit.length/D.length*100).toFixed(2)+'%');
const g={}; for(const x of hit) g[x.pool+':'+x.seed]=(g[x.pool+':'+x.seed]??0)+1; const gs=Object.entries(g).sort((a,b)=>b[1]-a[1]); console.log('games',gs.length,'top5',gs.slice(0,5).map(a=>a.join(' ')).join(', '));
const k={},kn={}; for(const x of LA) kn[x.kindA]=(kn[x.kindA]??0)+1; for(const x of hit) k[x.kindA]=(k[x.kindA]??0)+1; console.log(Object.keys(kn).map(a=>`${a} ${k[a]??0}/${kn[a]}`).join(', '));
const mpu=LA.map(x=>x.ms/f(x)); const p50=q(mpu,.5); console.log('ms/unit p50',p50.toFixed(3));
const tot=LA.reduce((a,x)=>a+x.ms,0); console.log('ms of touched decisions', (hit.reduce((a,x)=>a+x.ms,0)/tot*100).toFixed(1)+'%', 'approx past cap', (hit.reduce((a,x)=>a+x.ms*(1-cap/f(x)),0)/tot*100).toFixed(1)+'%');
console.log('top 20 by ms:'); for (const x of [...LA].sort((a,b)=>b.ms-a.ms).slice(0,20)) console.log(`${x.pool} ${x.seed} T${x.T} s${x.step} ${Math.round(x.ms)} ms unit ${Math.round(f(x))} ${f(x)>cap?'CAUGHT':'-'} ms/unit ${(x.ms/f(x)/p50).toFixed(1)}x  e ${x.m[1][0]} q ${x.m[1][1]} w ${x.w[1]}`);
console.log('1191:'); for (const x of LA.filter(x=>x.seed===1191&&x.pool==='batch').sort((a,b)=>b.ms-a.ms).slice(0,5)) console.log(`T${x.T} s${x.step} ${Math.round(x.ms)} unit ${Math.round(f(x))} ms/unit ${(x.ms/f(x)/p50).toFixed(1)}x`);
console.log('over 5x cap:', LA.filter(x=>f(x)>5*cap).map(x=>`${x.pool} ${x.seed} T${x.T} s${x.step} ${Math.round(f(x))} ${Math.round(x.ms)}ms`).join('; '));
