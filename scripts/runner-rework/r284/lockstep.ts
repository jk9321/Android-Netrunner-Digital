/**
 * R-284 bars (brief netrunner-ai/runner-rework/briefs/rd-284-taka-program-credits.md): the full-Standard pool
 * (src/data/testDecks/standardPool.ts, every Corp deck against every Runner deck, one deal each, PAYER_GAMES where the
 * Runner deck holds a program-only payer), played by this checkout's
 * tree. Run on the base (beta plus this script) and on the branch, the same deals: a game's hash of its whole log and end
 * shows whether play moved (bar 1: identical where no deck holds a program-only payer, Trickster Taka or Mantle); each
 * side's decision time is summed (bar 4); and on a Runner deck that holds one, every run the Runner starts with credits on
 * such a card is judged by the engine (tests/helpers/walkJudge.ts judgeRun: the walk's line played in the engine, its end
 * board compared field by field) on a copy, so play is untouched (bar 3: no plan/prompt disagreement on these lines).
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/r284/lockstep.ts
 *   ARGS="PAIRS=0-3" npx vite-node scripts/runner-rework/r284/lockstep.ts     (a local start-up check)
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
const PAYERS = ['26009', '26088']; // Trickster Taka, Mantle (CardAI programRunCredits)
const PAYER_TITLES = ['Trickster Taka', 'Mantle'];
const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
const holds = (r: (typeof runners)[number]) => PAYER_TITLES.some(t => (r.cards as Record<string, number>)[t] > 0);
// Every pairing's deal 0; a pairing whose Runner deck holds a payer plays PAYER_GAMES deals (more judged runs)
const PAYER_GAMES = Number(process.env.PAYER_GAMES ?? 3);
const pairs = corps.flatMap(c => runners.flatMap(r => Array.from({ length: holds(r) ? PAYER_GAMES : 1 }, (_, g) => ({ c, r, g }))));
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

const rigCredits = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.resources].filter(c => PAYERS.includes(c.cardCode)).reduce((n, c) => n + counters(c, 'credit'), 0);

for (let i = lo; i < Math.min(hi, pairs.length); i++) {
  if (i % shards !== shard) continue;
  const { c, r, g } = pairs[i];
  const judge = holds(r);
  const time = { corp: { t: 0 }, runner: { t: 0 } };
  const t0 = Date.now();
  const gr = new GameRunner(createInitialGameState(deckGameSetup(3000 + 1000 * g + corps.indexOf(c) * runners.length + runners.indexOf(r), c, r)), { corp: timed(createAgent('corp'), time.corp), runner: timed(createAgent('runner'), time.runner) });
  const judged: { turn: number; server: string; credits: number; kind: string; diffs: string[]; gaps: string[] }[] = [];
  let steps = 0;
  let error: string | undefined;
  try {
    for (; steps < 4000 && !gr.state.winner && gr.state.turnNumber <= 40; steps++) {
      const before = gr.state;
      if (!gr.step()) break;
      const after = gr.state;
      // A run the Runner started with credits on a program-only payer: judged by the engine from the board before it
      const started = after.activeRun && !before.activeRun && after.activePlayer === 'runner' && after.runsThisTurn.length > before.runsThisTurn.length;
      // (a plain run action from the main phase: a run event's own prompt is not one the judge replays)
      if (judge && started && !activePrompt(before) && rigCredits(before) > 0) {
        try {
          const j = judgeRun(structuredClone(before), after.activeRun!.server);
          judged.push({ turn: before.turnNumber, server: after.activeRun!.server, credits: rigCredits(before), kind: j.actual.kind, diffs: j.diffs, gaps: j.gaps });
        } catch (e) {
          judged.push({ turn: before.turnNumber, server: after.activeRun!.server, credits: rigCredits(before), kind: 'error', diffs: [String(e).slice(0, 160)], gaps: [] });
        }
      }
    }
  } catch (e) {
    error = String(e).slice(0, 200);
  }
  const s = gr.state;
  const hash = createHash('sha256').update(JSON.stringify(s.log ?? [])).update(JSON.stringify([s.winner, s.corp.score, s.runner.score, s.turnNumber])).digest('hex').slice(0, 16);
  console.log(JSON.stringify({ i, g, corp: c.id, runner: r.id, payer: judge, turn: s.turnNumber, winner: s.winner ?? null, score: [s.corp.score, s.runner.score], steps, hash, corpMs: Math.round(time.corp.t), runnerMs: Math.round(time.runner.t), secs: Math.round((Date.now() - t0) / 1000), judged, ...(error ? { error } : {}) }));
}
