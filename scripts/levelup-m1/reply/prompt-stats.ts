/** Local measurement: the Corp's and Runner's prompt answers inside the Corp planner's sampled Runner reply, ms by prompt source card. */
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { GameAction, GameState, activePrompt, createInitialGameState, getCardDefinition } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { STANDARD_POOL_DECKS } from '../../../src/data/testDecks/standardPool';
import { HeuristicRunnerAI } from '../../../src/ai/runnerAI';
import { HeuristicCorpAI } from '../../../src/ai/corpAI';
import { installDiagnostics } from '../../../src/ai/diagnostics';

const d = installDiagnostics();
const by = new Map<string, { n: number; ms: number }>();
const wrap = (proto: { chooseAction: (s: GameState) => GameAction }, side: string) => {
  const orig = proto.chooseAction;
  proto.chooseAction = function (this: unknown, s: GameState) {
    const p = activePrompt(s);
    if (!d.replying || !p) return orig.call(this, s);
    const t0 = performance.now();
    const out = orig.call(this, s);
    const code = (p as { source?: { cardCode?: string } }).source?.cardCode;
    const key = `${side} ${p.side} ${p.kind} ${code ? getCardDefinition(code)?.title : '-'}`;
    const e = by.get(key) ?? { n: 0, ms: 0 };
    e.n++; e.ms += performance.now() - t0; by.set(key, e);
    return out;
  };
};
wrap(HeuristicRunnerAI.prototype as never, 'R');
wrap(HeuristicCorpAI.prototype as never, 'C');
const seed = Number(process.env.SEED ?? 2351);
const pool = process.env.POOL === 'std' ? STANDARD_POOL_DECKS : ALL_DECKS;
const corps = pool.filter(x => x.side === 'corp'), runners = pool.filter(x => x.side === 'runner');
const p = Math.floor((seed - 1001) / 10);
const c = corps[Math.floor(p / runners.length)], r = runners[p % runners.length];
const g = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const t0 = performance.now();
let n = 0;
while (n < 6000 && g.step()) n++;
console.log(seed, c.id, r.id, 'game ms', Math.round(performance.now() - t0));
for (const [k, v] of [...by].sort((a, b) => b[1].ms - a[1].ms).slice(0, 12)) console.log(Math.round(v.ms), v.n, (v.ms / v.n).toFixed(1), k);
