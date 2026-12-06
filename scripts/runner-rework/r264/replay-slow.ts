// R-264 step 0 for R-263: replays one part 2 deal (scripts/learn-part2/decks.ts stopDeals) on this checkout and, for every
// walk question over BIG end boards, prints its server, entry, ice and the walk states' memo keys split by dimension (as
// trace.ts). Measurement only: patches Traversal's prototype in this process.
//   ARGS="POOL=extra SEED=9012 BIG=200000" npx vite-node scripts/runner-rework/r264/replay-slow.ts
import { writeFileSync } from 'node:fs';
import { createInitialGameState } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { deckGameSetup } from '../../../src/data/decks';
import { Traversal, walkWork } from '../../../src/ai/walk/traversal';
import { stopDeals } from '../../learn-part2/decks';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const FRONT = ['clicks', 'tags', 'grip', 'stack', 'corp', 'fund', 'hosted', 'stealth', 'counters', 'gone', 'up', 'spike', 'mayfly', 'drew', 'chose', 'trashed', 'bp'];
const DIMS = [...FRONT, 'middle(run/use/stop/...)', 'pool', 'damage,core,discard', 'bounced', 'noSteal', 'labels (or $total)'];
const split = (k: string, tail: string): string[] => {
  const f = k.split('|').slice(0, FRONT.length);
  const front = f.join('|').length;
  const t = tail.slice(1).split('|');
  return [...f, k.slice(front, k.length - tail.length), ...t.slice(0, 4), t.slice(4).join('|')];
};
const hash = (s: string): number => {
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = Math.imul(b ^ c, 2246822519) >>> 0;
  }
  return (a & 0xfffff) * 2 ** 32 + b;
};
let all = new Set<number>();
let values = DIMS.map(() => new Map<string, number>());
let without = DIMS.map(() => new Set<number>());
let labels = new Set<string>();
let depth = 0;
let side = "?";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = Traversal.prototype as any;
const wsKey0 = P.wsKey;
P.wsKey = function (ws: { labels?: string[] }, j: number) {
  const k: string = wsKey0.call(this, ws, j);
  if (process.env.HIST) return k;
  const h = hash(k);
  if (!all.has(h) && all.size < 3e6) {
    all.add(h);
    for (const l of ws.labels ?? []) labels.add(l);
    side = ws.labels ? "runner" : "corp";
    const f = split(k, this.r.keyTail(ws));
    f.forEach((v, i) => {
      values[i].set(v, (values[i].get(v) ?? 0) + 1);
      without[i].add(hash(f.map((x, n) => (n === i ? '*' : x)).join('|')));
    });
  }
  return k;
};
const BIG = Number(process.env.BIG ?? 200000);
let stepNo = 0, turn = 0;
const big: unknown[] = [];
const sizes: number[] = [];
const dumped = new Set<number>();
let stepState: unknown = null;
for (const entry of ['fromIce', 'fromRunStart', 'fromServer', 'fromRedirect', 'fromMovement']) {
  const f = P[entry];
  P[entry] = function (...args: unknown[]) {
    if (depth++ === 0) {
      all = new Set();
      values = DIMS.map(() => new Map());
      without = DIMS.map(() => new Set());
      labels = new Set();
    }
    const w0 = walkWork.w, t = performance.now();
    try {
      return f.apply(this, args);
    } finally {
      depth--;
      const n = walkWork.w - w0;
      if (depth === 0 && process.env.HIST) sizes.push(n);
      if (n > BIG && depth === 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const self = this as any;
        const rec = {
          step: stepNo, T: turn, entry, reader: side, endBoards: n, ms: Math.round(performance.now() - t), memo: self.memo.size, states: all.size, retries: self.retries,
          targets: self.targets.map((x: { server: string; ice: { id: string; bioroid?: boolean; subs: unknown[] }[] }) => `${x.server}: ${x.ice.map(i => `${i.id}${i.bioroid ? '(bioroid)' : ''}/${i.subs.length}subs`).join(' ')}`),
          clicksRead: self.clicksRead, stoppers: self.targets.map((x: { stoppers?: unknown[] }) => x.stoppers?.length ?? 0),
          dims: DIMS.map((d, i) => ({ d, values: values[i].size, factor: +(all.size / Math.max(1, without[i].size)).toFixed(2), top: [...values[i].entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([v, c]) => `${v.slice(0, 50)}:${c}`) })).filter(x => x.values > 1),
          labels: [...labels].slice(0, 20),
        };
        big.push(rec);
        if (process.env.DUMP_DIR && !dumped.has(stepNo)) {
          dumped.add(stepNo);
          writeFileSync(`${process.env.DUMP_DIR}/${process.env.SEED}-big-step${stepNo}.json`, JSON.stringify(stepState));
        }
        console.log(JSON.stringify(rec));
      }
    }
  };
}
const d = stopDeals().find(x => x.pool === (process.env.POOL ?? 'extra') && String(x.seed) === process.env.SEED);
if (!d) throw new Error('no such deal');
console.log(`${d.pool}:${d.seed} ${d.corp.id} v ${d.runner.id}`);
const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, d.corp, d.runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const t0 = performance.now();
for (stepNo = 0; stepNo < Number(process.env.MAX_STEPS ?? 4000); stepNo++) {
  const s = g.state;
  stepState = s;
  turn = s.turnNumber;
  const a = performance.now();
  if (process.env.DUMP_STEPS && process.env.DUMP_STEPS.split(',').map(Number).includes(stepNo)) writeFileSync(`${process.env.DUMP_DIR ?? '.'}/${process.env.SEED}-step${stepNo}.json`, JSON.stringify(s));
  if (!g.step()) break;
  const ms = performance.now() - a;
  if (ms > 10000) console.log(`step ${stepNo} T${s.turnNumber} ${s.activePlayer}${s.activeRun ? ` run ${s.activeRun.server} ${s.activeRun.phase}` : ''} ${Math.round(ms)} ms (total ${Math.round((performance.now() - t0) / 1000)} s)`);
}
console.log(`done: winner ${g.state.winner} at step ${stepNo}, ${Math.round((performance.now() - t0) / 1000)} s; ${big.length} questions over ${BIG} end boards`);
if (process.env.HIST) {
  const q = sizes.filter(n => n > 0).sort((a, b) => a - b);
  const at = (p: number) => q[Math.min(q.length - 1, Math.floor(q.length * p))];
  console.log(JSON.stringify({ hist: { questions: q.length, p50: at(0.5), p90: at(0.9), p99: at(0.99), p999: at(0.999), max: q[q.length - 1], over20k: q.filter(n => n > 20000).length, over50k: q.filter(n => n > 50000).length, over85k: q.filter(n => n > 85000).length, over255k: q.filter(n => n > 255000).length } }));
}
process.exit(0);
