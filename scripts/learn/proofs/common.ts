/**
 * Learned round 1 part 1 proofs (part1-brief.md section 3): what the proof scripts share. Measurement only.
 *
 * The pool: the round 1 training pool (part3-brief.md: batch decks + NRDB test decks + the two Parhelion Corp decks),
 * in scripts/corp-losses.ts's order and seeds at games=1 with
 *   DECKS=syndicate-,catalyst-,hb-,jinteki-,nbn-,weyland-,rene-,zahya-,tao-,core-,vp-,lib-,nrdb-hb-sg-ph,nrdb-initialize-deck
 * so deal k here is deal k there.
 * The tables: round-0's values moved by a factor (x1.3, x0.8, x1.2, x0.9 on a log scale), its sign drawn per entry
 * (proof 3: "signs mixed per entry"), kept inside the entry's bounds, an int entry rounded and moved by at least 1.
 */
import { ALL_DECKS as SHIPPED_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../../src/data/testDecks/identityDecks';
import { ENTRIES, ROUND_0_TABLE, makeTable, type Table } from '../../../src/ai/params';
import type { SideCode } from '../../../src/core';
import { Rng } from '../rng';

export const PARHELION_DECKS = ['nrdb-hb-sg-ph', 'nrdb-initialize-deck'];
type Deck = (typeof SHIPPED_DECKS)[number];
export interface Deal {
  index: number;
  seed: number;
  corp: Deck;
  runner: Deck;
}

/** The pool's g1 deals, as corp-losses.ts plays them (seed 1000 + (pairing - 1) * 10 + 1). */
export function poolDeals(): Deal[] {
  const all = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...(IDENTITY_TEST_DECKS as unknown as Deck[]).filter(d => PARHELION_DECKS.includes(d.id))];
  const corp = all.filter(d => d.side === 'corp');
  const runner = all.filter(d => d.side === 'runner');
  const out: Deal[] = [];
  let pairing = 0;
  for (const c of corp) for (const r of runner) out.push({ index: pairing, seed: 1000 + pairing++ * 10 + 1, corp: c, runner: r });
  return out;
}

/** Round-0's values moved by `factor` (log), the sign drawn per entry from `seed`; inside bounds. */
export function moved(factor: number, seed: number): Record<string, number> {
  const rng = new Rng(seed);
  const out: Record<string, number> = {};
  ENTRIES.forEach((e, i) => {
    const base = ROUND_0_TABLE.values[i];
    const up = rng.next() < 0.5;
    let v = base * (up ? factor : 1 / factor);
    if (e.scale === 'int') v = Math.round(v) === base ? base + (up ? 1 : -1) : Math.round(v);
    out[e.id] = Math.min(e.bounds[1], Math.max(e.bounds[0], v));
  });
  return out;
}

export interface TableSet {
  active: Record<SideCode, Table>;
  published: Record<SideCode, Table>;
}
/** Four tables, distinct in id and values: active corp x1.3, active runner x0.8, published corp x1.2, published runner x0.9. */
export function fourTables(seed: number): TableSet {
  return {
    active: { corp: makeTable(moved(1.3, seed + 1)), runner: makeTable(moved(0.8, seed + 2)) },
    published: { corp: makeTable(moved(1.2, seed + 3)), runner: makeTable(moved(0.9, seed + 4)) },
  };
}
/** Four distinct table ids, every one holding round-0's values (proof 2). */
export const nullTables = (): TableSet => ({ active: { corp: makeTable(), runner: makeTable() }, published: { corp: makeTable(), runner: makeTable() } });

export const out = (x: Record<string, unknown>): void => console.log(JSON.stringify(x));
export const shardOf = (): [number, number] => (process.env.SHARD ?? '0/1').split('/').map(Number) as [number, number];
export const argsOf = (): string[] => `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(a => a && a !== '--');

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A pick as text, a prompt's card list sorted (scripts/untangle/f171-lockstep.ts pickKey). */
export const pickKey = (a: unknown): string => {
  if (!a || typeof a !== 'object') return JSON.stringify(a ?? null);
  const x = a as any;
  if (x.type === 'RESOLVE_PROMPT' && Array.isArray(x.choice?.cardInstanceIds)) return JSON.stringify({ ...x, choice: { ...x.choice, cardInstanceIds: [...x.choice.cardInstanceIds].sort() } });
  return JSON.stringify(x);
};
/** An agent's fields: plain data cloned, class instances by their fields, functions skipped (f171-lockstep.ts snapshot). */
export type Fields = { k: string; inst: boolean; v: unknown }[];
export function snapshot(from: any): Fields {
  const f: Fields = [];
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (typeof v === 'function') continue;
    if (v === null || typeof v !== 'object') f.push({ k, inst: false, v });
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) f.push({ k, inst: false, v: structuredClone(v) });
    else f.push({ k, inst: true, v: structuredClone({ ...v }) });
  }
  return f;
}
export function copyFields<T>(f: Fields, to: T): T {
  const t = to as any;
  for (const { k, inst, v } of f) {
    if (!inst) t[k] = v !== null && typeof v === 'object' ? structuredClone(v) : v;
    else if (t[k] && typeof t[k] === 'object') Object.assign(t[k], structuredClone(v));
  }
  return to;
}
/** A board an agent was asked on, with the agent's fields as it was asked and what it picked in the game. */
export interface Asked {
  n: number;
  state: any;
  side: SideCode;
  fields: Fields;
  pick: string;
}
/** Wraps both agents' chooseAction so every ask is recorded (before the agent changes its fields). */
export function recordAsks(agents: Record<SideCode, any>, into: Asked[]): void {
  for (const side of ['corp', 'runner'] as const) {
    const ag = agents[side];
    const f = ag.chooseAction.bind(ag);
    ag.chooseAction = (s: any) => {
      const at = { n: into.length, state: structuredClone(s), side, fields: snapshot(ag) };
      const a = f(s);
      into.push({ ...at, pick: pickKey(a) });
      return a;
    };
  }
}
