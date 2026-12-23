/**
 * Recorded boards played to the end by this tree's Corp (F373 part 1, check 1; netrunner-ai/short-list/f373-bypass/plan.md):
 * each board is rebuilt from its moves, its hidden cards are dealt again, and the normal AIs play on, every rez decided by
 * the Corp itself. One JSON line a board; the same boards and deals on two commits pair up. Measurement only.
 *
 *   ARGS='boards=scripts/simple-corp/rez-boards.json' SHARD=0/256 bun scripts/simple-corp/board-corp.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, createInitialGameState, executeAction, findCardAnywhere } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { guessHidden } from '../../src/ai/runnerReply';
import { SIMPLE, SimpleCorpAI } from '../../src/ai/simpleCorp';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { aiCacheClears } from '../cache-clears';

interface Board { set: 1 | 2; config: { seed: number; corp: string; runner: string }; turn: number; ice: string; corpCredits: number; runnerCredits: number; moves: GameAction[] }
const ARGS = process.env.ARGS ?? '';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const boards = JSON.parse(readFileSync(ARGS.match(/boards=(\S+)/)?.[1] ?? 'scripts/simple-corp/rez-boards.json', 'utf8')) as Board[];
/** Redeals a board, as in the forced test (rez-boards.ts): set 1, set 2. */
const K = (b: Board) => (ARGS.includes('ask=only') ? 0 : b.set === 1 ? 24 : 16);
const DECKS = [...STANDARD_POOL_DECKS, JSON.parse(readFileSync('tests/fixtures/human-games/report-123.json', 'utf8')).config.runnerDeck as (typeof STANDARD_POOL_DECKS)[number]];
const deck = (name: string) => DECKS.find(x => x.name === name) as never;

/** The Corp's answers in this window's order: its first rez choice (this window), and how many cards it rezzed in the run. */
function play(start: GameState, ice: string, toEnd: boolean) {
  for (const clear of Object.values(aiCacheClears)) clear();
  const g = new GameRunner(start, { corp: new SimpleCorpAI(), runner: createAgent('runner', 'normal') });
  g.step();
  const first = g.last as GameAction;
  const rezNow = first.type === 'REZ_CARD' && first.cardInstanceId === ice ? 1 : 0;
  let rezzes = first.type === 'REZ_CARD' ? 1 : 0;
  if (toEnd) for (let i = 0; i < 6000 && !g.state.winner && g.step(); i++) if (g.last?.type === 'REZ_CARD' && g.last.player === 'corp') rezzes++;
  const s = g.state;
  return { rezNow, rezzes, win: s.winner === 'corp' ? 1 : 0, points: s.corp.score - s.runner.score, turns: s.turnNumber };
}

for (const b of boards.filter((_, i) => i % shards === shard)) {
  const t0 = Date.now();
  SIMPLE.archivesIce = b.set === 2;
  const { seed, corp, runner } = b.config;
  let s: GameState = { ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of b.moves) s = executeAction(s, m);
  const ice = findCardAnywhere(s, b.ice);
  if (!s.activeRun || !ice || ice.isRezzed || s.turnNumber !== b.turn || s.corp.credits !== b.corpCredits || s.runner.credits !== b.runnerCredits) throw new Error(`seed ${seed}: the moves rebuild another board`);
  const asked = play(s, b.ice, false).rezNow;
  const r = Array.from({ length: K(b) }, (_, k) => play(guessHidden(s, k), b.ice, true));
  const col = (k: keyof ReturnType<typeof play>) => r.map(x => x[k]);
  console.log(JSON.stringify({ seed, set: b.set, corp, runner, asked, rezNow: col('rezNow'), rezzes: col('rezzes'), win: col('win'), points: col('points'), turns: col('turns'), secs: (Date.now() - t0) / 1000 }));
}
