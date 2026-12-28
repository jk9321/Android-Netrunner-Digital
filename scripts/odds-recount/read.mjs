// The shards of scripts/odds-recount.ts (odds-*.json anywhere under the given dirs, or files): the cells added up by Runner list and in all.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const add = (into, from) => {
  for (const [k, v] of Object.entries(from)) {
    if (typeof v === 'number') into[k] = (into[k] ?? 0) + v;
    else for (const [key, x] of Object.entries(v)) {
      const t = ((into[k] ??= {})[key] ??= { n: 0, hit: 0, pred: 0 });
      t.n += x.n; t.hit += x.hit; t.pred += x.pred;
    }
  }
};
export function read(paths) {
  const files = [];
  const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : /odds-\d+\.json$/.test(p) && files.push(p));
  paths.forEach(walk);
  const all = {}, byRunner = {};
  let pace;
  for (const f of files) {
    const c = JSON.parse(readFileSync(f, 'utf8'));
    pace ??= c.pace;
    for (const [id, x] of Object.entries(c.byRunner)) {
      add(all, x);
      add((byRunner[id] ??= {}), x);
    }
  }
  return { files: files.length, pace, all, byRunner };
}
