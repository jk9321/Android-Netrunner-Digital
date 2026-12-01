/**
 * Untangle U0 counts 1, 2, 5 (census half), 6 (P3(a), F138's first half) and the value-gap half of count 3 (brief
 * netrunner-ai/untangle/briefs/u0-counts.md). Scripts only; measurement only.
 *
 * One tree (this checkout's src, copied, with trees.ts HOOKS, TIMED and WALK_COUNTERS: passive calls and timers, no line
 * of logic changes) plays each deal by GameRunner (RULE-SCRIPT-RULES). Every main-phase decision of the playing Corp is
 * a record (`kind: 'dec'`):
 *  - `t`: per stage key [inclusive ms of its outermost calls, self ms, calls]. A key is `<region path>/<name>`, the region
 *    path being the regions open around the call (rank, lineAsk, planTurn, playout, playLine, runnerReply, replySampled;
 *    contenders before untangle U1d), so
 *    `rank/place` is the ladder's placement at the decision's own ranking and `planTurn>playout>rank/place` a playout's.
 *    Timed: decideIn, lineAsk, place, twoTurn, winNowAction, scoreNowPlan, moneyPick, planTurn, playout, playLine,
 *    leafValue, runnerReply, replySampled, evaluate, runLine, walkRunAction, serverHold, and by prototype rank (rankMainActions),
 *    corpAgent and runnerAgent (chooseAction).
 *  - `c`: counters by region: walkQ (walk questions: a Traversal built), walkN (walk node visits: approach, encounter,
 *    breach). evaluate's calls are its `t` rows.
 *  - `rs`: the decision's reply samples: n, ms, Runner decisions, in-run Runner decisions, walkRunAction asks (the in-run
 *    walk asks, R2.2's held-line row), runLine asks; `rsMax`: the largest sample's ms.
 *  - census (`top`, `ch`, `two`, `pass`, `plan`): which source took the click (winNow, scoreNow, the held line's Q4/Q5
 *    step, the veto, moneyPick (kept: U3-del commit 1 reverted), tagFirst, F136's pass, the planner, the order), and the planner's path (ran, plan
 *    memory hit, too few candidates).
 *  - `la`: the planner's candidates (action key, value after contenders, the number of the ladder line), each line's
 *    reply sample values, the draws (root R&D cards in HQ at the line's end) and whether a sample breached HQ (and
 *    accessed a drawn card: F138).
 *  - P3(a) (brief rev 0a): `rs.rep`, the reply samples whose key repeats an earlier sample of the same decision (key:
 *    guessHidden(end, k) with `log` reduced to its length, plus the line's ordered seen arrivals; confirmed by deep
 *    equality), and `rs.repMs`, their reply ms. The key's own time is taken out of every timer open around it.
 *
 *   SHARD=0/256 npx vite-node scripts/untangle/u-time.ts -- POOL=batch,nrdb
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/untangle/u-time.ts
 * Summed by scripts/untangle/u-time-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree } from '../runner-rework/facts-trees';
import { HOOKS, WALK_COUNTERS, agendaKind, corpMain, dealsOf, key, makeTree, readArgs } from './trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u-time', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const STEP_FROM = Number(process.env.STEP_FROM ?? 0);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
// Untangle U1d: the planner's own lines are playLine then replyRounds' replySampled (playout and runnerReply stay for the callers with no budget)
const REGIONS = new Set(['rank', 'lineAsk', 'planTurn', 'playout', 'playLine', 'runnerReply', 'replySampled']);

type Sample = { ms: number; dec: number; inRun: number; walkRun: number; runLine: number; hq: boolean; hqDrawn: boolean; v?: number; rep: boolean };
type LineRec = { drawn: string[]; samples: Sample[] };
type Dec = {
  t: Record<string, [number, number, number]>;
  c: Record<string, number>;
  lines: Map<object, LineRec>;
  cur: (Sample & { t0: number }) | null;
  rootRd: Set<string> | null;
  rec: Record<string, any>;
  /** The open playouts' Ends (the reply's line: its seen arrivals), and each end board's seen (contenders' samples). */
  ends: any[];
  seenOf: Map<object, string[]>;
  /** P3(a) rev 0a: each reply sample's key (guessHidden(end, k), log reduced to its length, plus the line's ordered seen). */
  p3: Map<string, any>;
};
const newDec = (): Dec => ({ t: {}, c: {}, lines: new Map(), cur: null, rootRd: null, rec: {}, ends: [], seenOf: new Map(), p3: new Map() });
let guessHidden: (s: any, k: number) => any = () => null;
let D: Dec | null = null;
/** The script's own work inside a decision (P3(a)'s keys), taken out of every timer open around it. */
let ovh = 0;
const regions: string[] = [];
let rk = '';
const stack: { child: number; o0: number }[] = [];
const depth: Record<string, number> = {};
const keys = new Map<string, Map<string, string>>();
const keyOf = (name: string) => {
  let m = keys.get(rk);
  if (!m) keys.set(rk, (m = new Map()));
  let k = m.get(name);
  if (k === undefined) m.set(name, (k = rk ? `${rk}/${name}` : name));
  return k;
};
const inReply = () => regions.includes('runnerReply') || regions.includes('replySampled');
/** Inside the deciding Corp's own planner (its planTurn, not a playout's or a reply's; planTurn runs inside lineAsk's choose). */
const ownPlan = () => regions.includes('planTurn') && !regions.includes('playout') && !regions.includes('playLine') && !inReply();

function timer(name: string, f: (...a: any[]) => any, a: any[]) {
  const d = D;
  if (!d) return f(...a);
  const k = keyOf(name);
  const outer = !depth[k];
  depth[k] = (depth[k] ?? 0) + 1;
  if ((name === 'playout' || name === 'playLine') && !d.rootRd && a[0]?.corp) d.rootRd = new Set(a[0].corp.rd.map((c: any) => c.instanceId));
  if (d.cur && inReply()) {
    if (name === 'walkRunAction') d.cur.walkRun++;
    else if (name === 'runLine') d.cur.runLine++;
  }
  const region = REGIONS.has(name);
  if (region) {
    regions.push(name);
    rk = regions.join('>');
  }
  const frame = { child: 0, o0: ovh };
  stack.push(frame);
  if (name === 'playout' || name === 'playLine') d.ends.push(a[5]);
  const t0 = now();
  try {
    return f(...a);
  } finally {
    const ms = now() - t0 - (ovh - frame.o0);
    if (name === 'playout' || name === 'playLine') d.ends.pop();
    // U1d: a planner line's reply comes after its playLine closed: its end board's seen is kept here for the sample keys
    if (name === 'playLine' && a[5]?.state && !d.seenOf.has(a[5].state)) d.seenOf.set(a[5].state, [...(a[5].seen ?? [])]);
    stack.pop();
    if (region) {
      regions.pop();
      rk = regions.join('>');
    }
    depth[k]--;
    const r = (d.t[k] ??= [0, 0, 0]);
    if (outer) r[0] += ms;
    r[1] += ms - frame.child;
    r[2]++;
    const parent = stack[stack.length - 1];
    if (parent) parent.child += ms;
  }
}
(globalThis as any).__u0T = timer;
// Hook errors (R-164's lesson): a throw in a hook is counted here and never reaches the AI (whose catches would swallow it and move a pick)
const hookErr = { n: 0, first: '' };
const guarded = <F extends (...a: any[]) => any>(name: string, f: F) => ((...a: any[]) => {
  try {
    return f(...a);
  } catch (e) {
    hookErr.n++;
    hookErr.first ||= `${name}: ${String(e).slice(0, 120)}`;
    return undefined;
  }
}) as F;
(globalThis as any).__u0c = guarded('walkCounter', (name: string) => {
  if (!D) return;
  const k = rk ? `${rk}|${name}` : name;
  D.c[k] = (D.c[k] ?? 0) + 1;
});

// ------------------------------------------------------------------------------------------------ hooks
const kk = (a: any) => (a ? key(a) : null);
const hooks: Record<string, (...a: any[]) => any> = {
  top(counted: boolean, kind: string, o: any) {
    if (!counted || !D) return;
    if (kind === 'winNow') D.rec.top = { kind, a: kk(o.action) };
    else if (kind === 'scoreNow') D.rec.top = { kind, kept: o.kept, a: kk(o.action) };
    else if (kind === 'two') D.rec.two = { later: !!o.later, lineFirst: !!o.lineFirst, changed: o.action !== o.chosen, lineKind: o.held?.line?.kind ?? null, a: kk(o.action), chosen: kk(o.chosen) };
  },
  choose(counted: boolean, o: any) {
    if (!counted || !D) return;
    const lineOf = (a: any) => o.ranked.find((r: any) => r.action === a)?.line ?? null;
    D.rec.ch = {
      decided: o.decided,
      turnStart: o.turnStart,
      la: o.la,
      lineFirst: kk(o.lineFirst),
      money: kk(o.money),
      planned: kk(o.planned),
      r0: kk(o.ranked[0]?.action),
      chosen: kk(o.chosen),
      tf: o.tf,
      line: lineOf(o.chosen),
      plannedLine: o.planned ? lineOf(o.planned) : null,
    };
  },
  plan(side: string, kind: string) {
    if (!D || side !== 'corp' || !ownPlan()) return;
    D.rec.plan = kind;
  },
  passPicked() {
    if (D) D.rec.pass = true;
  },
  close(top: any[]) {
    if (!D || !ownPlan()) return;
    D.rec.close = top.map(t => ({ a: kk(t.action), first: t.first ?? t.firstValue, v: t.value, n: t.samples }));
  },
  scored(side: string, _state: any, rootState: any, scored: any[], best: any) {
    if (!D || side !== 'corp' || !ownPlan()) return;
    const closeV = new Map<string, number>((D.rec.close ?? []).map((c: any) => [c.a, c.v]));
    D.rec.la = {
      best: kk(best?.action),
      root: { rd: rootState.corp.rd.length, hq: rootState.corp.hq.length },
      cands: scored.map(x => {
        const l = x.ends?.state ? D!.lines.get(x.ends.state) : undefined;
        const k = kk(x.action);
        return {
          a: k,
          v: Number.isFinite(x.value) ? Math.round((closeV.get(k!) ?? x.value) * 100) / 100 : null,
          v1: Number.isFinite(x.value) ? Math.round(x.value * 100) / 100 : null,
          sv: l ? l.samples.map(s => (s.v === undefined ? null : Math.round(s.v * 100) / 100)) : [],
          drawn: l ? l.drawn.length : 0,
          hq: l ? l.samples.filter(s => s.hq).length : 0,
          hqDrawn: l ? l.samples.filter(s => s.hqDrawn).length : 0,
          rms: l ? Math.round(l.samples.reduce((a, s) => a + s.ms, 0)) : 0,
        };
      }),
    };
  },
  sampleStart(end: any, k: number) {
    if (!D) return;
    const o0 = now();
    const open = D.ends[D.ends.length - 1];
    if (open?.state === end && !D.seenOf.has(end)) D.seenOf.set(end, [...(open.seen ?? [])]);
    let rep = false;
    try {
      const g = guessHidden(end, k);
      const reduced = { ...g, log: g.log?.length ?? 0 };
      const sk = `${JSON.stringify(reduced)}|${(D.seenOf.get(end) ?? ['?']).join(',')}`;
      const had = D.p3.get(sk);
      if (had) rep = isDeepStrictEqual(had, reduced) ? true : ((D.rec.p3notDeep = (D.rec.p3notDeep ?? 0) + 1), false);
      else D.p3.set(sk, reduced);
    } catch (e) {
      D.rec.p3err = String(e).slice(0, 80);
    }
    ovh += now() - o0;
    let l = D.lines.get(end);
    if (!l) {
      const rd = D.rootRd;
      l = { drawn: rd ? end.corp.hq.filter((c: any) => rd.has(c.instanceId)).map((c: any) => c.instanceId) : [], samples: [] };
      D.lines.set(end, l);
    }
    D.cur = { t0: now(), ms: 0, dec: 0, inRun: 0, walkRun: 0, runLine: 0, hq: false, hqDrawn: false, rep };
    l.samples.push(D.cur);
    (D.cur as any).line = l;
  },
  replyRun(s: any) {
    const c = D?.cur;
    if (!c || s.activeRun.server !== 'hq' || !s.activeRun.accessed?.length) return;
    c.hq = true;
    const drawn: string[] = (c as any).line.drawn;
    if (drawn.length && s.activeRun.accessed.some((x: any) => drawn.includes(x.id))) c.hqDrawn = true;
  },
  sampleEnd(value: number) {
    const c = D?.cur;
    if (!c) return;
    c.ms = now() - c.t0;
    c.v = value;
    D!.cur = null;
  },
};

(globalThis as any).__u0h = Object.fromEntries(Object.entries(hooks).map(([k, f]) => [k, guarded(k, f)]));

// ------------------------------------------------------------------------------------------------ the game
async function main() {
  const dir = makeTree(root, 'time', [...HOOKS, ...WALK_COUNTERS], true);
  const t = await loadTree('time', dir);
  const { HeuristicCorpAI } = await import(/* @vite-ignore */ join(dir, 'src/ai/corpAI.ts'));
  const { HeuristicRunnerAI } = await import(/* @vite-ignore */ join(dir, 'src/ai/runnerAI.ts'));
  guessHidden = (await import(/* @vite-ignore */ join(dir, 'src/ai/runnerReply.ts'))).guessHidden;
  // Throws the AI's catches turn into "no board" (stepCounts.ts swallowed; the deal tripwire): counted per deal, part of the 0-errors bar
  const { swallowed } = await import(/* @vite-ignore */ join(dir, 'src/ai/stepCounts.ts'));
  const { dealTripwire } = await import(/* @vite-ignore */ join(dir, 'src/core/engine/helpers.ts'));
  swallowed.on = true;
  const wrap = (proto: any, method: string, name: string, onCall?: (a: any[]) => void) => {
    const orig = proto[method];
    proto[method] = function (this: unknown, ...a: any[]) {
      onCall?.(a);
      return timer(name, (...b: any[]) => orig.apply(this, b), a);
    };
  };
  wrap(HeuristicCorpAI.prototype, 'rankMainActions', 'rank');
  wrap(HeuristicCorpAI.prototype, 'chooseAction', 'corpAgent');
  wrap(HeuristicRunnerAI.prototype, 'chooseAction', 'runnerAgent', a => {
    const c = D?.cur;
    if (c && inReply()) {
      c.dec++;
      if (a[0]?.activeRun) c.inRun++;
    }
  });
  // The timer's own cost per call (with a decision open), for the report
  {
    D = newDec();
    const f = (x: number) => x + 1;
    const n = 200000;
    const t0 = now();
    for (let i = 0; i < n; i++) timer('calib', f, [i]);
    const per = (now() - t0) / n;
    const t1 = now();
    for (let i = 0; i < n; i++) f(i);
    out({ kind: 'calib', usPerCall: Math.round((per - (now() - t1) / n) * 1e6) / 1e3 });
    D = null;
  }
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length });
  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      t.clear();
      swallowed.failures.length = 0;
      dealTripwire.failures.length = 0;
      const h0 = hookErr.n;
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
      const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
      const totals: Record<string, number> = { 'corp:main': 0, 'corp:prompt': 0, 'corp:rez': 0, 'runner:all': 0 };
      let step = 0;
      const corp = agents.corp as any;
      const runnerAgent = agents.runner as any;
      const corpChoose = corp.chooseAction.bind(corp);
      const corpRez = corp.chooseRez?.bind(corp);
      const runnerChoose = runnerAgent.chooseAction.bind(runnerAgent);
      corp.chooseAction = (s: any) => {
        if (!corpMain(t.core, s)) {
          const t0 = now();
          try {
            return corpChoose(s);
          } finally {
            totals['corp:prompt'] += now() - t0;
          }
        }
        const timed = step >= STEP_FROM;
        if (timed) D = newDec();
        const at = { step, T: s.turnNumber, clicks: s.corp.clicks, credits: s.corp.credits, kindA: agendaKind(t.core, s) };
        const t0 = now();
        const o0 = ovh;
        let a: any;
        try {
          a = corpChoose(s);
          return a;
        } finally {
          const ms = now() - t0 - (ovh - o0);
          totals['corp:main'] += ms;
          const dec = D;
          D = null;
          if (dec) {
            const tr: Record<string, [number, number, number]> = {};
            for (const [k, [i, sf, n]] of Object.entries(dec.t)) tr[k] = [Math.round(i * 100) / 100, Math.round(sf * 100) / 100, n];
            const all = [...dec.lines.values()].flatMap(l => l.samples);
            const rs = all.reduce((x, s) => ({ n: x.n + 1, ms: x.ms + s.ms, dec: x.dec + s.dec, inRun: x.inRun + s.inRun, walkRun: x.walkRun + s.walkRun, runLine: x.runLine + s.runLine }), { n: 0, ms: 0, dec: 0, inRun: 0, walkRun: 0, runLine: 0 });
            rs.ms = Math.round(rs.ms);
            // P3(a): samples whose key repeats an earlier sample of this decision, and their reply ms
            const reps = all.filter(x => x.rep);
            (rs as any).rep = reps.length;
            (rs as any).repMs = Math.round(reps.reduce((x, y) => x + y.ms, 0));
            out({ kind: 'dec', pool, seed: d.seed, ...at, ms: Math.round(ms * 10) / 10, a: kk(a), t: tr, c: dec.c, rs, rsMax: Math.round(Math.max(0, ...all.map(s => s.ms))), ...dec.rec });
          }
        }
      };
      if (corpRez)
        corp.chooseRez = (s: any, cards: any) => {
          const t0 = now();
          try {
            return corpRez(s, cards);
          } finally {
            totals['corp:rez'] += now() - t0;
          }
        };
      runnerAgent.chooseAction = (s: any) => {
        const t0 = now();
        try {
          return runnerChoose(s);
        } finally {
          totals['runner:all'] += now() - t0;
        }
      };
      for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
      for (const k of Object.keys(totals)) totals[k] = Math.round(totals[k]);
      out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, steps: step, winner: g.state.winner ?? null, totals, swallowed: swallowed.failures.length, tripwire: dealTripwire.failures.length, hookErr: hookErr.n - h0, ...(swallowed.failures.length ? { swallowedFirst: swallowed.failures[0].slice(0, 200) } : {}), ...(hookErr.n > h0 ? { hookErrFirst: hookErr.first } : {}) });
    } catch (e) {
      D = null;
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
