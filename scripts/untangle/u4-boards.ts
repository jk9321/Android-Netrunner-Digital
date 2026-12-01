/**
 * Untangle U4 step 0 (pins): writes the traced boards as fixtures (tests/fixtures/u4/<pool>-<seed>-s<step>.json), the
 * deal replayed on this checkout's src to that step exactly as u4-moved.ts plays it (two Normal agents by GameRunner).
 *   ARGS="BOARDS=batch:2601:6,nrdb:1751:149" npx vite-node scripts/untangle/u4-boards.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { GameRunner } from '../../src/ai/playout';
import { createAgent } from '../../src/ai';
import { createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { dealsOf, readArgs } from './trees';

readArgs();
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
mkdirSync('tests/fixtures/u4', { recursive: true });
for (const b of (process.env.BOARDS ?? '').split(',').filter(Boolean)) {
  const [pool, seed, step] = b.split(':');
  const d = dealsOf([pool], [seed])[0].d;
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let i = 0; i < Number(step) && !g.state.winner; i++) if (!g.step()) break;
  const path = `tests/fixtures/u4/${pool}-${seed}-s${step}.json`;
  writeFileSync(path, JSON.stringify(g.state));
  console.log(path, 'T', g.state.turnNumber, 'clicks', g.state.corp.clicks);
}
