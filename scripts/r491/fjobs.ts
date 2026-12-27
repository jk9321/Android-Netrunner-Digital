/** Step 3 positions: the first missed line of each kind in each game that the Runner could fairly find, its set-up plays stored. ROWS, OUT, SHARD env. */
import { appendFileSync, readFileSync } from 'node:fs';
import { fair, turns } from './search';

/* eslint-disable @typescript-eslint/no-explicit-any */
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const rows = readFileSync(process.env.ROWS!, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));
const games = new Map(rows.filter(r => r.moves).map(r => [r.seed, r]));
const jobs = new Map<string, any>();
for (const r of rows.filter(x => x.fair).sort((a, b) => a.seed - b.seed || a.i - b.i)) for (const [key, f] of Object.entries(r.fair) as any[]) {
  const id = `${key}-${r.seed}`;
  if (f && !jobs.has(id)) jobs.set(id, { r, key, f });
}
[...jobs].filter((_, i) => i % of === k).forEach(([id, { r, key, f }]) => {
  const g = games.get(r.seed);
  const { at } = turns(g).find(x => x.i === r.i)!;
  const hq = key.startsWith('hq');
  const t = hq ? key.slice(2) : key;
  const allow = t === 'base' ? '' : t === 'all' ? 'IMDOF' : t;
  const ids = hq ? ['hq'] : Object.values(at.corp.servers).filter(v => v.isRemote && v.root.length).map(v => v.id);
  const x = fair(at, ids, allow, 600);
  const job = { id, seed: r.seed, corp: r.corp, runner: g.runner, i: r.i, turn: r.turn, kind: key, allow, line: x?.line, was: f.line, pts: x?.pts, prep: x?.prep, credits: x?.credits, server: x?.id, moves: g.moves.slice(0, r.i) };
  appendFileSync(process.env.OUT!, JSON.stringify(job) + '\n');
});
