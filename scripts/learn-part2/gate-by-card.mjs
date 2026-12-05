import { readFileSync, readdirSync } from 'node:fs';
/** Part 2 step 0 side read: the S3 gate by card (one card exempt against the full gate) and the gate on endRun stoppers only, against today. node scripts/learn-part2/gate-by-card.mjs <out dir> [k] */
const dir = process.argv[2]; const K = Number(process.argv[3] ?? 1.3);
const W = readdirSync(dir).filter(f => f.endsWith('.txt')).flatMap(f => readFileSync(`${dir}/${f}`, 'utf8').split('\n').filter(l => l.startsWith('{"k":"w"')).map(l => JSON.parse(l)));
const num = x => (typeof x === 'number' ? x : x === 'inf' ? Infinity : x === '-inf' ? -Infinity : Number(x));
function pick(w, gate, skip) { let best = null; for (const u of w.uses) { let g = num(u.gain.L2) - (u.cost === 'trashSelf' ? K : 0); if (gate && !(skip && skip(u)) && u.clicksLeft && u.hold === false && !u.other) g = 0; if (!(g > 1e-9)) continue; if (!best || g > best.g + 1e-9 || (Math.abs(g - best.g) <= 1e-9 && u.card === 'LEO')) best = { g, card: u.card }; } return best?.card ?? null; }
function verdict(w, a, b) { const arm = x => (w.judge ?? []).find(j => j.arm === (x ? `use:${x}` : 'pass')); const A = arm(a), B = arm(b); if (!A || !B || A.err || B.err) return null; if (A.stolen !== B.stolen) return A.stolen < B.stolen ? 'a' : 'b'; if ((A.winner === 'runner') !== (B.winner === 'runner')) return A.winner === 'runner' ? 'b' : 'a'; const lost = j => Math.max(0, j.installedLost) + Math.max(0, -j.hqDelta); if (!a && lost(A) === 0) return 'a'; if (!b && lost(B) === 0) return 'b'; if (lost(A) !== lost(B)) return lost(A) < lost(B) ? 'a' : 'b'; return 'm'; }
const today = w => (w.uses.some(u => u.card === w.real) ? w.real : null);
const ws = W.filter(w => !w.pre);
for (const card of ['LEO', 'PerfectRecall', 'Proprionegation', 'EventHorizon', 'B1001', 'RedRoom']) {
  // gate exempt for this card only vs full gate
  const r = { c: 0, t: 0, m: 0 };
  for (const w of ws) { const a = pick(w, true, u => u.card === card), b = pick(w, true); if (a === b) continue; const v = verdict(w, a, b); v === 'a' ? r.c++ : v === 'b' ? r.t++ : r.m++; }
  // final compare vs today, this card's windows
  console.log(card, 'exempt from gate vs gate:', JSON.stringify(r));
}
// the configuration: gate for endRun stoppers only (PR, Prop exempt)
const cfg = w => pick(w, true, u => u.effect !== 'endRun');
const s = { c: 0, t: 0, m: 0, d: 0 };
for (const w of ws) { const a = cfg(w), b = today(w); if (a === b) continue; s.d++; const v = verdict(w, a, b); v === 'a' ? s.c++ : v === 'b' ? s.t++ : s.m++; }
console.log('gate on endRun only, vs today:', JSON.stringify(s));
