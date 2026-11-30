// Untangle U1w step 0: candidate units compared (Spearman, slowest 1% caught, ms/unit spread) on u1w-step0.ts records. node scripts/untangle/u1w-step0-units.mjs <dir>
import { readFileSync, readdirSync } from 'node:fs';
const dir = process.argv[2];
const D = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) for (const l of readFileSync(dir + '/' + f, 'utf8').split('\n')) { if (!l.startsWith('{"kind":"dec"')) continue; const x = JSON.parse(l); if (x.m && x.ms !== null) D.push(x); }
const ALL = D.filter(x => x.m[2][0]+x.m[2][1]+x.m[2][2] > 0);
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.ceil(p * s.length) - 1]; };
function ranks(a){const idx=a.map((v,i)=>[v,i]).sort((p,q)=>p[0]-q[0]);const r=new Array(a.length);for(let i=0;i<idx.length;){let j=i;while(j+1<idx.length&&idx[j+1][0]===idx[i][0])j++;for(let k=i;k<=j;k++)r[idx[k][1]]=(i+j)/2;i=j+1;}return r;}
function sp(a,b){const ra=ranks(a),rb=ranks(b),n=a.length,m=(n-1)/2;let s=0,x=0,y=0;for(let i=0;i<n;i++){s+=(ra[i]-m)*(rb[i]-m);x+=(ra[i]-m)**2;y+=(rb[i]-m)**2;}return s/Math.sqrt(x*y);}
function ev(LA, f){const ms=LA.map(x=>x.ms);const slowT=q(ms,.99);const v=LA.map(f);const cap=q(v,.99);const hit=LA.filter(x=>f(x)>cap);const mpu=LA.map(x=>x.ms/f(x));return {s:sp(v,ms),rec:hit.filter(x=>x.ms>slowT).length+'/'+LA.filter(x=>x.ms>slowT).length,spread:q(mpu,.99)/q(mpu,.5),cap};}
const cands = {
  'X e+q+n/50 (brief)': x=>x.m[1][0]+x.m[1][1]+x.m[1][2]/50,
  'X 10e+q+w/3': x=>10*x.m[1][0]+x.m[1][1]+x.w[1]/3,
  'X 20e+q+w/3': x=>20*x.m[1][0]+x.m[1][1]+x.w[1]/3,
  'X 20e+2q+w/3': x=>20*x.m[1][0]+2*x.m[1][1]+x.w[1]/3,
  'X 30e+q+w/3': x=>30*x.m[1][0]+x.m[1][1]+x.w[1]/3,
  'X 20e+q+w/2': x=>20*x.m[1][0]+x.m[1][1]+x.w[1]/2,
  'X 20e+q+w': x=>20*x.m[1][0]+x.m[1][1]+x.w[1],
  'X 10e+q+wcalls/10': x=>10*x.m[1][0]+x.m[1][1]+x.w[0]/10,
  'R 10e+q+w/3': x=>10*x.m[0][0]+x.m[0][1]+x.w[1]/3,
  'X 10e+w/3': x=>10*x.m[1][0]+x.w[1]/3,
  'X 10e+q': x=>10*x.m[1][0]+x.m[1][1],
};
for (const [k,f] of Object.entries(cands)) { const a=ev(ALL,f), b=ev(ALL.filter(x=>x.pool==='batch'),f), c=ev(ALL.filter(x=>x.pool==='nrdb'),f); console.log(k.padEnd(20), `all s=${a.s.toFixed(3)} rec ${a.rec} spread ${a.spread.toFixed(2)} cap ${Math.round(a.cap)} | batch s=${b.s.toFixed(3)} rec ${b.rec} | nrdb s=${c.s.toFixed(3)} rec ${c.rec}`); }
