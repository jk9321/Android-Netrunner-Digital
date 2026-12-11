/**
 * Counts what the reply Runner's rankings score (the Corp planner's sampled Runner reply): actions per ranking by type,
 * actions whose card code and shape repeat another in the same ranking, run asks, and ms.
 *   POOL=std SEED=1501 npx vite-node scripts/levelup-m1/reply/rank-stats.ts
 */
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { GameAction, GameState, createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { STANDARD_POOL_DECKS } from '../../../src/data/testDecks/standardPool';
import { HeuristicRunnerAI } from '../../../src/ai/runnerAI';
import { installDiagnostics } from '../../../src/ai/diagnostics';

const d = installDiagnostics();
const stats = { rankings: 0, actions: 0, runs: 0, dupes: 0, ms: 0, byType: {} as Record<string, number>, dupeByType: {} as Record<string, number>, outRankings: 0, outMs: 0 };
const proto = HeuristicRunnerAI.prototype as unknown as { rankMainActions: (s: GameState, legal?: GameAction[]) => unknown };
const orig = proto.rankMainActions;
proto.rankMainActions = function (this: unknown, s: GameState, legal?: GameAction[]) {
  const t0 = performance.now();
  const out = orig.call(this, s, legal) as { action: GameAction }[];
  const ms = performance.now() - t0;
  if (!d.replying) { stats.outRankings++; stats.outMs += ms; return out; }
  stats.rankings++; stats.ms += ms;
  const seen = new Set<string>();
  const codeOf = (id?: string) => [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.instanceId === id);
  for (const { action: a } of out) {
    stats.actions++;
    stats.byType[a.type] = (stats.byType[a.type] ?? 0) + 1;
    if (a.type === 'INITIATE_RUN') stats.runs++;
    const card = 'cardInstanceId' in a ? codeOf(a.cardInstanceId as string) : undefined;
    const fresh = card && !card.hostedCards?.length && !Object.values(card.tokens ?? {}).some(n => n) && s.runner.grip.includes(card);
    const key = JSON.stringify({ ...a, cardInstanceId: fresh ? card!.cardCode : (a as { cardInstanceId?: string }).cardInstanceId });
    if (seen.has(key)) { stats.dupes++; stats.dupeByType[a.type] = (stats.dupeByType[a.type] ?? 0) + 1; }
    seen.add(key);
  }
  return out;
};

const seed = Number(process.env.SEED ?? 1501);
const pool = process.env.POOL === 'std' ? STANDARD_POOL_DECKS : ALL_DECKS;
const corps = pool.filter(x => x.side === 'corp');
const runners = pool.filter(x => x.side === 'runner');
const p = Math.floor((seed - 1001) / 10);
const c = corps[Math.floor(p / runners.length)];
const r = runners[p % runners.length];
const g = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const t0 = performance.now();
let n = 0;
while (n < 6000 && g.step()) n++;
console.log(JSON.stringify({ seed, corp: c.id, runner: r.id, steps: n, T: g.state.turnNumber, ms: Math.round(performance.now() - t0), ...stats }));
