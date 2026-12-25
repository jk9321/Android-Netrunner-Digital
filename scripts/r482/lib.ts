import { createAgent } from '../../src/ai';
import { K, PLAY_TABLES } from '../../src/ai/params';
import { GameRunner } from '../../src/ai/playout';
import { withParams } from '../../src/ai/pricing';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { CORE_DAMAGE_DECKS } from '../simple-corp/core-damage-decks';

/** Shared by worth.ts and pair.ts: the deals, the games played on, and the Runner's table with another coreSlotUse. */
export type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const pool = STANDARD_POOL_DECKS as Any[];
const runners = pool.filter(d => d.side === 'runner');
export const CORPS: Record<string, Any[]> = { core: CORE_DAMAGE_DECKS as Any[], pool: pool.filter(d => d.side === 'corp') };
export const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? process.env[k.toUpperCase()] ?? d;
export const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);

/** Order of 0..n-1 shuffled by a fixed seed, so no Corp or Runner deck falls on a share of the machines only. */
function shuffled(n: number, seed: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  let x = seed >>> 0 || 1;
  const next = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** `n` deals from `from`: the Corps of `set` against every Runner in turn, a new seed each, dealt to the machines shuffled. */
export function deals(set: string, from: number, n: number): { seed: number; corp: Any; runner: Any }[] {
  const corps = CORPS[set], only = arg('runner', '');
  const rs = only ? runners.filter(d => d.name.startsWith(only)) : runners;
  return shuffled(n, from).filter((_, k) => k % shards === shard).map(i => ({ seed: from + i, corp: corps[i % corps.length], runner: rs[Math.floor(i / corps.length) % rs.length] }));
}

/** An arm: `base` as shipped, or r<use> / b<use>: coreSlotUse at `use` in the Runner's table only, or in both sides'. */
export function priced<T>(arm: string, fn: () => T): T {
  if (arm === 'base') return fn();
  const use = Number(arm.slice(1));
  if (!/^[rb]/.test(arm) || !Number.isFinite(use)) throw new Error(`no arm ${arm}`);
  const at = (t: Any, id: string): Any => {
    const values = [...t.values];
    values[K.coreSlotUse] = use;
    return { id, values: Object.freeze(values) };
  };
  return withParams({ corp: arm[0] === 'b' ? at(PLAY_TABLES.corp, `corp${use}`) : PLAY_TABLES.corp, runner: at(PLAY_TABLES.runner, `runner${use}`) } as Any, fn);
}

export const runnerOf = (s: Any): GameRunner => new GameRunner(s, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
/** Plays to the end: [Runner won, flatlined, turn, Runner points, Corp points, core damage]. */
export function finish(g: GameRunner): number[] {
  for (let i = 0; i < 20000 && !g.state.winner && g.step(); i++);
  const s = g.state as Any;
  return [s.winner === 'runner' ? 1 : 0, /flatline/i.test(s.winReason ?? '') ? 1 : 0, s.turnNumber, s.runner.score, s.corp.score, s.runner.coreDamage];
}
