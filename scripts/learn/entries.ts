/**
 * Learned round 1, part 3a: the entry list and a side's search space (spec D1, part 3 brief 3a `entries.ts`).
 *
 * Entries come in the shape part 1's registry exports (`src/ai/params.ts`): `{ id, placeholder, bounds: [lo, hi],
 * scale: 'log' | 'linear' | 'int', group?, sides? }` (other fields are kept but not read here). A table is a plain
 * `{ [id]: value }` record, the shape of `src/ai/params/round-0.json`.
 *
 * Search space (what the screen, SPSA and the opponent family move), one coordinate per group or ungrouped entry:
 * - `log`: x = ln(value). A +/-50% swing is +/- ln(1.5).
 * - `int`: x = ln(value), real-valued; a table rounds exp(x) by **dithered rounding**, floor(v + u) with u uniform from
 *   the pair's dither seed (the same u in both arms of a pair), so the rounded value is unbiased: E = v.
 * - `linear`: x = value / unit with unit = (hi - lo) / (2 ln 3), so the bounds span the same search width as a default
 *   /3..x3 log entry and one search step means the same share of the range on every scale. (The brief gives "linear ->
 *   value"; a raw share would make a ln(1.5) swing 0.405 absolute. Hand-off deviation 1.)
 * - a **group**: x = one search-space step from the members' placeholders (0 at the placeholders), and every member
 *   moves by that same step on its own scale (round coordinator's ruling, 2026-12-05): a `log`/`int` member is its
 *   placeholder times exp(x), a `linear` member its placeholder plus x * unit. The group's bounds are the intersection
 *   of the members' bounds in search units. A group's members can differ by side: a side's space holds only its own
 *   members (`sideEntries` filters before `buildSpace`).
 * Clipping is to the bounds in search space.
 */
import { Rng } from './rng';

export type Scale = 'log' | 'linear' | 'int';

export interface Entry {
  id: string;
  placeholder: number;
  bounds: [number, number];
  scale: Scale;
  group?: string;
  sides?: string[];
}

/** A table's values by entry id (the round-0.json shape). */
export type Values = Record<string, number>;

export interface Coord {
  /** The entry id, or `group:<name>` for a group. */
  name: string;
  /** Entry ids this coordinate moves (one unless a group). */
  members: string[];
  kind: 'log' | 'int' | 'linear' | 'group';
  /** Search-space bounds. */
  lo: number;
  hi: number;
}

export interface Space {
  entries: Entry[];
  coords: Coord[];
}

const LN3 = Math.log(3);

/** The linear scale's unit (see the header). */
export function linearUnit(e: Entry): number {
  return (e.bounds[1] - e.bounds[0]) / (2 * LN3);
}

/** Checks the entry list's shape and throws on the first problem (unknown scale, bad bounds, duplicate id). */
export function parseEntries(json: unknown): Entry[] {
  if (!Array.isArray(json)) throw new Error('entries: expected a JSON array');
  const seen = new Set<string>();
  return json.map((raw, i) => {
    const e = raw as Entry;
    const where = `entries[${i}] (${String(e?.id)})`;
    if (!e || typeof e.id !== 'string' || !e.id) throw new Error(`${where}: id missing`);
    if (seen.has(e.id)) throw new Error(`${where}: duplicate id`);
    seen.add(e.id);
    if (e.scale !== 'log' && e.scale !== 'linear' && e.scale !== 'int') throw new Error(`${where}: unknown scale ${String(e.scale)}`);
    if (!Array.isArray(e.bounds) || e.bounds.length !== 2 || !e.bounds.every(Number.isFinite)) throw new Error(`${where}: bounds`);
    const [lo, hi] = e.bounds;
    if (!(lo < hi)) throw new Error(`${where}: bounds must have lo < hi`);
    if (!Number.isFinite(e.placeholder) || e.placeholder < lo || e.placeholder > hi) throw new Error(`${where}: placeholder outside bounds`);
    if (e.scale !== 'linear' && !(lo > 0)) throw new Error(`${where}: ${e.scale} scale needs lo > 0`);
    if (e.scale === 'int' && (!Number.isInteger(lo) || !Number.isInteger(hi) || !Number.isInteger(e.placeholder)))
      throw new Error(`${where}: int entry needs integer bounds and placeholder`);
    if (e.group !== undefined && (typeof e.group !== 'string' || !e.group)) throw new Error(`${where}: group must be a name`);
    return e;
  });
}

/** The entries a side's vector holds (entries without `sides` count for both). */
export function sideEntries(entries: readonly Entry[], side: string): Entry[] {
  return entries.filter(e => !e.sides || e.sides.includes(side));
}

/** One coordinate per group (in first-member order) or ungrouped entry. */
export function buildSpace(entries: readonly Entry[]): Space {
  const list = parseEntries(entries);
  const coords: Coord[] = [];
  const groups = new Map<string, Coord>();
  for (const e of list) {
    if (e.group !== undefined) {
      const [lo, hi] = groupBounds(e);
      const g = groups.get(e.group);
      if (g) {
        g.members.push(e.id);
        g.lo = Math.max(g.lo, lo);
        g.hi = Math.min(g.hi, hi);
      } else {
        const c: Coord = { name: `group:${e.group}`, members: [e.id], kind: 'group', lo, hi };
        groups.set(e.group, c);
        coords.push(c);
      }
    } else if (e.scale === 'linear') {
      const u = linearUnit(e);
      coords.push({ name: e.id, members: [e.id], kind: 'linear', lo: e.bounds[0] / u, hi: e.bounds[1] / u });
    } else {
      coords.push({ name: e.id, members: [e.id], kind: e.scale, lo: Math.log(e.bounds[0]), hi: Math.log(e.bounds[1]) });
    }
  }
  for (const g of groups.values()) if (!(g.lo <= 0 && g.hi >= 0)) throw new Error(`${g.name}: members' bounds share no step`);
  return { entries: list, coords };
}

/** A member's search-space offset from its placeholder, and back. */
function groupOffset(e: Entry, v: number): number {
  return e.scale === 'linear' ? (v - e.placeholder) / linearUnit(e) : Math.log(v / e.placeholder);
}
function groupValue(e: Entry, x: number): number {
  return e.scale === 'linear' ? e.placeholder + x * linearUnit(e) : e.placeholder * Math.exp(x);
}
function groupBounds(e: Entry): [number, number] {
  return [groupOffset(e, e.bounds[0]), groupOffset(e, e.bounds[1])];
}

const byId = (space: Space) => new Map(space.entries.map(e => [e.id, e]));

/** Search-space point of a table (default: the placeholders). A group reads the mean step of its members. */
export function toSearch(space: Space, values?: Values): number[] {
  const ents = byId(space);
  const val = (id: string) => {
    const v = values ? values[id] : ents.get(id)!.placeholder;
    if (!Number.isFinite(v)) throw new Error(`toSearch: no value for ${id}`);
    return v;
  };
  return space.coords.map(c => {
    if (c.kind === 'group') {
      let s = 0;
      for (const id of c.members) s += groupOffset(ents.get(id)!, val(id));
      return s / c.members.length;
    }
    const e = ents.get(c.members[0])!;
    return c.kind === 'linear' ? val(e.id) / linearUnit(e) : Math.log(val(e.id));
  });
}

/** Clips a point to the bounds in search space (a new array). */
export function clip(space: Space, x: readonly number[]): number[] {
  if (x.length !== space.coords.length) throw new Error(`clip: ${x.length} values for ${space.coords.length} coordinates`);
  return x.map((v, i) => Math.min(space.coords[i].hi, Math.max(space.coords[i].lo, v)));
}

/** Dithered rounding: floor(v + u), unbiased for u uniform in [0, 1). */
export function ditherRound(v: number, u: number): number {
  return Math.floor(v + u);
}

/**
 * The table of a search-space point: clips first, then maps every member back to a value. Integer members round by
 * dithered rounding with one uniform per entry, drawn in entry-list order from `ditherSeed` (pass the pair's seed to
 * both arms). Without a seed, integers round to nearest (a reported table, never a played arm). `base` values are
 * copied first, so the result can be a whole table with only this space's entries moved.
 */
export function toValues(space: Space, x: readonly number[], ditherSeed?: number, base?: Values): Values {
  const p = clip(space, x);
  const ents = byId(space);
  const raw = new Map<string, number>();
  space.coords.forEach((c, i) => {
    for (const id of c.members) {
      const e = ents.get(id)!;
      raw.set(id, c.kind === 'group' ? groupValue(e, p[i]) : c.kind === 'linear' ? p[i] * linearUnit(e) : Math.exp(p[i]));
    }
  });
  const out: Values = { ...(base ?? {}) };
  const rng = ditherSeed === undefined ? null : new Rng(ditherSeed);
  for (const e of space.entries) {
    let v = raw.get(e.id)!;
    if (e.scale === 'int') {
      // exp(ln 3) is 3 +/- 4e-16: snap to the integer first, so a placeholder never dithers down at u = 0
      if (Math.abs(v - Math.round(v)) < 1e-9) v = Math.round(v);
      const u = rng ? rng.next() : 0.5;
      v = ditherRound(v, u);
    }
    out[e.id] = Math.min(e.bounds[1], Math.max(e.bounds[0], v));
  }
  return out;
}
