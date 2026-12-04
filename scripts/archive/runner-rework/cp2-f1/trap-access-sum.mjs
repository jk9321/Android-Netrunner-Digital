// R-C1 CP2 F1 bar 3's count, summed (trap-access.ts): per game, base vs branch on the same games, paired diff ± SE: the
// central runs (HQ, R&D), the priced cards' accesses by card and zone, the damage and tags taken, Runner wins and
// flatlines.
//   node scripts/archive/runner-rework/cp2-f1/trap-access-sum.mjs <dir with out/>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.argv[2], 'out');
const games = [];
const errors = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const o = JSON.parse(line);
    if (o.kind === 'game') games.push(o);
    if (o.kind === 'error') errors.push(`${o.pool} ${o.deal} g${o.game}: ${String(o.error).slice(0, 200)}`);
  }
}
const stat = f => {
  const d = games.map(g => f(g.branch) - f(g.base));
  const n = d.length;
  const mean = d.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const per = side => games.reduce((a, g) => a + f(g[side]), 0) / n;
  return `${per('base').toFixed(3)} -> ${per('branch').toFixed(3)}, ${mean >= 0 ? '+' : ''}${mean.toFixed(3)} ± ${(sd / Math.sqrt(n)).toFixed(3)}`;
};
console.log(`games ${games.length} (pools ${[...new Set(games.map(g => g.pool))].join(', ')}), errors ${errors.length}`);
for (const e of errors.slice(0, 10)) console.log(`  ${e}`);
console.log('per game, base -> branch, paired diff ± SE:');
console.log(`  HQ runs            ${stat(s => s.runs.hq)}`);
console.log(`  R&D runs           ${stat(s => s.runs.rd)}`);
const keys = [...new Set(games.flatMap(g => [...Object.keys(g.base.access), ...Object.keys(g.branch.access)]))].sort();
for (const k of keys) console.log(`  ${k.padEnd(18)} ${stat(s => s.access[k] ?? 0)}`);
const central = s => Object.entries(s.access).filter(([k]) => /@(hq|rd)$/.test(k)).reduce((a, [, v]) => a + v, 0);
console.log(`  central accesses   ${stat(central)}`);
console.log(`  damage taken       ${stat(s => s.damage)}`);
console.log(`  tags taken         ${stat(s => s.tags)}`);
console.log(`  Runner wins        ${stat(s => (s.winner === 'runner' ? 1 : 0))}`);
console.log(`  flatlines          ${stat(s => (/flatlined/i.test(s.reason ?? '') ? 1 : 0))}`);
console.log(`  think s per game   ${stat(s => s.s)}`);
