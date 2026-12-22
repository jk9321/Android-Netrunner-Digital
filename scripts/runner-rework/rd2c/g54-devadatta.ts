/**
 * R-D 2c: game #54 (report-54, tracker L-02): replay the recorded moves to each Devadatta Drone breach prompt and ask
 * the Normal Runner's answer there on this checkout, with the two prices the answer weighs: one more R&D access now
 * (runs.ts extraAccessWorth, the generic chain's runRestWorth) and the power counter it spends (its counter worth), and
 * the generic chain's score of each answer. Measurement only.
 */
import { readFileSync } from 'node:fs';
import { GameState, activePrompt, cardDef, createInitialGameState, executeAction } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { asSide } from '../../../src/ai/pricing';
import { inDecision } from '../../../src/ai/handValues';
import { extraAccessWorth } from '../../../src/ai/breachWorth';
import { counterWorthOf } from '../../../src/ai/effectValues';
import { evaluate } from '../../../src/ai/evaluate';
import { scoreAnswer, withChainWork } from '../../../src/ai/promptChain';
import { scoreOutcome, simulate } from '../../../src/ai/promptOutcome';
import { runRestWorth } from '../../../src/ai/runs';
import { deckGameSetup } from '../../../src/data/decks';

const r = JSON.parse(readFileSync('tests/fixtures/human-games/report-54.json', 'utf8'));
let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
if (r.startStops) s = { ...s, stops: r.startStops };
const r2 = (x: number) => Math.round(x * 1000) / 1000;
const agent = createAgent('runner', 'normal');
for (const move of r.moves) {
  const p = activePrompt(s);
  if (p && p.side === 'runner' && 'source' in p && p.source.cardCode === '35031') {
    const drone = s.runner.rig.programs.find(c => c.instanceId === p.source.instanceId)!;
    const drones = s.runner.rig.programs.filter(c => c.cardCode === '35031').map(c => `${c.instanceId}:${c.tokens.power ?? 0}`);
    const answer = asSide('runner', () => agent.chooseAction(s));
    const info = asSide('runner', () =>
      inDecision(s, 'runner', () => {
        const ans = (id: string) => ({ type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_choice', optionId: id } }) as const;
        const after = (id: string) => simulate(s, ans(id) as never);
        const use = after('use'), no = after('no');
        return {
          extra: r2(extraAccessWorth(s, 'rd')),
          counter: r2(counterWorthOf(s, '35031', 'power')),
          evalUse: use ? r2(evaluate(use, 'runner')) : null,
          evalNo: no ? r2(evaluate(no, 'runner')) : null,
          extraAccesses: s.activeRun?.extraAccesses,
          phase: s.activeRun?.phase,
          score: Object.fromEntries(['use', 'no'].map(id => [id, r2(withChainWork(s, at => scoreAnswer(s, p, ans(id) as never, after(id)!, 'runner', undefined, true, at)))])),
          outcome: Object.fromEntries(['use', 'no'].map(id => [id, r2(scoreOutcome(s, after(id)!, 'runner', undefined, true))])),
          rest: Object.fromEntries(['use', 'no'].map(id => [id, r2(runRestWorth(after(id)!, undefined, false))])),
          afterPhase: Object.fromEntries(['use', 'no'].map(id => [id, `${after(id)!.activeRun?.phase}/${after(id)!.activeRun?.extraAccesses}/${activePrompt(after(id)!)?.kind ?? '-'}`])),
        };
      }),
    );
    console.log(`T${s.turnNumber} prompt from ${drone.instanceId} (drones ${drones.join(', ')}); R&D ${s.corp.rd.length}; recorded: ${JSON.stringify(move.choice ?? move.type)}; beta: ${JSON.stringify((answer as { choice?: unknown }).choice ?? answer.type)}`);
    console.log(`   ${JSON.stringify(info)}`);
  }
  s = executeAction(s, move);
}
void cardDef;
