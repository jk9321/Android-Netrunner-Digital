/**
 * R-490 pair: today's beta (srcbase/, its own engine and AI) and this tree on the same fresh deals. One JSON line a deal:
 * both arms' results, the first move that differs, and every Pinhole Threading run with whether its trash was paid.
 * `per` deals a pairing of the pool's Runner lists that hold the card with its 15 Corps, then `rest` deals over the other
 * Runner lists, which must play the same. Measurement only.
 *   ARGS="from=49600000 per=10 rest=60" SHARD=0/256 bun scripts/r490/pair.ts
 */
import type { GameState } from '../../src/core';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '49600000'));
const per = Number(arg('per', '10'));
const max = Number(arg('max', '1000000'));

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(at: string): Promise<any> {
  const [core, ai, playout, decks, pool] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, decks, pool };
}
const trees: Record<string, any> = { base: await load('srcbase'), new: await load('src') };
const pool = trees.new.pool.STANDARD_POOL_DECKS as any[];
const holds = (d: any) => !!d.cards['Pinhole Threading'];
const corps = pool.filter(d => d.side === 'corp');
const runners = pool.filter(d => d.side === 'runner');
const pinhole = runners.filter(holds), rest = runners.filter(d => !holds(d));
// Lists held back from all reading: their games count in the totals only, with no deck name
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami', ...corps.filter(d => /A Perfect Flag|nobody has to drown|Twink by the Pool/i.test(d.name)).map(d => d.id)]);
if (shard === 0) console.error(JSON.stringify({ corps: corps.length, pinhole: pinhole.map(d => d.id), rest: rest.length, held: [...HELD] }));

const deals = [
  ...corps.flatMap(corp => pinhole.flatMap(runner => Array.from({ length: per }, () => ({ corp, runner })))),
  ...Array.from({ length: Number(arg('rest', '0')) }, (_, i) => ({ corp: corps[i % corps.length], runner: rest[i % rest.length] })),
];
const order = deals.map((_, i) => i);
let x = from >>> 0;
for (let i = order.length - 1; i > 0; i--) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  const j = Math.floor((x / 2 ** 32) * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}

function play(T: any, seed: number, corp: any, runner: any) {
  const t0 = performance.now();
  const s0 = { ...T.core.createInitialGameState(T.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const g = new T.playout.GameRunner(s0, { corp: T.ai.createAgent('corp', 'normal'), runner: T.ai.createAgent('runner', 'normal') });
  const moves: string[] = [], turns: number[] = [];
  const ph: any[] = [];
  let pin: any = null;
  const roots = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.root.map(c => c.instanceId));
  for (let k = 0; k < 20000 && !g.state.winner; k++) {
    const b = g.state as GameState;
    if (!g.step()) break;
    const a = g.state as GameState;
    const last = g.last as any;
    moves.push(JSON.stringify(last)); turns.push(b.turnNumber);
    if (pin?.run && !a.activeRun && !a.pendingPrompts.length) {
      const left = roots(a);
      ph.push({ t: pin.t, from: pin.credits, to: a.runner.credits, ok: !!a.runsThisTurn.at(-1)?.successful, gone: pin.ids.filter((x: string) => !left.includes(x)).length });
      pin = null;
    } else if (pin && a.activeRun) pin.run = true;
    if (last?.type === 'PLAY_OPERATION_OR_EVENT' && b.runner.grip.some(c => c.instanceId === last.cardInstanceId && T.core.cardDef(c).title === 'Pinhole Threading'))
      pin = { t: b.turnNumber, credits: b.runner.credits, ids: roots(b), run: !!a.activeRun };
  }
  const s = g.state as GameState;
  return { moves, turns, out: { win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, ms: Math.round(performance.now() - t0), ph } };
}

for (const i of order.filter((_, k) => k % shards === shard).slice(0, max)) {
  const { corp, runner } = deals[i];
  const base = play(trees.base, from + i, corp, runner);
  const now = play(trees.new, from + i, corp, runner);
  let d = 0;
  while (d < base.moves.length && base.moves[d] === now.moves[d]) d++;
  const same = d === base.moves.length && d === now.moves.length;
  const held = HELD.has(corp.id) || HELD.has(runner.id);
  console.log(JSON.stringify({ seed: from + i, same, base: base.out, new: now.out, ...(held ? { held } : { corp: corp.id, runner: runner.id, ...(same ? {} : { at: { t: base.turns[d], base: base.moves[d], new: now.moves[d] } }) }) }));
}
