/**
 * Proof that the beta timing readout's sink (src/ai/askTiming.ts) changes no move: plays aiGames.ts deals with every ask
 * plain (ARM=plain) or through timedAsk (ARM=timed), one arm per process (no shared caches), and prints the action list
 * as JSON lines; the timed arm also prints each ask's timing to stderr. Compare the two arms' stdout with diff.
 *   ARM=plain npx vite-node scripts/levelup-m0/timing-lockstep.ts > plain.txt
 *   ARM=timed npx vite-node scripts/levelup-m0/timing-lockstep.ts > timed.txt 2> timings.txt
 * GAMES (comma list of aiGames.ts indexes, default 0,1) and STEPS (default 150) pick the deals and the step cap.
 */
import { createInitialGameState, SideCode } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS as DECKS } from '../nsg-sample-decks';
import { Agent, createAgent, playAIGame } from '../../src/ai';
import { timedAsk } from '../../src/ai/askTiming';

const timed = process.env.ARM === 'timed';
const games = (process.env.GAMES ?? '0,1').split(',').map(Number);
const steps = Number(process.env.STEPS ?? 150);
const corpDecks = DECKS.filter(d => d.side === 'corp');
const runnerDecks = DECKS.filter(d => d.side === 'runner');

for (const i of games) {
  const corpDeck = corpDecks[i];
  const runnerDeck = runnerDecks[i % runnerDecks.length];
  const start = createInitialGameState(deckGameSetup(100 + i, corpDeck, runnerDeck));
  let n = 0;
  const wrap = (side: SideCode): Agent => {
    const agent = createAgent(side);
    const ask = <T>(what: string, fn: () => T): T => {
      const k = n++;
      let result: T;
      if (timed) {
        const r = timedAsk(side, fn);
        result = r.result;
        process.stderr.write(`${JSON.stringify({ game: i, k, side, what, ...r.timing })}\n`);
      } else result = fn();
      process.stdout.write(`${JSON.stringify({ game: i, k, side, what, result })}\n`);
      return result;
    };
    return {
      side,
      chooseAction: s => ask('action', () => agent.chooseAction(s)),
      chooseRez: agent.chooseRez && ((s, cards) => ask('rez', () => agent.chooseRez!(s, cards))),
      chooseOffTurn: agent.chooseOffTurn && (s => ask('offturn', () => agent.chooseOffTurn!(s))),
    };
  };
  const { state, steps: played } = playAIGame(start, steps, 80, { corp: wrap('corp'), runner: wrap('runner') });
  process.stdout.write(`${JSON.stringify({ game: i, end: { steps: played, turn: state.turnNumber, score: [state.corp.score, state.runner.score], winner: state.winner ?? null } })}\n`);
}
