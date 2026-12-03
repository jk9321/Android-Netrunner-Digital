/**
 * Untangle U7b's lockstep (brief netrunner-ai/untangle/briefs/u7b-rez-reads-walk.md rev 1, bars; red team S6): the build
 * against its parent. Measurement only. Adapted from u5-lockstep.ts (the same trees, kinds, copy check and human replay).
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the self-play deals (Normal v Normal), so every board is the parent's own game;
 *   parent  BASE's src again;
 *   tip     this checkout's src.
 * Passive hooks in parent and tip (no value changes): the reply budget's `over` reports the meter it is asked with, so each
 * decision's largest meter and whether it reached the cap (a cap-cut decision) are read for both trees.
 * Per deal: decisions and moved picks per kind; time per decision; each moved cMain classed `rezRead` (the tip's walk read a
 * rez window during it: rezModel.ts rezWalkStats.asked moved), `capCut` (either tree's meter reached the cap) or `other`;
 * a moved Runner decision (rMain, rRun, rPrompt, rOff) is a first difference (expected 0: the Runner's policy is unchanged);
 * the tip's walk tallies (asked, outOfScope, refused, kept: R1 asserts kept 0 in scope); and the cap-hit share and the
 * meter's mean on Corp decisions, parent against tip.
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/archive/untangle/u7b-lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u7b-lockstep.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/archive/untangle/u7b-lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u7b-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 20);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type Side = 'corp' | 'runner';
type How = 'act' | 'rez' | 'off';

/** A pick as text, a prompt's card list sorted (U-M red team finding 11: the same cards in another order are the same answer). */
const pickKey = (a: unknown): string => {
  if (!a || typeof a !== 'object') return JSON.stringify(a ?? null);
  const x = a as any;
  if (x.type === 'RESOLVE_PROMPT' && Array.isArray(x.choice?.cardInstanceIds)) return JSON.stringify({ ...x, choice: { ...x.choice, cardInstanceIds: [...x.choice.cardInstanceIds].sort() } });
  return JSON.stringify(x);
};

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
const allCards = (s: GameState) => Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]);

/** cMain, cPrompt, cRez, cOther (Corp); rMain, rRun, rPrompt, rOff (Runner), as step 0 (u5-count.ts). */
function kindOf(core: any, s: GameState, side: Side, how: How): string {
  if (side === 'corp') return how === 'rez' ? 'cRez' : core.activePrompt(s) ? 'cPrompt' : !s.activeRun && s.activePlayer === 'corp' && !s.turnStep ? 'cMain' : 'cOther';
  if (how === 'off') return 'rOff';
  return s.activeRun ? 'rRun' : core.activePrompt(s) ? 'rPrompt' : 'rMain';
}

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
  cpSync(process.env.TIP_SRC ?? 'src', join(dirs.tip, 'src'), { recursive: true }); // TIP_SRC: a local variant (bisecting)
  for (const n of ['parent', 'tip'] as const) {
    const f = join(dirs[n], 'src/ai/runnerReply.ts');
    const was = readFileSync(f, 'utf8');
    const OVER = '    over: meter => meter >= cap,';
    if (!was.includes(OVER)) throw new Error(`${n}: the reply budget's over is not where the hook expects it`);
    writeFileSync(f, was.replace(OVER, `    over: meter => ((globalThis as any).__u7bOver?.('${n}', meter, cap), meter >= cap),`));
  }
  return dirs;
}

/** The meter the current ask's reply budget was checked with, per tree: the largest, and whether it reached the cap. */
const meterOf: Record<string, { max: number; hit: boolean }> = {};
(globalThis as any).__u7bOver = (n: string, meter: number, cap: number) => {
  const m = meterOf[n];
  if (!m) return;
  if (meter > m.max) m.max = meter;
  if (meter >= cap) m.hit = true;
};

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
  // The tip's walk tallies (rezModel.ts rezWalkStats), on for the whole run
  const { rezWalkStats: walk } = await import(/* @vite-ignore */ join(dirs.tip, 'src/ai/rezModel.ts'));
  walk.on = true;

  const sources: { pool: string; seed: number; corpDeck?: string; runnerDeck?: string; file?: string }[] = [];
  for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human'), DEALS)) sources.push({ pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck });
  if (POOLS.includes('human'))
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
      const seed = Number(f.replace(/\D+/g, '')) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: f });
    }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, sources: mine.length, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });

  for (const source of mine) {
    if (elapsed() > MAX_MIN) {
      out({ kind: 'cut', pool: source.pool, seed: source.seed, file: source.file });
      continue;
    }
    try {
      const dec: Record<string, { n: number; parentMs: number; tipMs: number }> = {};
      const diffs: Record<string, unknown>[] = [];
      const diffBy: Record<string, number> = {};
      let nDiff = 0;
      let copyDiff = 0;
      const swallowedBy: Record<string, number> = {};
      const sw0 = { play: swN('play'), parent: swN('parent'), tip: swN('tip') };
      const w0 = { asked: walk.asked, outOfScope: walk.outOfScope, refused: walk.refused, kept: walk.kept };
      const movedMain: Record<string, number> = {};
      const meters: Record<string, { n: number; sum: number; hit: number }> = { parent: { n: 0, sum: 0, hit: 0 }, tip: { n: 0, sum: 0, hit: 0 } };
      let step = 0;
      let late = false;
      const core = T.parent.core;

      /** One tree's agent asked: on a fresh agent with `fields` copied, or on `live` itself. */
      const ask = (n: 'parent' | 'tip', s: GameState, side: Side, how: How, fields: Fields, rezIds: string[] | null, live?: any): { pick: string; ms: number; meter: number; hit: boolean; walked: number } => {
        const t = T[n];
        if (!live) t.clear();
        const agent = live ?? copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
        const before = swN(n);
        const asked0 = walk.asked;
        meterOf[n] = { max: 0, hit: false };
        const t0 = performance.now();
        let a: GameAction | null;
        if (how === 'rez') a = agent.chooseRez ? agent.chooseRez(s2, rezIds!.map(id => allCards(s2).find(y => y.instanceId === id)!).filter(Boolean)) : null;
        else if (how === 'off') a = agent.chooseOffTurn ? agent.chooseOffTurn(s2) : null;
        else a = agent.chooseAction(s2);
        const ms = performance.now() - t0;
        if (swN(n) > before) swallowedBy[n] = (swallowedBy[n] ?? 0) + swN(n) - before;
        const m = meterOf[n];
        delete meterOf[n];
        return { pick: pickKey(a), ms, meter: m.max, hit: m.hit, walked: walk.asked - asked0 };
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, rezIds: string[] | null, real?: string, live?: any) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        if (process.env.DUMP_STEP && Number(process.env.DUMP_STEP) === step) writeFileSync(`${process.env.DUMP_DIR ?? '.'}/u5-board-${source.seed}-${step}-${side}.json`, JSON.stringify({ s, fields }));
        const order: ('parent' | 'tip')[] = live ? ['tip', 'parent'] : (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
        const res: Record<string, { pick: string; ms: number; meter: number; hit: boolean; walked: number }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields, rezIds, n === 'parent' ? live : undefined);
        const D = (dec[k] ??= { n: 0, parentMs: 0, tipMs: 0 });
        D.n++;
        D.parentMs += res.parent.ms;
        D.tipMs += res.tip.ms;
        if (side === 'corp')
          for (const n of ['parent', 'tip'] as const) {
            meters[n].n++;
            meters[n].sum += res[n].meter;
            if (res[n].hit) meters[n].hit++;
          }
        if (real !== undefined && res.parent.pick !== pickKey(JSON.parse(real))) copyDiff++;
        if (res.parent.pick === res.tip.pick) return;
        nDiff++;
        diffBy[k] = (diffBy[k] ?? 0) + 1;
        const cls = k !== 'cMain' ? undefined : res.tip.walked > 0 ? 'rezRead' : res.parent.hit || res.tip.hit ? 'capCut' : 'other';
        if (cls) movedMain[cls] = (movedMain[cls] ?? 0) + 1;
        if (diffs.length < KEEP || side === 'runner')
          diffs.push({ step, T: s.turnNumber, k, ...(cls ? { cls } : {}), src: (core.activePrompt(s) as any)?.source?.cardCode, parent: res.parent.pick.slice(0, 220), tip: res.tip.pick.slice(0, 220) });
      };

      let turns = 0;
      let winner: string | null = null;
      if (source.pool !== 'human') {
        const play = T.play;
        play.clear();
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === source.corpDeck);
        const r = DECK_POOL.find(x => x.side === 'runner' && x.name === source.runnerDeck);
        if (!c || !r) throw new Error(`deal ${source.seed}: deck not found`);
        const agents: Record<Side, any> = { corp: play.createAgent('corp', 'normal'), runner: play.createAgent('runner', 'normal') };
        const g = new play.GameRunner(play.core.createInitialGameState(play.decks.deckGameSetup(source.seed, c, r)), agents);
        let asked: { s: GameState; side: Side; how: How; fields: Fields; rezIds: string[] | null; real: string }[] = [];
        const wrap = (side: Side, name: 'chooseAction' | 'chooseRez' | 'chooseOffTurn', how: How) => {
          const ag = agents[side];
          if (!ag[name]) return;
          const f = ag[name].bind(ag);
          ag[name] = (s: GameState, cards?: any[]) => {
            const at = { s: structuredClone(s), side, how, fields: snapshot(ag), rezIds: cards ? cards.map((x: any) => x.instanceId) : null };
            const a = f(s, cards);
            asked.push({ ...at, real: JSON.stringify(a ?? null) });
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
          for (const x of now) decision(x.s, x.side, x.how, x.fields, x.rezIds, x.real);
          if (!more || late) break;
        }
        turns = g.state.turnNumber;
        winner = g.state.winner ?? null;
      } else {
        const report = JSON.parse(readFileSync(join(HUMAN_DIR, source.file!), 'utf8'));
        let s: GameState = core.createInitialGameState(T.parent.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === 'state') s = report.state;
        T.parent.clear();
        const live: Record<Side, any> = { corp: T.parent.createAgent('corp', 'normal'), runner: T.parent.createAgent('runner', 'normal') };
        for (const move of (report.moves ?? []) as GameAction[]) {
          if (late || step >= MAX_STEPS) break;
          const side = core.actingSide(s) as Side | null;
          if (side && !s.winner) decision(s, side, 'act', snapshot(live[side]), null, undefined, live[side]);
          s = core.executeAction(s, move);
          step++;
        }
        turns = s.turnNumber;
        winner = s.winner ?? null;
      }
      const r1 = (x: number) => Math.round(x);
      out({
        kind: 'deal',
        pool: source.pool,
        seed: source.seed,
        ...(source.file ? { file: source.file } : {}),
        steps: step,
        T: turns,
        winner,
        late,
        dec: Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, { n: v.n, parentMs: r1(v.parentMs), tipMs: r1(v.tipMs) }])),
        nDiff,
        diffBy,
        diffs,
        copyDiff,
        movedMain,
        meters: Object.fromEntries(Object.entries(meters).map(([n, m]) => [n, { n: m.n, sum: r1(m.sum), hit: m.hit }])),
        walk: { asked: walk.asked - w0.asked, outOfScope: walk.outOfScope - w0.outOfScope, refused: walk.refused - w0.refused, kept: walk.kept - w0.kept },
        swallowed: { play: swN('play') - sw0.play, parent: swN('parent') - sw0.parent, tip: swN('tip') - sw0.tip },
        swallowedBy,
      });
    } catch (e) {
      out({ kind: 'error', pool: source.pool, seed: source.seed, file: source.file, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, minutes: Math.round(elapsed() * 10) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
