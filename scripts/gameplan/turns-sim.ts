/**
 * Corp gameplan part A probe: from a saved human game's board (GAME, AT as order.ts) the Corp plays the order's first
 * move every click for TURNS Corp turns while the Runner passes its turns (its clicks set to 0: no runs, no money), and
 * each Corp click is printed with its section. Shows what the order builds when left alone (not a game).
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import '../../src/ai';
import { corpCandidates } from '../../src/ai/corp/candidates';
import { inDecision } from '../../src/ai/handValues';
import { answerPrompt } from '../../src/ai/prompts';

const saved = JSON.parse(readFileSync(process.env.GAME!, 'utf8')) as { config: { seed: number; corpDeck: never; runnerDeck: never }; startStops?: GameState['stops']; moves: GameAction[] };
let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
if (saved.startStops) s = { ...s, stops: saved.startStops };
for (let i = 0; i < Number(process.env.AT); i++) s = executeAction(s, saved.moves[i]);
const name = (st: GameState, id?: string) => { const c = [...st.corp.hq, ...Object.values(st.corp.servers).flatMap(x => [...x.ice, ...x.root])].find(c => c.instanceId === id); return c ? cardDef(c).title : id ?? ''; };
const show = (a: GameAction, st: GameState) => { const x = a as { type: string; cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean }; return `${x.type} ${name(st, x.cardInstanceId)}${x.asNewRemote ? ' ->new' : x.targetServerId ? ' ->' + x.targetServerId : ''}`; };
let turns = 0;
for (let n = 0; n < 400 && turns < Number(process.env.TURNS ?? 3) && !s.winner; n++) {
  const p = activePrompt(s);
  if (p) { s = executeAction(s, answerPrompt(s, p.side)); continue; }
  const side = s.activePlayer;
  const legal = getLegalActions(s, side);
  const start = legal.find(a => a.type === 'START_TURN');
  if (start) { s = executeAction(s, start); continue; }
  if (side === 'runner') {
    if (s.runner.clicks > 0) s = { ...structuredClone(s), runner: { ...structuredClone(s.runner), clicks: 0 } };
    const end = getLegalActions(s, 'runner').find(a => a.type === 'END_TURN');
    if (!end) { s = executeAction(s, getLegalActions(s, 'runner')[0]); continue; }
    s = executeAction(s, end);
    continue;
  }
  const list = inDecision(s, 'corp', () => corpCandidates(s, legal, { held: null, freeExhausted: false }));
  const first = list[0];
  if (first.action.type === 'END_TURN') turns++;
  if (first.action.type !== 'END_TURN' || legal.length) console.log(`T${s.turnNumber} ${s.corp.clicks}cl ${s.corp.credits}cr  ${first.section}: ${show(first.action, s)}`);
  s = executeAction(s, first.action);
}
for (const [id, sv] of Object.entries(s.corp.servers)) console.log(`  ${id}: ice [${sv.ice.map(c => cardDef(c).title + (c.isRezzed ? '*' : '')).join(', ')}] root [${sv.root.map(c => cardDef(c).title).join(', ')}]`);
console.log('  HQ: ' + s.corp.hq.map(c => cardDef(c).title).join(', '));
