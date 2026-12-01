/**
 * Untangle U5 step 0b (brief netrunner-ai/untangle/briefs/u5-shared-pools-count.md rev 0): the count per hidden-card pool
 * reader. One arm per reader (u5-arms.ts), each its own tree reading the one pool (u5-onepool.ts) at its own site;
 * measurement only, no switch in src.
 *
 * Self-play deals (POOL batch, nrdb): a tree `src` (this checkout's src, unchanged) plays each deal by GameRunner and is
 * never asked (RULE-SCRIPT-RULES). At every decision the game asks of either playing agent (chooseAction: main phase,
 * runs, prompts; the Corp's chooseRez; the Runner's chooseOffTurn), before it answers, on copies of the board with the
 * deciding agent's own fields copied (umirror-count.ts snapshot):
 *  - `Bp` is asked with the script listening at every site: per arm, its calls, |its reading - the one pool's| and where
 *    (top: the deciding side's own board; po: a planner playout; rp: the other side's turn modelled, the Corp's Runner
 *    reply), and each side's ms (u5-onepool.ts u5);
 *  - each arm whose site read a different value anywhere in the ask is asked; a different pick is a moved pick, labelled
 *    `top` when the site differed on the decider's own board and `la` when it differed only in look-ahead boards;
 *  - at 1 decision in AUDIT, `ctl` (unpatched) and AUDIT_ARMS arms that did not fire are asked: ctl = Bp (the patches
 *    are passive) and a quiet arm picks as Bp (the gate);
 *  - a moved pick is played on (CONT_MAX per arm and deal, the first ones): on the ctl tree, the board with each pick
 *    played, then both games by copies of the playing agents to the end of the first Runner turn that starts after the
 *    decision, read by the deciding side's leaf (evaluate as that side; a win 1000). The engine's RNG is in the state.
 * Bp's pick on the copy equals the game's own answer (copy faithful).
 *
 * Human files (POOL human: tests/fixtures/human-games/*.json): the recorded moves are replayed; at every board where a
 * side acts, that side's Bp agent (one per side and file, kept, so its memory follows the game) is asked as above, and
 * the arms on copies of its fields. No copy check (the moves are the human's or the recorded AI's).
 *
 *   SHARD=0/256 npx vite-node scripts/untangle/u5-count.ts -- POOL=batch,nrdb,human
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/untangle/u5-count.ts
 * Summed by scripts/untangle/u5-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { dealsOf, key, readArgs } from './trees';
import { ARM_NAMES, makeU5Tree } from './u5-arms';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u5', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const AUDIT = Number(process.env.AUDIT ?? 20);
const AUDIT_ARMS = Number(process.env.AUDIT_ARMS ?? 3);
const CONT_MAX = Number(process.env.CONT_MAX ?? 4);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const EXAMPLES = Number(process.env.EXAMPLES ?? 2);
const EPS = 1e-9;
const NAMES = (process.env.ARMS ?? ARM_NAMES.join(',')).split(',').filter(Boolean);
for (const n of NAMES) if (!ARM_NAMES.includes(n)) throw new Error(`no arm ${n}`);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;
const elapsed = () => (Date.now() - started) / 60000;

/** umirror-count.ts snapshot/copyFields: plain data cloned, class instances by their fields, functions skipped. */
type Fields = { k: string; inst: boolean; v: unknown }[];
function snapshot(from: any): Fields {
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
function copyFields(f: Fields, to: any) {
  for (const { k, inst, v } of f) {
    if (!inst) to[k] = v !== null && typeof v === 'object' ? structuredClone(v) : v;
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone(v));
  }
  return to;
}

type Side = 'corp' | 'runner';
type How = 'act' | 'rez' | 'off';
/** cMain, cPrompt, cRez, cOther (Corp); rMain, rRun, rPrompt, rOff (Runner). A Runner prompt inside a run is rRun. */
function kindOf(core: any, s: GameState, side: Side, how: How): string {
  if (side === 'corp') return how === 'rez' ? 'cRez' : core.activePrompt(s) ? 'cPrompt' : !s.activeRun && s.activePlayer === 'corp' && !s.turnStep ? 'cMain' : 'cOther';
  if (how === 'off') return 'rOff';
  return s.activeRun ? 'rRun' : core.activePrompt(s) ? 'rPrompt' : 'rMain';
}
const allCards = (s: GameState) => Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]);
/** |d| histogram: bins of 0.01 up to 1, the last bin everything above. */
const BINS = 101;
const bin = (d: number) => Math.min(BINS - 1, Math.floor(d * 100));
type SiteStat = { calls: number; top: number; la: number; nDiff: number; sumD: number; hist: number[]; ownMs: number; poolMs: number };
type ArmDeal = { fired: Record<string, number>; asked: number; moved: Record<string, number>; cont: { k: string; w: string; base: number; arm: number }[]; gateFail: number; armMs: number; bpMs: number; ex: unknown[] };

async function main() {
  const sw: Record<string, { s: { on: boolean; failures: string[] }; d: { failures: string[] } }> = {};
  const load = async (n: string, dir: string) => {
    const t = await loadTree(n, dir);
    const { swallowed } = await import(/* @vite-ignore */ join(dir, 'src/ai/stepCounts.ts'));
    const { dealTripwire } = await import(/* @vite-ignore */ join(dir, 'src/core/engine/helpers.ts'));
    swallowed.on = true;
    sw[n] = { s: swallowed, d: dealTripwire };
    return t;
  };
  const swN = (n: string) => sw[n].s.failures.length + sw[n].d.failures.length;
  const src = await load('src', makeU5Tree(root, 'src'));
  const trees: Record<string, Tree> = { ctl: await load('ctl', makeU5Tree(root, 'ctl')) };
  trees.Bp = await load('Bp', makeU5Tree(root, 'Bp'));
  // Every arm is asked on one shared tree `X` (its arm set before each ask, its caches cleared): four trees a process
  trees.X = await load('X', makeU5Tree(root, 'X'));
  const tree = async (n: string) => {
    if (n === 'Bp' || n === 'ctl') return trees[n];
    G.__u5arm = n;
    return trees.X;
  };

  const sources: { pool: string; seed: number; corpDeck?: string; runnerDeck?: string; file?: string }[] = [];
  const selfPools = POOLS.filter(p => p !== 'human');
  for (const { pool, d } of dealsOf(selfPools, DEALS)) sources.push({ pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck });
  if (POOLS.includes('human'))
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
      const seed = Number(f.replace(/\D+/g, '')) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: f });
    }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, arms: NAMES, audit: AUDIT, contMax: CONT_MAX, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });

  for (const source of mine) {
    if (elapsed() > MAX_MIN) {
      out({ kind: 'cut', pool: source.pool, seed: source.seed });
      continue;
    }
    try {
      src.clear();
      for (const t of Object.values(trees)) t.clear();
      const dec: Record<string, { n: number; bpMs: number }> = {};
      const arms: Record<string, ArmDeal> = Object.fromEntries(NAMES.map(n => [n, { fired: {}, asked: 0, moved: {}, cont: [], gateFail: 0, armMs: 0, bpMs: 0, ex: [] }]));
      const sites: Record<string, SiteStat> = Object.fromEntries(NAMES.map(n => [n, { calls: 0, top: 0, la: 0, nDiff: 0, sumD: 0, hist: new Array(BINS).fill(0), ownMs: 0, poolMs: 0 }]));
      let ctlDiff = 0;
      let copyDiff = 0;
      let audits = 0;
      const firstDiff: unknown[] = [];
      const swallowedBy: Record<string, number> = {};
      let swallowedFirst = '';
      let late = false;
      let step = 0;

      const ask = async (n: string, s: GameState, side: Side, how: How, fields: Fields, rezIds: string[] | null, agent?: any): Promise<{ pick: string; act: GameAction | null; ms: number }> => {
        const t = await tree(n);
        if (!agent) t.clear();
        const a0 = agent ?? copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
        const sn = n === 'Bp' || n === 'ctl' ? n : 'X';
        const sw0 = swN(sn);
        const t0 = performance.now();
        let a: GameAction | null;
        if (how === 'rez') {
          const cards = (rezIds ?? []).map(id => allCards(s2).find(x => x.instanceId === id)!).filter(Boolean);
          a = a0.chooseRez ? a0.chooseRez(s2, cards) : null;
        } else if (how === 'off') a = a0.chooseOffTurn ? a0.chooseOffTurn(s2) : null;
        else a = a0.chooseAction(s2);
        const ms = performance.now() - t0;
        G.__u5arm = undefined;
        if (swN(sn) > sw0) {
          swallowedBy[n] = (swallowedBy[n] ?? 0) + swN(sn) - sw0;
          swallowedFirst ||= `${n}: ${[...sw[sn].s.failures, ...sw[sn].d.failures].at(-1)?.slice(0, 200)}`;
        }
        return { pick: key(a), act: a, ms };
      };

      /** From `s` with `first` played, copies of both playing agents to the end of the first Runner turn starting after `s`'s; the decider's leaf. */
      const continuation = (s: GameState, first: GameAction, side: Side, both: Record<Side, Fields>): number => {
        const t = trees.ctl;
        t.clear();
        const T0 = s.turnNumber;
        const until = s.activePlayer === 'runner' ? T0 + 2 : T0 + 1;
        const g = new t.GameRunner(t.core.executeAction(structuredClone(s), first), { corp: copyFields(both.corp, t.createAgent('corp', 'normal')), runner: copyFields(both.runner, t.createAgent('runner', 'normal')) });
        let n = 0;
        while (n < 4000 && !g.state.winner && g.state.turnNumber < until && g.step()) n++;
        const v = g.state.winner ? (g.state.winner === side ? 1e3 : -1e3) : t.pricing.asSide(side, () => t.evaluate.evaluate(g.state, side));
        t.clear();
        return Math.round(v * 100) / 100;
      };

      /** One decision: Bp listened to, the fired arms asked, the audit, the continuations. Returns Bp's pick. */
      const decision = async (s: GameState, side: Side, how: How, fields: Fields, rezIds: string[] | null, both: Record<Side, Fields>, bpAgent?: any): Promise<string | null> => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return null;
        }
        const kind = kindOf(src.core, s, side, how);
        const fired = new Map<string, Set<string>>();
        G.__u5side = side;
        G.__u5 = (_site: string, arm: string, d: number, ownMs: number, poolMs: number, where: string) => {
          const st = sites[arm];
          if (!st) return;
          st.calls++;
          if (where === 'top') st.top++;
          else st.la++;
          st.sumD += d;
          st.hist[bin(d)]++;
          st.ownMs += ownMs;
          st.poolMs += poolMs;
          if (d > EPS) {
            st.nDiff++;
            const w = fired.get(arm) ?? new Set<string>();
            w.add(where);
            fired.set(arm, w);
          }
        };
        let bp: { pick: string; act: GameAction | null; ms: number };
        try {
          bp = await ask('Bp', s, side, how, fields, rezIds, bpAgent);
        } finally {
          G.__u5 = undefined;
          G.__u5side = undefined;
        }
        const D = (dec[kind] ??= { n: 0, bpMs: 0 });
        D.n++;
        D.bpMs += bp.ms;
        const audit = (source.seed * 7919 + step * 104729 + (side === 'corp' ? 0 : 3)) % AUDIT === 0;
        if (audit) {
          const ctl = await ask('ctl', s, side, how, fields, rezIds);
          if (ctl.pick !== bp.pick) {
            ctlDiff++;
            if (firstDiff.length < 3) firstDiff.push({ what: 'ctl', T: s.turnNumber, step, kind, bp: bp.pick.slice(0, 160), ctl: ctl.pick.slice(0, 160) });
          }
        }
        const quiet = audit ? NAMES.filter(n => !fired.has(n)) : [];
        const checked = quiet.length ? Array.from({ length: Math.min(AUDIT_ARMS, quiet.length) }, (_, j) => quiet[(audits * AUDIT_ARMS + j) % quiet.length]) : [];
        if (audit) audits++;
        const todo = [...NAMES.filter(n => fired.has(n)), ...new Set(checked)];
        for (let j = todo.length - 1; j > 0; j--) {
          const k = (source.seed * 31 + step * 131 + j * 17) % (j + 1);
          [todo[j], todo[k]] = [todo[k], todo[j]];
        }
        for (const n of NAMES) if (fired.has(n)) arms[n].fired[kind] = (arms[n].fired[kind] ?? 0) + 1;
        for (const n of todo) {
          const a = await ask(n, s, side, how, fields, rezIds);
          const A = arms[n];
          A.asked++;
          A.armMs += a.ms;
          A.bpMs += bp.ms;
          if (a.pick === bp.pick) continue;
          if (!fired.has(n)) {
            A.gateFail++;
            if (firstDiff.length < 3) firstDiff.push({ what: `gate:${n}`, T: s.turnNumber, step, kind, bp: bp.pick.slice(0, 160), arm: a.pick.slice(0, 160) });
            continue;
          }
          const w = fired.get(n)!.has('top') ? 'top' : 'la';
          const mk = `${kind}:${w}`;
          A.moved[mk] = (A.moved[mk] ?? 0) + 1;
          if (A.ex.length < EXAMPLES) A.ex.push({ T: s.turnNumber, step, kind: mk, bp: bp.pick.slice(0, 200), arm: a.pick.slice(0, 200) });
          if (A.cont.length < CONT_MAX && bp.act && a.act && elapsed() < MAX_MIN) {
            const base = continuation(s, bp.act, side, both);
            const arm = continuation(s, a.act, side, both);
            A.cont.push({ k: kind, w, base, arm });
          }
        }
        return bp.pick;
      };

      let T = 0;
      let winner: string | null = null;
      if (source.pool !== 'human') {
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === source.corpDeck);
        const r = DECK_POOL.find(x => x.side === 'runner' && x.name === source.runnerDeck);
        if (!c || !r) throw new Error(`deal ${source.seed}: deck not found`);
        const agents: Record<Side, any> = { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') };
        const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(source.seed, c, r)), agents);
        let asked: { s: GameState; side: Side; how: How; fields: Fields; both: Record<Side, Fields>; rezIds: string[] | null; real?: string }[] = [];
        const wrap = (side: Side, name: 'chooseAction' | 'chooseRez' | 'chooseOffTurn', how: How) => {
          const ag = agents[side];
          if (!ag[name]) return;
          const f = ag[name].bind(ag);
          ag[name] = (s: GameState, cards?: any[]) => {
            const both = { corp: snapshot(agents.corp), runner: snapshot(agents.runner) };
            const at = { s: structuredClone(s), side, how, fields: both[side], both, rezIds: cards ? cards.map((x: any) => x.instanceId) : null };
            const a = f(s, cards);
            asked.push({ ...at, real: key(a) });
            return a;
          };
        };
        wrap('corp', 'chooseAction', 'act');
        wrap('corp', 'chooseRez', 'rez');
        wrap('runner', 'chooseAction', 'act');
        wrap('runner', 'chooseOffTurn', 'off');
        for (step = 0; step < MAX_STEPS && !g.state.winner; step++) {
          const more = g.step();
          const now = asked;
          asked = [];
          for (const x of now) {
            const bp = await decision(x.s, x.side, x.how, x.fields, x.rezIds, x.both);
            if (bp !== null && bp !== x.real) {
              copyDiff++;
              if (firstDiff.length < 3) firstDiff.push({ what: 'copy', T: x.s.turnNumber, step, side: x.side, bp: bp.slice(0, 160), real: x.real?.slice(0, 160) });
            }
          }
          if (!more || late) break;
        }
        T = g.state.turnNumber;
        winner = g.state.winner ?? null;
      } else {
        const report = JSON.parse(readFileSync(join(HUMAN_DIR, source.file!), 'utf8'));
        const core = trees.Bp.core;
        let s: GameState = core.createInitialGameState(trees.Bp.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        trees.Bp.clear();
        const bpAgents: Record<Side, any> = { corp: trees.Bp.createAgent('corp', 'normal'), runner: trees.Bp.createAgent('runner', 'normal') };
        for (const move of (report.moves ?? []) as GameAction[]) {
          if (late || step >= MAX_STEPS) break;
          const side = core.actingSide(s) as Side | null;
          if (side && !s.winner) {
            const both = { corp: snapshot(bpAgents.corp), runner: snapshot(bpAgents.runner) };
            await decision(s, side, 'act', both[side], null, both, bpAgents[side]);
          }
          s = core.executeAction(s, move);
          step++;
        }
        T = s.turnNumber;
        winner = s.winner ?? null;
      }
      const r1 = (x: number) => Math.round(x);
      for (const A of Object.values(arms)) {
        A.armMs = r1(A.armMs);
        A.bpMs = r1(A.bpMs);
      }
      for (const st of Object.values(sites)) {
        st.ownMs = Math.round(st.ownMs * 10) / 10;
        st.poolMs = Math.round(st.poolMs * 10) / 10;
        st.sumD = Math.round(st.sumD * 1e4) / 1e4;
      }
      for (const D of Object.values(dec)) D.bpMs = r1(D.bpMs);
      out({
        kind: 'deal',
        pool: source.pool,
        seed: source.seed,
        ...(source.file ? { file: source.file } : {}),
        T,
        winner,
        steps: step,
        dec,
        arms,
        sites,
        ctlDiff,
        copyDiff,
        audits,
        ...(firstDiff.length ? { firstDiff } : {}),
        ...(late ? { late: true } : {}),
        swallowed: swallowedBy,
        ...(swallowedFirst ? { swallowedFirst } : {}),
        min: Math.round(elapsed() * 100) / 100,
      });
    } catch (e) {
      out({ kind: 'error', pool: source.pool, seed: source.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, min: Math.round(elapsed() * 100) / 100, rss: Math.round(process.memoryUsage().rss / 1e6), heap: Math.round(process.memoryUsage().heapUsed / 1e6), loaded: Object.keys(trees).length });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
