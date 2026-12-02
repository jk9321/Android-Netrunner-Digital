/**
 * Untangle U9 step 0 (brief /mnt/project-files/netrunner-ai/untangle/briefs/u9-step0-can-get-in.md, rev 0): the count's
 * items 1, 2 and the cliffs' presence (item 4's census of boards; the picks they move are u9-lockstep.ts's). Scripts only.
 *
 * Two trees (u9-lib.ts): `src` (this checkout's src copied unchanged) plays each source game and is never asked or cleared
 * mid-game (RULE-SCRIPT-RULES); `eval` (exports only, no value changed) is read at each decision board.
 *   Corp boards (every Corp main-phase decision): for each server, as the deciding Corp reads it (its view, its pricing
 *     frame): runSuccess; the walk's reading serverHold(when 'runnerTurn') (holds, need, budget, margin); passOdds' branch
 *     per ice; two counterfactuals of passOdds for the classes (rsNoOwn: the server's ice as the Runner sees it, without
 *     ownIce; rsBud: the Runner's credits raised to the walk's budget); the toll and stopper flags. runSuccess as the
 *     Runner's formulas read it (the Runner's view and frame: plan.ownIceKnown off) too.
 *   Runner boards (every Runner main-phase decision): runSuccess as the Runner reads it, and the walk's 'restOfTurn'.
 *   The judge: every run of the game (turn, step, server, successful). The summing step pairs each board's server with
 *     the Runner's next run on it within that Runner turn (u9-count-sum.mjs).
 *   Cliffs: F139 (Corp boards): each iced remote holding a non-agenda card, its stake and ice worth (viewer corp) as is
 *     and with the root emptied. R-162 (Runner boards): each rezzed ice's iceWorth at the Runner's clicks and one fewer,
 *     both viewers.
 * Pools (POOL): batch (g1 46375938025's 221 deals), nrdb (NRDB g1 46377390531's 110), human (tests/fixtures/human-games).
 * SHARD=k/n takes every n-th source. JSON lines: `b` a board, `runs` a source's runs, `src` totals, `err`.
 *
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/untangle/u9-count.ts
 *   SHARD=0/256 npx vite-node scripts/untangle/u9-count.ts
 * Summed by scripts/untangle/u9-count-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { dealsOf, readArgs } from './trees';
import { EXPORTS, STOPPER_CODES, makeTree, r3 } from './u9-lib';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u9-count', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;

async function main() {
  const src = await loadTree('src', makeTree(root, 'src', []).dir);
  const evalDir = makeTree(root, 'eval', EXPORTS).dir;
  const t = await loadTree('eval', evalDir);
  const imp = (p: string) => import(/* @vite-ignore */ join(evalDir, 'src', p));
  const tp = await imp('ai/turnPlanner.ts');
  const board = await imp('ai/board.ts');
  const { asSide, withPricing } = t.pricing;
  const { inDecision } = t.handValues;
  const ev = t.effectValues;
  const core = t.core;
  const isAgenda = (c: any) => core.cardDef(c).type_code === 'agenda';

  const corpMainOf = (c: any, s: GameState) => !s.winner && c.actingSide(s) === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !c.activePrompt(s) && !(s as any).turnStep;
  const runnerMainOf = (c: any, s: GameState) => !s.winner && c.actingSide(s) === 'runner' && s.activePlayer === 'runner' && !s.activeRun && !c.activePrompt(s) && !(s as any).turnStep;

  /** One server's row on a Corp board (the deciding Corp's view, inside its frame). */
  const corpRow = (view: GameState, id: string) => {
    const server = view.corp.servers[id];
    const rsC = ev.runSuccess(view, id);
    const h = t.hold.serverHold(view, id, { when: 'runnerTurn' });
    const own = ev.__u9ownIce(view, server);
    G.__u9tr = [];
    const tr = withPricing({ pricingIce: true }, () => {
      ev.__u9passOdds(view, own);
      return (G.__u9tr as string[]).join('');
    });
    G.__u9tr = undefined;
    const rsNoOwn = withPricing({ pricingIce: true }, () => ev.__u9passOdds(view, server.ice));
    const extra = Number.isFinite(h.budget) ? Math.max(0, h.budget - view.runner.credits) : 0;
    const rsBud = withPricing({ pricingIce: true }, () => ev.__u9passOdds(view, own, extra));
    let toll: number;
    try {
      toll = t.hold.serverTolls(view, id, false).length;
    } catch {
      toll = -1;
    }
    return {
      id,
      rsC: r3(rsC),
      holds: h.holds ? 1 : 0,
      need: r3(h.need),
      budget: r3(h.budget),
      margin: r3(h.margin),
      tr,
      rsNoOwn: r3(rsNoOwn),
      rsBud: r3(rsBud),
      ice: server.ice.length,
      unrez: server.ice.filter((c: any) => !c.isRezzed).length,
      toll,
      stop: server.root.some((c: any) => STOPPER_CODES.has(c.cardCode)) ? 1 : 0,
      agenda: server.root.some(isAgenda) ? 1 : 0,
      root: server.root.length,
    };
  };

  const ids = (s: GameState) => Object.keys(s.corp.servers);
  let errs = 0;
  const safe = <T>(what: string, cur: any, fn: () => T): T | undefined => {
    try {
      return fn();
    } catch (e) {
      if (errs++ < 20) out({ k: 'err', ...cur, what, e: (e as Error).stack?.slice(0, 300) });
      return undefined;
    }
  };

  /** Readers on a board (both sides' main decisions). */
  const readBoard = (s: GameState, cur: { src: string; step: number }) => {
    t.clear();
    if (corpMainOf(core, s)) {
      const view = tp.corpDecisionView(s);
      const rows = safe('corp', cur, () => asSide('corp', () => inDecision(view, 'corp', () => ids(view).map(id => corpRow(view, id)))));
      const rview = tp.runnerDecisionView(s);
      const rsR = safe('corpR', cur, () => asSide('runner', () => inDecision(rview, 'runner', () => Object.fromEntries(ids(rview).map(id => [id, r3(ev.runSuccess(rview, id))])))));
      // F139: each iced remote holding a non-agenda card, as is and emptied (viewer corp)
      const f139 = safe('f139', cur, () =>
        Object.values(s.corp.servers)
          .filter((v: any) => v.isRemote && v.ice.length > 0 && v.root.length > 0 && !v.root.some(isAgenda))
          .map((v: any) => {
            const emptied: GameState = { ...s, corp: { ...s.corp, servers: { ...s.corp.servers, [v.id]: { ...v, root: [] } } } };
            const read = (b: GameState) => {
              const bv = tp.corpDecisionView(b);
              return asSide('corp', () => inDecision(bv, 'corp', () => ({ stake: t.iceValues.serverStake(bv, bv.corp.servers[v.id]), ice: bv.corp.servers[v.id].ice.reduce((n: number, x: any) => n + t.iceValues.iceWorth(bv, x, 'corp'), 0), main: board.mainRemote(bv)?.id ?? null })));
            };
            const a = read(s);
            t.clear();
            const b = read(emptied);
            return { id: v.id, asset: v.root.some((c: any) => core.cardDef(c).type_code === 'asset') ? 1 : 0, stake: [r3(a.stake), r3(b.stake)], ice: [r3(a.ice), r3(b.ice)], main: [a.main, b.main] };
          }),
      );
      if (rows) for (const r of rows) (r as any).rsR = rsR?.[r.id];
      out({ k: 'b', ...cur, side: 'corp', T: s.turnNumber, clicks: s.corp.clicks, rc: s.runner.credits, cc: s.corp.credits, rows, f139 });
      return;
    }
    if (runnerMainOf(core, s) && s.runner.clicks >= 1) {
      const rview = tp.runnerDecisionView(s);
      const rsR = safe('runner', cur, () => asSide('runner', () => inDecision(rview, 'runner', () => Object.fromEntries(ids(rview).map(id => [id, r3(ev.runSuccess(rview, id))])))));
      const view = tp.corpDecisionView(s);
      const rest = safe('rest', cur, () =>
        asSide('corp', () =>
          inDecision(view, 'corp', () =>
            Object.fromEntries(
              ids(view).map(id => {
                const h = t.hold.serverHold(view, id, { when: 'restOfTurn' });
                return [id, [h.holds ? 1 : 0, r3(h.need), r3(h.budget), r3(h.margin)]];
              }),
            ),
          ),
        ),
      );
      // R-162: each rezzed ice's iceWorth at the Runner's clicks and one fewer (both viewers)
      const r162 =
        s.runner.clicks >= 1
          ? safe('r162', cur, () => {
              const res: any[] = [];
              for (const v of Object.values(s.corp.servers) as any[])
                for (const x of v.ice.filter((c: any) => c.isRezzed)) {
                  const at = (k: number, viewer: 'runner' | 'corp') => {
                    const b: GameState = { ...s, runner: { ...s.runner, clicks: k } };
                    const bv = viewer === 'runner' ? tp.runnerDecisionView(b) : tp.corpDecisionView(b);
                    t.clear();
                    return asSide(viewer, () => inDecision(bv, viewer, () => t.iceValues.iceWorth(bv, x, viewer)));
                  };
                  const w = [at(s.runner.clicks, 'runner'), at(s.runner.clicks - 1, 'runner'), at(s.runner.clicks, 'corp'), at(s.runner.clicks - 1, 'corp')].map(r3);
                  if (Math.abs(w[0] - w[1]) > 0.01 || Math.abs(w[2] - w[3]) > 0.01) res.push({ id: v.id, c: x.cardCode, w });
                }
              return res;
            })
          : [];
      out({ k: 'b', ...cur, side: 'runner', T: s.turnNumber, clicks: s.runner.clicks, rc: s.runner.credits, cc: s.corp.credits, rsR, rest, r162 });
    }
  };

  /** The runs of the game: runsThisTurn read at every step, flushed when the turn changes. */
  type Run = { T: number; step: number; server: string; ok: number };
  const tracker = () => {
    const runs: Run[] = [];
    let open: Run[] = [];
    let T = -1;
    let who = '';
    return {
      see(s: GameState, step: number) {
        const key = `${s.turnNumber}:${s.activePlayer}`;
        if (key !== who) {
          runs.push(...open);
          open = [];
          who = key;
          T = s.turnNumber;
        }
        const list = (s as any).runsThisTurn ?? [];
        for (let i = 0; i < list.length; i++) {
          if (!open[i]) open[i] = { T, step, server: list[i].server, ok: 0 };
          if (list[i].successful) open[i].ok = 1;
        }
      },
      done() {
        runs.push(...open);
        return runs;
      },
    };
  };

  const deal = (pool: string, d: { seed: number; corpDeck: string; runnerDeck: string }) => {
    const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
    const s0 = src.core.createInitialGameState(src.decks.deckGameSetup(d.seed, c, r));
    src.clear();
    const g = new src.GameRunner(s0, { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') });
    const tr = tracker();
    const srcName = `${pool}:${d.seed}`;
    const at = performance.now();
    let i = 0;
    for (; i < MAX_STEPS && !g.state.winner; i++) {
      const s: GameState = g.state;
      tr.see(s, i);
      readBoard(structuredClone(s), { src: srcName, step: i });
      if (!g.step()) break;
    }
    tr.see(g.state, i);
    out({ k: 'runs', src: srcName, runs: tr.done() });
    out({ k: 'src', src: srcName, steps: i, T: g.state.turnNumber, winner: g.state.winner ?? null, ms: Math.round(performance.now() - at) });
  };

  const human = (file: string) => {
    const report = JSON.parse(readFileSync(file, 'utf8'));
    if (!report.moves?.length) return;
    const srcName = `human:${file.split('/').pop()}`;
    const at = performance.now();
    let s: GameState = src.core.createInitialGameState(src.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    if (report.startsAt === 'state') s = structuredClone(report.state);
    const tr = tracker();
    let i = 0;
    for (const move of report.moves as GameAction[]) {
      tr.see(s, i);
      readBoard(structuredClone(s), { src: srcName, step: i });
      try {
        s = src.core.executeAction(s, move);
        i++;
      } catch {
        break;
      }
    }
    tr.see(s, i);
    out({ k: 'runs', src: srcName, runs: tr.done() });
    out({ k: 'src', src: srcName, steps: i, T: s.turnNumber, winner: s.winner ?? null, ms: Math.round(performance.now() - at), human: report.config.humanSide ?? report.humanSide ?? null });
  };

  const sources: { name: string; run: () => void }[] = [];
  const dealPools = POOLS.filter(p => p !== 'human');
  for (const { pool, d } of dealsOf(dealPools, DEALS)) sources.push({ name: `${pool}:${d.seed}`, run: () => deal(pool, d) });
  if (POOLS.includes('human')) {
    const dir = 'tests/fixtures/human-games';
    for (const f of readdirSync(dir).filter(f => f.endsWith('.json') && (!DEALS.length || DEALS.includes(f.slice(0, -5)))).sort()) sources.push({ name: `human:${f}`, run: () => human(join(dir, f)) });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ k: 'start', shard, shards, sources: mine.length });
  for (const x of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ k: 'cut', src: x.name });
      continue;
    }
    try {
      x.run();
    } catch (e) {
      out({ k: 'err', src: x.name, e: (e as Error).stack?.slice(0, 500) });
    }
  }
  out({ k: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);

export type { Tree };
