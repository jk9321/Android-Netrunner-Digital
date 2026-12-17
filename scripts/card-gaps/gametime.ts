// Card gaps 12-17: tests/aiGames.ts' Agency game (or CORP=<deck name>) played with per-turn times and the Corp's slowest decisions.
import { activePrompt, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS as DECKS } from '../nsg-sample-decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
const corpDecks = DECKS.filter(d => d.side === 'corp');
const runnerDecks = DECKS.filter(d => d.side === 'runner');
const i = corpDecks.findIndex(d => d.name === (process.env.CORP ?? 'Agency'));
const gr = new GameRunner(createInitialGameState(deckGameSetup(100 + i, corpDecks[i], runnerDecks[i % runnerDecks.length])), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
let t0 = performance.now();
const slow: string[] = [];
const t00 = t0;
for (let n = 0; n < 20000 && !gr.state.winner; n++) {
  const s = gr.state;
  const key = `${s.turnNumber}${s.activePlayer}`;
  const a = performance.now();
  if (!gr.step()) break;
  const ms = performance.now() - a;
  if (ms > 5000) slow.push(`T${s.turnNumber} ${s.activePlayer} ${activePrompt(s) ? 'prompt' : ''} ${gr.last?.type} ${(ms / 1000).toFixed(1)}s`);
  const now = `${gr.state.turnNumber}${gr.state.activePlayer}`;
  if (now !== key) { console.log(`T${s.turnNumber} ${s.activePlayer} ${((performance.now() - t0) / 1000).toFixed(1)}s score ${gr.state.corp.score}-${gr.state.runner.score} cr ${gr.state.corp.credits}`); t0 = performance.now(); }
}
console.log('winner', gr.state.winner, 'turn', gr.state.turnNumber, 'total', ((performance.now() - t00) / 1000).toFixed(0), 's');
console.log(slow.join('\n'));
