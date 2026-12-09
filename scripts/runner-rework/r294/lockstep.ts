/**
 * R-294 bars (issue #97, Propeller's counter boost played as BOOST_BREAKER): the full-Standard pool
 * (src/data/testDecks/standardPool.ts, every Corp deck against every Runner deck, one deal each, HOLDER_GAMES deals where
 * the Runner deck holds Propeller), played by this checkout's tree. Run on the base (beta plus this script) and on the
 * branch, the same deals:
 *   - each game's hash of its whole log and end shows whether play moved (bar: identical where no deck holds Propeller);
 *   - `acts` (6 hex characters a step: the step's action) and `prop` (a character a step: r = Propeller in the Runner's rig,
 *     g = in the grip only, 0 = neither) give the first step that differs between the trees and whether it stood on a
 *     Propeller board;
 *   - each side's decision time is summed;
 *   - every run the Runner starts from the main phase with Propeller installed holding a counter is judged by the engine
 *     (tests/helpers/walkJudge.ts judgeRun: the walk's line played in the engine) on a copy, so play is untouched: `gaps`
 *     lists the steps the translator found no action for.
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/r294/lockstep.ts
 *   ARGS="PAIRS=0-3" npx vite-node scripts/runner-rework/r294/lockstep.ts     (a local start-up check)
 * One JSON line per game on stdout.
 */
import { createHash } from 'node:crypto';
import { type GameState, activePrompt, createInitialGameState } from '../../../src/core';
import { counters } from '../../../src/core/engine/cardEffects';
import { deckGameSetup } from '../../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../../src/data/testDecks/standardPool';
import { createAgent } from '../../../src/ai';
import type { Agent } from '../../../src/ai/agent';
import { GameRunner } from '../../../src/ai/playout';
import { judgeRun } from '../../../tests/helpers/walkJudge';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const PROPELLER = '33027';
const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
const holds = (r: (typeof runners)[number]) => ((r.cards as Record<string, number>).Propeller ?? 0) > 0;
const HOLDER_GAMES = Number(process.env.HOLDER_GAMES ?? 3);
const pairs = corps.flatMap(c => runners.flatMap(r => Array.from({ length: holds(r) ? HOLDER_GAMES : 1 }, (_, g) => ({ c, r, g }))));
const [lo, hi] = (process.env.PAIRS ?? `0-${pairs.length}`).split('-').map(Number);

/** The side's agent with each decision's time summed into `ms`. */
function timed(agent: Agent, ms: { t: number }): Agent {
  return new Proxy(agent, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        const t0 = performance.now();
        try {
          return v.apply(target, args);
        } finally {
          ms.t += performance.now() - t0;
        }
      };
    },
  });
}

const rigCounters = (s: GameState) => s.runner.rig.programs.filter(c => c.cardCode === PROPELLER).reduce((n, c) => n + counters(c, 'power'), 0);
const where = (s: GameState) => (s.runner.rig.programs.some(c => c.cardCode === PROPELLER) ? 'r' : s.runner.grip.some(c => c.cardCode === PROPELLER) ? 'g' : '0');
const short = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 6);

for (let i = lo; i < Math.min(hi, pairs.length); i++) {
  if (i % shards !== shard) continue;
  const { c, r, g } = pairs[i];
  const holder = holds(r);
  const time = { corp: { t: 0 }, runner: { t: 0 } };
  const t0 = Date.now();
  const gr = new GameRunner(createInitialGameState(deckGameSetup(3000 + 1000 * g + corps.indexOf(c) * runners.length + runners.indexOf(r), c, r)), { corp: timed(createAgent('corp'), time.corp), runner: timed(createAgent('runner'), time.runner) });
  const judged: { turn: number; server: string; counters: number; kind: string; diffs: string[]; gaps: string[] }[] = [];
  let acts = '';
  let prop = '';
  let steps = 0;
  let error: string | undefined;
  try {
    for (; steps < 4000 && !gr.state.winner && gr.state.turnNumber <= 40; steps++) {
      const before = gr.state;
      if (!gr.step()) break;
      const after = gr.state;
      acts += short(gr.last);
      prop += where(before);
      const started = after.activeRun && !before.activeRun && after.activePlayer === 'runner' && after.runsThisTurn.length > before.runsThisTurn.length;
      if (holder && started && !activePrompt(before) && rigCounters(before) > 0) {
        try {
          const j = judgeRun(structuredClone(before), after.activeRun!.server);
          judged.push({ turn: before.turnNumber, server: after.activeRun!.server, counters: rigCounters(before), kind: j.actual.kind, diffs: j.diffs, gaps: j.gaps });
        } catch (e) {
          judged.push({ turn: before.turnNumber, server: after.activeRun!.server, counters: rigCounters(before), kind: 'error', diffs: [String(e).slice(0, 160)], gaps: [] });
        }
      }
    }
  } catch (e) {
    error = String(e).slice(0, 200);
  }
  const s = gr.state;
  const hash = createHash('sha256').update(JSON.stringify(s.log ?? [])).update(JSON.stringify([s.winner, s.corp.score, s.runner.score, s.turnNumber])).digest('hex').slice(0, 16);
  console.log(JSON.stringify({ i, g, corp: c.id, runner: r.id, holder, turn: s.turnNumber, winner: s.winner ?? null, score: [s.corp.score, s.runner.score], steps, hash, corpMs: Math.round(time.corp.t), runnerMs: Math.round(time.runner.t), secs: Math.round((Date.now() - t0) / 1000), judged, acts, prop, ...(error ? { error } : {}) }));
}
