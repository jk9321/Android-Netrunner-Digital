// R-264 step 0 (brief runner-rework/briefs/rd-264-walk-size.md rev 0): one walk question's size, its memo keys split by
// dimension. Measurement only: patches Traversal's prototype in this process, never src.
//   BOARD=<board.json> STEP=<step file> PAIR=1772 SERVER=hq CLICKS=2 SWAP=1 LIMIT=<end boards> npx vite-node scripts/runner-rework/r264/trace.ts
import { readFileSync } from 'node:fs';
import '../../../src/ai';
import { runnerPorts } from '../../../src/ai/runnerPorts';
import { makeTable } from '../../../src/ai/params';
import { setTables, asSide } from '../../../src/ai/pricing';
import { Traversal, walkWork } from '../../../src/ai/walk/traversal';
import { labelPrice } from '../../../src/ai/runner/walkWorth';
import { runLine } from '../../../src/ai/runner/runLine';
import { accessFires } from '../../../src/ai/accessPrices';
import { readStepFile } from '../../learn/stepfile';
import { learnJobs } from '../../learn/jobs';

const env = process.env;
if (env.STEP) {
  const pair = Number(env.PAIR ?? 1772);
  const job = learnJobs(readStepFile(env.STEP), pair, pair + 1, 0, 2).find(j => j.arm === (env.ARM ?? 'plus'))!;
  setTables({ active: { corp: makeTable(job.tables.active.corp), runner: makeTable(job.tables.active.runner) }, published: { corp: makeTable(job.tables.published.corp), runner: makeTable(job.tables.published.runner) } });
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const state: any = JSON.parse(readFileSync(env.BOARD!, 'utf8'));

// The wsKey fields (traversal.ts wsKey): 17 fixed at the front, the label-total tail's 5 at the end, the rest between
const FRONT = ['clicks', 'tags', 'grip', 'stack', 'corp', 'fund', 'hosted', 'stealth', 'counters', 'gone', 'up', 'spike', 'mayfly', 'drew', 'chose', 'trashed', 'bp'];
const BACK = ['pool', 'damage,core,discard', 'bounced', 'noSteal', 'labels (or $total)'];
const DIMS = [...FRONT, 'middle(run/use/stop/...)', ...BACK];
// The front's 17 fields hold no '|'; the tail is the reading's own (keyTail), its labels part last
const split = (k: string, tail: string): string[] => {
  const f = k.split('|').slice(0, FRONT.length);
  const front = f.join('|').length;
  const t = tail.slice(1).split('|');
  return [...f, k.slice(front, k.length - tail.length), ...t.slice(0, 4), t.slice(4).join('|')];
};
// 52-bit string hash (two FNV-1a 32s), so a Set<number> holds millions of states
const hash = (s: string): number => {
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = Math.imul(b ^ c, 2246822519) >>> 0;
  }
  return (a & 0xfffff) * 2 ** 32 + b;
};
const all = new Set<number>();
// The states if the labels were keyed as a sorted multiset, or by their price total (F143 C, were every price dyadic)
const sorted = new Set<number>(), totals = new Set<number>();
const priceOf = new Map<string, number>();
const values = DIMS.map(() => new Map<string, number>());
const without = DIMS.map(() => new Set<number>());
let calls = 0;
const labelSet = new Set<string>();
const memos = new Set<Map<string, unknown>>();
const limit = Number(env.LIMIT ?? Infinity);
class Budget extends Error {}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = Traversal.prototype as any;
const wsKey0 = P.wsKey;
P.wsKey = function (ws: unknown, j: number) {
  const k: string = wsKey0.call(this, ws, j);
  memos.add(this.memo);
  if (env.NOSTATS) return k;
  for (const l of (ws as { labels: string[] }).labels) labelSet.add(l);
  calls++;
  const h = hash(k);
  if (!all.has(h)) {
    all.add(h);
    const f = split(k, this.r.keyTail(ws));
    const labs = (ws as { labels: string[] }).labels;
    const rest = f.slice(0, -1).join('|');
    sorted.add(hash(rest + '|' + [...labs].sort().join(',')));
    totals.add(hash(rest + '|$' + labs.reduce((n, l) => { let p = priceOf.get(l); if (p === undefined) priceOf.set(l, (p = Math.round(asSide('runner', () => labelPrice(board, l)) * 1e6))); return n + p; }, 0)));
    f.forEach((v, i) => {
      values[i].set(v, (values[i].get(v) ?? 0) + 1);
      without[i].add(hash(f.map((x, n) => (n === i ? '*' : x)).join('|')));
    });
  }
  if (walkWork.w > limit) throw new Budget();
  return k;
};

const sv = state.corp.servers;
let board = { ...state, activeRun: null, pendingPrompts: [], runner: { ...state.runner, clicks: Number(env.CLICKS ?? 4) } };
if (env.SWAP) {
  const a = sv.hq.ice[0], b = sv.rd.ice[2];
  board = { ...board, corp: { ...board.corp, servers: { ...sv, hq: { ...sv.hq, ice: sv.hq.ice.map((c: unknown) => (c === a ? b : c)) }, rd: { ...sv.rd, ice: sv.rd.ice.map((c: unknown) => (c === b ? a : c)) } } } };
}
const server = env.SERVER ?? 'hq';
console.log('ice', server, board.corp.servers[server].ice.map((c: { cardCode: string; title?: string }) => c.cardCode).join(' '), 'clicks', board.runner.clicks);
const t = Date.now();
const w0 = { ...walkWork };
let worth: number | string;
try {
  accessFires.on = true;
  worth = asSide('runner', () => (env.LINED ? runLine(board, server, {}).worth : runnerPorts.runWorth(board, server, {})));
} catch (e) {
  if (!(e instanceof Budget)) throw e;
  worth = `stopped at LIMIT ${limit} end boards`;
}
const ms = Date.now() - t;
const memoSize = [...memos].reduce((n, m) => n + m.size, 0);
const byNode = new Map<string, number>();
for (const m of memos) for (const k of m.keys()) { const n = k.startsWith('b|') ? 'b (beforeRun)' : k.startsWith('s|') ? 's (subroutines)' : /^\d+\|/.test(k) ? 'approach' : k.split('|')[0].slice(0, 12); byNode.set(n, (byNode.get(n) ?? 0) + 1); }
console.log(JSON.stringify({ worth, ms, heapMB: Math.round(process.memoryUsage().heapUsed / 2 ** 20), questions: walkWork.q - w0.q, endBoards: walkWork.w - w0.w, memo: memoSize, memoByNode: Object.fromEntries(byNode), wsKeyCalls: calls, coarse: accessFires.walkCoarse, jack: accessFires.walkJack, rssMB: Math.round(process.memoryUsage().rss / 2 ** 20), states: all.size, statesLabelsSorted: sorted.size, statesLabelTotal: totals.size }));
console.log('dimension | distinct values | states if not keyed | factor (states / that)');
DIMS.forEach((d, i) => {
  const top = [...values[i].entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([v, n]) => `${v.length > 40 ? v.slice(0, 40) + '...' : v}:${n}`).join('  ');
  console.log(`${d} | ${values[i].size} | ${without[i].size} | ${(all.size / Math.max(1, without[i].size)).toFixed(2)} | ${top}`);
});
console.log('labels seen (price, dyadic: whole 1/1024ths):');
for (const l of env.NOSTATS ? [] : labelSet) {
  const p = asSide('runner', () => labelPrice(board, l));
  console.log(`  ${Number.isInteger(p * 1024) ? 'dyadic    ' : 'NOT dyadic'} ${p} ${l}`);
}
