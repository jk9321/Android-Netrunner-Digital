/**
 * R-402 traces: replay one count game (same deal, same agents as count.ts) to a Runner turn and print each Runner
 * decision of that turn: the clicks, the grip, the action the agent took, and the planner-off leaf ranking (top 6 with
 * scores, on a structuredClone). With the beta Runner the pick is the planner's; a pick that is not the leaf's top is the
 * planner's playout overruling the leaf.
 *
 *   ARGS="POOL=std SEED=2611 RUNNER_DECK=std-umbrella-supremacy CORP_DECK=std-high-speed-rail-3 TURN=6 RUNNER=beta" bun ... scripts/r402/trace.ts
 */
import { GameState, actingSide, createInitialGameState, getCardDefinition } from '../../src/core';
import { createAgent } from '../../src/ai';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const pool = process.env.POOL === 'nsg' ? ALL_DECKS : STANDARD_POOL_DECKS;
const c = pool.find(d => d.id === process.env.CORP_DECK)!;
const r = pool.find(d => d.id === process.env.RUNNER_DECK)!;
const TURN = Number(process.env.TURN);
const title = (code: string) => getCardDefinition(code)?.title ?? code;
const describe = (s: GameState, a: import('../../src/core').GameAction): string => {
  const id = 'cardInstanceId' in a ? a.cardInstanceId : undefined;
  const card = id ? [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(x => x.instanceId === id) : undefined;
  if (a.type === 'INITIATE_RUN') return `run ${a.targetServerId}`;
  if (a.type === 'RESOLVE_PROMPT') return `answer ${JSON.stringify(a.choice).slice(0, 70)}`;
  return card ? `${a.type.replace('PLAY_OPERATION_OR_EVENT', 'play').replace('INSTALL_CARD', 'install')} ${title(card.cardCode)}` : a.type;
};

const runner = process.env.RUNNER === 'off' ? new HeuristicRunnerAI({ planner: false }) : createAgent('runner', 'normal');
const gr = new GameRunner(createInitialGameState(deckGameSetup(Number(process.env.SEED), c, r)), { corp: createAgent('corp', 'normal'), runner });
for (let i = 0; i < 8000; i++) {
  const s = gr.state;
  if (s.winner || !actingSide(s) || s.turnNumber > TURN) break;
  const mine = s.turnNumber === TURN && s.activePlayer === 'runner' && actingSide(s) === 'runner';
  if (mine && !s.pendingPrompts.length && !s.activeRun && s.runner.clicks > 0) {
    console.log(`clicks ${s.runner.clicks}, credits ${s.runner.credits}, grip [${s.runner.grip.map(x => title(x.cardCode)).join(', ')}]`);
    const ranked = new HeuristicRunnerAI({ planner: false }).rankMainActions(structuredClone(s));
    for (const row of ranked.slice(0, 6)) console.log(`     ${row.score.toFixed(2).padStart(8)}  ${describe(s, row.action)}`);
  }
  gr.step();
  const a = gr.last!;
  if (mine && a.player === 'runner' && a.type !== 'PASS' && a.type !== 'CONTINUE_RUN') console.log(`  -> ${describe(s, a)}`);
}
