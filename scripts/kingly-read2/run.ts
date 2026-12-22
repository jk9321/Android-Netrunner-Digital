/**
 * Forward test of three decisions in A Kingly Gift (project files, deck-pass/kingly-gift/second-read/rule.md): the recorded
 * play against another one, both sides then played to the end by the normal agents. For each deal the cards the Corp can't
 * see and R&D's order are dealt again (guessHidden), the same deal for both answers. One JSON line a board and deal.
 * Measurement only. The other play, by class:
 *   ice    the cheapest ice in HQ on a bare central, as the turn's first click; the agents play the rest
 *   jam    no agenda leaves HQ this turn by the rules' window step (the look-ahead picks among the other steps)
 *   pool   the card that trades agendas for counters (Moon Pool) isn't used this turn
 *
 *   ARGS="deals=16" SHARD=0/256 bun scripts/kingly-read2/run.ts
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, isLegalAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { guessHidden } from '../../src/ai/runnerReply';
import { SIMPLE } from '../../src/ai/simpleCorp';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

interface Board {
  id: string;
  cls: 'ice' | 'jam' | 'pool';
  config: { seed: number; corp: string; runner: string };
  startStops: GameState['stops'];
  /** The recorded moves up to the board. */
  moves: GameAction[];
  recorded: GameAction;
  /** The other play's first action (class ice only). */
  other?: GameAction;
}

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const deals = Number(ARGS.match(/deals=(\d+)/)?.[1] ?? 16);
const boards = gunzipSync(readFileSync('scripts/kingly-read2/boards.jsonl.gz')).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Board);
const deckNamed = (name: string) => {
  const deck = STANDARD_POOL_DECKS.find(d => d.name === name);
  if (!deck) throw new Error('no deck ' + name);
  return deck;
};
const rootCard = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id);
const usesPool = (s: GameState, a: GameAction) =>
  (a.type === 'USE_ABILITY' || a.type === 'REZ_CARD') && cardDef(rootCard(s, a.cardInstanceId) ?? s.corp.identity).title === 'Moon Pool';

/** The normal Corp, kept from the class's play for the rest of `turn`. */
function barred(cls: Board['cls'], turn: number) {
  const corp = createAgent('corp', 'normal');
  const ask = corp.chooseAction.bind(corp);
  const own = corp as unknown as { freeKey: string; freeCount: number };
  corp.chooseAction = (s: GameState) => {
    if (s.turnNumber !== turn || s.activePlayer !== 'corp' || activePrompt(s)) return ask(s);
    if (cls === 'jam') {
      const steps = SIMPLE.steps;
      SIMPLE.steps = steps.filter(x => x !== 'window');
      try {
        return ask(s);
      } finally {
        SIMPLE.steps = steps;
      }
    }
    const pick = ask(s);
    if (cls !== 'pool' || !usesPool(s, pick)) return pick;
    // Asked again with the click's free actions spent, which is what offers the line
    own.freeKey = `${s.turnNumber}|${s.corp.clicks}`;
    own.freeCount = 99;
    return ask(s);
  };
  return corp;
}

function playOn(board: GameState, first: GameAction | null, cls: Board['cls'] | null) {
  const start = first ? executeAction(board, first) : board;
  const game = new GameRunner(start, { corp: cls ? barred(cls, board.turnNumber) : createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const turn: string[] = first ? [first.type] : [];
  // Agendas left installed and unscored when the turn ends: the check that the other play held
  let left: number | undefined;
  for (let i = 0; i < 20000 && !game.state.winner; i++) {
    const own = game.state.activePlayer === 'corp' && game.state.turnNumber === board.turnNumber;
    if (!game.step()) break;
    if (left === undefined && game.state.turnNumber + game.state.activePlayer !== board.turnNumber + 'corp') left = Object.values(game.state.corp.servers).flatMap(v => v.root).filter(c => cardDef(c).type_code === 'agenda').length;
    if (own && game.last && game.last.player === 'corp') turn.push(game.last.type + ('cardInstanceId' in game.last && game.last.cardInstanceId ? ':' + game.last.cardInstanceId : ''));
  }
  const end = game.state;
  return { win: end.winner === 'corp' ? 1 : 0, over: !!end.winner, corp: end.corp.score, runner: end.runner.score, end: end.turnNumber, left, turn: turn.join(' ') };
}

for (let k = 0, job = 0; k < deals; k++)
  for (const b of boards) {
    if (job++ % shards !== shard) continue;
    let state: GameState = { ...createInitialGameState(deckGameSetup(b.config.seed, deckNamed(b.config.corp), deckNamed(b.config.runner))), stops: b.startStops };
    for (const move of b.moves) state = executeAction(state, move);
    const dealt = guessHidden(state, k);
    if (!isLegalAction(dealt, b.recorded) || (b.other && !isLegalAction(dealt, b.other))) {
      console.log(JSON.stringify({ id: b.id, cls: b.cls, k, illegal: true }));
      continue;
    }
    console.log(JSON.stringify({ id: b.id, cls: b.cls, k, other: playOn(dealt, b.other ?? null, b.other ? null : b.cls), rec: playOn(dealt, b.recorded, null) }));
  }
