/**
 * Untangle U-M build's lockstep (brief netrunner-ai/untangle/briefs/u-mirror-count.md rev 2, "Bars": the tip against its
 * parent; red team finding 11: multi-card answers compared as sets; finding 9: E1's two forms counted). Measurement only.
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the game (Normal v Normal), so every board is the parent's own game;
 *   parent  BASE's src again, with step 0's passive fire hooks (umirror-arms.ts BP_PATCHES: which mirror rule ran in
 *           the decision, the planner's path, the money step's pick against the look-ahead's);
 *   tip     this checkout's src.
 * At every top-level decision of either side (chooseAction, the Corp's chooseRez, the Runner's chooseOffTurn), parent and
 * tip are asked on a copy of the board with the playing agent's own fields copied (umirror-count.ts's snapshot), in a
 * seeded order per board, so both are timed alike (warm: each tree answers every decision of the game). A decision
 * differs when the two picks differ, a prompt's card list compared as a set. Per deal: decisions and ms by side and kind,
 * every difference with the parent's fires at that decision (the first one of the deal marked), the copy check (parent's
 * copy against the played answer), E1's counts at the parent's money step over the look-ahead (narrow: the planned pick
 * is on the server of an agenda installed this turn, the hunt's form; wide: the tip's protectsAgenda, any turn's agenda),
 * and the errors each tree swallowed.
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/archive/untangle/umirror-lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/umirror-lockstep.ts -- BASE=<full sha> POOL=batch,nrdb
 * Summed by scripts/archive/untangle/umirror-lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { applyPatches, corpMain, dealsOf, readArgs } from '../../untangle/trees';
import { BP_PATCHES } from '../../untangle/umirror-arms';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/umirror-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 40);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;

/** A pick as text, a prompt's card list sorted (finding 11: the same cards in another order are the same answer). */
const pickKey = (a: unknown): string => {
  if (!a || typeof a !== 'object') return JSON.stringify(a ?? null);
  const x = a as any;
  if (x.type === 'RESOLVE_PROMPT' && Array.isArray(x.choice?.cardInstanceIds)) return JSON.stringify({ ...x, choice: { ...x.choice, cardInstanceIds: [...x.choice.cardInstanceIds].sort() } });
  return JSON.stringify(x);
};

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
type Entry = 'act' | 'rez' | 'off';
type Asked = { side: 'corp' | 'runner'; entry: Entry; s: GameState; fields: Fields; rezIds: string[] | null; real: string };

function trees(): Record<'play' | 'parent' | 'tip', string> {
  rmSync(root, { recursive: true, force: true });
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${BASE}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${BASE}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
  const dirs = { play: join(root, 'play'), parent: join(root, 'parent'), tip: join(root, 'tip') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.play}`);
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.parent}`);
  applyPatches(dirs.parent, BP_PATCHES, 'tree parent');
  cpSync('src', join(dirs.tip, 'src'), { recursive: true });
  return dirs;
}

async function main() {
  const dirs = trees();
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
  const T: Record<string, Tree> = {};
  for (const n of ['play', 'parent', 'tip'] as const) T[n] = await load(n, dirs[n]);
  const { protectsAgenda } = await import(/* @vite-ignore */ join(dirs.tip, 'src/ai/incomeLine.ts'));
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, sources: mine.length, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });

  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      const play = T.play;
      play.clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents: Record<'corp' | 'runner', any> = { corp: play.createAgent('corp', 'normal'), runner: play.createAgent('runner', 'normal') };
      const g = new play.GameRunner(play.core.createInitialGameState(play.decks.deckGameSetup(d.seed, c, r)), agents);
      const dec: Record<string, { n: number; parentMs: number; tipMs: number }> = {};
      const diffs: Record<string, unknown>[] = [];
      let nDiff = 0;
      let copyDiff = 0;
      let firstDiff: Record<string, unknown> | null = null;
      const diffBy: Record<string, number> = {};
      const e1: Record<string, number> = {};
      const e1ex: unknown[] = [];
      let turnSeen = -1;
      let turnAgendas = new Set<string>();
      const installedAgendas = (s: GameState) => allCardsAt(s).filter(x => play.core.cardDef(x.card).type_code === 'agenda').map(x => ({ id: x.card.instanceId, server: x.server }));
      const swallowedBy: Record<string, number> = {};
      const sw0 = { play: swN('play'), parent: swN('parent'), tip: swN('tip') };
      let step = 0;
      let late = false;
      let asked: Asked[] = [];

      /** One tree's agent asked on a copy of the board, the playing agent's fields copied: its pick and ms. */
      const ask = (n: 'parent' | 'tip', x: Asked): { pick: string; ms: number } => {
        const t = T[n];
        t.clear();
        const agent = copyFields(x.fields, t.createAgent(x.side, 'normal'));
        const s2 = structuredClone(x.s);
        const before = swN(n);
        const t0 = performance.now();
        let a: GameAction | null;
        if (x.entry === 'rez') a = agent.chooseRez ? agent.chooseRez(s2, x.rezIds!.map(id => allCards(s2).find(y => y.instanceId === id)!).filter(Boolean)) : null;
        else if (x.entry === 'off') a = agent.chooseOffTurn ? agent.chooseOffTurn(s2) : null;
        else a = agent.chooseAction(s2);
        const ms = performance.now() - t0;
        if (swN(n) > before) swallowedBy[n] = (swallowedBy[n] ?? 0) + swN(n) - before;
        return { pick: pickKey(a), ms };
      };

      const decision = (x: Asked) => {
        if (late || (Date.now() - started) / 60000 > MAX_MIN) {
          late = true;
          return;
        }
        const s = x.s;
        const kind = x.entry !== 'act' ? x.entry : play.core.activePrompt(s) ? 'prompt' : x.side === 'corp' && corpMain(play.core, s) ? 'main' : 'other';
        const k = `${x.side}:${kind}`;
        const fired = new Set<string>();
        let plan: string | null = null;
        let money: { money: GameAction | null; planned: GameAction | null; lineFirst: GameAction | null } | null = null;
        // Asked in a seeded order per board (ms)
        const order: ('parent' | 'tip')[] = (d.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
        const res: Record<string, { pick: string; ms: number }> = {};
        for (const n of order) {
          if (n === 'parent') {
            G.__um = (name: string) => void fired.add(name);
            G.__umPlan = (p: string) => void (plan ??= p);
            G.__umMoney = (m: GameAction | null, p: GameAction | null, l: GameAction | null) => void (money = { money: m, planned: p, lineFirst: l });
          }
          try {
            res[n] = ask(n, x);
          } finally {
            G.__um = G.__umPlan = G.__umMoney = undefined;
          }
        }
        const D = (dec[k] ??= { n: 0, parentMs: 0, tipMs: 0 });
        D.n++;
        D.parentMs += res.parent.ms;
        D.tipMs += res.tip.ms;
        if (res.parent.pick !== pickKey(JSON.parse(x.real))) copyDiff++;
        // The parent's money step took the click over the look-ahead's pick (E1's site; it is no mirror item's hook)
        let moneyOver = false;
        // E1 at the parent's money step over the look-ahead's pick: the narrow form and the wide form
        if (kind === 'main' && x.side === 'corp') {
          const ids = new Set(installedAgendas(s).map(y => y.id));
          if (s.turnNumber !== turnSeen) {
            turnSeen = s.turnNumber;
            turnAgendas = ids;
          }
          const m = money as { money: GameAction | null; planned: GameAction | null; lineFirst: GameAction | null } | null;
          if (m?.money && !m.lineFirst && m.planned && pickKey(m.planned) !== pickKey(m.money)) {
            const fresh = installedAgendas(s).filter(y => !turnAgendas.has(y.id));
            const p: any = m.planned;
            const target = p.type === 'INSTALL_CARD' ? p.targetServerId : p.type === 'REZ_CARD' ? allCardsAt(s).find(y => y.card.instanceId === p.cardInstanceId)?.server : undefined;
            const narrow = fresh.some(y => y.server === target);
            const wide = !!protectsAgenda(s, m.planned);
            const e = `over${narrow ? ':narrow' : ''}${wide ? ':wide' : ''}`;
            moneyOver = true;
            e1[e] = (e1[e] ?? 0) + 1;
            if ((narrow || wide) && e1ex.length < 5) e1ex.push({ T: s.turnNumber, step, narrow, wide, money: pickKey(m.money).slice(0, 160), planned: pickKey(m.planned).slice(0, 160), tip: res.tip.pick.slice(0, 160) });
          }
        }
        if (res.parent.pick === res.tip.pick) return;
        nDiff++;
        const row = { step, T: s.turnNumber, k, plan, fires: [...fired, ...(moneyOver ? ['money'] : [])].sort(), src: (play.core.activePrompt(s) as any)?.source?.cardCode, parent: res.parent.pick.slice(0, 220), tip: res.tip.pick.slice(0, 220) };
        firstDiff ??= row;
        const by = `${k}|${row.fires.join('+') || 'none'}`;
        diffBy[by] = (diffBy[by] ?? 0) + 1;
        if (diffs.length < KEEP) diffs.push(row);
      };

      // The playing agents' entry points, wrapped: the board and the agent's fields kept before it answers; both trees asked
      // once the step is played
      for (const side of ['corp', 'runner'] as const) {
        const ag = agents[side];
        const act = ag.chooseAction.bind(ag);
        ag.chooseAction = (s: GameState) => {
          const at = { side, entry: 'act' as Entry, s: structuredClone(s), fields: snapshot(ag), rezIds: null };
          const a = act(s);
          asked.push({ ...at, real: JSON.stringify(a ?? null) });
          return a;
        };
        if (side === 'corp' && ag.chooseRez) {
          const rez = ag.chooseRez.bind(ag);
          ag.chooseRez = (s: GameState, cards: any[]) => {
            const at = { side, entry: 'rez' as Entry, s: structuredClone(s), fields: snapshot(ag), rezIds: cards.map((y: any) => y.instanceId) };
            const a = rez(s, cards);
            asked.push({ ...at, real: JSON.stringify(a ?? null) });
            return a;
          };
        }
        if (side === 'runner' && ag.chooseOffTurn) {
          const off = ag.chooseOffTurn.bind(ag);
          ag.chooseOffTurn = (s: GameState) => {
            const at = { side, entry: 'off' as Entry, s: structuredClone(s), fields: snapshot(ag), rezIds: null };
            const a = off(s);
            asked.push({ ...at, real: JSON.stringify(a ?? null) });
            return a;
          };
        }
      }

      const t0 = Date.now();
      for (step = 0; step < MAX_STEPS && !g.state.winner; step++) {
        const more = g.step();
        const now = asked;
        asked = [];
        for (const x of now) decision(x);
        if (!more) break;
      }
      const round = (v: number) => Math.round(v);
      out({
        kind: 'deal',
        pool,
        seed: d.seed,
        steps: step,
        T: g.state.turnNumber,
        winner: g.state.winner ?? null,
        late,
        wallS: round((Date.now() - t0) / 1000),
        dec: Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, { n: v.n, parentMs: round(v.parentMs), tipMs: round(v.tipMs) }])),
        nDiff,
        firstDiff,
        diffBy,
        diffs,
        copyDiff,
        e1,
        e1ex,
        swallowed: { play: swN('play') - sw0.play, parent: swN('parent') - sw0.parent, tip: swN('tip') - sw0.tip },
        swallowedBy,
      });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, minutes: Math.round((Date.now() - started) / 6000) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
