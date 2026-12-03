/**
 * Untangle U-M step 0 (brief netrunner-ai/untangle/briefs/u-mirror-count.md rev 0): the fire count of the Corp's mirror
 * rules. One deletion arm per counted item (umirror-arms.ts ITEMS), each its own tree; measurement only, no switch in src.
 *
 * A tree `src` (this checkout's src, unchanged) plays each deal by GameRunner and is never asked (RULE-SCRIPT-RULES). At
 * EVERY decision the game asks of the playing Corp (chooseAction: main phase, prompts and other windows; chooseRez: the
 * rez windows of a run), before the playing Corp answers, on copies of the board with the playing Corp's own fields
 * copied (its memory, plan memory, free-action guard; u-arms.ts copyFields):
 *  - `Bp` (the base with every item's passive fire hook) is asked: its pick, ms, the items whose rule fired anywhere in
 *    the ask (look-ahead, playouts, reply samples), and the planner's path (memHit, few, ran);
 *  - `ctl` (a second unpatched copy) is asked: the time reference, and the control bar (ctl's pick = Bp's);
 *  - each arm whose item fired is asked, and every arm at a seeded audit sample (AUDIT: 1 decision in N), which checks
 *    the gate (an arm that did not fire picks as Bp: a difference there is a gate failure).
 * A changed decision is one where the arm's pick differs from Bp's. Bp's pick against the game's own answer checks that
 * the copy is faithful. Per deal (the unit of every SE in the summing step): decisions by kind, look-ahead path, and per
 * arm its fires, asks, changes by kind (main changes split by Bp's path), ms against ctl's on the same boards, gate
 * failures, and the first examples (deal, turn, step).
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/umirror-count.ts -- POOL=batch,nrdb AUDIT=10
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/archive/untangle/umirror-count.ts
 * Summed by scripts/archive/untangle/umirror-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { resolve } from 'node:path';
import { join } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { corpMain, dealsOf, key, makeTree, readArgs } from '../../untangle/trees';
import { BP_PATCHES, ITEMS } from '../../untangle/umirror-arms';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/umirror', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const AUDIT = Number(process.env.AUDIT ?? 10);
const AUDIT_ARMS = Number(process.env.AUDIT_ARMS ?? 4);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const EXAMPLES = Number(process.env.EXAMPLES ?? 3);
const NAMES = (process.env.ARMS ?? Object.keys(ITEMS).join(',')).split(',').filter(Boolean);
for (const n of NAMES) if (!ITEMS[n]) throw new Error(`no item ${n}`);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;

/** The playing agent's own fields, taken before it answers (u-arms.ts copyFields, as a snapshot): plain data cloned, class
 * instances by their fields; functions skipped (the script's own wrappers of the playing Corp's entry points are own keys). */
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
const allCards = (s: GameState) => Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]);
const allCardsAt = (s: GameState) => Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root].map(card => ({ card, server: v.id })));
type Kind = 'main' | 'prompt' | 'other' | 'rez';
type ArmDeal = { fired: number; asked: number; changed: Record<string, number>; armMs: number; ctlMs: number; gateFail: number; ex: unknown[] };

async function main() {
  // Throws the AI's catches turn into "no board" (stepCounts.ts swallowed) and the deal tripwire, per tree: part of the 0-errors bar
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
  const src = await load('src', makeTree(root, 'src', []));
  const trees: Record<string, Tree> = {};
  trees.Bp = await load('Bp', makeTree(root, 'Bp', BP_PATCHES));
  trees.ctl = await load('ctl', makeTree(root, 'ctl', []));
  // Arm trees are built and loaded on first use (an arm that never fires in a shard costs no memory: 4 processes a runner)
  for (const n of NAMES) makeTree(root, n, ITEMS[n].arm);
  const tree = async (n: string) => (trees[n] ??= await load(n, join(root, n)));
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, arms: NAMES, audit: AUDIT, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });

  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      src.clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents = { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') };
      const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(d.seed, c, r)), agents);
      const dec: Record<Kind, { n: number; ctlMs: number; bpMs: number }> = { main: { n: 0, ctlMs: 0, bpMs: 0 }, prompt: { n: 0, ctlMs: 0, bpMs: 0 }, other: { n: 0, ctlMs: 0, bpMs: 0 }, rez: { n: 0, ctlMs: 0, bpMs: 0 } };
      const path: Record<string, number> = {};
      const arms: Record<string, ArmDeal> = Object.fromEntries(NAMES.map(n => [n, { fired: 0, asked: 0, changed: {}, armMs: 0, ctlMs: 0, gateFail: 0, ex: [] }]));
      let ctlDiff = 0;
      let copyDiff = 0;
      let audits = 0;
      const firstDiff: unknown[] = [];
      /** E1 counts by kind (over/noPlan : path [: newAgenda] [: protects]), the first protecting examples, and the turn's agendas at its first main decision. */
      const e1: Record<string, number> = {};
      const e1ex: unknown[] = [];
      let turnSeen = -1;
      let turnAgendas = new Set<string>();
      const installedAgendas = (s: GameState) => allCardsAt(s).filter(x => src.core.cardDef(x.card).type_code === 'agenda').map(x => ({ id: x.card.instanceId, server: x.server }));
      const swallowedBy: Record<string, number> = {};
      let swallowedFirst = '';
      const srcSw0 = swN('src');
      let late = false;
      let step = 0;
      /** The playing Corp's decisions of the step being played: the board and its fields before it answered, and its answer. */
      let asked: { s: GameState; fields: Fields; rezIds: string[] | null; real?: string }[] = [];

      /** One tree's Corp asked on a copy of `s` (the playing Corp's fields copied): its pick and ms. */
      const ask = async (n: string, s: GameState, fields: Fields, rezIds: string[] | null): Promise<{ pick: string; ms: number }> => {
        const t = await tree(n);
        t.clear();
        const corp = copyFields(fields, t.createAgent('corp', 'normal'));
        const s2 = structuredClone(s);
        const sw0 = swN(n);
        const t0 = performance.now();
        let a: GameAction | null;
        if (rezIds) {
          const cards = rezIds.map(id => allCards(s2).find(x => x.instanceId === id)!).filter(Boolean);
          a = corp.chooseRez ? corp.chooseRez(s2, cards) : null;
        } else a = corp.chooseAction(s2);
        const ms = performance.now() - t0;
        if (swN(n) > sw0) {
          swallowedBy[n] = (swallowedBy[n] ?? 0) + swN(n) - sw0;
          swallowedFirst ||= `${n}: ${[...sw[n].s.failures, ...sw[n].d.failures].at(-1)?.slice(0, 200)}`;
        }
        return { pick: key(a), ms };
      };

      /** Every tree asked at one of the playing Corp's decisions; returns Bp's pick (the copy check reads it). */
      const decision = async (s: GameState, fields: Fields, rezIds: string[] | null): Promise<string | null> => {
        if (late || (Date.now() - started) / 60000 > MAX_MIN) {
          late = true;
          return null;
        }
        const kind: Kind = rezIds ? 'rez' : src.core.activePrompt(s) ? 'prompt' : corpMain(src.core, s) ? 'main' : 'other';
        const fired = new Set<string>();
        let plan: string | null = null;
        let money: { money: GameAction | null; planned: GameAction | null; lineFirst: GameAction | null } | null = null;
        G.__um = (n: string) => void fired.add(n);
        G.__umPlan = (p: string) => void (plan ??= p);
        G.__umMoney = (m: GameAction | null, p: GameAction | null, l: GameAction | null) => void (money = { money: m, planned: p, lineFirst: l });
        let bp: { pick: string; ms: number };
        try {
          bp = await ask('Bp', s, fields, rezIds);
        } finally {
          G.__um = undefined;
          G.__umPlan = undefined;
          G.__umMoney = undefined;
        }
        const ctl = await ask('ctl', s, fields, rezIds);
        dec[kind].n++;
        dec[kind].ctlMs += ctl.ms;
        dec[kind].bpMs += bp.ms;
        if (kind === 'main') path[plan ?? 'none'] = (path[plan ?? 'none'] ?? 0) + 1;
        // E1: the money step over the look-ahead's pick, and whether that pick protected an agenda installed this turn (its
        // server: ice or a card installed there, or a card there rezzed)
        if (kind === 'main') {
          const ids = new Set(installedAgendas(s).map(x => x.id));
          if (s.turnNumber !== turnSeen) {
            turnSeen = s.turnNumber;
            turnAgendas = ids;
          }
          const m = money as { money: GameAction | null; planned: GameAction | null; lineFirst: GameAction | null } | null;
          if (m?.money && !m.lineFirst) {
            const p = plan ?? 'none';
            const over = !!m.planned && key(m.planned) !== key(m.money);
            const fresh = installedAgendas(s).filter(x => !turnAgendas.has(x.id));
            const target = (a: any) => (a?.type === 'INSTALL_CARD' ? a.targetServerId : a?.type === 'REZ_CARD' ? allCardsAt(s).find(x => x.card.instanceId === a.cardInstanceId)?.server : undefined);
            const protects = over && fresh.some(x => x.server === target(m.planned));
            const k = `${over ? 'over' : 'noPlan'}:${p}${over && fresh.length ? ':newAgenda' : ''}${protects ? ':protects' : ''}`;
            e1[k] = (e1[k] ?? 0) + 1;
            if (protects && e1ex.length < EXAMPLES) e1ex.push({ T: s.turnNumber, step, path: p, money: key(m.money).slice(0, 160), planned: key(m.planned).slice(0, 160) });
          }
        }
        if (ctl.pick !== bp.pick) {
          ctlDiff++;
          if (firstDiff.length < 3) firstDiff.push({ what: 'ctl', T: s.turnNumber, step, kind, bp: bp.pick.slice(0, 160), ctl: ctl.pick.slice(0, 160) });
        }
        // The gate's audit: at 1 decision in AUDIT, AUDIT_ARMS arms that did not fire (in turn over the arms loaded, so the
        // check costs no new tree) are asked too
        const audit = (d.seed * 7919 + step * 104729) % AUDIT === 0;
        const quiet = audit ? NAMES.filter(n => trees[n] && !fired.has(n)) : [];
        const checked = quiet.length ? Array.from({ length: Math.min(AUDIT_ARMS, quiet.length) }, (_, j) => quiet[(audits * AUDIT_ARMS + j) % quiet.length]) : [];
        if (audit) audits++;
        // Asked in a seeded order per board, so no arm is always asked right after another (ms)
        const todo = [...NAMES.filter(n => fired.has(n)), ...new Set(checked)];
        for (let j = todo.length - 1; j > 0; j--) {
          const k = (d.seed * 31 + step * 131 + j * 17) % (j + 1);
          [todo[j], todo[k]] = [todo[k], todo[j]];
        }
        for (const n of NAMES) if (fired.has(n)) arms[n].fired++;
        for (const n of todo) {
          const a = await ask(n, s, fields, rezIds);
          const A = arms[n];
          A.asked++;
          A.armMs += a.ms;
          A.ctlMs += ctl.ms;
          if (a.pick === bp.pick) continue;
          if (!fired.has(n)) {
            A.gateFail++;
            if (firstDiff.length < 3) firstDiff.push({ what: `gate:${n}`, T: s.turnNumber, step, kind, bp: bp.pick.slice(0, 160), arm: a.pick.slice(0, 160) });
          }
          const ck = kind === 'main' ? `main:${plan ?? 'none'}` : kind;
          A.changed[ck] = (A.changed[ck] ?? 0) + 1;
          if (A.ex.length < EXAMPLES) A.ex.push({ T: s.turnNumber, step, kind: ck, bp: bp.pick.slice(0, 200), arm: a.pick.slice(0, 200) });
        }
        return bp.pick;
      };

      // The playing Corp's two entry points, wrapped: the board and the Corp's fields are kept before it answers, and every
      // tree is asked on them once the step is played (the asks load trees, which is asynchronous)
      const corp = agents.corp as any;
      const act = corp.chooseAction.bind(corp);
      const rez = corp.chooseRez?.bind(corp);
      corp.chooseAction = (s: GameState) => {
        const at = { s: structuredClone(s), fields: snapshot(corp), rezIds: null };
        const a = act(s);
        asked.push({ ...at, real: key(a) });
        return a;
      };
      if (rez)
        corp.chooseRez = (s: GameState, cards: any[]) => {
          const at = { s: structuredClone(s), fields: snapshot(corp), rezIds: cards.map(x => x.instanceId) };
          const a = rez(s, cards);
          asked.push({ ...at, real: key(a) });
          return a;
        };

      for (step = 0; step < MAX_STEPS && !g.state.winner; step++) {
        const more = g.step();
        const now = asked;
        asked = [];
        for (const x of now) {
          const bp = await decision(x.s, x.fields, x.rezIds);
          if (bp !== null && bp !== x.real) copyDiff++;
        }
        if (!more) break;
      }
      const round = (x: number) => Math.round(x);
      for (const k of Object.keys(dec) as Kind[]) {
        dec[k].ctlMs = round(dec[k].ctlMs);
        dec[k].bpMs = round(dec[k].bpMs);
      }
      for (const A of Object.values(arms)) {
        A.armMs = round(A.armMs);
        A.ctlMs = round(A.ctlMs);
      }
      out({
        kind: 'deal',
        pool,
        seed: d.seed,
        T: g.state.turnNumber,
        winner: g.state.winner ?? null,
        steps: step,
        dec,
        path,
        ctlDiff,
        copyDiff,
        audits,
        arms,
        e1,
        ...(e1ex.length ? { e1ex } : {}),
        ...(firstDiff.length ? { firstDiff } : {}),
        ...(late ? { late: true } : {}),
        swallowed: swallowedBy,
        swallowedSrc: swN('src') - srcSw0,
        ...(swallowedFirst ? { swallowedFirst } : {}),
      });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100, rss: Math.round(process.memoryUsage().rss / 1e6), heap: Math.round(process.memoryUsage().heapUsed / 1e6), loaded: Object.keys(trees).length });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
