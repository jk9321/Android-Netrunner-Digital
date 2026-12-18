/**
 * Prints the Corp's gameplan order on a board (corp gameplan part A probe): a fixture state file (STATE=tests/fixtures/x.json)
 * or a saved human game at a move (GAME=tests/fixtures/human-games/report-N.json AT=<move index>).
 *   GAME=tests/fixtures/human-games/report-114.json AT=200 npx vite-node scripts/gameplan/order.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import '../../src/ai';
import { corpCandidates } from '../../src/ai/corp/candidates';
import { inDecision } from '../../src/ai/handValues';
import { corpDecisionView } from '../../src/ai/turnPlanner';

function board(): GameState {
  if (process.env.STATE) return JSON.parse(readFileSync(process.env.STATE, 'utf8'));
  const saved = JSON.parse(readFileSync(process.env.GAME!, 'utf8')) as { config: { seed: number; corpDeck: never; runnerDeck: never }; startStops?: GameState['stops']; moves: GameAction[] };
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  const at = Number(process.env.AT ?? saved.moves.length);
  let i = 0;
  for (; i < at; i++) s = executeAction(s, saved.moves[i]);
  // On to the Corp's first main-phase decision from there (past turn-start rezzes and prompts)
  const main = (x: GameState) => x.activePlayer === 'corp' && !activePrompt(x) && !x.activeRun && !getLegalActions(x, 'corp').some(a => a.type === 'START_TURN') && getLegalActions(x, 'corp').some(a => a.type === 'GAIN_CREDIT');
  for (; i < saved.moves.length && !main(s); i++) s = executeAction(s, saved.moves[i]);
  console.log('move', i);
  return s;
}
const s = board();
const v = corpDecisionView(s);
const name = (id?: string) => { const c = [...v.corp.hq, ...Object.values(v.corp.servers).flatMap(x => [...x.ice, ...x.root])].find(c => c.instanceId === id); return c ? cardDef(c).title : id ?? ''; };
console.log(`turn ${s.turnNumber} active ${s.activePlayer} clicks ${s.corp.clicks} credits ${s.corp.credits} runner ${s.runner.credits}cr`);
for (const [id, sv] of Object.entries(v.corp.servers)) console.log(`  ${id}: ice [${sv.ice.map(c => cardDef(c).title + (c.isRezzed ? '*' : '')).join(', ')}] root [${sv.root.map(c => cardDef(c).title + (c.isRezzed ? '*' : '')).join(', ')}]`);
console.log(`  HQ: ${v.corp.hq.map(c => cardDef(c).title).join(', ')}`);
const list = inDecision(v, 'corp', () => corpCandidates(v, getLegalActions(v, 'corp'), { held: null, freeExhausted: false }));
for (const c of list) {
  const a = c.action as { type: string; cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
  console.log(`${c.behind ? 'B ' : '  '}${c.section.padEnd(13)} L${c.line} ${a.type} ${name(a.cardInstanceId)} ${a.asNewRemote ? '->new' : a.targetServerId ? '->' + a.targetServerId : ''} [${c.keys.map(k => Math.round(k * 10) / 10).join(',')}]${c.econ ? ' econ' : ''}${c.support ? ' support' : ''}`);
}
