/**
 * R-C1 W1 commit 4 (brief netrunner-ai/runner-rework/briefs/rc1-w1-runner-question.md rev 1; bar file
 * r-c1/w1/bar-w1.md, its reading rules written before any number): the Runner's question to the walk asked at every
 * recorded run decision, beside today's runScore. Measurement only: nothing under src changes; the script copies src
 * into one tree whose only change is a wrapper of the same name around runScore (runs.ts), so play is the tree's own.
 *
 * SKELETON (W1 pre-work, before W0b merges): the pools, the tree, the hook, the caller kinds, the rows and the sum are
 * built; the reading is asked through `ASK`, which loads `READING` from the tree if it is there (W1 commit 2 adds it)
 * and is otherwise a stub that answers nothing (every ask counted as `notAsked`). Commit 4 fills in the switches of
 * rule 3's attribution and the end-board field comparison.
 *
 * At each runScore call (M12: runScore's own call, the same state object, the Runner's dealt view):
 *  - the caller kind: deciding (the Runner's own top-level decision), rollout (inside the Runner planner's playouts),
 *    reply (the reply Runner inside the Corp's look-ahead), as rc1-timing.ts classes them;
 *  - runScore's value, and the reading's worth and outcome (reaches, the line's first step, the end board);
 *  - a difference (rule 3, S7): |worth - runScore| > 1e-9, both -Infinity counted equal; a decision difference where
 *    the ranking group's (the same board object and options within one top-level decision) argmax server, or run
 *    against no run, changes;
 *  - mid-resolution positions (S6): the reading refuses them; counted by kind.
 *
 * POOL=batch (b4/deals-45794820047.json, the lockstep's g1), nrdb (b4/deals-45800011213.json, NRDB g1), human
 * (tests/fixtures/human-games: the recorded moves replayed, the AI asked on a copy at every decision, as core-lockstep).
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/w1-count.ts -- POOL=batch,nrdb,human
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/runner-rework/w1-count.ts
 * Summed by scripts/runner-rework/w1-count-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from './facts-trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/w1-count', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const MAX_MS = Number(process.env.MAX_MS ?? Infinity);
/** SAMPLES=n: the first n asks of each deal printed in full (both prices, the reading's outcome). */
const SAMPLES = Number(process.env.SAMPLES ?? 0);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
/** The reading's module in the tree (W1 commit 2) and the export the count asks. */
const READING = process.env.READING ?? 'ai/runner/runLine.ts';
const EPS = 1e-9;
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));

// ------------------------------------------------------------------------------------------------ the tree
/** Hooked by name: [file, name]: a wrapper of the same name that calls the original (unset, it does what it did). */
const HOOKED: [string, string][] = [
  ['ai/runs.ts', 'runScore'],
  ['ai/turnPlanner.ts', 'planTurn'],
];
function edit(dir: string, f: string, fn: (text: string) => string) {
  const path = join(dir, 'src', f);
  writeFileSync(path, fn(readFileSync(path, 'utf8')));
}
function hook(dir: string) {
  for (const [f, name] of HOOKED)
    edit(dir, f, text => {
      const re = new RegExp(`^(export )?function ${name}(<[^>(]*>)?\\(`, 'gm');
      const hits = text.match(re) ?? [];
      if (hits.length !== 1) throw new Error(`hook ${name}: ${hits.length} definitions in ${f}`);
      const exported = hits[0].startsWith('export ');
      const renamed = text.replace(re, m => m.replace(` ${name}`, ` __${name}`));
      return `${renamed}\n${exported ? 'export ' : ''}function ${name}(...a: any[]): any {\n  const w = (globalThis as any).__w1Hook;\n  return w ? w('${name}', __${name}, a) : (__${name} as any)(...a);\n}\n`;
    });
}
function makeTree(): string {
  rmSync(root, { recursive: true, force: true });
  const dir = join(root, 'W');
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  hook(dir);
  return dir;
}

// ------------------------------------------------------------------------------------------------ the ask
/** What the count reads of one ask of the reading (W1 commit 2's outputs, 4.2's table and the Corp side's condition 4). */
export interface Asked {
  /** The end-board worth of the best line; -Infinity when no line reaches the breach. */
  worth: number;
  reaches: boolean;
  /** The best line's first step, as the translator would name it (commit 3). */
  first: string | null;
  /** The end board's fields, by name (the field comparison of rule 2 and the swap test read the same object). */
  end: Record<string, unknown> | null;
  /** Mid-resolution position (S6): refused, not asked. */
  refused?: 'midResolution';
}
type Ask = (state: GameState, server: string, options: any) => Asked | null;
/** The stub until commit 2: answers nothing. */
const STUB: Ask = () => null;
let ASK: Ask = STUB;
async function loadAsk(dir: string): Promise<'reading' | 'stub'> {
  const path = join(dir, 'src', READING);
  if (!existsSync(path)) return 'stub';
  const m = await import(/* @vite-ignore */ path);
  if (typeof m.runLine !== 'function') throw new Error(`${READING} has no runLine export`);
  ASK = (state, server, options) => m.runLine(state, server, options) as Asked;
  return 'reading';
}

// ------------------------------------------------------------------------------------------------ the rows
const C = {
  host: '' as '' | 'corp' | 'runner',
  plan: 0,
  depth: 0,
  rows: {} as Record<string, Record<string, number>>,
  /** The ranking groups of this top-level decision: the asks of one board object and options, for decision differences. */
  groups: new Map<object, Map<string, { server: string; score: number; worth: number | null }[]>>(),
  samples: [] as unknown[],
  errors: [] as string[],
};
const kindOf = (): string => (C.host === 'corp' ? 'reply' : C.plan > 0 ? 'rollout' : 'deciding');
function bump(kind: string, field: string, x = 1) {
  const r = (C.rows[kind] ??= {});
  r[field] = (r[field] ?? 0) + x;
}
const same = (a: number, b: number) => (a === -Infinity && b === -Infinity) || (a === Infinity && b === Infinity) || Math.abs(a - b) <= EPS;

function hookFn(name: string, f: (...a: any[]) => any, a: any[]): any {
  if (!C.host) return f(...a);
  if (name === 'planTurn') {
    C.plan++;
    try {
      return f(...a);
    } finally {
      C.plan--;
    }
  }
  // runScore: only the outermost call is a run decision's ask (a price that reads another run's price is not one)
  if (C.depth) return f(...a);
  C.depth++;
  let score: number;
  try {
    score = f(...a);
  } finally {
    C.depth--;
  }
  const [state, server, options] = a as [GameState, string, any];
  const kind = kindOf();
  bump(kind, 'asks');
  C.depth++;
  let r: Asked | null = null;
  try {
    r = ASK(state, server, options ?? {});
  } catch (e) {
    bump(kind, 'askErrors');
    if (C.errors.length < 20) C.errors.push(`${kind} ${server}: ${(e as Error).stack?.slice(0, 300)}`);
  } finally {
    C.depth--;
  }
  if (!r) bump(kind, 'notAsked');
  else if (r.refused) bump(kind, `refused:${r.refused}`);
  else {
    bump(kind, 'read');
    if (!same(r.worth, score)) bump(kind, 'differ');
    if (r.reaches !== (score > -Infinity)) bump(kind, 'reachDiffer');
  }
  const key = JSON.stringify({ ...(options ?? {}), memory: undefined });
  let g = C.groups.get(state);
  if (!g) C.groups.set(state, (g = new Map()));
  const list = g.get(key) ?? [];
  if (!list.some(x => x.server === server)) list.push({ server, score, worth: r && !r.refused ? r.worth : null });
  g.set(key, list);
  if (C.samples.length < SAMPLES) C.samples.push({ kind, server, T: state.turnNumber, credits: state.runner.credits, runScore: score, asked: r });
  return score;
}

/** At the end of a top-level decision: each ranking group's argmax by runScore against by the reading (decision differences). */
function closeGroups() {
  const kind = kindOf();
  for (const g of C.groups.values())
    for (const list of g.values()) {
      if (list.some(x => x.worth === null)) continue;
      const best = (f: (x: (typeof list)[number]) => number) => {
        let top = list[0];
        for (const x of list) if (f(x) > f(top)) top = x;
        return f(top) > -Infinity ? top.server : 'none';
      };
      bump(kind, 'groups');
      if (best(x => x.score) !== best(x => x.worth as number)) bump(kind, 'decisionDiffer');
    }
  C.groups = new Map();
}

// ------------------------------------------------------------------------------------------------ plays
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
function dealState(t: Tree, d: Deal): GameState {
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found (${d.corpDeck} v ${d.runnerDeck})`);
  return t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r));
}
/** Agents whose top-level decisions set the host (chooseAction, chooseRez, chooseOffTurn). */
function agentsOf(t: Tree) {
  let nested = 0;
  const wrap = (agent: any, side: 'corp' | 'runner') => {
    for (const m of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        if (nested) return f.call(agent, s, ...rest);
        nested++;
        C.host = side;
        try {
          return f.call(agent, s, ...rest);
        } finally {
          closeGroups();
          C.host = '';
          nested--;
        }
      };
    }
    return agent;
  };
  return { corp: wrap(t.createAgent('corp', 'normal'), 'corp'), runner: wrap(t.createAgent('runner', 'normal'), 'runner') };
}
const flush = () => {
  const rows = C.rows;
  const errors = C.errors;
  const samples = C.samples;
  C.rows = {};
  C.errors = [];
  C.samples = [];
  return { rows, errors, ...(SAMPLES ? { samples } : {}) };
};

function playDeal(t: Tree, pool: string, d: Deal) {
  t.clear();
  const g = new t.GameRunner(dealState(t, d), agentsOf(t));
  let steps = 0;
  let error: string | null = null;
  try {
    while (steps < MAX_STEPS && g.step()) steps++;
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  out({ kind: 'deal', pool, seed: d.seed, steps, T: g.state.turnNumber, winner: g.state.winner ?? null, error, ...flush() });
}

function decisionOf(core: any, s: GameState): boolean {
  const side = core.actingSide(s);
  if (!side || s.winner) return false;
  const w = s.priority;
  if (s.pendingPrompts.length === 0 && w && w.holder !== s.activePlayer) return !!core.wantsStop(s, side, w);
  return true;
}
function playHuman(t: Tree, file: string) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  if (!r.moves?.length) return;
  const src = `human:${file.split('/').pop()}`;
  t.clear();
  let s: GameState;
  if (r.startsAt === 'state') s = structuredClone(r.state);
  else {
    s = t.core.createInitialGameState(t.decks.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
  }
  const agents = agentsOf(t);
  let decisions = 0;
  let stopped: string | null = null;
  for (const [j, move] of (r.moves as any[]).entries()) {
    const ai = { ...s, stops: { corp: 'ai', runner: 'ai' } } as GameState;
    if (decisionOf(t.core, ai)) {
      decisions++;
      try {
        new t.GameRunner(structuredClone(ai), agents).step();
      } catch (e) {
        if (C.errors.length < 20) C.errors.push(`moves[${j}]: ${(e as Error).message.slice(0, 120)}`);
      }
    }
    try {
      s = t.core.executeAction(s, move);
    } catch (e) {
      stopped = `moves[${j}]: ${(e as Error).message.slice(0, 100)}`;
      break;
    }
  }
  out({ kind: 'human', pool: 'human', src, moves: r.moves.length, decisions, stopped, ...flush() });
}

async function main() {
  const dir = makeTree();
  (globalThis as any).__w1Hook = hookFn;
  const t = await loadTree('W', dir);
  const reading = await loadAsk(dir);
  const sources: { pool: string; id: Deal | string }[] = [];
  for (const pool of POOLS) {
    if (pool === 'batch' || pool === 'nrdb') {
      const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
      for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, id: d });
    } else if (pool === 'human') {
      const hd = 'tests/fixtures/human-games';
      for (const f of readdirSync(hd).filter(x => x.endsWith('.json')).sort()) if (!DEALS.length || DEALS.includes(f.replace(/\.json$/, ''))) sources.push({ pool, id: join(hd, f) });
    } else throw new Error(`unknown pool ${pool}`);
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, reading, readingFile: READING });
  for (const src of mine) {
    if (Date.now() - started > MAX_MS) break;
    try {
      if (src.pool === 'human') playHuman(t, src.id as string);
      else playDeal(t, src.pool, src.id as Deal);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, src: typeof src.id === 'string' ? src.id : src.id.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard, ms: Date.now() - started });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, 'done'), 'ok');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
