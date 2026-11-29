/**
 * R-C1 W2 bar 7 (brief rc1-w2-readers-move.md bar 7, rev 0a's reading rule, Rev 1 S7): the reply row's arms, by a
 * script that patches the row's text in copies of src (no switch in src). Measurement only.
 *
 * Arms (runner/callers.ts callerRows' reply row; the deciding and rollout rows stay empty, the walk everywhere):
 *   A    the reply never reads the walk (every step fenced)
 *   B    the reply's first ranking reads the walk, its runs fenced (the decision-only arm)
 *   Bp   B+, as built: the first ranking and the run it starts
 *   C    the walk everywhere (an empty row)
 *   C2   C with fresh reply seeds (turnPlanner.ts decisionSeedFor salted: the noise ceiling, S7)
 * The game plays on Bp (this checkout's src). At a seeded sample of the Corp's main decisions (EVERY), each arm's Normal
 * Corp is asked on a copy of the board, its own fields copied from the playing Corp's (its memory, its plan memory, its
 * free-action guard), and its pick and time are recorded.
 *
 * Paired continuations (the pass leg, S7) where an arm's pick differs from Bp's: on the Bp tree, the board with each pick
 * played, then both games on with copies of the playing agents (the deciding Runner, the walk everywhere, planner on) to
 * the end of the Runner's next turn, read by the planner's leaf for the Corp (evaluate as the Corp, turnPlanner.ts
 * leafValue's), and every RESULT_EVERY-th one also played to the game's end (the result: Corp win 1, else 0). The engine's
 * RNG is in the state, so the two games differ only in that one pick.
 *
 * Bar 11 (the Corp-side trace) reads the same script with `BASE=<sha>`: an arm `base` (that commit's src, by git archive)
 * beside A and Bp, `ARMS=base,A,Bp CONT_ARMS=base`. A Corp pick that differs from base's is caused by the reply Runner
 * reading the walk when A (the reply fenced) agrees with base, else by another change (the Corp's own reading, commit 1).
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/w2-arms.ts -- POOL=batch,nrdb EVERY=8 RESULT_EVERY=4
 *   SHARD=0/64 npx vite-node scripts/runner-rework/w2-arms.ts -- BASE=<sha> ARMS=base,A,Bp CONT_ARMS=base EVERY=2
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300 EVERY=4" npx vite-node scripts/runner-rework/w2-arms.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from './facts-trees';
import { armSource } from '../tag-owner/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/w2-arms', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
const EVERY = Number(process.env.EVERY ?? 8);
const RESULT_EVERY = Number(process.env.RESULT_EVERY ?? 4);
const CONT = process.env.CONT !== '0';
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

const ROW = "  reply: ['laterRanking', 'laterRun'],";
const ARMS: Record<string, [string, string, string][]> = {
  A: [['ai/runner/callers.ts', ROW, "  reply: ['firstRanking', 'firstRun', 'laterRanking', 'laterRun'],"]],
  B: [['ai/runner/callers.ts', ROW, "  reply: ['firstRun', 'laterRanking', 'laterRun'],"]],
  Bp: [],
  C: [['ai/runner/callers.ts', ROW, '  reply: [],']],
  C2: [
    ['ai/runner/callers.ts', ROW, '  reply: [],'],
    ['ai/turnPlanner.ts', '(turnSeed(state) ^ Math.imul(clicksOf(state, side) + 1, 0x85ebca6b)) >>> 0', '(turnSeed(state) ^ 0x5bd1e995 ^ Math.imul(clicksOf(state, side) + 1, 0x85ebca6b)) >>> 0'],
  ],
};
const NAMES = (process.env.ARMS ?? Object.keys(ARMS).join(',')).split(',');
const CONT_ARMS = (process.env.CONT_ARMS ?? 'A,B').split(',').filter(n => NAMES.includes(n));
if (!NAMES.includes('Bp')) throw new Error('ARMS must include Bp (the game plays on it)');
if (NAMES.includes('base') && !process.env.BASE) throw new Error('arm base needs BASE=<sha>');

function makeTree(name: string): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (name === 'base') {
    process.env.ARM_BASE = process.env.BASE;
    cpSync(armSource(root, shard), join(dir, 'src'), { recursive: true });
    return dir;
  }
  cpSync('src', join(dir, 'src'), { recursive: true });
  for (const [f, at, to] of ARMS[name]) {
    const path = join(dir, 'src', f);
    const text = readFileSync(path, 'utf8');
    if (text.split(at).length !== 2) throw new Error(`arm ${name}: a patch does not match once in ${f}: ${at.slice(0, 80)}`);
    writeFileSync(path, text.replace(at, () => to));
  }
  return dir;
}

/** The playing agent's own fields onto `to` (an agent of another tree): plain data copied, class instances by their fields. */
function copyFields(from: any, to: any) {
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (v === null || typeof v !== 'object') to[k] = v;
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) to[k] = structuredClone(v);
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone({ ...v }));
  }
  return to;
}
const agentLike = (t: Tree, side: 'corp' | 'runner', from: any) => copyFields(from, t.createAgent(side, 'normal'));
const key = (a: unknown) => JSON.stringify(a ?? null);

function corpMain(t: Tree, s: GameState): boolean {
  return !s.winner && t.core.actingSide(s) === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !t.core.activePrompt(s) && !s.turnStep;
}

/** The Corp's leaf (turnPlanner.ts leafValue's evaluate, as the Corp) of a board. */
const leaf = (t: Tree, s: GameState) => t.pricing.asSide('corp', () => t.evaluate.evaluate(s, 'corp'));

/** From `s`, `first` played, then the agents' copies to the end of the Runner's next turn (and to the game's end with `full`). */
function continuation(t: Tree, s: GameState, first: GameAction, agents: { corp: any; runner: any }, full: boolean): { leaf: number; result?: number; steps: number } {
  const T0 = s.turnNumber;
  const g = new t.GameRunner(t.core.executeAction(structuredClone(s), first), { corp: agentLike(t, 'corp', agents.corp), runner: agentLike(t, 'runner', agents.runner) });
  let steps = 0;
  while (steps < 3000 && !g.state.winner && g.state.turnNumber === T0 && g.step()) steps++;
  const v = g.state.winner ? (g.state.winner === 'corp' ? 1e3 : -1e3) : leaf(t, g.state);
  if (!full) return { leaf: v, steps };
  while (steps < MAX_STEPS && !g.state.winner && g.step()) steps++;
  return { leaf: v, result: g.state.winner === 'corp' ? 1 : 0, steps };
}

async function main() {
  const trees: Record<string, Tree> = {};
  for (const n of NAMES) trees[n] = await loadTree(n, makeTree(n));
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, arms: NAMES });
  const main = trees.Bp;
  let contN = 0;
  for (const { pool, d } of mine) {
    try {
      for (const t of Object.values(trees)) t.clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents = { corp: main.createAgent('corp', 'normal'), runner: main.createAgent('runner', 'normal') };
      const g = new main.GameRunner(main.core.createInitialGameState(main.decks.deckGameSetup(d.seed, c, r)), agents);
      const boards: unknown[] = [];
      for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
        const s: GameState = g.state;
        if (corpMain(main, s) && (d.seed * 31 + i) % EVERY === 0) {
          const picks: Record<string, string> = {};
          const acts: Record<string, GameAction> = {};
          const ms: Record<string, number> = {};
          for (const n of NAMES) {
            const t = trees[n];
            t.clear();
            const corp = agentLike(t, 'corp', agents.corp);
            const t0 = performance.now();
            const a = corp.chooseAction(structuredClone(s));
            ms[n] = Math.round(performance.now() - t0);
            picks[n] = key(a);
            acts[n] = a;
          }
          const board: Record<string, unknown> = { step: i, T: s.turnNumber, bpPick: picks.Bp, picks: Object.fromEntries(NAMES.map(n => [n, picks[n] === picks.Bp ? '=' : picks[n].slice(0, 120)])), ms };
          // Bar 11: why the Corp's pick moved from base's (A, the reply fenced, back at base's pick: the reply reading the walk)
          if (NAMES.includes('base') && picks.base !== picks.Bp) board.cause = NAMES.includes('A') ? (picks.A === picks.base ? 'reply' : 'other') : 'unsplit';
          if (CONT)
            for (const n of CONT_ARMS) {
              if (picks[n] === picks.Bp) continue;
              const full = contN++ % RESULT_EVERY === 0;
              main.clear();
              const mine = continuation(main, s, acts.Bp, agents, full);
              main.clear();
              const theirs = continuation(main, s, acts[n], agents, full);
              board[`cont${n}`] = { Bp: mine, [n]: theirs };
            }
          boards.push(board);
          main.clear();
        }
        const asked = boards.length && (boards[boards.length - 1] as any).step === i ? (boards[boards.length - 1] as any) : null;
        if (!g.step()) break;
        // The Bp arm's pick asked on a copy equals the game's own pick (the copy of the agent's fields is faithful)
        if (asked) asked.played = key(g.last) === asked.bpPick ? 'same' : 'differs';
      }
      out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, winner: g.state.winner ?? null, boards });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
