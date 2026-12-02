// R-C2 Part 2a bar 2: the people's readings of two part0.ts C3 runs (base, tip) paired board by board (the same human
// boards in the same order per file), SE per game (a file is a game): the mirror and coverage per kind, by set and pooled.
//   node scripts/runner-rework/rc2/part2a-people-pair.mjs <base dir> <tip dir>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function load(dir) {
  const rows = [];
  const walk = d => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.txt'))
        for (const l of readFileSync(p, 'utf8').split('\n'))
          if (l.startsWith('{"kind":"people"')) rows.push(JSON.parse(l));
    }
  };
  walk(dir);
  const by = new Map();
  for (const r of rows) {
    const k = `${r.pool}|${r.src}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  return by;
}
const [A, B] = [load(process.argv[2]), load(process.argv[3])];
const pairs = [];
for (const [k, xs] of A) {
  const ys = B.get(k) ?? [];
  if (xs.length !== ys.length) console.log(`board count differs ${k}: ${xs.length} vs ${ys.length}`);
  xs.forEach((x, i) => {
    const y = ys[i];
    if (!y || y.T !== x.T || y.pkey !== x.pkey) return console.log(`unpaired ${k} #${i}`);
    pairs.push({ set: x.pool, src: x.src, T: x.T, pk: x.pk, b: x, t: y });
  });
}
// A person's first or second run of the turn (C3's split)
const seen = new Map();
for (const p of pairs) {
  if (p.pk !== 'run') continue;
  const k = `${p.src}|${p.T}`;
  p.runNo = (seen.get(k) ?? 0) + 1;
  seen.set(k, p.runNo);
}
function diff(list, f, den) {
  const by = new Map();
  for (const x of list) {
    if (!den(x)) continue;
    const g = by.get(x.src) ?? { d: 0, b: 0, a0: 0, a1: 0 };
    g.b++;
    const u = f(x.b) ? 1 : 0;
    const v = f(x.t) ? 1 : 0;
    g.a0 += u;
    g.a1 += v;
    g.d += v - u;
    by.set(x.src, g);
  }
  const gs = [...by.values()];
  const n = k => gs.reduce((s, g) => s + g[k], 0);
  const Bn = n('b');
  if (!Bn) return null;
  const d = n('d') / Bn;
  const k = gs.length;
  const mb = Bn / k;
  const se = k > 1 ? Math.sqrt(gs.reduce((s, g) => s + (g.d - d * g.b) ** 2, 0) / (k - 1) / k / mb ** 2) : NaN;
  return { base: n('a0') / Bn, tip: n('a1') / Bn, d, se, b: Bn, net: n('d'), games: k };
}
const show = r => (r ? `${(100 * r.base).toFixed(1)}% -> ${(100 * r.tip).toFixed(1)}%, ${r.d >= 0 ? '+' : ''}${(100 * r.d).toFixed(1)} ± ${(100 * r.se).toFixed(1)} pts (${(r.d / r.se).toFixed(2)} SE; net ${r.net} of ${r.b} boards, ${r.games} games)` : '-');
const out = x => !x.inTop4;
for (const set of ['people-r0', 'people-new', 'pooled']) {
  const L = pairs.filter(p => (set === 'pooled' ? p.set === 'people-r0' || p.set === 'people-new' : p.set === set));
  console.log(`\n== ${set}: ${L.length} boards`);
  console.log(`mirror (no run by the person, first row a run): ${show(diff(L, x => x.topKind === 'run', p => p.pk !== 'run'))}`);
  for (const [name, den] of [
    ['first runs', p => p.pk === 'run' && p.runNo === 1],
    ['second runs', p => p.pk === 'run' && p.runNo >= 2],
    ['all runs', p => p.pk === 'run'],
    ['card plays', p => ['event', 'eventMoney'].includes(p.pk)],
    ['installs', p => p.pk === 'install'],
    ['credits', p => p.pk === 'credit'],
    ['draws', p => p.pk === 'draw'],
    ['every kind', () => true],
  ])
    console.log(`coverage miss, ${name}: ${show(diff(L, out, den))}`);
  // R-C2 Part 3 F6 reading 8: breaker-short boards (the tip's rows carry `short`; the board is the same on both sides)
  const S = L.filter(p => p.t.short === true);
  if (S.length) {
    const drew = S.filter(p => p.pk === 'draw').length;
    console.log(`breaker-short boards: ${S.length}; the person drew on ${drew} (${((100 * drew) / S.length).toFixed(1)}%)`);
    console.log(`  our first row a draw: ${show(diff(S, x => x.topKind === 'draw', () => true))}`);
    console.log(`  our pick a draw: ${show(diff(S, x => x.pickKind === 'draw', () => true))}`);
    console.log(`  coverage miss, draws: ${show(diff(S, out, p => p.pk === 'draw'))}`);
  }
}
