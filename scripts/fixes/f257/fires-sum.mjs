// Sums scripts/fixes/f257/fires.ts output: node scripts/fixes/f257/fires-sum.mjs <files or dirs>
// Per tree: games, Corp wins, Corp deck-outs per 100 games (rule 1.7.2c), the guard's fires (tip), and the paired
// deck-out and win difference tip - base over the same deals (the deal the unit for the SE).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const walk = p => (statSync(p).isDirectory() ? readdirSync(p).flatMap(f => walk(join(p, f))) : [p]);
const files = process.argv.slice(2).flatMap(walk);
const deals = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const x = JSON.parse(line);
      if (x.kind === 'deal') deals.push(x);
    } catch {
      /* not a record */
    }
  }
const per = (n, d) => ((100 * n) / Math.max(1, d)).toFixed(1);
for (const tree of ['base', 'tip']) {
  const d = deals.filter(x => x.tree === tree);
  const decked = d.filter(x => x.decked).length;
  const fires = {};
  for (const x of d) for (const [k, v] of Object.entries(x.fires ?? {})) fires[k] = (fires[k] ?? 0) + v;
  const firing = d.filter(x => Object.values(x.fires ?? {}).some(v => v > 0)).length;
  console.log(`${tree}: games ${d.length} (errors ${d.filter(x => x.error).length}); Corp wins ${per(d.filter(x => x.winner === 'corp').length, d.length)}%; Corp decked ${decked} (${per(decked, d.length)} per 100)`);
  if (Object.keys(fires).length) console.log(`  guard fires ${JSON.stringify(fires)} (per game: ${Object.entries(fires).map(([k, v]) => `${k} ${(v / Math.max(1, d.length)).toFixed(2)}`).join(', ')}); games with a fire ${firing}`);
  const byDeck = {};
  for (const x of d.filter(y => y.decked)) byDeck[x.corp] = (byDeck[x.corp] ?? 0) + 1;
  if (decked) console.log(`  decked by Corp deck: ${JSON.stringify(byDeck)}`);
}
const key = x => `${x.seed}|${x.corp}|${x.runner}`;
const tip = new Map(deals.filter(x => x.tree === 'tip').map(x => [key(x), x]));
const pairs = deals.filter(x => x.tree === 'base' && tip.has(key(x))).map(b => [b, tip.get(key(b))]);
const paired = f => {
  const v = pairs.map(([b, t]) => f(t) - f(b));
  const n = v.length;
  const m = v.reduce((a, x) => a + x, 0) / Math.max(1, n);
  const se = n > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1) / n) : NaN;
  return `${(100 * m).toFixed(1)} ± ${(100 * se).toFixed(1)} (${n} pairs)`;
};
console.log(`paired tip - base: Corp wins ${paired(x => (x.winner === 'corp' ? 1 : 0))} pts; Corp decked ${paired(x => (x.decked ? 1 : 0))} per 100`);
const moved = pairs.filter(([b, t]) => b.winner !== t.winner).length;
console.log(`deals whose winner changed: ${moved} of ${pairs.length}`);
