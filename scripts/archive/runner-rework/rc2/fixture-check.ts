/**
 * R-C2 Part 0 step 1: replay each new human-game / runner-issue fixture on today's engine and report how far it goes.
 *   npx vite-node scripts/archive/runner-rework/rc2/fixture-check.ts -- <file.json> ...
 * Per file: moves replayed / recorded, the first move that throws, log lines on replay against the recorded end
 * state's log, and whether the recorded end state's scores, credits and turn agree with the replay's.
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, createInitialGameState, executeAction } from '../../../../src/core';
import { deckGameSetup } from '../../../../src/data/decks';

for (const file of process.argv.slice(2).filter(a => a !== '--')) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  const moves = r.moves as GameAction[];
  let done = 0;
  let err = '';
  for (const m of moves) {
    try {
      s = executeAction(s, m);
      done++;
    } catch (e) {
      err = `move ${done}: ${(e as Error).message.slice(0, 120)}`;
      break;
    }
  }
  const end = r.state as GameState | undefined;
  const pick = (x: GameState) => ({ turn: x.turnNumber, active: x.activePlayer, cs: x.corp.score, rs: x.runner.score, cc: x.corp.credits, rc: x.runner.credits, winner: x.winner ?? null });
  const a = pick(s);
  const b = end ? pick(end) : null;
  const same = b ? JSON.stringify(a) === JSON.stringify(b) : 'no state';
  console.log(`${file}: ${done}/${moves.length} moves${err ? ` STOPPED ${err}` : ''}; log ${s.log.length} vs recorded ${end?.log?.length ?? '-'}; end ${same === true ? 'same' : `DIFFERS replay ${JSON.stringify(a)} recorded ${JSON.stringify(b)}`}; ai=${r.config.ai}`);
}
