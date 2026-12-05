/**
 * Learned round 1 part 2 (Corp) step 0 (brief learned-round-1/part2-corp-stop-compare-brief.md, rev 1): the Corp's run
 * stoppers (LEO, Proprionegation, The Red Room, Perfect Recall, Event Horizon, B-1001), today's policy against the priced
 * compare, judged by engine continuations, with the Runner walk's assumed stop at the same window. Scripts only.
 *
 * The source games are played by this checkout's src (never asked or cleared by the count, RULE-SCRIPT-RULES). At each
 * Corp window at approach_server where a stopper ability is legal, a patched copy (lib.ts: hooks only, no value changed)
 * is asked on a copy of the state: its fresh Normal Corp's chooseRez, whose decideRez hook records today's answer and the
 * compare per legal use and let-in form (lib.ts). Then, on the real state:
 *   walk   the Runner's walk (runLine on runnerDecisionView, in the Runner's frame, as reader 2 asks in a run) once with
 *          today's stopper losses and once aligned (S1, S4 (i): counters at counterWorth, a trashed ice at iceWorth in
 *          the Runner's view, plus stopCardKept K for a trashSelf card; K swept over KS where a trashSelf card is gathered);
 *          its line's stop steps are recorded (the Corp's choice the walk assumes, its min fold).
 *   judge  engine continuations from the real state (U8's): pass and each legal stopper use, to the end of the Runner's turn.
 * Pools (POOL): r1, extra (decks.ts), human (tests/fixtures/human-games replayed). SHARD=k/n takes every n-th source.
 * JSON lines on stdout: `w` (a window), `src` (a source's totals), `err`.
 *
 *   SHARD=0/64 npx vite-node scripts/learn-part2/count.ts
 *   ARGS="POOL=r1 DEALS=1001 MAX_STEPS=400" npx vite-node scripts/learn-part2/count.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameAction, GameState, actingSide, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, wantsStop } from '../../src/core';
import { createAgent } from '../../src/ai';
import { Agent } from '../../src/ai/agent';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { stopDeals } from './decks';
import { FORMS, STOPPERS, Tree, afterBoard, afterValue, codeOf, judgeArm, letIn, legalStoppers, loadTree, makeTree, otherUseLeft, r2 } from './lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'r1,extra,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
const JUDGE = process.env.JUDGE !== '0';
const WALK = process.env.WALK !== '0';
const MAX_MS = Number(process.env.MAX_MS ?? 100 * 60_000);
/** stopCardKept values the aligned walk is asked at where a trashSelf card is gathered (the sum reads the start value's neighbours). */
const KS = (process.env.KS ?? '0,0.5,1,2,3,4,6').split(',').map(Number);
const started = Date.now();
const out = (o: Record<string, unknown>) => console.log(JSON.stringify(o));

const isStopperAction = (t: Tree, s: GameState, a: GameAction | null | undefined) => !!a && !!STOPPERS[codeOf(t, s, a) ?? ''];
const name = (t: Tree, s: GameState, a: GameAction | null | undefined) => (a ? (STOPPERS[codeOf(t, s, a) ?? ''] ?? a.type) : null);

async function main() {
  const t: Tree = await loadTree(makeTree(join(process.env.TROOT ?? '.p2-tree', String(shard))));
  let scope: 'off' | 'play' = 'off';
  let cur: { src: string; T: number; step: number } = { src: '', T: 0, step: 0 };
  let recs: any[] = [];
  const stats: Record<string, number> = {};
  const add = (k: string, n = 1) => (stats[k] = (stats[k] ?? 0) + n);
  const H: any = { busy: false };
  (globalThis as any).__p2 = H;

  /** The compare at a stopper window (the Corp's decision view, in its frame). */
  H.rez = (view: GameState, _cards: CardInstance[], today: GameAction | null, ms: number, pre: string | null, depth = 0) => {
    if (scope === 'off' || view.activeRun?.phase !== 'approach_server') return;
    H.busy = true;
    try {
      const stoppers = legalStoppers(t, view);
      if (!stoppers.length) return;
      const run = view.activeRun!;
      const at = t.stakeServer(run);
      const importance = t.serverImportance(view, at ? view.corp.servers[at] : undefined);
      // TRACE=<src>:<step>: leoUse read first, then the forms, then leoUse again (order and cache dependence), with the parts
      let trace: any;
      if (process.env.TRACE === `${cur.src}:${cur.step}`) {
        const leoA = stoppers.find(a => codeOf(t, view, a) === '35035');
        const parts = () => ({ evaluate: t.evaluate(view, 'corp'), runLoss: t.runLoss(view), stake: at, root: (at ? view.corp.servers[at].root : []).map((c: any) => [t.core.cardDef(c).title, c.isRezzed, c.advancementCounters]) });
        trace = { leoFirst: leoA ? t.leoUse(view, leoA).gain : null, partsFirst: parts(), L0: letIn(t, view, 'L0'), partsAgain: parts(), leoAgain: leoA ? t.leoUse(view, leoA).gain : null };
        if (leoA) {
          const after = afterBoard(t, view, leoA)!;
          const pr: any = t.core.activePrompt(after);
          trace.after = { value: afterValue(t, after, 'L0'), runnerClicks: after.runner.clicks, activePlayer: after.activePlayer, run: !!after.activeRun, phase: after.activeRun?.phase, ended: after.activeRun?.ended, prompt: pr ? { side: pr.side, kind: pr.kind, message: pr.message } : null, pending: after.pendingPrompts?.length, priority: after.priority?.holder, log: after.log.slice(view.log.length).map((l: any) => l.message ?? l.event), trashed: t.core.cardDef(t.core.findCardAnywhere(view, (leoA as any).cardInstanceId) ?? { cardCode: '' })?.title };
          trace.leoAfter = t.leoUse(view, leoA);
          trace.leoAfter = { gain: trace.leoAfter.gain, afterValue: trace.leoAfter.after ? t.evaluate(trace.leoAfter.after, 'corp') : null };
        }
      }
      const lets: Record<string, number> = {};
      const formMs: Record<string, number> = {};
      for (const f of FORMS) {
        const a0 = performance.now();
        lets[f] = letIn(t, view, f);
        formMs[f] = performance.now() - a0;
      }
      let afterMs = 0;
      let gateMs = 0;
      const each = stoppers.map(a => {
        const code = codeOf(t, view, a)!;
        const card = t.core.findCardAnywhere(view, (a as any).cardInstanceId);
        const facts = t.CARDS[code]?.stopper;
        const a0 = performance.now();
        const after = afterBoard(t, view, a);
        afterMs += performance.now() - a0;
        const gain: Record<string, number | string> = {};
        for (const f of FORMS) {
          const a1 = performance.now();
          gain[f] = r2(after ? afterValue(t, after, f) - lets[f] : -Infinity);
          formMs[f] += performance.now() - a1;
        }
        const g0 = performance.now();
        const clicksLeft = after ? after.runner.clicks > 0 : false;
        const hold = after && clicksLeft && at ? !!t.serverHold({ ...after, activeRun: null }, at, { when: 'restOfTurn' }).holds : null;
        const other = after && at ? otherUseLeft(t, after, at) : false;
        gateMs += performance.now() - g0;
        // Gross prices (m2): the counters this use spends at evaluate's own worth, the trashed ice at the Corp's iceWorth
        const n = facts?.cost.kind === 'counter' ? facts.cost.n : 0;
        const counterPrice = n ? n * t.counterWorth(view, card, facts.cost.counter) : 0;
        const icePrice = facts?.cost.kind === 'trashSelf' && Object.values(view.corp.servers).some((v: any) => v.ice.some((c: any) => c.instanceId === card.instanceId)) ? t.iceWorth(view, card, 'corp') : 0;
        // M3: Proprionegation's Archives run, whether Archives holds this run (the compare reads it as a breach)
        let archHold: boolean | null = null;
        if (after?.activeRun && facts?.effect.kind === 'redirect') {
          try {
            archHold = !!t.serverHold(after, 'archives', { when: 'thisRun' }).holds;
          } catch {
            archHold = null;
          }
        }
        return {
          card: STOPPERS[code],
          id: (a as any).cardInstanceId,
          cost: facts?.cost.kind,
          effect: facts?.effect.kind,
          ended: after ? !after.activeRun : null,
          gain,
          clicksLeft,
          hold,
          other,
          counterPrice: r2(counterPrice),
          icePrice: r2(icePrice),
          archHold,
          tokens: n ? (card.tokens?.[facts.cost.counter] ?? 0) : undefined,
          leoGain: code === '35035' ? r2(t.leoUse(view, a).gain) : undefined,
        };
      });
      const pt = (x: number) => Math.round(x * 100) / 100;
      recs.push({
        depth,
        server: run.server,
        dest: at,
        importance: r2(importance),
        rootAgenda: (at ? (view.corp.servers[at]?.root ?? []) : []).some((c: any) => t.core.cardDef(c).type_code === 'agenda'),
        hqAgendas: view.corp.hq.filter((c: any) => t.core.cardDef(c).type_code === 'agenda').length,
        archivesAgenda: [...view.corp.archives.faceDown, ...view.corp.archives.faceUp].some((c: any) => t.core.cardDef(c).type_code === 'agenda'),
        prTarget: !!t.perfectRecallTarget(view),
        protectedTitles: run.protectedTitles ?? [],
        runnerClicks: view.runner.clicks,
        runnerCredits: view.runner.credits,
        runnerScore: view.runner.score,
        runnerTags: view.runner.tags,
        corpScore: view.corp.score,
        corpCredits: view.corp.credits,
        uses: each,
        today: name(t, view, today),
        todayStop: isStopperAction(t, view, today) ? name(t, view, today) : null,
        pre: pre ? (t.core.cardDef(t.core.findCardAnywhere(view, pre) ?? { cardCode: '' })?.title ?? pre) : null,
        lets: Object.fromEntries(FORMS.map(f => [f, r2(lets[f])])),
        ...(trace ? { trace } : {}),
        ms: { today: pt(ms), afterBoards: pt(afterMs), gate: pt(gateMs), ...Object.fromEntries(FORMS.map(f => [f, pt(formMs[f])])), compareL2: pt(formMs.L2 + afterMs + gateMs) },
      });
    } catch (e) {
      add('hookErr');
      out({ k: 'err', ...cur, scope, e: (e as Error).stack?.slice(0, 300) });
    } finally {
      H.busy = false;
    }
  };

  const ask = (fn: () => void) => {
    t.clear();
    recs = [];
    try {
      fn();
    } catch (e) {
      out({ k: 'err', ...cur, scope, e: (e as Error).stack?.slice(0, 300) });
    } finally {
      scope = 'off';
    }
    return recs;
  };

  /** The walk's stop steps at this window (the Runner's view and frame), today's losses or aligned at stopCardKept k. */
  const walkAt = (s: GameState, k: number | null): { stops: [string, string | number][]; ms: number; refused?: string } => {
    const run = s.activeRun!;
    const w = (globalThis as any).__p2walk;
    (globalThis as any).__p2walk =
      k === null
        ? undefined
        : {
            loss: (c: CardInstance, st: GameState) => {
              const ice = Object.values(st.corp.servers).some((v: any) => v.ice.some((x: any) => x.instanceId === c.instanceId));
              if (!ice) return t.evaluateCard(c, st);
              return t.iceWorth(st, c, 'runner') + (t.CARDS[c.cardCode]?.stopper?.cost.kind === 'trashSelf' ? k : 0);
            },
            counter: (c: CardInstance, cost: any, st: GameState) => cost.n * t.counterWorth(st, c, cost.counter),
          };
    const a0 = performance.now();
    try {
      t.clear();
      const v = structuredClone(t.runnerDecisionView(s));
      const a = t.asSide('runner', () => t.inDecision(v, 'runner', () => t.runLine(v, run.server, t.inRunOptions(v, undefined))));
      const stops: [string, string | number][] = [];
      for (const st of a.line ?? []) {
        if (st.kind === 'rerun') break;
        if (st.kind === 'corp' && st.what === 'stop') stops.push([st.ice, st.choice]);
      }
      return { stops, ms: Math.round((performance.now() - a0) * 10) / 10, ...(a.refused ? { refused: a.refused } : {}) };
    } finally {
      (globalThis as any).__p2walk = w;
    }
  };

  /** Judge arms from the real state (the checkout's src). */
  const judge = (s: GameState) => {
    if (!JUDGE) return undefined;
    const arms: any[] = [judgeArm({ executeAction, findCardAnywhere }, GameRunner, createAgent, s, { type: 'PASS', player: 'corp' }, 'pass')];
    for (const a of getLegalActions(s, 'corp')) {
      const code = a.type === 'USE_ABILITY' ? findCardAnywhere(s, a.cardInstanceId)?.cardCode : undefined;
      if (code && STOPPERS[code]) arms.push(judgeArm({ executeAction, findCardAnywhere }, GameRunner, createAgent, s, a, `use:${STOPPERS[code]}`, (a as any).cardInstanceId));
    }
    return arms;
  };

  /** A window: the copy asked on a copy of the real state, then the walk and the judge. */
  const atPlay = (s: GameState, real: GameAction | null) => {
    const got = ask(() => {
      scope = 'play';
      const copy = structuredClone(s);
      t.createAgent('corp', 'normal').chooseRez(copy, t.rezCandidates(copy, 'approach_server'));
    });
    const rec = got.find(r => r.depth === 0);
    if (!rec) {
      add('play:noRec');
      return;
    }
    add('play:nested', got.length - 1);
    let walk: any;
    if (WALK) {
      H.busy = true;
      try {
        const trashSelf = rec.uses.some((u: any) => u.cost === 'trashSelf');
        walk = { today: walkAt(s, null), aligned: Object.fromEntries((trashSelf ? KS : [0]).map(k => [String(k), walkAt(s, k)])) };
      } catch (e) {
        add('walkErr');
        out({ k: 'err', ...cur, scope: 'walk', e: (e as Error).stack?.slice(0, 300) });
      } finally {
        H.busy = false;
      }
    }
    const at = performance.now();
    let arms;
    try {
      arms = judge(s);
    } catch (e) {
      out({ k: 'err', ...cur, scope: 'judge', e: (e as Error).stack?.slice(0, 300) });
    }
    const realName = real ? (real.type === 'USE_ABILITY' ? (STOPPERS[findCardAnywhere(s, real.cardInstanceId)?.cardCode ?? ''] ?? 'ability') : real.type) : 'PASS';
    out({ k: 'w', ...cur, ...rec, real: realName, walk, judge: arms, judgeMs: Math.round(performance.now() - at) });
  };

  const stopWindow = (s: GameState) =>
    s.activeRun?.phase === 'approach_server' && s.priority?.holder === 'corp' && s.activePlayer === 'runner' && s.pendingPrompts.length === 0 && getLegalActions(s, 'corp').some(a => a.type === 'USE_ABILITY' && STOPPERS[findCardAnywhere(s, a.cardInstanceId)?.cardCode ?? '']);

  let holds = true;
  const corpHolds = (s: GameState) => [s.corp.identity, ...s.corp.hq, ...s.corp.rd].some(c => !!STOPPERS[c.cardCode]);

  const wrapCorp = (inner: Agent): Agent =>
    ({
      side: 'corp',
      chooseAction: (state: GameState) => inner.chooseAction(state),
      chooseRez(state: GameState, cards: CardInstance[]) {
        const a = inner.chooseRez?.(state, cards) ?? null;
        if (holds && stopWindow(state)) atPlay(state, a);
        return a;
      },
    }) as Agent;

  const finish = (src: string, steps: number, winner: string | null, at: number) => {
    out({ k: 'src', src, steps, winner, holds, ms: Math.round(performance.now() - at), stats: { ...stats } });
    for (const k of Object.keys(stats)) delete stats[k];
  };

  const deal = (d: ReturnType<typeof stopDeals>[number]) => {
    const src = `${d.pool}:${d.seed}`;
    const at = performance.now();
    const s0 = createInitialGameState(deckGameSetup(d.seed, d.corp, d.runner));
    holds = corpHolds(s0);
    const g = new GameRunner(s0, { corp: wrapCorp(createAgent('corp', 'normal')), runner: createAgent('runner', 'normal') });
    let n = 0;
    for (; n < MAX_STEPS; n++) {
      cur = { src, T: g.state.turnNumber, step: n };
      if (!g.step()) break;
    }
    finish(src, n, g.state.winner ?? null, at);
  };

  const human = (file: string) => {
    const report = JSON.parse(readFileSync(file, 'utf8'));
    const src = `human:${file.split('/').pop()}`;
    if (!report.moves?.length) return;
    const at = performance.now();
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    if (report.startsAt === 'state') s = structuredClone(report.state);
    holds = corpHolds(s);
    if (!holds) return;
    let n = 0;
    for (const move of report.moves as GameAction[]) {
      cur = { src, T: s.turnNumber, step: n };
      const side = actingSide(s);
      try {
        if (side === 'corp' && !s.winner && stopWindow(s) && s.priority && wantsStop({ ...s, stops: { corp: 'ai', runner: 'ai' } }, 'corp', s.priority)) atPlay(s, move);
      } catch (e) {
        out({ k: 'err', src, T: s.turnNumber, e: (e as Error).stack?.slice(0, 300) });
      }
      try {
        s = executeAction(s, move);
        n++;
      } catch {
        break;
      }
    }
    finish(src, n, s.winner ?? null, at);
  };

  const sources: (() => void)[] = [];
  const all = stopDeals();
  for (const pool of POOLS) {
    if (pool === 'r1' || pool === 'extra') for (const d of all.filter(x => x.pool === pool && (!DEALS.length || DEALS.includes(String(x.seed))))) sources.push(() => deal(d));
    else if (pool === 'human') {
      const dir = 'tests/fixtures/human-games';
      for (const f of readdirSync(dir).filter(f => f.endsWith('.json') && (!DEALS.length || DEALS.includes(f.slice(0, -5)))).sort()) sources.push(() => human(join(dir, f)));
    } else throw new Error(`unknown pool ${pool}`);
  }
  for (const [k, run] of sources.entries()) {
    if (k % shards !== shard) continue;
    if (Date.now() - started > MAX_MS) {
      out({ k: 'err', src: `source ${k}`, e: 'MAX_MS: not run' });
      continue;
    }
    try {
      run();
    } catch (e) {
      out({ k: 'err', src: `source ${k}`, e: (e as Error).stack?.slice(0, 400) });
    }
  }
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
