/**
 * Untangle U4 step 0b (brief netrunner-ai/untangle/briefs/u4-placement-trace.md rev 0): single-board traces of the
 * moved picks u4-moved.ts found. Local, measurement only, no switch in src.
 *
 * For each board (BOARDS=pool:seed:step,...; a human board pool `human`, seed the file name), the deal is replayed on
 * `src` to that step exactly as u4-moved.ts plays it (the playing agents, or the file's moves), and then:
 *  1. `on` (the tip) and `off` (placementRules false) are asked, each with the playing Corp's fields; per tree, the
 *     look-ahead's scored list (each candidate's value) and, for the two picks, each reply sample: the servers the
 *     reply's Runner ran, the points it took, the sample's value, and the leaf's parts at the sample's end (Corp credits,
 *     hand and clicks, points, board; the Runner's side whole), plus the parts at the line's end before the reply;
 *  2. the paired continuation on `on` (as u4-moved.ts), with what happened: the Corp's actions to its turn's end, the
 *     Runner's runs on its next turn (server, success, points taken), and the game's result.
 *
 *   ARGS="BOARDS=batch:1251:348,nrdb:1101:160" npx vite-node scripts/untangle/u4-trace.ts > trace.jsonl
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { corpMain, dealsOf, key, makeTree, readArgs, type Patch } from './trees';

readArgs();
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u4-trace', process.env.TAG ?? '0');
const BOARDS = (process.env.BOARDS ?? '').split(',').filter(Boolean);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;
const r2 = (x: number) => Math.round(x * 100) / 100;

const HOOKS: Patch[] = [
  [
    'ai/turnPlanner.ts',
    '    for (const x of scored) if (!best || x.value > best.value) best = { action: x.action, value: x.value, line: x.line };',
    `    for (const x of scored) if (!best || x.value > best.value) best = { action: x.action, value: x.value, line: x.line };\n    if (side === 'corp') (globalThis as any).__u4scored?.(scored);`,
  ],
  ['ai/runnerReply.ts', '      values.push(value);', '      values.push(value);\n      (globalThis as any).__u4sample?.(end, k, last, value, [...ran]);'],
];
const OFF: Patch = ['ai/synergy.ts', 'placementRules: true,', 'placementRules: false,'];

function copyFields(from: any, to: any) {
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (typeof v === 'function') continue;
    if (v === null || typeof v !== 'object') to[k] = v;
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) to[k] = structuredClone(v);
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone({ ...v }));
  }
  return to;
}
const agentLike = (t: Tree, side: 'corp' | 'runner', from: any) => (from ? copyFields(from, t.createAgent(side, 'normal')) : t.createAgent(side, 'normal'));

type Mods = { ev: any; vm: any };
const mods: Record<string, Mods> = {};
/** The leaf's parts as the Corp reads them (evaluate = Corp side - Runner side). */
function parts(t: Tree, s: GameState) {
  const { ev, vm } = mods[t.name];
  return t.pricing.asSide('corp', () => {
    try {
      if (s.winner) return { end: s.winner };
      const credits = vm.sideCreditValue(s, 'corp', 'corp');
      const hand = ev.handAndClicks(s, 'corp', 'corp');
      const board = ev.corpBoardValue(s, 'corp');
      const corp = ev.sideStrength(s, 'corp', 'corp');
      const runner = ev.sideStrength(s, 'runner', 'corp');
      return { leaf: r2(corp - runner), credits: r2(credits), hand: r2(hand), board: r2(board), pointsEtc: r2(corp - credits - hand - board), runner: r2(runner), score: [s.corp.score, s.runner.score] };
    } catch (e) {
      return { error: String(e).slice(0, 120) };
    }
  });
}

function label(t: Tree, s: GameState, a: any): string {
  if (!a) return 'none';
  const card = a.cardInstanceId ? t.core.findCardAnywhere(s, a.cardInstanceId) : null;
  const title = card ? t.core.cardDef(card).title : '';
  if (a.type === 'INSTALL_CARD') return `install ${title}@${a.asNewRemote || !a.targetServerId ? 'new' : a.targetServerId}${a.trashFirst?.length ? ' (trash ' + a.trashFirst.length + ')' : ''}`;
  return `${a.type}${title ? ' ' + title : ''}${a.targetServerId ? '@' + a.targetServerId : a.serverId ? '@' + a.serverId : ''}`;
}

/** Ask tree `t` with the hooks on: its pick, the scored list, and the reply samples of each scored line. */
function askTraced(t: Tree, s: GameState, corpFrom: any) {
  t.clear();
  const corp = agentLike(t, 'corp', corpFrom);
  let scored: any[] | null = null;
  const samples: { end: GameState; k: number; last: GameState; value: number; ran: string[] }[] = [];
  G.__u4scored = (sc: any[]) => (scored = sc);
  G.__u4sample = (end: GameState, k: number, last: GameState, value: number, ran: string[]) => samples.push({ end, k, last, value, ran });
  const pick = corp.chooseAction(structuredClone(s));
  G.__u4scored = G.__u4sample = undefined;
  const list = (scored ?? []).map((x: any) => {
    const mine = samples.filter(y => y.end === x.ends?.state);
    return {
      k: key(x.action),
      label: label(t, s, x.action),
      value: r2(x.value),
      lineEnd: x.ends?.state ? parts(t, x.ends.state) : null,
      line: (x.line ?? []).map((st: any) => label(t, s, st.action ?? st)).slice(0, 6),
      samples: mine.map(y => ({ k: y.k, value: r2(y.value), ran: y.ran, took: y.last.runner.score - y.end.runner.score, at: parts(t, y.last) })),
    };
  });
  return { pick, list, unmatchedSamples: samples.filter(y => !(scored ?? []).some((x: any) => x.ends?.state === y.end)).length };
}

/** The continuation (u4-moved.ts) with what happened in it. */
function contTraced(t: Tree, s: GameState, first: GameAction, agents: { corp: any; runner: any }) {
  const T0 = s.turnNumber;
  const g = new t.GameRunner(t.core.executeAction(structuredClone(s), first), { corp: agentLike(t, 'corp', agents.corp), runner: agentLike(t, 'runner', agents.runner) });
  const corpActs: string[] = [];
  const runs: { server: string; ok?: boolean; took: number }[] = [];
  let steps = 0;
  let run: { server: string; score: number } | null = null;
  while (steps < 3000 && !g.state.winner && g.state.turnNumber === T0) {
    const before = g.state;
    if (!g.step()) break;
    steps++;
    const a: any = g.last;
    if (a?.player === 'corp' && before.activePlayer === 'corp' && !before.activeRun && !['START_TURN', 'RESOLVE_PROMPT', 'PASS_PRIORITY'].includes(a.type)) corpActs.push(label(t, before, a));
    if (g.state.activeRun && !run) run = { server: g.state.activeRun.server, score: before.runner.score };
    if (run && !g.state.activeRun) {
      runs.push({ server: run.server, took: g.state.runner.score - run.score, ok: g.state.log.slice(-6).some((l: any) => /success|accessed|breach/i.test(l.text ?? l.message ?? '')) });
      run = null;
    }
  }
  const end = parts(t, g.state);
  const atT = { corp: g.state.corp.score, runner: g.state.runner.score };
  while (steps < 6000 && !g.state.winner && g.step()) steps++;
  return { corpActs, runs, atRunnerEnd: end, score: atT, result: g.state.winner ?? null, endT: g.state.turnNumber };
}

/** A server's state for the record. */
function servers(t: Tree, s: GameState) {
  const type = (c: any) => t.core.cardDef(c).type_code;
  return Object.values(s.corp.servers).map(v => ({
    id: v.id,
    ice: v.ice.map(c => `${t.core.cardDef(c).title}${c.isRezzed ? '*' : ''}`),
    root: v.root.map(c => `${t.core.cardDef(c).title}(${type(c)})${c.advancementCounters ? '+' + c.advancementCounters : ''}${c.isRezzed ? '*' : ''}`),
  }));
}

async function main() {
  const load = async (n: string, dir: string) => {
    const t = await loadTree(n, dir);
    mods[n] = { ev: await import(/* @vite-ignore */ join(dir, 'src/ai/evaluate.ts')), vm: await import(/* @vite-ignore */ join(dir, 'src/ai/valueModel.ts')) };
    return t;
  };
  const src = await load('src', makeTree(root, 'src', []));
  const on = await load('on', makeTree(root, 'on', HOOKS));
  const off = await load('off', makeTree(root, 'off', [...HOOKS, OFF]));
  for (const b of BOARDS) {
    const [pool, seed, stepS] = b.split(':');
    const step = Number(stepS);
    try {
      let s: GameState;
      let agents: { corp: any; runner: any } | null = null;
      if (pool !== 'human') {
        const d = dealsOf([pool], [seed])[0].d;
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
        const rr = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
        src.clear();
        agents = { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') };
        const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(d.seed, c, rr)), agents);
        for (let i = 0; i < step && !g.state.winner; i++) if (!g.step()) break;
        s = g.state;
      } else {
        const report = JSON.parse(readFileSync(join(HUMAN_DIR, seed), 'utf8'));
        s = src.core.createInitialGameState(src.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === 'state') s = structuredClone(report.state);
        for (let i = 0; i < step; i++) s = src.core.executeAction(s, report.moves[i]);
      }
      if (!corpMain(src.core, s)) throw new Error('not a Corp main decision at this step');
      const A = askTraced(on, s, agents?.corp ?? null);
      const B = askTraced(off, s, agents?.corp ?? null);
      const cont = agents ?? { corp: null, runner: null };
      on.clear();
      const cOn = contTraced(on, s, A.pick, cont);
      on.clear();
      const cOff = contTraced(on, s, B.pick, cont);
      const kOn = key(A.pick);
      const kOff = key(B.pick);
      const pickOf = (list: any[], k: string) => list.find(x => x.k === k) ?? null;
      out({
        board: b,
        T: s.turnNumber,
        clicks: s.corp.clicks,
        credits: s.corp.credits,
        score: [s.corp.score, s.runner.score],
        hq: s.corp.hq.map(c => on.core.cardDef(c).title),
        runner: { credits: s.runner.credits, rig: [...(s.runner.rig?.programs ?? []), ...(s.runner.rig?.hardware ?? []), ...(s.runner.rig?.resources ?? [])].map((c: any) => on.core.cardDef(c).title) },
        servers: servers(on, s),
        now: parts(on, s),
        on: { pick: label(on, s, A.pick), scored: A.list.map(x => `${x.label} ${x.value}`), unmatched: A.unmatchedSamples, mine: pickOf(A.list, kOn), theirs: pickOf(A.list, kOff) },
        off: { pick: label(off, s, B.pick), scored: B.list.map(x => `${x.label} ${x.value}`), unmatched: B.unmatchedSamples, mine: pickOf(B.list, kOn), theirs: pickOf(B.list, kOff) },
        cont: { on: cOn, off: cOff },
      });
    } catch (e) {
      out({ board: b, error: (e as Error).stack?.slice(0, 500) });
    }
  }
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
