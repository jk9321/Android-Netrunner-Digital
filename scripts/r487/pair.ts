/**
 * R-487 pair: today's beta (srcbase/, its own engine and AI) and this tree on the same fresh deals, one JSON line a game.
 * Every Runner turn end is read by both trees' damage clocks, with whether the Corp's next turn killed. Measurement only.
 * corp=<id> plays that Corp list alone. arm=new plays this tree alone (a replay of the same deals against base games already played).
 *   ARGS="from=48300000" SHARD=0/256 bun scripts/r487/pair.ts
 */
import type { GameAction, GameState } from '../../src/core';
import { AU_CO_LISTS } from './au-lists';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '48300000'));
const max = Number(arg('max', '1000000'));
const arms = arg('arm', 'base,new').split(',');
if (arms.some(a => a !== 'base' && a !== 'new')) throw new Error(`no arm ${arms}`);

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(at: string): Promise<any> {
  const [core, ai, playout, clock, pricing, hands, decks, pool] = await Promise.all(['core', 'ai', 'ai/playout', 'ai/damageClock', 'ai/pricing', 'ai/handValues', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`)));
  return { core, ai, playout, clock, pricing, hands, decks, pool };
}
const trees: Record<string, any> = { base: await load('srcbase'), new: await load('src') };
const pool = trees.new.pool.STANDARD_POOL_DECKS as any[];
const runners = pool.filter(d => d.side === 'runner');
const named = (id: string) => pool.find(d => d.id === id) ?? AU_CO_LISTS.find(d => d.id === id) ?? (() => { throw new Error(`no list ${id}`); })();
const corps = [
  ...['std-ca-phe-trung', 'au-95510', 'au-99000', 'std-flower-in-a-hurricane'].map(id => ({ deck: named(id), per: 20 })),
  ...['std-efficiency-ob', 'std-i-ship-it-undefeated', 'std-reapality'].map(id => ({ deck: named(id), per: 10 })),
].filter(c => !arg('corp', '') || c.deck.id === arg('corp', ''));
if (!corps.length) throw new Error('no such Corp list');
// Lists held back from all reading: their games count in the totals only, with no deck name and no moves
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami']);
if ([...HELD].some(id => !runners.some(d => d.id === id))) throw new Error('held-back list missing');

const deals = corps.flatMap(({ deck, per }) => runners.flatMap(runner => Array.from({ length: per }, () => ({ corp: deck, runner }))));
// Shuffled by a fixed seed, so no deck falls on a share of the machines only
const order = deals.map((_, i) => i);
let x = from >>> 0;
for (let i = order.length - 1; i > 0; i--) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  const j = Math.floor((x / 2 ** 32) * (i + 1));
  [order[i], order[j]] = [order[j], order[i]];
}

/** The two clocks on the Corp's next turn as the Runner's turn ends (`before` it, the grip after its discard). */
function readings(before: GameState, after: GameState) {
  const grip = after.runner.grip.length;
  const read = (T: any): number => {
    const s = structuredClone({ ...before, runner: { ...before.runner, grip: after.runner.grip, clicks: 0 }, pendingPrompts: [] });
    return T.pricing.asSide('runner', () => T.hands.inDecision(s, 'runner', () => T.clock.flatlineOdds(s, grip, true)));
  };
  return { t: before.turnNumber, grip, base: +read(trees.base).toFixed(4), new: +read(trees.new).toFixed(4) };
}

for (const i of order.filter((_, k) => k % shards === shard).slice(0, max)) {
  const { corp, runner } = deals[i];
  const held = HELD.has(runner.id);
  for (const arm of arms) {
    const T = trees[arm];
    const t0 = performance.now();
    const s0 = { ...T.core.createInitialGameState(T.decks.deckGameSetup(from + i, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
    const g = new T.playout.GameRunner(s0, { corp: T.ai.createAgent('corp', 'normal'), runner: T.ai.createAgent('runner', 'normal') });
    const moves: GameAction[] = [];
    const ends: any[] = [];
    let runs = 0;
    let scoredAt = 0;
    let readMs = 0;
    for (let k = 0; k < 20000 && !g.state.winner; k++) {
      const before = g.state as GameState;
      if (!g.step()) break;
      const after = g.state as GameState;
      const move = g.last as GameAction;
      moves.push(move);
      if (move.type === 'INITIATE_RUN') runs++;
      if (after.activePlayer === 'corp' && after.corp.scoreArea.length > before.corp.scoreArea.length) scoredAt = after.turnNumber;
      if (before.activePlayer === 'runner' && after.activePlayer !== 'runner' && !after.winner) {
        const r0 = performance.now();
        ends.push(readings(before, after));
        readMs += performance.now() - r0;
      }
    }
    const s = g.state as GameState;
    const dead = /flatline/i.test(s.winReason ?? '') ? 1 : 0;
    const corpTurnDeath = dead && s.activePlayer === 'corp' ? 1 : 0;
    if (corpTurnDeath && ends.length) ends[ends.length - 1].died = 1;
    const total = { seed: from + i, arm, win: s.winner === 'runner' ? 1 : 0, dead, onScore: corpTurnDeath && scoredAt === s.turnNumber ? 1 : 0, runs, rp: s.runner.score, stolen: s.runner.scoreArea.filter(c => T.core.cardDef(c).type_code === 'agenda').length, turns: s.turnNumber, ms: Math.round(performance.now() - t0 - readMs), ends };
    console.log(JSON.stringify(held ? { ...total, held } : { ...total, corp: corp.id, runner: runner.id, why: s.winReason, cp: s.corp.score, moves }));
  }
}
