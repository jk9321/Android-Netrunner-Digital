/**
 * Untangle U4a lockstep (brief netrunner-ai/untangle/briefs/u4a-placement-debt-split.md rev 1, "Bars": each commit
 * against its parent; red team adversarial/2026-12-01-u4a M3, M5). Measurement only; nothing in src.
 *
 * Four trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the game (Normal v Normal), so every board is the parent's own game;
 *   parent  BASE's src again (the parent beta);
 *   mid     MID's src (commit 1, B9a);
 *   tip     this checkout's src (commit 2).
 * Every asked tree carries one passive hook in plannerIntake (M3: a credit or draw in the order that the intake's caps
 * left out). At every top-level decision of either side (chooseAction, the Corp's chooseRez, the Runner's
 * chooseOffTurn) parent, mid and tip are asked on a copy of the board with the playing agent's own fields copied, in a
 * seeded order per board, so all three are timed alike. Commit 1's differences are mid against parent, commit 2's tip
 * against mid. A Corp install that differs is described (card type, econ by assetCover's test, the destination's root
 * and ice) so commit 1's moves split by what the agenda goes over (M5: over an asset, unrezzed or rezzed; over an
 * agenda, which B9a keeps out, so expected 0).
 * POOL=human: the human-game files (tests/fixtures/human-games/*.json) replayed move by move; at every move of either
 * side with no prompt open, the three trees are asked with fresh agents (no playing agent to copy).
 *
 *   ARGS="BASE=<sha> MID=<sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/archive/untangle/u4a-lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u4a-lockstep.ts -- BASE=<full sha> MID=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/archive/untangle/u4a-lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { applyPatches, corpMain, dealsOf, readArgs, type Patch } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
const MID = process.env.MID ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE) || !/^[0-9a-f]{40}$/.test(MID)) throw new Error('BASE=<full sha> and MID=<full sha> are required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u4a-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 30);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;
type Asker = 'parent' | 'mid' | 'tip';
const ASKERS: Asker[] = ['parent', 'mid', 'tip'];

/** M3: the order's credits and draws the intake's caps left out, reported once per top-level ask (passive). */
const INTAKE_HOOK: Patch[] = [['ai/corp/candidates.ts', "  const at = picked.findIndex(c => c.action.type === 'PURGE_VIRUS');", "  (globalThis as any).__u4aIntake?.(list, picked);\n  const at = picked.findIndex(c => c.action.type === 'PURGE_VIRUS');"]];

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
function copyFields(f: Fields | null, to: any) {
  for (const { k, inst, v } of f ?? []) {
    if (!inst) to[k] = v !== null && typeof v === 'object' ? structuredClone(v) : v;
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone(v));
  }
  return to;
}
const allCards = (s: GameState) => Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]);
type Entry = 'act' | 'rez' | 'off';
type Asked = { side: 'corp' | 'runner'; entry: Entry; s: GameState; fields: Fields | null; rezIds: string[] | null; real: string };

function trees(): Record<'play' | Asker, string> {
  rmSync(root, { recursive: true, force: true });
  for (const sha of [BASE, MID])
    for (let tries = 0; ; tries++) {
      try {
        execSync(`git cat-file -e ${sha}^{commit}`, { stdio: 'ignore' });
        break;
      } catch {
        try {
          execSync(`git fetch --depth 1 origin ${sha}`, { stdio: 'ignore' });
        } catch (e) {
          if (tries >= 8) throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
        }
      }
    }
  const dirs = { play: join(root, 'play'), parent: join(root, 'parent'), mid: join(root, 'mid'), tip: join(root, 'tip') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.play}`);
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.parent}`);
  execSync(`git archive ${MID} src | tar -x -C ${dirs.mid}`);
  cpSync('src', join(dirs.tip, 'src'), { recursive: true });
  for (const n of ASKERS) applyPatches(dirs[n], INTAKE_HOOK, `intake ${n}`);
  return dirs;
}

async function main() {
  const dirs = trees();
  const sw: Record<string, { s: { on: boolean; failures: string[] }; d: { failures: string[] } }> = {};
  const profiles: Record<string, (code: string) => any> = {};
  const load = async (n: string, dir: string) => {
    const t = await loadTree(n, dir);
    const { swallowed } = await import(/* @vite-ignore */ join(dir, 'src/ai/stepCounts.ts'));
    const { dealTripwire } = await import(/* @vite-ignore */ join(dir, 'src/core/engine/helpers.ts'));
    profiles[n] = (await import(/* @vite-ignore */ join(dir, 'src/ai/cardProfiles.ts'))).profileOf;
    swallowed.on = true;
    sw[n] = { s: swallowed, d: dealTripwire };
    return t;
  };
  const swN = (n: string) => sw[n].s.failures.length + sw[n].d.failures.length;
  const T: Record<string, Tree> = {};
  for (const n of ['play', ...ASKERS] as const) T[n] = await load(n, dirs[n]);
  const core = T.play.core;
  const typeOf = (c: any) => core.cardDef(c).type_code as string;
  const isEcon = (c: any) => {
    const p = typeOf(c) === 'asset' ? profiles.tip(c.cardCode) : undefined;
    return !!p && p.pay > 0 && p.load > (core.cardDef(c).cost ?? 0);
  };
  /** A Corp install from HQ, described: card type, econ, and the destination's root and ice before it. */
  const describe = (s: GameState, pick: string): Record<string, unknown> | null => {
    const a = JSON.parse(pick);
    if (!a || a.type !== 'INSTALL_CARD' || a.player !== 'corp') return a ? { type: a.type } : null;
    const card = s.corp.hq.find(c => c.instanceId === a.cardInstanceId);
    if (!card) return { type: a.type, from: 'not hq' };
    const server = a.asNewRemote || !a.targetServerId ? null : s.corp.servers[a.targetServerId];
    const rootOf = (c: any) => `${typeOf(c)}${c.isRezzed ? '*' : ''}${c.advancementCounters ? `+${c.advancementCounters}` : ''}`;
    return {
      type: a.type,
      ctype: typeOf(card),
      econ: isEcon(card),
      title: core.cardDef(card).title,
      dest: server ? (server.isRemote ? 'remote' : server.id) : 'new',
      root: server ? server.root.filter(c => ['agenda', 'asset'].includes(typeOf(c))).map(rootOf) : [],
      ice: server ? server.ice.length : 0,
    };
  };
  const mine: { pool: string; seed: string | number; deal?: any; file?: string }[] = [];
  for (const pool of POOLS.filter(p => p !== 'human')) for (const { d } of dealsOf([pool], DEALS)) mine.push({ pool, seed: d.seed, deal: d });
  if (POOLS.includes('human')) for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) if (!DEALS.length || DEALS.includes(f)) mine.push({ pool: 'human', seed: f, file: join(HUMAN_DIR, f) });
  const mineHere = mine.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, mid: MID, sources: mineHere.length, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });

  for (const src of mineHere) {
    const { pool, seed } = src;
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed });
      continue;
    }
    try {
      const dec: Record<string, { n: number; ms: Record<Asker, number> }> = {};
      const diffs: Record<string, unknown>[] = [];
      const nDiff = { c1: 0, c2: 0 };
      const first: Record<string, Record<string, unknown> | null> = { c1runner: null, c2runner: null, c1corp: null, c2corp: null };
      const diffBy: Record<string, number> = {};
      const intake: Record<Asker, { asks: number; dropped: number }> = { parent: { asks: 0, dropped: 0 }, mid: { asks: 0, dropped: 0 }, tip: { asks: 0, dropped: 0 } };
      const swallowedBy: Record<string, number> = {};
      let copyDiff = 0;
      let step = 0;
      let late = false;

      const ask = (n: Asker, x: Asked): { pick: string; ms: number } => {
        const t = T[n];
        t.clear();
        const agent = copyFields(x.fields, t.createAgent(x.side, 'normal'));
        const s2 = structuredClone(x.s);
        const before = swN(n);
        let seen = false;
        G.__u4aIntake = (list: any[], picked: any[]) => {
          if (seen) return;
          seen = true;
          intake[n].asks++;
          const sel = new Set(picked);
          if (list.some(c => (c.action.type === 'GAIN_CREDIT' || c.action.type === 'DRAW_CARD') && !sel.has(c))) intake[n].dropped++;
        };
        const t0 = performance.now();
        let a: GameAction | null;
        try {
          if (x.entry === 'rez') a = agent.chooseRez ? agent.chooseRez(s2, x.rezIds!.map(id => allCards(s2).find(y => y.instanceId === id)!).filter(Boolean)) : null;
          else if (x.entry === 'off') a = agent.chooseOffTurn ? agent.chooseOffTurn(s2) : null;
          else a = agent.chooseAction(s2);
        } finally {
          G.__u4aIntake = undefined;
        }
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
        const kind = x.entry !== 'act' ? x.entry : core.activePrompt(s) ? 'prompt' : x.side === 'corp' && corpMain(core, s) ? 'main' : 'other';
        const k = `${x.side}:${kind}`;
        const h = (typeof seed === 'number' ? seed : [...seed].reduce((v, ch) => (v * 31 + ch.charCodeAt(0)) % 1e6, 7)) * 31 + step * 131;
        const order = [...ASKERS];
        for (let i = order.length - 1; i > 0; i--) {
          const j = (h >> i) % (i + 1);
          [order[i], order[j]] = [order[j], order[i]];
        }
        const res = {} as Record<Asker, { pick: string; ms: number }>;
        for (const n of order) res[n] = ask(n, x);
        const D = (dec[k] ??= { n: 0, ms: { parent: 0, mid: 0, tip: 0 } });
        D.n++;
        for (const n of ASKERS) D.ms[n] += res[n].ms;
        if (x.real && res.parent.pick !== pickKey(JSON.parse(x.real))) copyDiff++;
        for (const [c, a, b] of [
          ['c1', 'parent', 'mid'],
          ['c2', 'mid', 'tip'],
        ] as const) {
          if (res[a].pick === res[b].pick) continue;
          nDiff[c]++;
          const row = { c, step, T: s.turnNumber, k, [a]: describe(s, res[a].pick), [b]: describe(s, res[b].pick), raw: [res[a].pick.slice(0, 200), res[b].pick.slice(0, 200)] };
          const f = `${c}${x.side}`;
          first[f] ??= row;
          const by = `${c}|${k}`;
          diffBy[by] = (diffBy[by] ?? 0) + 1;
          if (diffs.length < KEEP || (x.side === 'corp' && kind === 'main')) diffs.push(row);
        }
      };

      if (pool !== 'human') {
        const play = T.play;
        play.clear();
        const d = src.deal;
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
        const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
        if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
        const agents: Record<'corp' | 'runner', any> = { corp: play.createAgent('corp', 'normal'), runner: play.createAgent('runner', 'normal') };
        const g = new play.GameRunner(play.core.createInitialGameState(play.decks.deckGameSetup(d.seed, c, r)), agents);
        let asked: Asked[] = [];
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
        out({ kind: 'deal', pool, seed, steps: step, T: g.state.turnNumber, winner: g.state.winner ?? null, late, wallS: Math.round((Date.now() - t0) / 1000), dec: rounded(dec), nDiff, first, diffBy, diffs, copyDiff, intake, swallowedBy, swallowedPlay: swN('play') });
      } else {
        const report = JSON.parse(readFileSync(src.file!, 'utf8'));
        if (!report.moves?.length) {
          out({ kind: 'deal', pool, seed, skipped: 'no moves' });
          continue;
        }
        let s: GameState = core.createInitialGameState(T.play.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === 'state') s = structuredClone(report.state);
        let bad = 0;
        const t0 = Date.now();
        for (const move of report.moves as GameAction[]) {
          const side = (move as any).player as 'corp' | 'runner';
          if ((side === 'corp' || side === 'runner') && !core.activePrompt(s) && !s.winner) decision({ side, entry: 'act', s: structuredClone(s), fields: null, rezIds: null, real: '' });
          try {
            s = core.executeAction(s, move);
          } catch {
            bad++;
            break;
          }
          step++;
        }
        out({ kind: 'deal', pool, seed, steps: step, T: s.turnNumber, winner: s.winner ?? null, late, wallS: Math.round((Date.now() - t0) / 1000), dec: rounded(dec), nDiff, first, diffBy, diffs, intake, replayBroke: bad, swallowedBy });
      }
    } catch (e) {
      out({ kind: 'error', pool, seed, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, minutes: Math.round((Date.now() - started) / 6000) / 10 });
}

const rounded = (dec: Record<string, { n: number; ms: Record<Asker, number> }>) => Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, { n: v.n, ms: Object.fromEntries(Object.entries(v.ms).map(([a, m]) => [a, Math.round(m)])) }]));

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
