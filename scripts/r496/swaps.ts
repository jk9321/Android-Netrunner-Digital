/**
 * The games of the R-496 pairs in which the new tree swapped a trojan in, played once more on the new tree: one JSON line a
 * game with every move, and one line a swap with the board and the Runner's memory before it. Measurement only.
 */
import { readFileSync } from 'node:fs';
import type { GameState } from '../../src/core';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
/* eslint-disable @typescript-eslint/no-explicit-any */
const core: any = await import('../../src/core'), ai: any = await import('../../src/ai'), playout: any = await import('../../src/ai/playout'), decks: any = await import('../../src/data/decks'), pool: any = await import('../../src/data/testDecks/standardPool');
const list = JSON.parse(readFileSync(new URL('./swap-games.json', import.meta.url), 'utf8')).sort((a: any, b: any) => b.ms - a.ms);
const deck = (id: string) => pool.STANDARD_POOL_DECKS.find((d: any) => d.id === id);
for (const { seed, corp, runner, win } of list.filter((_: any, i: number) => i % shards === shard)) {
  const agent = ai.createAgent('runner', 'normal');
  const g = new playout.GameRunner({ ...core.createInitialGameState(decks.deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } }, { corp: ai.createAgent('corp', 'normal'), runner: agent });
  const moves: any[] = [];
  for (let k = 0; k < 20000 && !g.state.winner; k++) {
    const state = g.state as GameState;
    if (!g.step()) break;
    const now = g.last as any;
    moves.push(now);
    if (now.type === 'INSTALL_CARD' && now.player === 'runner' && now.hostInstanceId && now.trashFirst?.length) console.log(JSON.stringify({ swap: 1, seed, side: 'runner', corp, runner, was: now, now, mem: { memory: [...agent.memory], planMemory: agent.planMemory }, state }));
  }
  console.log(JSON.stringify({ game: 1, seed, corp, runner, same: (g.state.winner === 'runner' ? 1 : 0) === win, moves }));
}
