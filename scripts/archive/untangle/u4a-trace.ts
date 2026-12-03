/**
 * Untangle U4a: single-board traces of commit 2's "econ asset over the Corp's own rezzed asset" (coordinator 23:11Z,
 * after the named reads). Local, measurement only.
 *
 * For each board (BOARDS=pool:seed:step from the lockstep's diffs, run 46751785302), the deal is played on `play`
 * (BASE, the parent) to that step exactly as the lockstep played it; at the step's Corp main decision, `mid` (commit 1)
 * and `tip` are asked with the playing Corp's fields copied, each with the look-ahead's scored list (turnPlanner hook).
 * Printed: the old asset in the target root (title, econ by assetCover's test, credits left on it), both trees' scored
 * lists, and each tree's continuation from the board (its own agents, both sides, the playing agents' fields copied):
 * the Corp's actions to two Corp turns on, the Runner's runs and trashes, the old asset's fate, and the result.
 *
 *   ARGS="BASE=<sha> MID=<sha> BOARDS=batch:1251:189,batch:1321:141" npx vite-node scripts/archive/untangle/u4a-trace.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { applyPatches, corpMain, dealsOf, readArgs, type Patch } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
const MID = process.env.MID ?? '';
const BOARDS = (process.env.BOARDS ?? '').split(',').filter(Boolean);
const CONT = Number(process.env.CONT ?? 2500);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u4a-trace');
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;
const r2 = (x: number) => Math.round(x * 100) / 100;
const HOOK: Patch[] = [
  [
    'ai/turnPlanner.ts',
    '    for (const x of scored) if (!best || x.value > best.value) best = { action: x.action, value: x.value, line: x.line };',
    `    for (const x of scored) if (!best || x.value > best.value) best = { action: x.action, value: x.value, line: x.line };\n    if (side === 'corp') (globalThis as any).__u4scored?.(scored);`,
  ],
];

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

async function main() {
  rmSync(root, { recursive: true, force: true });
  const dirs = { play: join(root, 'play'), mid: join(root, 'mid'), tip: join(root, 'tip') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.play}`);
  execSync(`git archive ${MID} src | tar -x -C ${dirs.mid}`);
  cpSync('src', join(dirs.tip, 'src'), { recursive: true });
  applyPatches(dirs.mid, HOOK, 'mid');
  applyPatches(dirs.tip, HOOK, 'tip');
  const T: Record<string, Tree> = {};
  const prof: Record<string, (c: string) => any> = {};
  for (const n of ['play', 'mid', 'tip']) {
    T[n] = await loadTree(n, (dirs as any)[n]);
    prof[n] = (await import(/* @vite-ignore */ join((dirs as any)[n], 'src/ai/cardProfiles.ts'))).profileOf;
  }
  const core = T.play.core;
  const title = (c: any) => core.cardDef(c).title;
  const typeOf = (c: any) => core.cardDef(c).type_code;
  const isEcon = (c: any) => {
    const p = typeOf(c) === 'asset' ? prof.tip(c.cardCode) : undefined;
    return !!p && p.pay > 0 && p.load > (core.cardDef(c).cost ?? 0);
  };
  const say = (s: GameState, a: any) => {
    if (!a) return 'none';
    const all = [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])];
    const c = a.cardInstanceId ? all.find(x => x.instanceId === a.cardInstanceId) : undefined;
    return `${a.type}${c ? ` ${title(c)}` : ''}${a.type === 'INSTALL_CARD' ? `@${a.asNewRemote ? 'new' : a.targetServerId}` : a.serverId ? `@${a.serverId}` : ''}`;
  };

  for (const b of BOARDS) {
    const [pool, seedS, stepS] = b.split(':');
    const seed = Number(seedS);
    const step = Number(stepS);
    const d = dealsOf([pool], [String(seed)])[0].d;
    const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
    const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
    const play = T.play;
    play.clear();
    const agents: any = { corp: play.createAgent('corp', 'normal'), runner: play.createAgent('runner', 'normal') };
    const g = new play.GameRunner(core.createInitialGameState(play.decks.deckGameSetup(d.seed, c, r)), agents);
    let at: { s: GameState; corp: Fields; runner: Fields } | null = null;
    let armed = false;
    const act = agents.corp.chooseAction.bind(agents.corp);
    agents.corp.chooseAction = (s: GameState) => {
      if (armed && !at && corpMain(core, s)) at = { s: structuredClone(s), corp: snapshot(agents.corp), runner: snapshot(agents.runner) };
      return act(s);
    };
    for (let i = 0; i <= step && !g.state.winner; i++) {
      armed = i === step;
      if (!g.step()) break;
    }
    if (!at) {
      out({ board: b, error: 'no Corp main decision at that step' });
      continue;
    }
    const s0: GameState = (at as any).s;
    const res: Record<string, any> = {};
    for (const n of ['mid', 'tip']) {
      const t = T[n];
      t.clear();
      let scored: any[] = [];
      G.__u4scored = (x: any[]) => void (scored = x.map(y => ({ a: say(s0, y.action), v: r2(y.value) })));
      const agent = copyFields((at as any).corp, t.createAgent('corp', 'normal'));
      const pick = agent.chooseAction(structuredClone(s0));
      G.__u4scored = undefined;
      // The old asset under the pick, if any
      const target = pick?.type === 'INSTALL_CARD' && !pick.asNewRemote ? s0.corp.servers[pick.targetServerId] : null;
      const old = target?.root.find((x: any) => typeOf(x) === 'asset');
      // Continuation: this tree's agents, from the board, the playing agents' fields copied
      t.clear();
      const ca = copyFields((at as any).corp, t.createAgent('corp', 'normal'));
      const ra = copyFields((at as any).runner, t.createAgent('runner', 'normal'));
      const cg = new t.GameRunner(structuredClone(s0), { corp: ca, runner: ra });
      const log: string[] = [];
      let corpTurns = 0;
      let lastTurn = s0.turnNumber;
      const oldId = old?.instanceId;
      let oldFate = old ? 'stays' : '-';
      for (let i = 0; i < CONT && !cg.state.winner; i++) {
        const s1: GameState = cg.state;
        if (!cg.step()) break;
        const a: any = cg.last;
        const s2: GameState = cg.state;
        if (s2.turnNumber !== lastTurn) {
          lastTurn = s2.turnNumber;
          if (s2.activePlayer === 'corp') corpTurns++;
        }
        if (corpTurns <= 2 && a && a.type !== 'RESOLVE_PROMPT' && a.type !== 'PASS_PRIORITY') log.push(`T${s1.turnNumber} ${a.player === 'corp' ? 'C' : 'R'} ${say(s1, a)}`);
        if (oldId && oldFate === 'stays') {
          const inRoot = Object.values(s2.corp.servers).some(v => v.root.some(x => x.instanceId === oldId));
          if (!inRoot) oldFate = `gone T${s2.turnNumber} (${a?.player} ${a?.type})`;
        }
      }
      res[n] = {
        pick: say(s0, pick),
        scored: scored.sort((x, y) => y.v - x.v).slice(0, 8),
        old: old ? { title: title(old), econ: isEcon(old), rezzed: !!old.isRezzed, tokens: old.tokens ?? null, trashCost: core.cardDef(old).trash_cost ?? null, fate: oldFate } : null,
        log: log.slice(0, 40),
        result: { winner: cg.state.winner ?? null, T: cg.state.turnNumber, cs: cg.state.corp.score, rs: cg.state.runner.score },
      };
    }
    out({ board: b, T: s0.turnNumber, corp: { credits: s0.corp.credits, clicks: s0.corp.clicks, score: s0.corp.score }, runner: { credits: s0.runner.credits, score: s0.runner.score }, ...res });
  }
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  }
);
