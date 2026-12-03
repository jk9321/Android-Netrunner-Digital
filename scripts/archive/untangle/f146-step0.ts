/**
 * F146 step 0 (brief netrunner-ai/untangle/briefs/f146-hold-question-speed.md rev 0): where `turnQuestion`'s build
 * (src/ai/corp/hold.ts) spends its time, as shares of the Corp's main decisions, and how often `fitMasks` finds no rig
 * bypass mode while each rez mask still builds a `bypassBoard`. Scripts only; measurement only (the repo's src is not
 * changed: a scratch copy gets timers and passive counters, as scripts/untangle/u2-count.ts).
 *
 * Each timed call is keyed `<parent>><name>` (the nearest timed caller), with its inclusive ms (outermost calls of that
 * key), its self ms and its calls. A record per Corp main decision of the playing Corp (GameRunner, RULE-SCRIPT-RULES).
 * Extra tallies (`r`):
 *  - fit.noPlan / fit.noModes / fit.some: fitMasks' outcome under a turnQuestion (plan().bypass off; a rig with no
 *    bypass mode; some mode);
 *  - tq.n, tq.masks: turnQuestion calls and the runTarget calls they make (one per affordable mask);
 *  - wp.hit, wp.hitTq: walkPick calls whose answer came from turnAnswers' cache, and their turnQuestion ms.
 *
 *   ARGS="POOL=batch,nrdb DEALS=1001,1011 MAX_STEPS=6000" npx vite-node scripts/archive/untangle/f146-step0.ts > out.jsonl
 * SUB=1 adds timers on turnInput's and turnIce's parts (walkBoard and its parts, firstState, runnerEarnings, walkIce).
 * Summed by scripts/archive/untangle/f146-step0-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../../runner-rework/facts-trees';
import { Patch, corpMain, dealsOf, makeTree, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f146-step0', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = '(globalThis as any)';

const HOLD = 'ai/corp/hold.ts';
const TIMED: [string, string][] = ['serverHold', 'walkPick', 'turnQuestion', 'walkStart', 'turnIce', 'runTarget', 'bypassBoard', 'fitMasks', 'serverTolls', 'turnInput', 'corpStart', 'questionKey', 'solveTurn'].map(n => [HOLD, n]);
/** SUB=1: turnInput's and turnIce's parts too (more timers, so a separate run from the parts above). */
if (process.env.SUB === '1')
  TIMED.push(
    ...['walkIce', 'walkBoard', 'firstState', 'lenders', 'bypassCards', 'firstIceOf', 'runBegins', 'runCredits', 'planFor', 'without'].map((n): [string, string] => [HOLD, n]),
    ['ai/nextTurnMoney.ts', 'runnerEarnings'],
  );
const PATCHES: Patch[] = [
  [HOLD, '  if (!plan().bypass) return undefined;\n  const ice = board.corp.servers[serverId]?.ice ?? [];', `  if (!plan().bypass) {\n    ${G}.__f146c?.('noPlan');\n    return undefined;\n  }\n  const ice = board.corp.servers[serverId]?.ice ?? [];`],
  [HOLD, '  if (!modes.length) return undefined;\n  // R-139', `  if (!modes.length) {\n    ${G}.__f146c?.('noModes');\n    return undefined;\n  }\n  ${G}.__f146c?.('some');\n  // R-139`],
  [HOLD, '  if (a) chargeWork(a.work);', `  if (a) ${G}.__f146c?.('hit');\n  if (a) chargeWork(a.work);`],
];

function applyTimers(dir: string) {
  for (const [f, name] of TIMED) {
    const path = join(dir, 'src', f);
    let text = readFileSync(path, 'utf8');
    const re = new RegExp(`^(export )?function ${name}(<[^>(]*>)?\\(`, 'gm');
    const hits = text.match(re) ?? [];
    if (hits.length !== 1) throw new Error(`timer ${name}: ${hits.length} definitions`);
    const exported = hits[0].startsWith('export ');
    text = text.replace(re, m => m.replace(` ${name}`, ` __${name}`));
    text += `\n${exported ? 'export ' : ''}function ${name}(...a: any[]): any {\n  const w = ${G}.__f146T;\n  return w ? w('${name}', __${name}, a) : (__${name} as any)(...a);\n}\n`;
    writeFileSync(path, text);
  }
}

// ------------------------------------------------------------------------------------------------ the timer
type Frame = { name: string; key: string; t0: number; child: number; o0: number; hit?: boolean; tq: number };
type Dec = { t: Record<string, [number, number, number]>; r: Record<string, number> };
let D: Dec | null = null;
let ovh = 0;
const stack: Frame[] = [];
const depth: Record<string, number> = {};
const add = (k: string, v: number) => {
  if (D) D.r[k] = (D.r[k] ?? 0) + v;
};
const under = (name: string) => stack.some(f => f.name === name);

function timer(name: string, f: (...a: any[]) => any, a: any[]) {
  if (!D) return f(...a);
  const o0 = now();
  const parent = stack[stack.length - 1];
  const k = `${parent?.name ?? '-'}>${name}`;
  const outer = !depth[k];
  depth[k] = (depth[k] ?? 0) + 1;
  const fr: Frame = { name, key: k, t0: 0, child: 0, o0: 0, tq: 0 };
  if (name === 'turnQuestion') add('tq.n', 1);
  if (name === 'runTarget' && parent?.name === 'turnQuestion') add('tq.masks', 1);
  stack.push(fr);
  ovh += now() - o0;
  fr.o0 = ovh;
  fr.t0 = now();
  try {
    return f(...a);
  } finally {
    const ms = now() - fr.t0 - (ovh - fr.o0);
    const o1 = now();
    stack.pop();
    depth[k]--;
    const r = (D.t[k] ??= [0, 0, 0]);
    if (outer) r[0] += ms;
    r[1] += ms - fr.child;
    r[2]++;
    if (parent) parent.child += ms;
    if (name === 'turnQuestion' && parent?.name === 'walkPick') parent.tq += ms;
    if (name === 'walkPick') {
      add('wp.n', 1);
      add('wp.ms', ms);
      if (fr.hit) {
        add('wp.hit', 1);
        add('wp.hitTq', fr.tq);
        add('wp.hitMs', ms);
      }
    }
    ovh += now() - o1;
  }
}
(globalThis as any).__f146T = timer;
(globalThis as any).__f146c = (what: string) => {
  if (!D) return;
  if (what === 'hit') {
    for (let i = stack.length - 1; i >= 0; i--)
      if (stack[i].name === 'walkPick') {
        stack[i].hit = true;
        break;
      }
    return;
  }
  // fitMasks' outcome: under a turnQuestion's mask loop (runTarget), or elsewhere
  add(`fit.${under('turnQuestion') ? 'tq' : 'other'}.${what}`, 1);
};

// ------------------------------------------------------------------------------------------------ the game
async function main() {
  const dir = makeTree(root, 'f146', PATCHES);
  applyTimers(dir);
  const t = await loadTree('f146', dir);
  for (const { pool, d } of dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard)) {
    try {
      t.clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
      const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
      let step = 0;
      let mainMs = 0;
      const corp = agents.corp as any;
      const corpChoose = corp.chooseAction.bind(corp);
      corp.chooseAction = (s: any) => {
        if (!corpMain(t.core, s)) return corpChoose(s);
        D = { t: {}, r: {} };
        const t0 = now();
        const o0 = ovh;
        try {
          return corpChoose(s);
        } finally {
          const ms = now() - t0 - (ovh - o0);
          mainMs += ms;
          const dec = D;
          D = null;
          const tr: Record<string, number[]> = {};
          for (const [k, [i, sf, n]] of Object.entries(dec.t)) tr[k] = [Math.round(i * 1000) / 1000, Math.round(sf * 1000) / 1000, n];
          out({ kind: 'dec', pool, seed: d.seed, step, T: s.turnNumber, ms: Math.round(ms * 100) / 100, t: tr, r: dec.r });
        }
      };
      for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
      out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, steps: step, winner: g.state.winner ?? null, mainMs: Math.round(mainMs) });
    } catch (e) {
      D = null;
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
