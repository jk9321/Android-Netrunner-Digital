/** Umbrella self-play games on this tree, recorded: one JSON line a game with its moves. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, appendFileSync, readFileSync } from 'node:fs';
import { createInitialGameState } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool'; import { createAgent } from '../../src/ai'; import { GameRunner } from '../../src/ai/playout';
const C = ['flower-in-a-hurricane', 'ca-phe-trung', 'butts-in-seats', 'a-kingly-gift', 'no-docs-allowed', 'myoshued-leogards', 'i-ship-it-undefeated', 'the-man-who-seeks', 'still-no-targets', 'high-speed-rail-3', 'efficiency-ob', 'reapality'].map(x => 'std-' + x);
const d = (id: string): any => STANDARD_POOL_DECKS.find((x: any) => x.id === id), [k, of] = process.env.SHARD!.split('/').map(Number), OUT = process.env.OUT!, FROM = 50340000;
const have = new Set(existsSync(OUT) ? readFileSync(OUT, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).seed) : []);
for (let i = 0; i < 120; i++) if (i % of === k && !have.has(FROM + i)) { const seed = FROM + i, corp = C[i % 12], moves: any[] = [];
  const g: any = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, d(corp), d('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } } as any, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let n = 0; while (!g.state.winner && n++ < 6000 && g.step()) moves.push(g.last); appendFileSync(OUT, JSON.stringify({ seed, corp, runner: 'std-umbrella-supremacy', win: g.state.winner, base: { moves } }) + '\n'); }
