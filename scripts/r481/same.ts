import { readFileSync } from 'node:fs';
import { createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { createAgent as createBase } from '../../srcbase/ai';
import { GameRunner } from '../../src/ai/playout';
const [k, m] = (process.env.SHARD ?? '0/4').split('/').map(Number);
const read = (f: string) => new Map(readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.moves).map(r => [r.seed, r]));
const B: any = read('/tmp/s81/B.jsonl'), C: any = read('/tmp/s81/C.jsonl');
const seeds = [...B.keys()].filter((s: any) => /phe|man-who/.test(B.get(s).corp) && JSON.stringify(B.get(s).moves) !== JSON.stringify(C.get(s)?.moves));
console.log(seeds.length, 'differ');
const s = seeds[k * 3] as number;
for (const [name, mk, row] of [['base', createBase, B.get(s)], ['new', createAgent, C.get(s)]] as any) {
  const d = (id: string) => STANDARD_POOL_DECKS.find(x => x.id === id) as any;
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(s, d(row.corp), d(row.runner))), stops: { corp: 'ai', runner: 'ai' } } as never, { corp: mk('corp', 'normal'), runner: mk('runner', 'normal') });
  let i = 0, at = -1; while (!g.state.winner && i < 20000 && g.step()) { if (at < 0 && JSON.stringify(g.last) !== JSON.stringify(row.moves[i])) at = i; i++; }
  console.log(name, s, 'moves', i, row.moves.length, 'first different move', at);
}
