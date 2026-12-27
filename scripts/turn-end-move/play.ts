/**
 * Where Adrian Seis, Vovô Ozetti and Isaac Liberdade go as the Corp's turn ends (promptCards.ts turnEndMove): a Corp list
 * that holds one against the Standard pool's Runners, and with pool=N as many deals of the pool's Corps (none of the three
 * cards). Run on two commits with the same ARGS and compared deal by deal. Measurement only.
 *   ARGS="n=300 base=720000 pool=24" SHARD=0/64 bun scripts/turn-end-move/play.ts
 */
import { GameState, activePrompt, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const list = arg('list', 'nrdb-honest-pt');
const held = [...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS].find(d => d.id === list)!;
const poolCorps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
const base = Number(arg('base', '720000'));
const n = Number(arg('n', '300'));
const MOVERS = ['34038', '34046', '34129'];

const movePrompt = (s: GameState) => {
  const p = activePrompt(s);
  return p?.kind === 'effect_choice' && p.source.step === 'move' && MOVERS.includes(p.source.cardCode) ? p : undefined;
};

for (let i = shard; i < n + Number(arg('pool', '0')); i += shards) {
  const k = i - n;
  const corp = k < 0 ? held : poolCorps[k % poolCorps.length];
  const runner = runners[(k < 0 ? i : k) % runners.length];
  const t0 = performance.now();
  const s0 = createInitialGameState(deckGameSetup(base + i, corp as never, runner as never));
  const game = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let hash = 2166136261;
  let steps = 0;
  // Turn ends asked; of them with an agenda in a remote; of those, the upgrade ends beside one
  let asked = 0;
  let open = 0;
  let beside = 0;
  for (; steps < 20000 && !game.state.winner; steps++) {
    const p = movePrompt(game.state);
    if (!game.step()) break;
    for (const ch of JSON.stringify(game.last)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
    if (!p) continue;
    asked++;
    const withAgenda = Object.values(game.state.corp.servers).filter(v => v.isRemote && v.root.some(c => cardDef(c).type_code === 'agenda'));
    if (withAgenda.length) open++;
    if (withAgenda.some(v => v.root.some(c => c.instanceId === p.source.instanceId))) beside++;
  }
  const s = game.state;
  console.log(JSON.stringify({ i, pool: k >= 0, corp: corp.id, runner: runner.id, w: s.winner, cp: s.corp.score, rp: s.runner.score, t: s.turnNumber, sec: +((performance.now() - t0) / 1000).toFixed(1), steps, hash: hash >>> 0, asked, open, beside }));
}
