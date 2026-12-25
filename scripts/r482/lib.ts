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

/** `n` deals from `from`: the Corps of `set` against every Runner in turn, a new seed each. */
export function deals(set: string, from: number, n: number): { seed: number; corp: Any; runner: Any }[] {
  const corps = CORPS[set];
  return Array.from({ length: n }, (_, i) => ({ seed: from + i, corp: corps[i % corps.length], runner: runners[Math.floor(i / corps.length) % runners.length] })).filter((_, i) => i % shards === shard);
}

/** The Runner's shipped table with coreSlotUse at `use` (null: as shipped); the Corp's own table stays. */
const table = (use: number): Any => {
  const values = [...PLAY_TABLES.runner.values];
  values[K.coreSlotUse] = use;
  return { corp: PLAY_TABLES.corp, runner: { id: `core${use}`, values: Object.freeze(values) } };
};
export const priced = <T>(use: number | null, fn: () => T): T => (use === null ? fn() : withParams(table(use), fn));

export const runnerOf = (s: Any): GameRunner => new GameRunner(s, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
/** Plays to the end: [Runner won, flatlined, turn, Runner points, Corp points, core damage]. */
export function finish(g: GameRunner): number[] {
  for (let i = 0; i < 20000 && !g.state.winner && g.step(); i++);
  const s = g.state as Any;
  return [s.winner === 'runner' ? 1 : 0, /flatline/i.test(s.winReason ?? '') ? 1 : 0, s.turnNumber, s.runner.score, s.corp.score, s.runner.coreDamage];
}
