/**
 * Per-deck test positions (tracker F323): rebuilds each board from a recorded game and asks today's Corp for its pick.
 *
 *   bun scripts/simple-corp/positions.ts <positions.json> <records.jsonl | folder of them> [--show]
 *
 * positions.json: [{ id, seed | game, at, right: [match...], why, backing }]
 *   seed: a deal in the records (record.ts); game: a bug-report file (tests/fixtures/human-games/...) instead
 *   at: the index of the Corp move to judge; the board is the one before it
 *   right: any of these may be picked. A match lists the action fields that must be equal; `title` names the action's card
 * --show prints the board's turn, the legal actions and the recorded move, to find `at` and `right`. A position whose
 * recorded move differs from a fresh agent's pick says "differs from the record" (records of the same commit only).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../../src/core';
import { createAgent } from '../../src/ai';
import { rezCandidates } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

type Match = Partial<GameAction> & { title?: string };
type Position = { id: string; seed?: number; game?: string; at: number; right: Match[]; why: string; backing: string };
type Rec = { config: { seed: number; corp: string; runner: string }; startStops: GameState['stops']; moves: GameAction[] };

const [posFile, recPath, ...flags] = process.argv.slice(2).filter(a => a !== '--');
if (!posFile || !recPath) throw new Error('usage: positions.ts <positions.json> <records.jsonl | folder> [--show]');
const positions = JSON.parse(readFileSync(posFile, 'utf8')) as Position[];
const files = statSync(recPath).isDirectory() ? readdirSync(recPath).filter(f => f.endsWith('.jsonl')).map(f => `${recPath}/${f}`) : [recPath];
const wanted = new Set(positions.map(p => p.seed));
const records = new Map<number, Rec>();
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const seed = Number(line.match(/^\{"config":\{"seed":(\d+)/)?.[1]);
    if (wanted.has(seed)) records.set(seed, JSON.parse(line) as Rec);
  }
}
const deck = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
/** The game a position names: its first board and its moves. */
function gameOf(p: Position): { state: GameState; moves: GameAction[] } {
  if (p.game) {
    const r = JSON.parse(readFileSync(p.game, 'utf8'));
    return { state: { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops }, moves: r.moves };
  }
  const r = records.get(p.seed!);
  if (!r) throw new Error(`${p.id}: seed ${p.seed} is not in the records`);
  return { state: { ...createInitialGameState(deckGameSetup(r.config.seed, deck(r.config.corp) as never, deck(r.config.runner) as never)), stops: r.startStops }, moves: r.moves };
}
const titleOf = (s: GameState, a: GameAction) => {
  const id = 'cardInstanceId' in a ? a.cardInstanceId : undefined;
  const card = id ? findCardAnywhere(s, id) : undefined;
  return card ? cardDef(card as never).title : undefined;
};
const text = (s: GameState, a: GameAction) => JSON.stringify({ title: titleOf(s, a), ...a });
const fits = (s: GameState, a: GameAction, m: Match) =>
  Object.entries(m).every(([k, v]) => JSON.stringify(k === 'title' ? titleOf(s, a) : (a as unknown as Record<string, unknown>)[k]) === JSON.stringify(v));

const pass: GameAction = { type: 'PASS', player: 'corp' } as GameAction;
/** The Corp's pick on a board where it is asked (its own decision, or a rez window in a run). */
function ask(agent: ReturnType<typeof createAgent>, s: GameState): GameAction {
  const w = s.priority;
  if (s.activeRun && w?.holder === 'corp' && !s.pendingPrompts.length) {
    return w.step === 'approach_ice' || w.step === 'approach_server' ? (agent.chooseRez?.(s, rezCandidates(s, w.step)) ?? pass) : pass;
  }
  return agent.chooseAction(s);
}

let passed = 0;
for (const p of positions) {
  const game = gameOf(p);
  if (game.moves[p.at]?.player !== 'corp') throw new Error(`${p.id}: move ${p.at} is not the Corp's`);
  let s = game.state;
  // The agent plans a turn as a line, so it is asked at each of this turn's own Corp decisions first (its answers are
  // not played: the recorded moves are)
  const boards = [s, ...game.moves.slice(0, p.at).map(m => (s = executeAction(s, m)))];
  const agent = createAgent('corp', 'normal');
  if (s.activePlayer === 'corp') {
    for (const [i, b] of boards.slice(0, -1).entries()) if (b.turnNumber === s.turnNumber && b.activePlayer === 'corp' && game.moves[i].player === 'corp') ask(agent, b);
  }
  const legal = getLegalActions(s, 'corp');
  const pick = ask(agent, s);
  if (!p.right.some(m => legal.some(a => fits(s, a, m)))) console.log(`${p.id}: BAD POSITION, no legal action fits "right"`);
  const ok = p.right.some(m => fits(s, pick, m));
  if (ok) passed++;
  const cold = !p.game && JSON.stringify(pick) !== JSON.stringify(game.moves[p.at]) ? ' (differs from the record)' : '';
  console.log(`${ok ? 'pass' : 'FAIL'} ${p.id} T${s.turnNumber}: ${text(s, pick)}${cold}`);
  if (flags.includes('--show')) {
    console.log(`  recorded: ${text(s, game.moves[p.at])}`);
    for (const a of legal) console.log(`  legal: ${text(s, a)}`);
  }
}
console.log(`${passed} of ${positions.length} pass`);
