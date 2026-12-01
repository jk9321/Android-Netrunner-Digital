/**
 * Untangle U4 step 0a (brief netrunner-ai/untangle/briefs/u4-placement-trace.md rev 0): the Corp install picks the L-48
 * debt `plan.corpDebts.placementRules` moves, and what each move costs. Measurement only, no switch in src.
 *
 * Trees (scratch copies of this checkout's src, scripts/untangle/trees.ts makeTree): `src` plays each deal by GameRunner
 * and is never asked or cleared (RULE-SCRIPT-RULES); `on` (the tip, with a passive hook on the planner's scored list);
 * `off` (the same with `placementRules: false` in synergy.ts's plan defaults: U-M commit 2's "proposals kept"); `ctl` (an
 * unpatched copy, asked on a seeded 1 in CTL boards: the determinism bar, ctl's pick = on's).
 *
 * At every main-phase decision of the playing Corp whose legal list holds an install from HQ, `on` and `off` are asked on
 * a copy of the board, each with the playing Corp's own fields copied (u-arms.ts copyFields). A moved pick is one where
 * they differ. For each, recorded: both picks (card, type and subtype, destination), each destination server's state
 * (root agendas and assets, advancement, ice, rezzed ice, a rezzed bioroid), the turn and score, the look-ahead's values
 * for both picks on each tree (the planner's scored list, last top-level Corp call of the ask), and the paired
 * continuation: on the `on` tree, the board with each pick played, then copies of the playing agents (placementRules on)
 * to the end of the Runner's next turn (Corp leaf, Corp minus Runner points), and on every RESULT_EVERY-th moved board to
 * the game's end (Corp win 1, else 0). The engine's RNG is in the state, so the two games differ only in that one pick.
 * Bars: `on`'s pick equals the game's own (copy faithful), ctl = on, 0 errors.
 *
 * POOL=human: the human-game files (tests/fixtures/human-games/*.json, top level) replayed move by move; the same asks at
 * each Corp install decision, of FRESH agents (no playing agent to copy), continuations by fresh agents; no copy bar.
 *
 *   SHARD=0/256 npx vite-node scripts/untangle/u4-moved.ts -- POOL=batch,nrdb,human RESULT_EVERY=1 [CONT_TURN=1]
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=400" npx vite-node scripts/untangle/u4-moved.ts
 * Summed by scripts/untangle/u4-moved-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { corpMain, dealsOf, key, makeTree, readArgs, type Patch } from './trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u4-moved', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RESULT_EVERY = Number(process.env.RESULT_EVERY ?? 1);
const CTL = Number(process.env.CTL ?? 10);
const CONT_TURN = process.env.CONT_TURN === '1';
const HEAVY_MS = Number(process.env.HEAVY_MS ?? 30000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;

/** The planner's scored list, passive: the last top-level Corp call of an ask is the decision's own (nested calls end first). */
const HOOK: Patch = [
  'ai/turnPlanner.ts',
  '    for (const x of scored) if (!best || x.value > best.value) best = { action: x.action, value: x.value, line: x.line };',
  `    for (const x of scored) if (!best || x.value > best.value) best = { action: x.action, value: x.value, line: x.line };\n    if (side === 'corp') (globalThis as any).__u4scored?.(scored);`,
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
const leaf = (t: Tree, s: GameState) => t.pricing.asSide('corp', () => t.evaluate.evaluate(s, 'corp'));
const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * From `s`, `first` played, then the agents to the end of the Runner's next turn, and to the game's end with `full`.
 * With `turn` (CONT_TURN=1): the rest of the Corp's current turn is played by `turn.corp` (the asked tree's own agent, the
 * one that picked `first`, its plan memory included) on `turn.t`, and only then do copies of the playing agents on `t`
 * take over, so a pick that is the first step of a turn plan is followed through that turn.
 */
function continuation(t: Tree, s: GameState, first: GameAction, agents: { corp: any; runner: any }, full: boolean, turn?: { t: Tree; corp: any }) {
  const T0 = s.turnNumber;
  let start = t.core.executeAction(structuredClone(s), first);
  let steps = 0;
  if (turn) {
    const g0 = new turn.t.GameRunner(start, { corp: turn.corp, runner: agentLike(turn.t, 'runner', agents.runner) });
    while (steps < 1000 && !g0.state.winner && g0.state.turnNumber === T0 && g0.state.activePlayer === 'corp' && g0.step()) steps++;
    start = g0.state;
  }
  const g = new t.GameRunner(start, { corp: agentLike(t, 'corp', agents.corp), runner: agentLike(t, 'runner', agents.runner) });
  while (steps < 3000 && !g.state.winner && g.state.turnNumber === T0 && g.step()) steps++;
  const v = g.state.winner ? (g.state.winner === 'corp' ? 1e3 : -1e3) : leaf(t, g.state);
  const pts = g.state.corp.score - g.state.runner.score;
  const res: { leaf: number; pts: number; steps: number; result?: number; endT?: number } = { leaf: r2(v), pts, steps };
  if (!full) return res;
  while (steps < MAX_STEPS && !g.state.winner && g.step()) steps++;
  return { ...res, result: g.state.winner === 'corp' ? 1 : 0, endT: g.state.turnNumber, steps };
}

/** An install from HQ in the legal list. */
const hasInstall = (core: any, s: GameState) => core.getLegalActions(s, 'corp').some((a: any) => a.type === 'INSTALL_CARD' && s.corp.hq.some(c => c.instanceId === a.cardInstanceId));

function describeServer(t: Tree, s: GameState, id: string | undefined) {
  if (!id) return null;
  const v = s.corp.servers[id];
  if (!v) return null;
  const type = (c: any) => t.core.cardDef(c).type_code;
  return {
    id,
    central: ['hq', 'rd', 'archives'].includes(id),
    root: v.root.map(c => `${type(c)}${c.advancementCounters ? `+${c.advancementCounters}` : ''}${c.isRezzed ? '*' : ''}`),
    agendas: v.root.filter(c => type(c) === 'agenda').length,
    assets: v.root.filter(c => type(c) === 'asset').length,
    ice: v.ice.length,
    rezzed: v.ice.filter(c => c.isRezzed).length,
    bioroid: v.ice.some(c => c.isRezzed && t.ice.isBioroid(c)),
    bioroidAny: v.ice.some(c => t.ice.isBioroid(c)),
  };
}
/** A pick, described: its kind and, for an install, the card's type and subtype and the destination's state. */
function describe(t: Tree, s: GameState, a: any) {
  if (!a) return { type: 'none' };
  const card = a.cardInstanceId ? t.core.findCardAnywhere(s, a.cardInstanceId) : null;
  const def = card ? t.core.cardDef(card) : null;
  const base = { type: a.type as string, title: def?.title, ctype: def?.type_code, sub: def?.keywords ?? '' };
  if (a.type !== 'INSTALL_CARD') return { ...base, server: a.targetServerId ?? a.serverId ?? undefined };
  const dest = a.asNewRemote || !a.targetServerId ? 'new' : a.targetServerId;
  return { ...base, dest, trash: a.trashFirst?.length ?? 0, at: dest === 'new' ? null : describeServer(t, s, dest) };
}
/**
 * The placement kind of a moved pick (the brief's classes), from the `off` pick (what the look-ahead does alone) when it
 * installs, else from the `on` pick. B9: an install with a card in the root it trashes (rule 8.5.6a), or into a root holding
 * an agenda or asset (the agenda over a root the debt hides).
 */
function kindOf(d: any): string {
  if (d.type !== 'INSTALL_CARD') return 'other';
  const at = d.at;
  if (d.ctype === 'agenda' && at && (at.agendas || at.assets)) return 'overRoot';
  if (d.trash) return 'overRoot';
  if (d.ctype === 'ice') return at?.central ? 'iceCentral' : 'iceRemote';
  if (d.ctype === 'agenda') return at && at.ice > 0 ? 'agendaIced' : 'agendaBare';
  if (d.ctype === 'asset') return at && at.ice > 0 ? 'assetCovered' : 'assetBare';
  return 'other';
}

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
  const src = await load('src', makeTree(root, 'src', []));
  const on = await load('on', makeTree(root, 'on', [HOOK]));
  const off = await load('off', makeTree(root, 'off', [HOOK, OFF]));
  const ctl = await load('ctl', makeTree(root, 'ctl', []));
  if (on.pricing.plan().corpDebts.placementRules !== true || off.pricing.plan().corpDebts.placementRules !== false) throw new Error('arm trees: placementRules not as patched');

  type Src = { pool: string; seed: number | string; deal?: any; file?: string };
  const sources: Src[] = [];
  for (const pool of POOLS.filter(p => p !== 'human')) for (const { d } of dealsOf([pool], DEALS)) sources.push({ pool, seed: d.seed, deal: d });
  if (POOLS.includes('human'))
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) if (!DEALS.length || DEALS.includes(f)) sources.push({ pool: 'human', seed: f, file: join(HUMAN_DIR, f) });
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, rss: Math.round(process.memoryUsage().rss / 1e6) });

  let moveN = 0;
  /** Ask on and off (and ctl on a sample) at board `s`; `agents` the playing agents (null on a human file: fresh). */
  const ask = (s: GameState, seedNum: number, i: number, agents: { corp: any; runner: any } | null, swallowedBy: Record<string, number>) => {
    const picks: Record<string, any> = {};
    const asked: Record<string, any> = {};
    const ms: Record<string, number> = {};
    const scored: Record<string, { k: string; v: number }[]> = {};
    for (const [n, t] of [['on', on], ['off', off]] as const) {
      t.clear();
      const corp = agentLike(t, 'corp', agents?.corp ?? null);
      let last: any[] | null = null;
      G.__u4scored = (sc: any[]) => (last = sc);
      const sw0 = swN(n);
      const t0 = performance.now();
      picks[n] = corp.chooseAction(structuredClone(s));
      asked[n] = corp;
      ms[n] = Math.round(performance.now() - t0);
      G.__u4scored = undefined;
      if (swN(n) > sw0) swallowedBy[n] = (swallowedBy[n] ?? 0) + swN(n) - sw0;
      scored[n] = (last ?? []).map((x: any) => ({ k: key(x.action), v: r2(x.value) }));
      if (n === 'on' && ms[n] > HEAVY_MS) return { heavy: true, picks, ms, asked };
    }
    let ctlPick: string | undefined;
    if ((seedNum * 31 + i) % CTL === 0) {
      ctl.clear();
      ctlPick = key(agentLike(ctl, 'corp', agents?.corp ?? null).chooseAction(structuredClone(s)));
    }
    return { heavy: false, picks, ms, scored, ctlPick, asked };
  };
  const valueOf = (sc: { k: string; v: number }[] | undefined, k: string) => sc?.find(x => x.k === k)?.v ?? null;

  /** One board's record; a moved pick gets its description and continuation. */
  const record = (s: GameState, seedNum: number, i: number, agents: { corp: any; runner: any } | null, swallowedBy: Record<string, number>, cont: { corp: any; runner: any }) => {
    const r = ask(s, seedNum, i, agents, swallowedBy);
    const kOn = key(r.picks.on);
    const kOff = key(r.picks.off);
    const b: any = { step: i, T: s.turnNumber, clicks: s.corp.clicks, onPick: kOn, ms: r.ms };
    if (r.heavy) return { ...b, heavy: true };
    if (r.ctlPick !== undefined) b.ctl = r.ctlPick === kOn ? 'same' : 'differs';
    if (kOn === kOff) return b;
    const dOn = describe(on, s, r.picks.on);
    const dOff = describe(on, s, r.picks.off);
    b.moved = {
      on: dOn,
      off: dOff,
      offPick: kOff,
      sameCard: !!r.picks.on?.cardInstanceId && r.picks.on.cardInstanceId === r.picks.off?.cardInstanceId,
      kind: dOff.type === 'INSTALL_CARD' ? kindOf(dOff) : kindOf(dOn),
      kindOn: kindOf(dOn),
      kindOff: kindOf(dOff),
      score: [s.corp.score, s.runner.score],
      credits: s.corp.credits,
      // the look-ahead's values of the two picks on each tree (null: not a candidate there, or no look-ahead)
      vals: { on: [valueOf(r.scored!.on, kOn), valueOf(r.scored!.on, kOff)], off: [valueOf(r.scored!.off, kOn), valueOf(r.scored!.off, kOff)] },
      nCand: { on: r.scored!.on.length, off: r.scored!.off.length },
    };
    const full = moveN++ % RESULT_EVERY === 0;
    const cs0 = swN('on');
    on.clear();
    const a = continuation(on, s, r.picks.on, cont, full, CONT_TURN ? { t: on, corp: r.asked.on } : undefined);
    on.clear();
    const z = continuation(on, s, r.picks.off, cont, full, CONT_TURN ? { t: off, corp: r.asked.off } : undefined);
    if (swN('on') > cs0) swallowedBy.cont = (swallowedBy.cont ?? 0) + swN('on') - cs0;
    b.moved.cont = { on: a, off: z };
    return b;
  };

  for (const src0 of mine) {
    const { pool, seed } = src0;
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed });
      continue;
    }
    try {
      src.clear();
      const boards: any[] = [];
      const swallowedBy: Record<string, number> = {};
      const srcSw0 = swN('src');
      if (pool !== 'human') {
        const d = src0.deal;
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
        const rr = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
        if (!c || !rr) throw new Error(`deal ${d.seed}: deck not found`);
        const agents = { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') };
        const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(d.seed, c, rr)), agents);
        for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
          const s: GameState = g.state;
          let b: any = null;
          if (corpMain(src.core, s) && s.corp.clicks > 0 && hasInstall(src.core, s) && (Date.now() - started) / 60000 <= MAX_MIN) {
            b = record(s, d.seed, i, agents, swallowedBy, agents);
            boards.push(b);
          }
          if (!g.step()) break;
          if (b?.onPick) b.played = key(g.last) === b.onPick ? 'same' : 'differs';
        }
        out({ kind: 'deal', pool, seed, T: g.state.turnNumber, winner: g.state.winner ?? null, boards, swallowed: swallowedBy, swallowedSrc: swN('src') - srcSw0 });
      } else {
        const report = JSON.parse(readFileSync(src0.file!, 'utf8'));
        if (!report.moves?.length) {
          out({ kind: 'deal', pool, seed, skipped: 'no moves', boards: [] });
          continue;
        }
        let s: GameState = src.core.createInitialGameState(src.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === 'state') s = structuredClone(report.state);
        const fileNum = [...String(seed)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 1e6, 7);
        let i = 0;
        let bad = 0;
        for (const move of report.moves as GameAction[]) {
          if (corpMain(src.core, s) && s.corp.clicks > 0 && move.player === 'corp' && hasInstall(src.core, s) && (Date.now() - started) / 60000 <= MAX_MIN) {
            const b = record(s, fileNum, i, null, swallowedBy, { corp: null, runner: null });
            b.human = report.config.ai === 'corp' ? 'aiCorp' : 'humanCorp';
            b.played = key(move) === b.onPick ? 'same' : 'differs';
            boards.push(b);
          }
          try {
            s = src.core.executeAction(s, move);
          } catch {
            bad++;
            break;
          }
          i++;
        }
        out({ kind: 'deal', pool, seed, T: s.turnNumber, winner: s.winner ?? null, aiSide: report.config.ai, boards, replayBroke: bad, swallowed: swallowedBy, swallowedSrc: swN('src') - srcSw0 });
      }
    } catch (e) {
      out({ kind: 'error', pool, seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100, rss: Math.round(process.memoryUsage().rss / 1e6) });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
