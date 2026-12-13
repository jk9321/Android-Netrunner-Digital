// Sums scripts/f254/fires.ts output: node scripts/f254/fires-sum.mjs <files or dirs>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = process.argv.slice(2).flatMap(p => (statSync(p).isDirectory() ? readdirSync(p).map(f => join(p, f)) : [p]));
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
for (const tree of ['base', 'tip']) {
  const d = deals.filter(x => x.tree === tree);
  const rez = d.reduce((n, x) => n + x.rez, 0);
  const install = d.reduce((n, x) => n + x.install, 0);
  const per = n => ((100 * n) / Math.max(1, d.length)).toFixed(1);
  console.log(`${tree}: games ${d.length} (errors ${d.filter(x => x.error).length}); second-copy rezzes ${rez} (${per(rez)} per 100 games), installs ${install} (${per(install)} per 100), in ${d.filter(x => x.rez + x.install > 0).length} games`);
  for (const x of d) if (x.titles.length) console.log(`  ${x.seed} ${x.corp} v ${x.runner}: ${x.titles.join('; ')}`);
}
