// R-C2 Part 2a bar 3: firstRunNoGain and V7 (raw, cIce fixed) from a w2-behaviour run, 2a tree (branch) against base, rate
// differences with an SE by game (each tree on its own games).
//   node scripts/archive/runner-rework/rc2/w2-v7-sum.mjs <dir of .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.argv[2]; const rows = [];
for (const f of readdirSync(dir)) if (f.endsWith('.txt')) for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) { if (!l.startsWith('{"kind":"deal"')) continue; try { rows.push(JSON.parse(l)); } catch {} }
const by = {}; for (const r of rows) (by[r.tree] ??= new Map()).set(`${r.pool}|${r.seed}`, r);
const sum = v => v.reduce((s, z) => s + z, 0);
const reads = [['firstRunNoGain per ranking', 'firstRunNoGain', 'rankings'], ['firstRunNoGain per game', 'firstRunNoGain', null], ['r1Off', 'r1Off', null], ['V7 events per game', 'v7:events', null], ['V7 plainMore per event', 'v7:plainMore', 'v7:events'], ['V7 plainMoreFixed per event', 'v7:plainMoreFixed', 'v7:events'], ['V7 plainMore per game', 'v7:plainMore', null], ['V7 plainMoreFixed per game', 'v7:plainMoreFixed', null], ['V7 noPlain per event', 'v7:noPlain', 'v7:events']];
for (const pool of ['batch', 'nrdb', 'all']) {
  const keys = [...by.base.keys()].filter(k => pool === 'all' || k.startsWith(pool + '|'));
  console.log(`== ${pool} ${keys.length}`);
  for (const [name, num, den] of reads) {
    const pairs = keys.map(k => [by.branch.get(k), by.base.get(k)]).filter(([a, b]) => a && b); const n = pairs.length;
    const g = (r, k) => (k ? r.n[k] ?? 0 : 1);
    const a = pairs.map(([u]) => g(u, num)), c = pairs.map(([u]) => g(u, den)), e = pairs.map(([, v]) => g(v, num)), f = pairs.map(([, v]) => g(v, den));
    const Rt = sum(a) / sum(c), Rb = sum(e) / sum(f);
    // SE of the difference Rt-Rb (linearised per game)
    const z = pairs.map((_, i) => (a[i] - Rt * c[i]) * n / sum(c) - (e[i] - Rb * f[i]) * n / sum(f)); const mz = sum(z) / n;
    const se = Math.sqrt(sum(z.map(v => (v - mz) ** 2)) / (n - 1) / n);
    console.log(`  ${name}: base ${Rb.toFixed(4)} (${sum(e)}/${sum(f)}) 2a ${Rt.toFixed(4)} (${sum(a)}/${sum(c)}) diff ${(Rt - Rb).toFixed(4)} ± ${se.toFixed(4)} (${((Rt - Rb) / se).toFixed(2)} SE)`);
  }
}
