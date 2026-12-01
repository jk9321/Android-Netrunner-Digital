/**
 * I83 soundness gate pin input: the base (beta 9be4230) self-play game of one lockstep deal, its first STEPS actions, as a
 * fixture the engine replays (the lockstep's FOLLOW=1 plays the base game's picks, so this is the board the lockstep saw).
 * Needs the base tree at node_modules/.cache/i83diag/base (git archive 9be4230 src).
 *   SEED=2931 STEPS=73 OUT=tests/fixtures/i83/batch-2931-t5.json npx vite-node scripts/runner-rework/i83/dump-deal.ts
 *   SEED=2661 STEPS=200 PID=prompt-26 OUT=tests/fixtures/i83/batch-2661-t12-peer-review.json npx vite-node scripts/runner-rework/i83/dump-deal.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../facts-trees';

const seed = Number(process.env.SEED ?? 2931);
const deals = JSON.parse(readFileSync('scripts/runner-rework/facts-deals-45444888753.json', 'utf8'));
const d = deals.find((x: any) => x.seed === seed);
const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
const base = await loadTree('base', join('node_modules/.cache/i83diag', 'base'));
const g = new base.GameRunner(base.core.createInitialGameState(base.decks.deckGameSetup(seed, c, r)), { corp: base.createAgent('corp', 'normal'), runner: base.createAgent('runner', 'normal') });
const moves: unknown[] = [];
for (let i = 0; i < Number(process.env.STEPS ?? 73); i++) {
  // PID: stop once that prompt is pending (the Corp review's 2661 T12 Peer Review board)
  if (process.env.PID && g.state.pendingPrompts.some((q: any) => q.id === process.env.PID)) break;
  if (!g.step()) break;
  moves.push(g.last);
}
writeFileSync(process.env.OUT ?? 'tests/fixtures/i83/batch-2931-t5.json', JSON.stringify({ seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck, stops: g.state.stops, moves }) + '\n');
console.log(moves.length, 'moves', g.state.turnNumber, JSON.stringify(g.state.stops));
