/**
 * R-C1 CP2 speed, E's count (brief, "E, repeated whole Runner answers", 2026-11-30 17:15Z): how often a whole runLine
 * answer with the owners' worth (no caller's worth, not breach-only) is asked again, and what the repeats cost.
 * Measurement only: a scratch copy of this checkout's src with a passive wrap of askRun (patches.ts E_COUNT).
 *
 * Each outermost question gets a content key: a hash of the whole asked state, the server, the run options, `lost`, and
 * both sides' known sets (pricing().known; module state the worth may read), so equal keys are equal inputs. A question
 * is servable when an earlier one had its key and a line no shorter (line on serves line off; line off serves only line
 * off). Per servable repeat: its caller (three frames), its ms, whether it shares the earlier one's state object, and
 * whether it is in another top-level decision (agent call) than the first. Per deal: by caller, and the decisions with
 * the most servable ms. Also the walk-input repeats (B's walk input with the outside price and `lost`, the state's other
 * parts left out): how many, their ms, and how many gave the same worth (the bound on a key the seam table would prove);
 * and `noLog`, the repeats under the whole-input key less the game log (the narrower key, ruling 18:25Z).
 *
 *   SHARD=0/256 npx vite-node scripts/runner-rework/cp2-speed/ecount.ts -- POOL=batch,nrdb
 *   ARGS="POOL=nrdb DEALS=1101" npx vite-node scripts/runner-rework/cp2-speed/ecount.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../facts-trees';
import { E_COUNT, makeTree } from './patches';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/cp2-ecount', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const G = globalThis as any;

async function main() {
  const t = await loadTree('ecount', makeTree(root, E_COUNT));
  const pool = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const sources = dealsOf(POOLS, DEALS);
  out({ kind: 'start', shard, shards, sources: sources.length });
  for (let i = shard; i < sources.length; i += shards) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool: sources[i].pool, seed: sources[i].d.seed });
      continue;
    }
    const { pool: p, d } = sources[i];
    try {
      deal(t, pool, p, d);
    } catch (e) {
      out({ kind: 'error', pool: p, seed: d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}

const setText = (s: Set<string> | null | undefined) => (s ? [...s].sort().join(',') : '*');

function deal(t: any, decks: any[], p: string, d: any) {
  t.clear();
  const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  let dec = 0;
  let step = 0;
  let depth = 0;
  let qdepth = 0;
  // content key -> the earliest answer's line flag, state object, decision
  const seen = new Map<string, { line: boolean; state: WeakRef<object>; dec: number }>();
  // The narrower key (ruling 18:25Z): the whole input but the game log (the state less its `log`)
  const seenNoLog = new Map<string, boolean>();
  const byCaller: Record<string, any> = {};
  const decs = new Map<number, { T: number; step: number; side: string; ms: number; q: number; qms: number; serv: number; servMs: number; noLog: number; noLogMs: number; walkSame: number; walkSameMs: number }>();
  let all = { n: 0, ms: 0, keyMs: 0, serv: 0, servMs: 0, same: 0, cross: 0, offFromOn: 0, noLog: 0, noLogMs: 0, walkRep: 0, walkRepMs: 0, walkSameWorth: 0, walkSameWorthMs: 0 };
  // The walk input's key (B's: target, board, start, entry, lock, trashable) with the outside price: the walk's part of
  // the answer. A repeat of it with another whole key differs only in what the owners' worth reads of the state
  const walks = new Map<string, { line: boolean; worth: number; fields: Record<string, string> }>();
  // FIELDS=1: per walk-input repeat with the same worth, which parts of the state differ from the first asker's (the
  // state's top-level fields, corp.* and runner.* apart): what a key narrower than the whole state would have to leave out
  const diffs: Record<string, number> = {};
  const h1 = (x: unknown) => createHash('sha1').update(JSON.stringify(x) ?? 'u').digest('base64');
  const fieldsOf = (st: any): Record<string, string> => {
    const f: Record<string, string> = {};
    for (const [k, v] of Object.entries(st)) if (k !== 'corp' && k !== 'runner') f[k] = h1(v);
    for (const side of ['corp', 'runner']) for (const [k, v] of Object.entries(st[side] ?? {})) f[`${side}.${k}`] = h1(v);
    return f;
  };
  let walkKey: string | null = null;
  G.__e151 = {
    walk: (q: any, start: any, outside: any, trash: any) => {
      if (qdepth !== 1 || walkKey !== null) return;
      walkKey = createHash('sha1').update(JSON.stringify([q.target, q.board, start, q.entry, q.locked, trash, outside], (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v === undefined ? '\u0000u' : v))).digest('base64');
    },
    wrap: (f: () => any, state: any, server: string, options: any, opts: any) => {
      if (qdepth > 0 || opts.worth || opts.breachOnly) return f();
      qdepth++;
      try {
        const k0 = now();
        const known = t.pricing.pricing().known;
        const h = createHash('sha1').update(JSON.stringify(state)).digest('base64');
        const rest = `${server}|${JSON.stringify(options)}|${opts.lost ?? ''}|${setText(known.corp)}|${setText(known.runner)}`;
        const key = `${h}|${rest}`;
        const keyNoLog = `${createHash('sha1').update(JSON.stringify({ ...state, log: undefined })).digest('base64')}|${rest}`;
        const line = opts.line !== false;
        const prior = seen.get(key);
        const priorNoLog = seenNoLog.get(keyNoLog);
        all.keyMs += now() - k0;
        walkKey = null;
        const dd = decs.get(dec);
        const t0 = now();
        const res = f();
        const ms = now() - t0;
        if (walkKey !== null && !(prior && (prior.line || !line))) {
          const wk = `${walkKey}|${opts.lost ?? ''}`;
          const w = walks.get(wk);
          if (w && (w.line || !line)) {
            all.walkRep++;
            all.walkRepMs += ms;
            if (Object.is(w.worth, res.worth)) {
              if (process.env.FIELDS) {
                const now_ = fieldsOf(state);
                const ks = new Set([...Object.keys(now_), ...Object.keys(w.fields)]);
                const differ = [...ks].filter(k => now_[k] !== w.fields[k]).sort().join(' ');
                diffs[differ] = (diffs[differ] ?? 0) + 1;
              }
              all.walkSameWorth++;
              all.walkSameWorthMs += ms;
              if (dd) {
                dd.walkSame++;
                dd.walkSameMs += ms;
              }
            }
          }
          if (!w || (line && !w.line)) walks.set(wk, { line, worth: res.worth, fields: process.env.FIELDS ? fieldsOf(state) : {} });
        }
        all.n++;
        all.ms += ms;
        if (dd) {
          dd.q++;
          dd.qms += ms;
        }
        if (prior && (prior.line || !line)) {
          const caller = new Error().stack!.split('\n').slice(3, 6).map(x => x.trim().replace(/^at /, '').replace(/\(.*\/src\//, '(').replace(/:\d+(:\d+)?\)$/, ')')).join(' < ');
          const a = (byCaller[caller] ??= { n: 0, ms: 0, same: 0, cross: 0 });
          a.n++;
          a.ms += ms;
          const same = prior.state.deref() === state;
          if (same) {
            a.same++;
            all.same++;
          }
          if (prior.dec !== dec) {
            a.cross++;
            all.cross++;
          }
          if (prior.line && !line) all.offFromOn++;
          all.serv++;
          all.servMs += ms;
          if (dd) {
            dd.serv++;
            dd.servMs += ms;
          }
        }
        if (priorNoLog !== undefined && (priorNoLog || !line)) {
          all.noLog++;
          all.noLogMs += ms;
          if (dd) {
            dd.noLog++;
            dd.noLogMs += ms;
          }
        }
        if (priorNoLog === undefined || (line && !priorNoLog)) seenNoLog.set(keyNoLog, line);
        if (!prior || (line && !prior.line)) seen.set(key, { line, state: new WeakRef(state), dec });
        return res;
      } finally {
        qdepth--;
      }
    },
  };
  const top = (agent: any, side: string) =>
    new Proxy(agent, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver);
        if (typeof v !== 'function' || prop === 'constructor') return v;
        return (...args: unknown[]) => {
          if (depth > 0) return v.apply(target, args);
          const s: any = args[0];
          dec++;
          const rec = { T: s?.turnNumber ?? -1, step, side, ms: 0, q: 0, qms: 0, serv: 0, servMs: 0, noLog: 0, noLogMs: 0, walkSame: 0, walkSameMs: 0 };
          decs.set(dec, rec);
          depth++;
          const t0 = now();
          try {
            return v.apply(target, args);
          } finally {
            rec.ms = now() - t0;
            depth--;
          }
        };
      },
    });
  const agents = { corp: top(t.createAgent('corp', 'normal'), 'corp'), runner: top(t.createAgent('runner', 'normal'), 'runner') };
  const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
  const t0 = now();
  for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
  const ms = now() - t0;
  G.__e151 = undefined;
  const r0 = (x: number) => Math.round(x);
  for (const a of Object.values(byCaller)) a.ms = r0(a.ms);
  all = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, r0(v)])) as any;
  const topDecs = [...decs.values()].filter(x => x.servMs > 500 || x.walkSameMs > 500 || x.ms > 5000).sort((a, b) => b.walkSameMs + b.servMs - a.walkSameMs - a.servMs).slice(0, 12).map(x => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'number' ? r0(v) : v])));
  out({ kind: 'deal', pool: p, seed: d.seed, steps: step, ms: r0(ms), all, byCaller, topDecs, ...(process.env.FIELDS ? { diffs } : {}) });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
