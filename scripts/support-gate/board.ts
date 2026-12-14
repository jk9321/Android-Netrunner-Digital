/**
 * Build 1 (support cards into the search): one board replayed. Plays an AI v AI game to the Corp's main decision at
 * <turn>/<clicks>, prints the board, the order (corp/candidates.ts corpCandidates: line, behind, play value), the
 * planner's intake and, for the decision taken, whether the look-ahead ran and its candidates' values.
 *   npx vite-node scripts/support-gate/board.ts -- <corp deck> <runner deck> <seed> <turn> <clicks>
 */
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { asRanked, corpCandidates, plannerIntake } from '../../src/ai/corp/candidates';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';

const deckOf = (id: string) => [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(x => x.id === id)!;
const [cd, rd, seedA, turnA, clicksA] = process.argv.slice(2).filter(a => a !== '--');
const gr = new GameRunner(createInitialGameState(deckGameSetup(Number(seedA), deckOf(cd), deckOf(rd))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const title = (s: GameState, id?: string) => {
  const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice])].find(x => x.instanceId === id) : undefined;
  return c ? cardDef(c).title : '';
};
export const show = (s: GameState, a: GameAction) => `${a.type} ${title(s, (a as { cardInstanceId?: string }).cardInstanceId)}${'targetServerId' in a && a.targetServerId ? ' @' + a.targetServerId : ''}${'asNewRemote' in a && a.asNewRemote ? ' @new' : ''}`;
const board = (s: GameState) => Object.values(s.corp.servers).map(v => `${v.id}: ice[${v.ice.map(c => cardDef(c).title + (c.isRezzed ? '' : '(u)')).join(',')}] root[${v.root.map(c => cardDef(c).title + (c.advancementCounters ? '+' + c.advancementCounters : '')).join(',')}]`).join('\n  ');
const diag = installDiagnostics();
let cands: { values: number[]; actions: GameAction[] } | null = null;
diag.onCandidates = (side, values, actions) => { if (side === 'corp' && !cands) cands = { values: [...values], actions: [...actions] }; };
for (let n = 0; n < 8000; n++) {
  const s = gr.state;
  const main = s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && !s.priority && s.turnStep?.kind !== 'corp_turn_start';
  const auto = turnA === 'auto' && main && s.corp.clicks > 0 && s.turnNumber >= Number(clicksA) && corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }).some(c => c.line === 4 && c.behind && ['PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'ADVANCE_CARD'].includes(c.action.type) && !/Hedge Fund|Petty Cash/.test(title(s, (c.action as { cardInstanceId?: string }).cardInstanceId)));
  if (auto || (main && s.turnNumber === Number(turnA) && s.corp.clicks === Number(clicksA))) {
    console.log(`T${s.turnNumber} clicks ${s.corp.clicks} credits ${s.corp.credits} | Runner credits ${s.runner.credits} tags ${s.runner.tags} | score ${s.corp.score}-${s.runner.score}`);
    console.log(`HQ: ${s.corp.hq.map(c => cardDef(c).title).join(', ')}\n  ${board(s)}`);
    const order = corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false });
    console.log('order (line, behind, play value):');
    order.forEach((c, i) => (i < 8 || c.line === 4 || c.line === 10) && console.log(`  ${String(i).padStart(2)} L${c.line}${c.behind ? ' behind' : '       '} ${(c.line === 10 ? '' : (-c.keys[0]).toFixed(1)).padStart(6)}  ${show(s, c.action)}`));
    const ranked = asRanked(s, order);
    const open = ranked.filter(r => r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');
    const intake = plannerIntake(open, 4);
    console.log('intake: ' + intake.picked.map(p => show(s, p.action) + (intake.slots.get(p) ? ` [${intake.slots.get(p)}]` : '')).join(' | '));
    cands = null;
    gr.step();
    const cc = cands as { values: number[]; actions: GameAction[] } | null;
    console.log(`picked: ${show(s, gr.last!)} ${cc ? '(look-ahead ran)' : '(no look-ahead: a counted step or the plan from an earlier click)'}`);
    if (cc) cc.actions.forEach((a, i) => console.log(`  ${cc.values[i].toFixed(1).padStart(7)}  ${show(s, a)}`));
    if (!auto || cc) break;
    continue;
  }
  if (!gr.step()) break;
}
