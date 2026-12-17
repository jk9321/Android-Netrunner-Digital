/**
 * The gameplan order after the Corp plays the order's first move n times (STEPS, default 1) on a saved human game's board
 * (corp gameplan part A probe; GAME and AT as order.ts).
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import '../../src/ai';
import { corpCandidates } from '../../src/ai/corp/candidates';
import { inDecision } from '../../src/ai/handValues';
import { answerPrompt } from '../../src/ai/prompts';
import { runSuccess, stealOdds } from '../../src/ai/effectValues';
import { breachAccesses } from '../../src/ai/runs';
import { serverHold } from '../../src/ai/corp/hold';

const saved = JSON.parse(readFileSync(process.env.GAME!, 'utf8')) as { config: { seed: number; corpDeck: never; runnerDeck: never }; startStops?: GameState['stops']; moves: GameAction[] };
let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
if (saved.startStops) s = { ...s, stops: saved.startStops };
let i = 0;
for (; i < Number(process.env.AT); i++) s = executeAction(s, saved.moves[i]);
const main = (x: GameState) => x.activePlayer === 'corp' && !activePrompt(x) && !x.activeRun && !getLegalActions(x, 'corp').some(a => a.type === 'START_TURN') && getLegalActions(x, 'corp').some(a => a.type === 'GAIN_CREDIT');
for (; i < saved.moves.length && !main(s); i++) s = executeAction(s, saved.moves[i]);
const name = (st: GameState, id?: string) => { const c = [...st.corp.hq, ...Object.values(st.corp.servers).flatMap(x => [...x.ice, ...x.root])].find(c => c.instanceId === id); return c ? cardDef(c).title : id ?? ''; };
const show = (a: GameAction, st: GameState) => { const x = a as { type: string; cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean }; return `${x.type} ${name(st, x.cardInstanceId)} ${x.asNewRemote ? '->new' : x.targetServerId ? '->' + x.targetServerId : ''}`; };
for (let n = 0; n < Number(process.env.STEPS ?? 3) && s.corp.clicks > 0; n++) {
  const list = inDecision(s, 'corp', () => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }));
  console.log(`click ${n + 1} (${s.corp.clicks} clicks, ${s.corp.credits} cr): ` + list.slice(0, 4).map(c => `${c.section}:${show(c.action, s)}`).join(' | '));
  const odds = inDecision(s, 'corp', () => Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length).map(v => `${v.id} steal ${stealOdds(s, v.id).toFixed(2)} holds ${serverHold(s, v.id, { when: 'runnerTurn' }).holds}`).join('; ') + ` | hq run ${runSuccess(s, 'hq').toFixed(2)} acc ${breachAccesses(s, 'hq').accesses} hq ${s.corp.hq.length}`);
  console.log('   ' + odds);
  s = executeAction(s, list[0].action);
  for (let k = 0; k < 6 && activePrompt(s)?.side === 'corp'; k++) s = executeAction(s, answerPrompt(s, 'corp'));
}
