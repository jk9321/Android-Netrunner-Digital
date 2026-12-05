/**
 * Learned round 1 part 2 (Corp): the lockstep for the four commits (brief
 * netrunner-ai/learned-round-1/part2-corp-stop-compare-brief.md, "Bars" bar 1, rev 1 M2/M4, R-D C2/C3; rev 2's hybrid).
 * Measurement only. Built from scripts/untangle/f171-lockstep.ts, with one tree per commit.
 *
 * Trees (each its own module graph, runner-rework/facts-trees.ts loadTree), named in TREES as name=<full sha>, in order:
 * the first is the parent (beta's src) and plays the source games (Normal v Normal), so every board is the parent's own
 * game; every decision (chooseAction, either side) and every priority window (each tree's own wantsStop, rezCandidates
 * and chooseRez / chooseOffTurn) is asked of every tree, with fresh agents carrying the playing agent's fields, in a seeded
 * order per board. A tree's pick that differs from the tree before it is a moved pick of that commit (`by commit`).
 *
 * Each tree is patched with one counter (no value changes): `globalThis.__p2ls.stops` counts the Corp's stopper policy
 * asked (runStopper) and its end-board reader (leoEnd / stopEnd) inside an answer, so a moved pick is tagged by its board:
 *   stopWin    the Corp's window at the approach to the server with a legal stopper use (6.9.4e);
 *   iceRez     the Corp's window at an approach to ice whose answer read the stopper's end board (rez model, stopEnd);
 *   sameTurn   a stopWin or iceRez board earlier in this turn of the played game;
 *   lookAhead  a decision whose answer asked the stopper policy (a planner playout or reply sample met a stop window);
 *   walk       a decision on a board with a Corp stopper out (identity, installed card rezzed or not, scored agenda): the
 *              Runner's walk, or the Corp's planner reading it (CI run 47546247206's untagged Corp pick, extra:9012 step 297);
 *   other      anything else (named by the prompt's card or the action type).
 * Bar 1: moved picks only stopWin, iceRez (reported apart), sameTurn, lookAhead (Corp) and walk; 'other' 0.
 * Commit 1 (the pure lift): 0 moved picks. Time: decisions by kind, each tree against the tree before it; the Corp's
 * within +3% at commit 4 with no slower worst decision at the window; the Runner's on stopper decks within +3% (C2).
 * C3: at each stopWin board, each tree's Corp call and the walk's predicted stop there (the Runner's line on its decision
 * view, runner/runLine.ts, its first Corp stop step before a rerun: a stopper card or let go), fire-or-not and same card,
 * by card (R-254 M8's table form).
 *
 * Pools: stop (scripts/learn-part2/decks.ts stopDeals: the round 1 pool's stopper Corps, and the extra Perfect Recall copy
 * and second seeds), plain (the round 1 pool's other deals, every PLAIN_EVERY-th), human (tests/fixtures/human-games and
 * issue #82's game, replayed move by move).
 *
 *   ARGS="TREES=base=<sha>,c1=<sha>,c2=<sha>,c3=<sha>,c4=<sha> POOL=stop DEALS=1001 MAX_STEPS=200" npx vite-node scripts/learn-part2/lockstep.ts
 *   ai-script: script learn-part2/lockstep, split 64, ARGS "TREES=... POOL=stop,plain,human"
 * Summed by scripts/learn-part2/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { poolDeals } from '../learn/proofs/common';
import { stopDeals } from './decks';
import { STOPPERS } from './lib';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const i = kv.indexOf('=');
  process.env[kv.slice(0, i)] = kv.slice(i + 1);
}
const TREES = (process.env.TREES ?? '').split(',').filter(Boolean).map(x => x.split('=') as [string, string]);
if (TREES.length < 2 || TREES.some(([n, sha]) => !n || !/^[0-9a-f]{40}$/.test(sha ?? ''))) throw new Error('TREES=name=<full sha>,... (two or more, the parent first) is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/p2-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'stop,plain,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 20);
const PLAIN_EVERY = Number(process.env.PLAIN_EVERY ?? 10);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const EXTRA_HUMAN = (process.env.EXTRA_HUMAN ?? 'tests/fixtures/bug-report-82-maintenance-access.json').split(',').filter(Boolean);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const elapsed = () => (Date.now() - started) / 60000;
type Side = 'corp' | 'runner';
type How = 'act' | 'window';
const G = '(globalThis as any)';
const LS = globalThis as unknown as { __p2ls?: { stops: number } };

/** The counter patches: each must match once in a tree (the base's leoEnd, a part 2 tree's stopEnd). */
const COUNTERS: [file: string, at: string][] = [
  ['ai/corp/rez.ts', 'function runStopper(state: GameState, importance: number): GameAction | null {'],
];
const END_READERS = ['function leoEnd(board: GameState): number | undefined {', 'function stopEnd(board: GameState): number | undefined {'];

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

const isWindow = (s: GameState): boolean => s.pendingPrompts.length === 0 && !!s.priority && s.priority.holder !== s.activePlayer;
const aboutOf = (core: any, s: GameState, pick: string): string => {
  const p = core.activePrompt(s);
  if (p && 'source' in p) return `${p.source.cardCode}:${p.source.step ?? ''}`;
  if (p) return p.kind;
  try {
    return JSON.parse(pick)?.type ?? '?';
  } catch {
    return '?';
  }
};
function kindOf(core: any, s: GameState, side: Side, how: How): string {
  if (how === 'window') return side === 'corp' ? 'cWin' : 'rWin';
  if (side === 'corp') return !s.activeRun && s.activePlayer === 'corp' && !core.activePrompt(s) && !s.turnStep ? 'cMain' : 'cOther';
  return s.activeRun ? 'rRun' : 'rMain';
}

function trees(): Record<string, string> {
  rmSync(root, { recursive: true, force: true });
  const dirs: Record<string, string> = {};
  for (const [name, sha] of TREES) {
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
    const d = join(root, name);
    mkdirSync(d, { recursive: true });
    execSync(`git archive ${sha} src | tar -x -C ${d}`);
    const patch = (f: string, at: string) => {
      const path = join(d, 'src', f);
      const text = readFileSync(path, 'utf8');
      if (text.split(at).length !== 2) return false;
      writeFileSync(path, text.replace(at, () => `${at}\n  if (${G}.__p2ls) ${G}.__p2ls.stops++;`));
      return true;
    };
    for (const [f, at] of COUNTERS) if (!patch(f, at)) throw new Error(`${name}: a counter patch does not match once in ${f}`);
    if (!END_READERS.some(at => patch('ai/corp/rez.ts', at))) throw new Error(`${name}: no end-board stopper reader in corp/rez.ts`);
    // A read-only export for the stop-window rows: the window's server importance (the same function in every tree)
    const rez = join(d, 'src', 'ai/corp/rez.ts');
    writeFileSync(rez, `${readFileSync(rez, 'utf8')}\nexport const __p2Importance = (s: GameState): number => serverImportance(s, s.activeRun ? s.corp.servers[stakeServer(s.activeRun)] : undefined);\n`);
    dirs[name] = d;
  }
  // The play tree: the parent again, apart, so its caches are its own
  const play = join(root, 'play');
  mkdirSync(play, { recursive: true });
  execSync(`git archive ${TREES[0][1]} src | tar -x -C ${play}`);
  dirs.play = play;
  return dirs;
}

type Ext = Tree & { po: any; runLine: any; inRun: any; tp: any; rez: any; fx: any };

async function main() {
  const dirs = trees();
  const T: Record<string, Ext> = {};
  for (const n of ['play', ...TREES.map(([n]) => n)]) {
    const t = await loadTree(n, dirs[n]);
    const m = (p: string) => import(/* @vite-ignore */ join(dirs[n], 'src', p));
    T[n] = { ...t, po: await m('ai/playout.ts'), runLine: await m('ai/runner/runLine.ts'), inRun: await m('ai/runner/inRun.ts'), tp: await m('ai/turnPlanner.ts'), rez: await m('ai/corp/rez.ts'), fx: await m('core/engine/cardEffects.ts') };
  }
  const names = TREES.map(([n]) => n);

  const sources: { pool: string; seed: number; corp?: any; runner?: any; file?: string }[] = [];
  if (POOLS.includes('stop')) for (const d of stopDeals()) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool: d.pool, seed: d.seed, corp: d.corp, runner: d.runner });
  if (POOLS.includes('plain')) {
    const stop = new Set(stopDeals().filter(d => d.pool === 'r1').map(d => d.seed));
    poolDeals()
      .filter(d => !stop.has(d.seed))
      .forEach((d, k) => {
        if (k % PLAIN_EVERY === 0 && (!DEALS.length || DEALS.includes(String(d.seed)))) sources.push({ pool: 'plain', seed: d.seed, corp: d.corp, runner: d.runner });
      });
  }
  if (POOLS.includes('human')) {
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
      const seed = Number(f.replace(/\D+/g, '')) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: join(HUMAN_DIR, f) });
    }
    for (const f of EXTRA_HUMAN) if (!DEALS.length || DEALS.includes(f)) sources.push({ pool: 'human', seed: 82, file: f });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, trees: TREES, sources: mine.length, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });

  const core = T[names[0]].core;
  const cards = T[names[names.length - 1]].cards;
  const stopperCode = (s: GameState, a: GameAction | null | undefined): string | null => {
    if (a?.type !== 'USE_ABILITY') return null;
    const code = core.findCardAnywhere(s, (a as any).cardInstanceId)?.cardCode;
    return code && cards[code]?.stopper ? code : null;
  };
  /**
   * A Corp stopper the walk can gather: the identity, a scored agenda or an installed card with an entry, rezzed or not
   * (the walk reads an unrezzed one the Runner knows, and the Runner's view deals its unknown cards from the deck list:
   * CI run 47546247206's one untagged Runner pick, r1:5521 step 171, was a board with a known unrezzed Event Horizon).
   */
  const stopperOut = (s: GameState): boolean => {
    const has = (c: any) => !!cards[c.cardCode]?.stopper;
    if (has(s.corp.identity) || s.corp.scoreArea.some(has)) return true;
    return Object.values(s.corp.servers).some((v: any) => [...v.root, ...v.ice].some(has));
  };

  for (const source of mine) {
    if (elapsed() > MAX_MIN) {
      out({ kind: 'cut', pool: source.pool, seed: source.seed, file: source.file });
      continue;
    }
    try {
      const dec: Record<string, Record<string, { n: number; ms: number; max: number; at: number }>> = {};
      const moved: Record<string, Record<string, number>> = {};
      const otherBy: Record<string, Record<string, number>> = {};
      const diffs: Record<string, unknown>[] = [];
      const stopWins: Record<string, unknown>[] = [];
      let copyDiff = 0;
      let step = 0;
      let late = false;
      let markTurn = -1;
      const runnerOnStop = { n: 0, ms: {} as Record<string, number> };
      /** Stop windows waiting for their outcome in the played game: the Runner's agenda points gained in the rest of that turn. */
      let pending: { row: Record<string, unknown>; turnKey: number; points: number }[] = [];
      const points = (s: GameState): number => s.runner.scoreArea.reduce((n, c) => n + T[names[0]].fx.agendaPoints(c), 0);
      const settle = (s: GameState, all: boolean) => {
        const key = s.turnNumber * 2 + (s.activePlayer === 'corp' ? 0 : 1);
        pending = pending.filter(x => {
          if (!all && !s.winner && key === x.turnKey) return true;
          x.row.outcome = { stolenThisTurn: points(s) - x.points, ...(s.winner ? { endedBy: s.winner } : {}) };
          return false;
        });
      };

      /** One tree's answer on a copy of the board, with a fresh agent carrying `fields`; `stops`: its stopper policy asked. */
      const askCounted = (n: string, s: GameState, side: Side, how: How, fields: Fields) => {
        const t = T[n];
        t.clear();
        const box = { stops: 0 };
        LS.__p2ls = box;
        const agent = copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
        const t0 = performance.now();
        let a: GameAction | null;
        try {
          if (how === 'window') {
            const w = s2.priority!;
            const asked = t.core.wantsStop(s2, side, w);
            a = null;
            if (asked && side === 'corp' && (w.step === 'approach_ice' || w.step === 'approach_server')) a = agent.chooseRez?.(s2, t.po.rezCandidates(s2, w.step)) ?? null;
            else if (asked && side === 'runner' && w.step === 'corp_action') a = agent.chooseOffTurn?.(s2) ?? null;
            a ??= { type: 'PASS', player: side } as GameAction;
          } else a = agent.chooseAction(s2);
        } finally {
          LS.__p2ls = undefined;
        }
        return { pick: pickKey(a), ms: performance.now() - t0, stops: box.stops, a };
      };

      /** The walk's predicted stop on a Corp window board (the Runner's decision view and frame): a stopper code, 'x' (let go) or null (no stop step, refused). */
      const walkStop = (n: string, s: GameState): string | null => {
        const t = T[n];
        t.clear();
        const run = s.activeRun!;
        try {
          const v = structuredClone(t.tp.runnerDecisionView(s));
          const r = t.pricing.asSide('runner', () => t.handValues.inDecision(v, 'runner', () => t.runLine.runLine(v, run.server, t.inRun.inRunOptions(v, undefined))));
          if (r.refused) return null;
          for (const st of r.line ?? []) {
            if (st.kind === 'rerun') break;
            if (st.kind === 'corp' && st.what === 'stop') {
              if (st.choice === 'x') return 'x';
              const id = st.ice;
              const code = core.findCardAnywhere(s, id)?.cardCode ?? (s.corp.identity.instanceId === id ? s.corp.identity.cardCode : undefined);
              return code ?? '?';
            }
          }
          return 'x';
        } catch {
          return null;
        }
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, real?: string) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        const turnKey = s.turnNumber * 2 + (s.activePlayer === 'corp' ? 0 : 1);
        const w = s.priority;
        const legalStop = how === 'window' && side === 'corp' && w?.step === 'approach_server' && s.activeRun ? (core.getLegalActions(s, 'corp') as GameAction[]).filter(a => stopperCode(s, a)) : [];
        const order = [...names];
        // A seeded order per board (each tree first about as often)
        const rot = (source.seed * 31 + step * 131) % order.length;
        const asked = [...order.slice(rot), ...order.slice(0, rot)];
        const res: Record<string, { pick: string; ms: number; stops: number; a: GameAction | null }> = {};
        for (const n of asked) res[n] = askCounted(n, s, side, how, fields);
        const D = (dec[k] ??= {});
        for (const n of names) {
          const x = (D[n] ??= { n: 0, ms: 0, max: 0, at: -1 });
          x.n++;
          x.ms += res[n].ms;
          if (res[n].ms > x.max) [x.max, x.at] = [res[n].ms, step];
        }
        if (side === 'runner' && stopperOut(s)) {
          runnerOnStop.n++;
          for (const n of names) runnerOnStop.ms[n] = (runnerOnStop.ms[n] ?? 0) + res[n].ms;
        }
        if (real !== undefined && res[names[0]].pick !== pickKey(JSON.parse(real))) copyDiff++;
        const iceEnd = how === 'window' && side === 'corp' && w?.step === 'approach_ice' && names.some(n => res[n].stops > 0);
        if (legalStop.length) {
          const row: Record<string, unknown> = { step, T: s.turnNumber, server: s.activeRun!.server, importance: T[names[names.length - 1]].rez.__p2Importance(s), legal: [...new Set(legalStop.map(a => stopperCode(s, a)))].map(c => STOPPERS[c!] ?? c), corp: {}, walk: {} };
          for (const n of names) {
            const c = stopperCode(s, res[n].a);
            (row.corp as any)[n] = c ? STOPPERS[c] ?? c : null;
            const ws = walkStop(n, s);
            (row.walk as any)[n] = ws === null ? null : ws === 'x' ? 'x' : STOPPERS[ws] ?? ws;
          }
          stopWins.push(row);
          pending.push({ row, turnKey, points: points(s) });
        }
        if (legalStop.length || iceEnd) markTurn = turnKey;
        for (let i = 1; i < names.length; i++) {
          const [p, n] = [names[i - 1], names[i]];
          if (res[p].pick === res[n].pick) continue;
          const tag = legalStop.length ? 'stopWin' : iceEnd ? 'iceRez' : markTurn === turnKey ? 'sameTurn' : side === 'corp' && res[n].stops + res[p].stops > 0 ? 'lookAhead' : stopperOut(s) ? 'walk' : 'other';
          const M = (moved[n] ??= {});
          M[`${k}:${tag}`] = (M[`${k}:${tag}`] ?? 0) + 1;
          if (tag === 'other') {
            const O = (otherBy[n] ??= {});
            const about = `${k}:${aboutOf(core, s, res[p].pick)}`;
            O[about] = (O[about] ?? 0) + 1;
          }
          if (diffs.length < KEEP) {
            const run = s.activeRun;
            diffs.push({ commit: n, step, T: s.turnNumber, k, tag, stops: [res[p].stops, res[n].stops], stopperOut: stopperOut(s), run: run ? `${run.server}/${run.phase}` : null, window: w?.step, before: res[p].pick.slice(0, 160), after: res[n].pick.slice(0, 160) });
          }
        }
      };

      let turns = 0;
      let winner: string | null = null;
      if (source.pool !== 'human') {
        const play = T.play;
        play.clear();
        const agents: Record<Side, any> = { corp: play.createAgent('corp', 'normal'), runner: play.createAgent('runner', 'normal') };
        const g = new play.GameRunner(play.core.createInitialGameState(play.decks.deckGameSetup(source.seed, source.corp, source.runner)), agents);
        let asked: { s: GameState; side: Side; fields: Fields; real: string }[] = [];
        for (const side of ['corp', 'runner'] as const) {
          const ag = agents[side];
          const f = ag.chooseAction.bind(ag);
          ag.chooseAction = (s: GameState) => {
            const at = { s: structuredClone(s), side, fields: snapshot(ag) };
            const a = f(s);
            asked.push({ ...at, real: JSON.stringify(a ?? null) });
            return a;
          };
        }
        for (step = 0; step < MAX_STEPS && !g.state.winner; step++) {
          const s: GameState = g.state;
          if (isWindow(s)) {
            const side = s.priority!.holder as Side;
            decision(structuredClone(s), side, 'window', snapshot(agents[side]));
          }
          const more = g.step();
          const now = asked;
          asked = [];
          for (const x of now) decision(x.s, x.side, 'act', x.fields, x.real);
          settle(g.state, false);
          if (!more || late) break;
        }
        settle(g.state, true);
        turns = g.state.turnNumber;
        winner = g.state.winner ?? null;
      } else {
        const report = JSON.parse(readFileSync(source.file!, 'utf8'));
        const P0 = T[names[0]];
        let s: GameState = core.createInitialGameState(P0.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === 'state') s = report.state;
        P0.clear();
        const live: Record<Side, any> = { corp: P0.createAgent('corp', 'normal'), runner: P0.createAgent('runner', 'normal') };
        for (const move of (report.moves ?? []) as GameAction[]) {
          if (late || step >= MAX_STEPS) break;
          const side = core.actingSide(s) as Side | null;
          if (side && !s.winner) decision(s, side, isWindow(s) ? 'window' : 'act', snapshot(live[side]));
          s = core.executeAction(s, move);
          settle(s, false);
          step++;
        }
        settle(s, true);
        turns = s.turnNumber;
        winner = s.winner ?? null;
      }
      const r1 = (x: number) => Math.round(x);
      out({
        kind: 'deal',
        pool: source.pool,
        seed: source.seed,
        ...(source.file ? { file: source.file } : {}),
        corp: source.corp?.id,
        steps: step,
        T: turns,
        winner,
        late,
        dec: Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([n, x]) => [n, { n: x.n, ms: r1(x.ms), max: r1(x.max), at: x.at }]))])),
        runnerOnStop: { n: runnerOnStop.n, ms: Object.fromEntries(Object.entries(runnerOnStop.ms).map(([n, x]) => [n, r1(x)])) },
        moved,
        otherBy,
        diffs,
        stopWins,
        copyDiff,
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
  },
);
