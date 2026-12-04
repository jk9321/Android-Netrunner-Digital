/**
 * R-D 2d due diligence (brief runner-rework/briefs/rd-2d-bypass-facts.md): U9 step 0's read (a) (ai-untangle-u9-count
 * a7101c4, scripts/untangle/u9-held.ts) re-run on current beta, each window also naming what began the run (eventCode,
 * runEffects: Alarm Clock, S-Dobrado) and the run log's bypass and hosted-counter lines (`by`).
 *
 * Untangle U9 step 0, ruling read (a) (untangle/u9/ruling-step0.md item 1a): the "walk held, the Runner got in" windows,
 * classed. Scripts only; measurement only.
 *
 * Trees as u9-count.ts: `src` plays each source (or the human file's moves are replayed) and is never asked; `eval`
 * (exports only) reads serverHold('runnerTurn') for every server on every Corp main-phase board, as the deciding Corp
 * reads it (its view, its frame), keeping its holding rez set. Every run of the source is recorded (start: credits,
 * tags, clicks; during: the lowest credits; end: credits, tags, which ice is still unrezzed, a Botulus hosted on the
 * server's ice, the success). A held board-server whose next run in that Runner turn got in is one window (`w` line),
 * with its evidence:
 *   later    the server does not hold on a later board of the same Corp turn, or at the Runner's turn start
 *            (the board was read before the Corp's last moves);
 *   noRez    an ice of the board's holding set was still unrezzed after the run: `afford` whether the Corp had the
 *            credits for it when the run began (the Corp chose not to rez) or not (it had spent them);
 *   money    the Runner began the run with more credits than the walk's budget for its whole turn (the grip's money);
 *   tag      the Runner's tags rose during the run (R-201: the walk never takes a tag to get in);
 *   botulus  a Botulus hosted on the server's ice (R-198);
 *   paid47   the Runner spent 4 to 7 credits in the run (R-199's affordable break; the walk refuses that price);
 *   newRig   rig cards installed between the board and the run (a breaker from the grip: the walk reads no grip);
 * and the rest. Human files: `human` names the person's side (the AI's is config.ai).
 *
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/untangle/u9-held.ts
 *   SHARD=0/64 npx vite-node scripts/untangle/u9-held.ts
 * Summed by scripts/untangle/u9-held-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../../src/core';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { loadTree } from '../../../runner-rework/facts-trees';
import { dealsOf, readArgs } from '../../../untangle/trees';
import { makeTree, r3 } from './lib';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/rd2d-held', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

async function main() {
  const src = await loadTree('src', makeTree(root, 'src', []).dir);
  const evalDir = makeTree(root, 'eval', []).dir;
  const t = await loadTree('eval', evalDir);
  const tp = await import(/* @vite-ignore */ join(evalDir, 'src', 'ai/turnPlanner.ts'));
  const { asSide } = t.pricing;
  const { inDecision } = t.handValues;
  const core = t.core;
  const title = (c: any) => core.cardDef(c).title;
  const corpMainOf = (s: GameState) => !s.winner && core.actingSide(s) === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !core.activePrompt(s) && !(s as any).turnStep;
  const runnerMainOf = (s: GameState) => !s.winner && core.actingSide(s) === 'runner' && s.activePlayer === 'runner' && !s.activeRun && !core.activePrompt(s) && !(s as any).turnStep;

  /** Every server's hold on a board, as the deciding Corp reads it. */
  const holds = (s: GameState) => {
    t.clear();
    const view = s.activePlayer === 'corp' ? tp.corpDecisionView(s) : s;
    return asSide('corp', () =>
      inDecision(view, 'corp', () =>
        Object.fromEntries(
          Object.keys(view.corp.servers).map(id => {
            const h = t.hold.serverHold(view, id, { when: 'runnerTurn' });
            return [id, { holds: h.holds, rez: h.rez ?? [], need: r3(h.need), budget: r3(h.budget) }];
          }),
        ),
      ),
    );
  };

  type Board = { step: number; T: number; side: string; h: Record<string, any>; rig: string[] };
  const rigOf = (st: GameState): string[] => Object.values((st.runner as any).rig ?? {}).flatMap((z: any) => (Array.isArray(z) ? z.map((c: any) => c.instanceId) : []));
  type Run = { T: number; step: number; server: string; c0: number; tags0: number; cMin: number; c1?: number; tags1?: number; corpC0: number; unrez?: string[]; botulus?: number; ok: number; endStep?: number; rig0: string[]; log0: number; log?: string[]; begun?: string[] };

  const play = (srcName: string, s0: GameState, next: (s: GameState, i: number) => GameState | null, human: string | null) => {
    const boards: Board[] = [];
    const runs: Run[] = [];
    let cur: Run | null = null;
    let lastRunnerT = -1;
    let s = s0;
    let i = 0;
    const at = performance.now();
    const seeRun = (st: GameState) => {
      const run = st.activeRun;
      if (run && !cur) {
        const n = ((st as any).runsThisTurn ?? []).length;
        cur = { T: st.turnNumber, step: i, server: (st as any).runsThisTurn?.[n - 1]?.server ?? run.server, c0: st.runner.credits, tags0: st.runner.tags, cMin: st.runner.credits, corpC0: st.corp.credits, ok: 0, rig0: rigOf(st), log0: Math.max(0, ((st as any).log ?? []).length - 2), begun: [run.eventCode ? title({ cardCode: run.eventCode }) : null, ...((run as any).runEffects ?? []).map((e: any) => title(core.findCardAnywhere(st, e.instanceId) ?? { cardCode: '' }) ?? e.instanceId)].filter(Boolean) };
      }
      if (cur && run) cur.cMin = Math.min(cur.cMin, st.runner.credits);
      if (cur) {
        const list = (st as any).runsThisTurn ?? [];
        if (list.length && list[list.length - 1].successful) cur.ok = 1;
      }
      if (cur && !run) {
        const server = st.corp.servers[cur.server];
        cur.c1 = st.runner.credits;
        cur.tags1 = st.runner.tags;
        cur.endStep = i;
        const whole = ((st as any).log ?? []).slice(cur.log0).map((e: any) => String(e.message ?? e.text ?? e));
        cur.log = whole.slice(0, 16).map((x: string) => x.slice(0, 110));
        (cur as any).by = whole.filter((x: string) => /bypass|hosted (virus|power) counter|Madani|Alarm Clock|S-Dobrado/i.test(x)).slice(0, 6).map((x: string) => x.slice(0, 120));
        cur.unrez = (server?.ice ?? []).filter((c: any) => !c.isRezzed).map((c: any) => c.instanceId);
        cur.botulus = (server?.ice ?? []).some((c: any) => (c.hostedCards ?? []).some((h: any) => title(h) === 'Botulus')) ? 1 : 0;
        runs.push(cur);
        cur = null;
      }
    };
    for (; i < MAX_STEPS && !s.winner; i++) {
      seeRun(s);
      try {
        if (corpMainOf(s)) boards.push({ step: i, T: s.turnNumber, side: 'corp', h: holds(structuredClone(s)), rig: rigOf(s) });
        else if (runnerMainOf(s) && s.turnNumber !== lastRunnerT) {
          lastRunnerT = s.turnNumber;
          boards.push({ step: i, T: s.turnNumber, side: 'runnerStart', h: holds(structuredClone(s)), rig: rigOf(s) });
        }
      } catch (e) {
        out({ k: 'err', src: srcName, step: i, e: (e as Error).stack?.slice(0, 300) });
      }
      const n = next(s, i);
      if (!n) break;
      s = n;
    }
    seeRun(s);
    // Windows: a held board-server (Corp boards) whose next run in that Runner turn got in
    let held = 0;
    for (const b of boards) {
      if (b.side !== 'corp') continue;
      for (const [id, h] of Object.entries(b.h)) {
        if (!h.holds) continue;
        const run = runs.find(r => r.T === b.T && r.step > b.step && r.server === id);
        if (!run) continue;
        held++;
        if (!run.ok) continue;
        const later = boards.filter(x => x.T === b.T && x.step > b.step && x.step < run.step && x.h[id] && !x.h[id].holds).map(x => x.side);
        const rezLeft = (h.rez as string[]).filter(x => run.unrez?.includes(x));
        out({
          k: 'w',
          src: srcName,
          human,
          step: b.step,
          T: b.T,
          id,
          last: !boards.some(x => x.side === 'corp' && x.T === b.T && x.step > b.step),
          need: h.need,
          budget: h.budget,
          rezSet: h.rez.length,
          later: later.length ? later : 0,
          noRez: rezLeft.length,
          corpC0: run.corpC0,
          // the printed rez cost of the holding set's ice left unrezzed
          rezCost: rezLeft.reduce((n: number, x: string) => n + (core.cardDef(core.findCardAnywhere(s, x) ?? { cardCode: '' })?.cost ?? 0), 0),
          money: run.c0 > h.budget ? r3(run.c0 - h.budget) : 0,
          // rig cards (programs, hardware, resources) installed between the board and the run (the walk reads no grip)
          newRig: run.rig0.filter(x => !b.rig.includes(x)).map(x => title(core.findCardAnywhere(s, x) ?? { cardCode: '' }) ?? x),
          tag: (run.tags1 ?? 0) > run.tags0 ? (run.tags1 ?? 0) - run.tags0 : 0,
          botulus: run.botulus,
          paid: run.c0 - run.cMin,
          runStep: run.step,
          begun: run.begun,
          by: (run as any).by,
          log: run.log,
        });
      }
    }
    out({ k: 'src', src: srcName, human, steps: i, T: s.turnNumber, winner: s.winner ?? null, boards: boards.length, runs: runs.length, got: runs.filter(r => r.ok).length, heldRun: held, ms: Math.round(performance.now() - at) });
  };

  const deal = (pool: string, d: { seed: number; corpDeck: string; runnerDeck: string }) => {
    const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
    src.clear();
    const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(d.seed, c, r)), { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') });
    play(`${pool}:${d.seed}`, g.state, () => (g.step() ? g.state : null), null);
  };
  const human = (file: string) => {
    const report = JSON.parse(readFileSync(file, 'utf8'));
    if (!report.moves?.length) return;
    let s: GameState = src.core.createInitialGameState(src.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    if (report.startsAt === 'state') s = structuredClone(report.state);
    const moves = report.moves as GameAction[];
    const person = report.config.ai === 'corp' ? 'runner' : report.config.ai === 'runner' ? 'corp' : null;
    play(
      `human:${file.split('/').pop()}`,
      s,
      (st, i) => {
        if (i >= moves.length) return null;
        try {
          return src.core.executeAction(st, moves[i]);
        } catch {
          return null;
        }
      },
      person,
    );
  };

  const sources: { name: string; run: () => void }[] = [];
  for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human'), DEALS)) sources.push({ name: `${pool}:${d.seed}`, run: () => deal(pool, d) });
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
