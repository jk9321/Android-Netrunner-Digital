/**
 * Untangle U5 V1's lockstep (brief netrunner-ai/untangle/briefs/u5-v1-one-pool.md rev 1, "Bars": commit 1 against its
 * parent; rev 1 S5: moved picks per 100 decisions under 0.7 on every kind, time no more than +1%). Measurement only.
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the self-play deals (Normal v Normal), so every board is the parent's own game;
 *   parent  BASE's src again;
 *   tip     this checkout's src.
 * Self-play deals (POOL batch, nrdb): at every top-level decision of either side (chooseAction, the Corp's chooseRez, the
 * Runner's chooseOffTurn), parent and tip are asked on a copy of the board with the playing agent's own fields copied
 * (umirror-lockstep.ts), in a seeded order per board, so both are timed alike. A decision differs when the two picks
 * differ, a prompt's card list compared as a set. The copy check: the parent's pick against the played answer.
 * Human files (POOL human, tests/fixtures/human-games): the recorded moves are replayed; at every board where a side acts,
 * that side's parent agent (one per side and file, kept, so its memory follows the game) is asked live and the tip on a
 * copy of its fields taken before. Kinds as step 0 (u5-count.ts kindOf): cMain, cPrompt, cRez, cOther, rMain, rRun,
 * rPrompt, rOff.
 * M6 (red team): at each Corp decision, the Corp's R&D agendas by the parent's count (the decklist less what the Corp
 * knows is elsewhere) against the tip's (its R&D); the first boards where they differ are printed with where each
 * differing agenda is.
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/archive/untangle/u5-lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u5-lockstep.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/archive/untangle/u5-lockstep-sum.mjs.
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
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u5-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 20);
const M6_KEEP = Number(process.env.M6_KEEP ?? 2);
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

/** Where a card instance is on the board: the path of keys down to it (M6). */
function whereIs(s: GameState, id: string): string {
  const seen = new Set<object>();
  const walk = (o: any, path: string): string | null => {
    if (!o || typeof o !== 'object' || seen.has(o)) return null;
    seen.add(o);
    if (o.instanceId === id && typeof o.cardCode === 'string') return path;
    for (const k of Object.keys(o)) {
      const r = walk(o[k], `${path}.${k}`);
      if (r) return r;
    }
    return null;
  };
  return walk(s, 's') ?? 'nowhere';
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
  // M6: the parent's count of the Corp's R&D agendas (corp/pools.ts rdAgendas at BASE) from its own modules
  const parentVm = await import(/* @vite-ignore */ join(dirs.parent, 'src/ai/valueModel.ts'));
  const tipPool = await import(/* @vite-ignore */ join(dirs.tip, 'src/ai/hiddenPool.ts'));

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
      const m6 = { asked: 0, differ: 0, ex: [] as unknown[] };
      let step = 0;
      let late = false;
      const core = T.parent.core;

      /** M6: the Corp's R&D agendas, the parent's count against the tip's, on one board. */
      const rdAgendasCheck = (s: GameState) => {
        m6.asked++;
        const isAgenda = (c: any) => core.cardDef(c).type_code === 'agenda';
        const known = new Set([...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => v.root), ...s.corp.scoreArea, ...s.runner.scoreArea, ...s.corp.archives.faceUp, ...s.corp.archives.faceDown].filter(isAgenda).map(c => c.instanceId));
        const parentIds: string[] = parentVm.sideCards(s, 'corp').filter((c: any) => isAgenda(c) && !known.has(c.instanceId)).map((c: any) => c.instanceId);
        const tipCodes: string[] = tipPool.corpRd(s).agendas;
        const parentCodes = parentIds.map(id => parentVm.sideCards(s, 'corp').find((c: any) => c.instanceId === id).cardCode);
        if ([...parentCodes].sort().join() === [...tipCodes].sort().join()) return;
        m6.differ++;
        if (m6.ex.length >= M6_KEEP) return;
        const rdIds = new Set(s.corp.rd.map(c => c.instanceId));
        const extra = parentIds.filter(id => !rdIds.has(id)).map(id => ({ id, where: whereIs(s, id) }));
        const missing = s.corp.rd.filter(c => isAgenda(c) && !parentIds.includes(c.instanceId)).map(c => ({ id: c.instanceId, code: c.cardCode }));
        m6.ex.push({ T: s.turnNumber, step, parent: parentCodes.length, tip: tipCodes.length, parentNotInRd: extra, rdNotInParent: missing });
      };

      /** One tree's agent asked: on a fresh agent with `fields` copied, or on `live` itself. */
      const ask = (n: 'parent' | 'tip', s: GameState, side: Side, how: How, fields: Fields, rezIds: string[] | null, live?: any): { pick: string; ms: number } => {
        const t = T[n];
        if (!live) t.clear();
        const agent = live ?? copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
        const before = swN(n);
        const t0 = performance.now();
        let a: GameAction | null;
        if (how === 'rez') a = agent.chooseRez ? agent.chooseRez(s2, rezIds!.map(id => allCards(s2).find(y => y.instanceId === id)!).filter(Boolean)) : null;
        else if (how === 'off') a = agent.chooseOffTurn ? agent.chooseOffTurn(s2) : null;
        else a = agent.chooseAction(s2);
        const ms = performance.now() - t0;
        if (swN(n) > before) swallowedBy[n] = (swallowedBy[n] ?? 0) + swN(n) - before;
        return { pick: pickKey(a), ms };
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, rezIds: string[] | null, real?: string, live?: any) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        if (process.env.DUMP_STEP && Number(process.env.DUMP_STEP) === step) writeFileSync(`${process.env.DUMP_DIR ?? '.'}/u5-board-${source.seed}-${step}-${side}.json`, JSON.stringify({ s, fields }));
        if (side === 'corp') rdAgendasCheck(s);
        const order: ('parent' | 'tip')[] = live ? ['tip', 'parent'] : (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
        const res: Record<string, { pick: string; ms: number }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields, rezIds, n === 'parent' ? live : undefined);
        const D = (dec[k] ??= { n: 0, parentMs: 0, tipMs: 0 });
        D.n++;
        D.parentMs += res.parent.ms;
        D.tipMs += res.tip.ms;
        if (real !== undefined && res.parent.pick !== pickKey(JSON.parse(real))) copyDiff++;
        if (res.parent.pick === res.tip.pick) return;
        nDiff++;
        diffBy[k] = (diffBy[k] ?? 0) + 1;
        if (diffs.length < KEEP) diffs.push({ step, T: s.turnNumber, k, src: (core.activePrompt(s) as any)?.source?.cardCode, parent: res.parent.pick.slice(0, 220), tip: res.tip.pick.slice(0, 220) });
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
        m6,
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
