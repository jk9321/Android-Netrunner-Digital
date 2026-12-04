// R-C2 Part 2a step 0: sums step0-server.ts (per tree: played, differs by card, answered-server changes, control, errors)
//   node scripts/archive/runner-rework/rc2/step0-sum.mjs <dir of .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const rows = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt')))
  for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!l.startsWith('{')) continue;
    try {
      rows.push(JSON.parse(l));
    } catch {}
  }
const errs = rows.filter(r => r.kind === 'err' || r.kind === 'error');
console.log(`errors ${errs.length}${errs.length ? ': ' + JSON.stringify(errs.slice(0, 3)) : ''}; shards done ${rows.filter(r => r.kind === 'done').length}`);
for (const tree of ['base', 'branch']) {
  const L = rows.filter(r => r.kind === 'deal' && r.tree === tree);
  const n = {};
  const cards = {};
  for (const d of L) {
    for (const [k, v] of Object.entries(d.n)) n[k] = (n[k] ?? 0) + v;
    for (const [c, v] of Object.entries(d.cards)) {
      const x = (cards[c] ??= { played: 0, differs: 0 });
      x.played += v.played;
      x.differs += v.differs;
    }
  }
  const byPool = {};
  for (const d of L) byPool[d.pool] = (byPool[d.pool] ?? 0) + 1;
  console.log(`\n== ${tree}: ${L.length} deals ${JSON.stringify(byPool)}; totals ${JSON.stringify(n)}`);
  const diff = Object.entries(cards).filter(([, v]) => v.differs).sort((a, b) => b[1].differs - a[1].differs);
  console.log(`differs by card: ${diff.length ? diff.map(([c, v]) => `${c} ${v.differs}/${v.played}`).join(', ') : 'none'}`);
  const rowsOut = L.flatMap(d => d.rows.map(r => ({ pool: d.pool, seed: d.seed, ...r })));
  if (rowsOut.length) console.log(`rows (first 10): ${rowsOut.slice(0, 10).map(r => JSON.stringify(r)).join('\n  ')}`);
}
