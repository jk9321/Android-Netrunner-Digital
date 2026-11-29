/**
 * R-C1 W2 bar 8 (brief rc1-w2-readers-move.md bar 8; rulings b5-rulings.md 17 and the O2 red team's finding 5 and 6,
 * adversarial/2026-11-26-runner-o2/findings.md): the Runner's answers at a prompt inside a run, the walk's (the owner,
 * this checkout's src) against today's (the fenced path, R-140: runner/callers.ts' reply row, as tests/helpers/pricing.ts
 * onFencedPath asks it). Measurement only: src is read, never patched.
 *
 * The game plays on the branch (the Normal agents). At each Runner prompt with a source card inside a run (before the
 * breach), a copy of the playing Runner (its fields copied) is asked on the fenced path. Every such prompt is counted by
 * kind (`<card code>:<step>`); where the two answers differ, four arms are played on from copies of the playing agents to
 * the end of the Runner's next turn, read by the Runner's leaf (evaluate as the Runner; a win 1e3, a loss -1e3), with a
 * flatline flag, and every RESULT_EVERY-th board also played to the game's end (Runner win 1, else 0):
 *   owner       the walk's answer, played on by the branch (the policy as built)
 *   todayOnce   today's answer, then the branch (one answer changed)
 *   todayPolicy today's answer, then today's Runner throughout (the Runner's steps on the fenced path: a policy arm)
 *   noRun       the run-start board with that run barred (the Runner's own ranking without INITIATE_RUN on that
 *               server), then the branch; only for a run begun by INITIATE_RUN (a run event's run has no such arm)
 * F133's Corp half (bar 4(a), Rev 1): at every bypass prompt (step `bypass`), the Corp's model of it (rezModel.ts
 * runBypassed on the encountered ice, read at its rez) beside the walk's answer and today's; each disagreement listed.
 * The seed: the engine's RNG is in the state, so each arm's game differs from the owner's only in what the arm changes;
 * R&D and the stack are not reshuffled, so the spread is between boards and deals, not seeds (the O2 red team's 6e).
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/w2-in-run.ts -- POOL=batch,nrdb RESULT_EVERY=2
 *   ARGS="POOL=batch DEALS=1481 FORCE=1" npx vite-node scripts/runner-rework/w2-in-run.ts   (FORCE: a local check of the arms)
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { actingSide, activePrompt, createInitialGameState, executeAction, getLegalActions, type GameAction, type GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { clearHandCaches } from '../../src/ai/handValues';
import { clearDamageThreats } from '../../src/ai/effectValues';
import { evaluate } from '../../src/ai/evaluate';
import { asSide, withPricing } from '../../src/ai/pricing';
import { callerFor } from '../../src/ai/runner/callers';
import { runBypassed } from '../../src/ai/rezModel';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
const RESULT_EVERY = Number(process.env.RESULT_EVERY ?? 2);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
type Agents = { corp: any; runner: any };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const key = (a: unknown) => JSON.stringify(a ?? null);
const fenced = <T>(fn: () => T): T => withPricing({ caller: callerFor('reply', false) }, fn);

/** An agent's own fields onto a fresh agent of its side: plain data copied, class instances by their fields (w2-arms.ts). */
function copyFields(from: any, to: any) {
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (v === null || typeof v !== 'object') to[k] = v;
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype || v instanceof Map || v instanceof Set) to[k] = structuredClone(v);
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone({ ...v }));
  }
  return to;
}
const copyAgents = (a: Agents): Agents => ({ corp: copyFields(a.corp, createAgent('corp', 'normal')), runner: copyFields(a.runner, createAgent('runner', 'normal')) });

interface Arm {
  leaf: number;
  flat: boolean;
  result?: number;
  steps: number;
}

/** From `s`, `first` played, then the agents' copies to the end of the Runner's next turn (and to the game's end with `full`). */
function playOn(s: GameState, first: GameAction, agents: Agents, today: boolean, full: boolean): Arm {
  const T0 = s.turnNumber;
  const g = new GameRunner(executeAction(structuredClone(s), first), copyAgents(agents));
  const step = () => (today && actingSide(g.state) === 'runner' ? fenced(() => g.step()) : g.step());
  let steps = 0;
  while (steps < 3000 && !g.state.winner && g.state.turnNumber < T0 + 2 && step()) steps++;
  const flat = g.state.winner === 'corp' && /flatline/i.test(g.state.winReason ?? '');
  const leaf = g.state.winner ? (g.state.winner === 'runner' ? 1e3 : -1e3) : asSide('runner', () => evaluate(g.state, 'runner'));
  if (!full) return { leaf, flat, steps };
  while (steps < MAX_STEPS && !g.state.winner && step()) steps++;
  return { leaf, flat, result: g.state.winner === 'runner' ? 1 : 0, steps };
}

/** The Runner's pick on the run-start board with that run barred: its own ranking, the run's INITIATE_RUN left out. */
function barredPick(s: GameState, agents: Agents, server: string): GameAction | null {
  const r = copyAgents(agents).runner;
  const legal = getLegalActions(s, 'runner').filter(a => !(a.type === 'INITIATE_RUN' && a.targetServerId === server));
  const ranked = asSide('runner', () => r.rankMainActions(s, legal));
  return ranked[0]?.action ?? null;
}

let boards = 0;
function playDeal(pool: string, d: Deal) {
  clearHandCaches();
  clearDamageThreats();
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  const agents: Agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), agents);
  const kinds: Record<string, { asked: number; differ: number }> = {};
  const rows: unknown[] = [];
  const bypass: { kind: string; T: number; ice?: string; corpModel: boolean; owner: string; today: string }[] = [];
  let start: { s: GameState; agents: Agents; server: string } | null = null;
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const s: GameState = g.state;
    const run = s.activeRun;
    const p: any = activePrompt(s);
    const asked = !!run && !run.breached && run.phase !== 'access' && actingSide(s) === 'runner' && p?.side === 'runner' && 'source' in p && !!p.source;
    let row: any = null;
    if (asked) {
      const kind = `${p.source.cardCode}:${p.source.step}`;
      const k = (kinds[kind] ??= { asked: 0, differ: 0 });
      k.asked++;
      const ownerCopy = copyAgents(agents).runner;
      const todayCopy = copyAgents(agents).runner;
      const owner: GameAction = ownerCopy.chooseAction(structuredClone(s));
      const today: GameAction = fenced(() => todayCopy.chooseAction(structuredClone(s)));
      if (p.source.step === 'bypass' && run.icePosition !== null) {
        const ice = s.corp.servers[run.server]?.ice[run.icePosition];
        const said = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : '?');
        const corp = !!ice && runBypassed(s, ice);
        bypass.push({ kind, T: s.turnNumber, ice: ice?.cardCode, corpModel: corp, owner: said(owner), today: said(today) });
      }
      // FORCE=1 (a local check of the arms only): every asked board is played as if the answers differed
      if (key(owner) !== key(today) || process.env.FORCE === '1') {
        if (key(owner) !== key(today)) k.differ++;
        const full = boards++ % RESULT_EVERY === 0;
        const snap = copyAgents(agents);
        const arms: Record<string, Arm | null> = {
          owner: playOn(s, owner, snap, false, full),
          todayOnce: playOn(s, today, snap, false, full),
          todayPolicy: playOn(s, today, snap, true, full),
          noRun: null,
        };
        if (start && start.server === run.server && start.s.turnNumber === s.turnNumber) {
          const pick = barredPick(start.s, start.agents, start.server);
          if (pick) arms.noRun = playOn(start.s, pick, start.agents, false, full);
        }
        row = { kind, T: s.turnNumber, server: run.server, grip: s.runner.grip.length, owner: key(owner).slice(0, 160), today: key(today).slice(0, 160), viaRunEvent: !start || start.server !== run.server, arms };
        rows.push(row);
      }
    }
    // The run-start board, kept for the no-run arm: the board before an INITIATE_RUN, with copies of the agents as they were
    const before = !run && actingSide(s) === 'runner' && s.activePlayer === 'runner' && !p ? { s, agents: copyAgents(agents) } : null;
    if (!g.step()) break;
    const a: any = g.last;
    if (row) row.played = key(a) === row.owner ? 'owner' : key(a) === row.today ? 'today' : 'other';
    if (!run && g.state.activeRun) start = before && a?.type === 'INITIATE_RUN' ? { ...before, server: a.targetServerId } : null;
  }
  out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, winner: g.state.winner ?? null, kinds, rows, bypass });
}

function main() {
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length });
  for (const { pool, d } of mine) {
    try {
      playDeal(pool, d);
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard });
}
main();
