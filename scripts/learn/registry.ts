/**
 * Learned round 1, part 3b: part 1's registry (src/ai/params.ts ENTRIES, vectorOf) as the harness's entry list.
 *
 * A side's entries are its training vector (`vectorOf`); the placeholder of each is the side's published value (the
 * table it kept at the block's start: round-0.json in the first block), so the search space's centre is the published
 * table and a group's 0 is its members' published values. Tables travel as whole `{ id: value }` records over every
 * entry (the shape `makeTable` takes), so an arm is the published table with only the side's vector moved.
 */
import ROUND_0 from '../../src/ai/params/round-0.json';
import ROUND_1 from '../../src/ai/params/round-1.json';
import { ENTRIES, vectorOf } from '../../src/ai/params';
import { parseEntries, type Entry, type Values } from './entries';

export type Side = 'corp' | 'runner';

/** Round-0's values (the play table), a fresh copy. */
export const roundZero = (): Values => ({ ...(ROUND_0 as Record<string, number>) });

/**
 * A block's base round per side: 'round-0' (the placeholders) or 'round-1' (round 0 with that side's shipped round 1
 * changes, src/ai/params/round-1.json: the table play reads for that side, params.ts PLAY_TABLES).
 */
export type BaseRound = 'round-0' | 'round-1';
export const BASE_ROUNDS: readonly BaseRound[] = ['round-0', 'round-1'];

/** A side's base table (a fresh copy): round 0, or round 0 with the side's round 1 changes. */
export function baseTable(side: Side, base: BaseRound = 'round-0'): Values {
  if (base === 'round-0') return roundZero();
  if (base === 'round-1') return { ...roundZero(), ...((ROUND_1 as Record<Side, Record<string, number>>)[side] ?? {}) };
  throw new Error(`learn: no base round ${JSON.stringify(base)}`);
}

/** A whole table: the side's base (round-0 when none) with `over` laid on it; an id that is not an entry throws. */
export function wholeTable(over: Values = {}, side: Side = 'corp', base: BaseRound = 'round-0'): Values {
  const ids = new Set<string>(ENTRIES.map(e => e.id));
  for (const id of Object.keys(over)) if (!ids.has(id)) throw new Error(`learn: no entry ${JSON.stringify(id)}`);
  return { ...baseTable(side, base), ...over };
}

/**
 * A side's half of round-1.json from a kept table's `values`: its vector's entries that differ from round 0, in registry
 * order. An entry `values` does not know (declared after that table was planned) keeps the value the half has now
 * (`now`); one outside the vector that moved is an error (its value would never be read).
 */
export function keptHalf(side: Side, values: Readonly<Record<string, number | undefined>>, now: Readonly<Record<string, number>>): Values {
  const r0 = roundZero();
  const vector = new Set<string>(vectorOf(side));
  const half: Values = {};
  for (const { id } of ENTRIES) {
    const v = values[id] ?? now[id];
    if (v === undefined || v === r0[id]) continue;
    if (!Number.isFinite(v)) throw new Error(`${id}: ${v}`);
    if (!vector.has(id)) throw new Error(`an entry outside the ${side} vector moved: ${id}`);
    half[id] = v;
  }
  return half;
}

/** The side's training entries, centred on `published` (a whole table), less any `fixed` ids (they keep their published value). */
export function learnEntries(side: Side, published: Values, fixed: readonly string[] = []): Entry[] {
  const held = new Set(fixed);
  const vector = new Set<string>(vectorOf(side).filter(id => !held.has(id)));
  return parseEntries(
    ENTRIES.filter(e => vector.has(e.id)).map(e => ({
      id: e.id,
      placeholder: published[e.id],
      bounds: [e.bounds[0], e.bounds[1]] as [number, number],
      scale: e.scale,
      ...('group' in e && e.group ? { group: e.group } : {}),
      sides: [...e.sides],
    })),
  );
}

export const otherSide = (side: Side): Side => (side === 'corp' ? 'runner' : 'corp');
