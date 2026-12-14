/**
 * PF1 bars (brief netrunner-ai/runner-rework/briefs/rd-pf1-run-money.md; R-D ruling r-d/pf1/ruling-step0.md): a lockstep
 * of this checkout's AI against an older tree's (OLD_AI, a checkout of the base) on Standard pool deals. The game is
 * played by this tree's agents; at EVERY decision of either side the old tree's agent for that side is asked the same
 * board too (so its memory sees every board the new one does), and each differing pick is written. Each step is
 * GameRunner.step's (src/ai/playout.ts: the Corp's rez window and the Runner's off-turn window asked as it asks them). Mode `identical`:
 * the Runner decks holding none of Fencer Fueno, Debbie "Downtown" Moreira, Side Hustle, Knickknack, Coalescence or
 * Physarum Entangler (bar: no difference). Mode `fire`: the Fencer Fueno decks (the fire count: each differing pick,
 * with the after-success credits on the board and the run's phase, so it can be read and explained).
 *
 *   OLD_AI=/tmp/wt-base MODE=identical|fire SHARD=0/4 npx vite-node scripts/runner-rework/pf1/lockstep.ts
 * PAIRS=1,6 plays only those pairs; DUMP_DIR=<dir> writes the board of each differing pick (g<pair>-d<decision>.json).
 * One JSON line per game on stdout.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type GameAction, type GameState, actingSide, activePrompt, createInitialGameState, executeAction, wantsStop } from '../../../src/core';
import type { Agent } from '../../../src/ai/agent';
import { rezCandidates } from '../../../src/ai/playout';
import { counters } from '../../../src/core/engine/cardEffects';
import { deckGameSetup } from '../../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../../src/data/testDecks/standardPool';
import { createAgent } from '../../../src/ai';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const mode = process.env.MODE ?? 'identical';
const old = (await import(resolve(process.env.OLD_AI ?? 'old', 'src/ai/index.ts'))) as { createAgent: typeof createAgent };
const NAMED = ['Fencer Fueno', 'Debbie "Downtown" Moreira', 'Side Hustle', 'Knickknack', 'Coalescence', 'Physarum Entangler'];
const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
const has = (d: (typeof STANDARD_POOL_DECKS)[number], t: string) => ((d.cards as Record<string, number>)[t] ?? 0) > 0;
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner').filter(r => (mode === 'fire' ? has(r, 'Fencer Fueno') : !NAMED.some(t => has(r, t))));
const PER = Number(process.env.PER ?? 2);
const pairs = runners.flatMap((r, ri) => Array.from({ length: PER }, (_, k) => ({ r, c: corps[(ri * PER + k) % corps.length] })));
const MAX_TURN = Number(process.env.MAX_TURN ?? 40);

const fueno = (s: GameState) => s.runner.rig.resources.filter(c => c.cardCode === '26007').reduce((n, c) => n + counters(c, 'credit'), 0);
const short = (a: GameAction) => JSON.stringify(a).replace(/"player":"\w+",?/, '').slice(0, 160);

/** GameRunner.step's pick for `side` on `state` (a copy), from `agent`. */
function ask(agent: Agent, state0: GameState, side: 'corp' | 'runner'): GameAction {
  const state = structuredClone(state0);
  const window = state.priority;
  if (state.pendingPrompts.length === 0 && window && window.holder !== state.activePlayer) {
    const pass: GameAction = { type: 'PASS', player: side };
    const want = wantsStop(state, side, window);
    let choice: GameAction | null = null;
    if (want && side === 'corp' && (window.step === 'approach_ice' || window.step === 'approach_server')) choice = agent.chooseRez?.(state, rezCandidates(state, window.step)) ?? null;
    else if (want && side === 'runner' && window.step === 'corp_action') choice = agent.chooseOffTurn?.(state) ?? null;
    return choice ?? pass;
  }
  return agent.chooseAction(state);
}

for (let i = 0; i < pairs.length; i++) {
  if (i % shards !== shard) continue;
  if (process.env.PAIRS && !process.env.PAIRS.split(',').map(Number).includes(i)) continue;
  const { r, c } = pairs[i];
  const seed = 5000 + i;
  const t0 = Date.now();
  const nu = { corp: createAgent('corp'), runner: createAgent('runner') };
  const ol = { corp: old.createAgent('corp'), runner: old.createAgent('runner') };
  let s: GameState = createInitialGameState(deckGameSetup(seed, c, r));
  const diffs: Record<string, unknown>[] = [];
  let decisions = 0;
  let error: string | undefined;
  try {
    for (let step = 0; step < 4000 && !s.winner && s.turnNumber <= MAX_TURN; step++) {
      const p = activePrompt(s);
      const side = actingSide(s);
      if (!side) break;
      const a = ask(nu[side], s, side);
      const b = ask(ol[side], s, side);
      decisions++;
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        if (process.env.DUMP_DIR) writeFileSync(`${process.env.DUMP_DIR}/g${i}-d${decisions}.json`, JSON.stringify(s));
        diffs.push({ at: decisions, turn: s.turnNumber, side, prompt: p?.kind ?? null, phase: s.activeRun ? (s.activeRun.isSuccessful ? 'success' : s.activeRun.phase) : null, server: s.activeRun?.server ?? null, fueno: fueno(s), pool: s.runner.credits, clicks: s.runner.clicks, new: short(a), old: short(b) });
      }
      s = executeAction(s, a);
    }
  } catch (e) {
    error = String(e).slice(0, 200);
  }
  console.log(JSON.stringify({ i, mode, corp: c.id, runner: r.id, seed, turn: s.turnNumber, winner: s.winner ?? null, score: [s.corp.score, s.runner.score], decisions, diffCount: diffs.length, secs: Math.round((Date.now() - t0) / 1000), diffs, ...(error ? { error } : {}) }));
}
