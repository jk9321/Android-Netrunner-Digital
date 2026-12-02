/**
 * R-C2 Part 0, the counts (brief netrunner-ai/runner-rework/briefs/rc2-part0-counts.md step 4; plan r-c2/plan-draft.md
 * section 5 Part 0 as amended by r-c2/rulings-rev1.md; red team adversarial/2026-12-01-rc2-plan/findings.md). Count only:
 * no play changes; the trees are scripts/runner-rework/rc2/trees.ts. Reading rules: netrunner-ai/runner-rework/r-c2/part0/
 * reading-rules.md (written before the numbers). Summed by part0-sum.mjs.
 *
 * RUN=log (C1, C3, C5): the play tree plays each source game; the eval tree is asked.
 *  - C1, the scale log (S1, S3, S4, M4). At every Runner main board of the playing Runner (self-play: the deciding Runner's
 *    ranking with its memory; human files: a Runner that watched every board) and of the reply's Runner (planner off, at
 *    each Corp END_TURN board on the Corp's deal guessHidden(board, 0), stepped to the end of the Runner's turn as
 *    runnerReply.ts does), every run row and run-event row of the ranking: reader 1's score (the row as ranked), 2a (reader
 *    1's worth with its whole click part added back + evaluate of the board after the click and the play - before; the
 *    run-event rows lose runCard and spendCost, the card leaves the grip on the board) and 2b (full D1: runOutcome's end
 *    board under evaluate, the whole click part added back). Per row: the worth's parts, evaluate's terms on each board,
 *    the end board's moves on fields the line did not choose (the run record, the clicks beyond the run's own, the ice
 *    worth's this-turn part), the known-answer check on sure steals, the cost (evaluate calls, walk questions, work
 *    units). Per board: the first row and the top four under r1, 2a and 2b. Runner money events at cost - 1, cost, cost + 1.
 *  - C3, the people's readings: at each person-as-Runner main board, the deciding Runner's ranking (coverage: the
 *    person's move in the top four; the mirror: no run by the person and a run first) and its pick (M8: the pick's kind);
 *    per Runner turn, for people and for the playing Runner: runs, HQ runs on turns HQ holds an agenda, money before a
 *    remote run; the reply's runs a turn; count 4's A1 (first action), A2 (the person's move in the reply's top four),
 *    A3 (outcome: points, servers breached, credits within 2), on the real grip and on deal 0.
 *  - C5: R-149 (reader 3's `deep` fallback, the play tree's inRunStats), R-157 (accessCredits reached with no purse, by
 *    caller, eval tree), R-77 (off-turn ranking with the fields the last main ranking left, against fresh ones), R-41 and
 *    R-178 (HQ's unseen agenda density, true, against the unseen pool's and the model's odds).
 * RUN=arms (C2, C4): the eval tree and the arms are asked at each playing-Runner main board (the ranking's top row and the
 *  planner's pick per arm) and at each reply-Runner main board (the top row per arm); the eval tree's term hooks log where
 *  each term fires; C4: the pick under 8 planner seeds (FLIP share of boards), lines ended by the run-event break after a
 *  run (S2), `dominated`'s fires on the Runner's boards and the domOff arm's pick (R-184).
 *
 * ROLE=branch (R-C2 Part 3, S5): on a tip whose families are deleted, the absent term hooks are skipped.
 * C1=0 (R-C2 Part 2a): RUN=log without C1's row log (the people's readings, C3, and C5 only).
 * R-C2 Part 3 step 0 (brief runner-rework/briefs/rc2-part3-terms.md rev 1; RUN=arms ARMS=bigHand,nudge,sourdough,saving,tag,
 *  dig,chain): (b) C2 recounted by family, and per arm the board's draw row leaving or entering the planner's intake of four
 *  (M8: the first four open rows, END_TURN and the Runner's `dominated` out, as planTurn takes them); (c) F3: at each board
 *  where Read-Write Share's host step or Methuselah's trash step asks the Runner, the base's answer, whether A5 / A15's
 *  entry gave it, and the sourdough arm's (the chain's) answer, by card; on people's files the recorded move beside it;
 *  (d) F5: at each tagged Runner main board, the tag clock's per-turn loss (tagLossPerTurn), its regime against the clear
 *  (CLICK + 2 = 3.25: A 1.5 perTurn <= clear, B up to perTurn = 2 clear, C above), and REMOVE_TAG's row, rank and the pick
 *  on the base and the tag arm; the person's move on people's boards. Summed by part3-step0-sum.mjs.
 * RUN=turns (R-C2 Part 1e's read): self-play only, the playing Runner's per-turn tallies of C3 (runs a turn, HQ runs per held
 *  agenda-turn, money before a remote run) with nothing else asked; part0-sum.mjs prints them as for RUN=log.
 *   SHARD=0/256 npx vite-node scripts/runner-rework/rc2/part0.ts -- RUN=log POOL=batch,nrdb,human
 *   ARGS="RUN=arms POOL=batch DEALS=1001" npx vite-node scripts/runner-rework/rc2/part0.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { ARMS, HOOKS, Tree, loadTree, makeTree } from './trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const RUN = process.env.RUN ?? 'log';
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const FLIP = Number(process.env.FLIP ?? 0.25);
/** C1=0 (R-C2 Part 2a's bar, S6): the C1 row log off (its 2a and 2b re-pricing is Part 0's, meaningless on the 2a tree); C3 and C5 as before. */
const C1 = process.env.C1 !== '0';
const ARM_NAMES = (process.env.ARMS ?? 'bigHand,dig,saving,tag,nudge,chain,domOff').split(',').filter(Boolean);
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const root = process.env.TROOT ?? join(tmpdir(), `rc2p0-${shard}-${process.pid}`);
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const SALTS = [0, 1, 2, 3, 4, 5, 6, 7].map(k => (k === 0 ? 0 : Math.imul(k, 0x2545f491) >>> 0));
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const r3 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : x === Infinity ? 'inf' : x === -Infinity ? '-inf' : 'nan');
type Deal = { seed: number; corpDeck: string; runnerDeck: string };

let S: Tree; // plays
let E: Tree; // asked (hooks only)
const A: Record<string, Tree> = {}; // arms

// ---------------------------------------------------------------------------------------------------------------- helpers
const cardIn = (s: any, id?: string) => (id ? S.core.findCardAnywhere(s, id) : undefined);
const codeOf = (s: any, a: any): string => cardIn(s, a?.cardInstanceId)?.cardCode ?? '';
const keyOf = (s: any, a: any): string => {
  if (!a) return '-';
  const c = codeOf(s, a);
  return [a.type, c, a.targetServerId ?? '', a.hostInstanceId ? 'host' : '', a.abilityIndex ?? ''].join(':');
};
const sameAction = (x: any, y: any) => x && y && x.type === y.type && (x.cardInstanceId ?? '') === (y.cardInstanceId ?? '') && (x.targetServerId ?? '') === (y.targetServerId ?? '') && (x.abilityIndex ?? '') === (y.abilityIndex ?? '') && (x.hostInstanceId ?? '') === (y.hostInstanceId ?? '') && JSON.stringify(x.trashFirst ?? []) === JSON.stringify(y.trashFirst ?? []);
const isMainBoard = (s: any): boolean => {
  if (s.winner || s.activePlayer !== 'runner' || s.activeRun || s.pendingPrompts.length) return false;
  if (S.core.actingSide(s) !== 'runner') return false;
  const w = s.priority;
  if (w && w.holder !== s.activePlayer) return false;
  return s.runner.clicks > 0;
};
const isServerPrompt = (s: any) => {
  const p = S.core.activePrompt(s);
  return p?.kind === 'effect_choice' && p.side === 'runner' && p.options.length > 0 && p.options.every((o: any) => s.corp.servers[o.id]);
};
/** A move's kind (R0 count 4's: a card or ability that starts a run is a run). */
function kindOf(s: any, a: any): string {
  if (!a) return 'none';
  switch (a.type) {
    case 'INITIATE_RUN':
      return 'run';
    case 'GAIN_CREDIT':
      return 'credit';
    case 'DRAW_CARD':
      return 'draw';
    case 'REMOVE_TAG':
      return 'tag';
    case 'END_TURN':
      return 'end';
    case 'INSTALL_CARD':
      return 'install';
  }
  if (a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'USE_ABILITY') {
    try {
      const after = S.core.executeAction(structuredClone(s), a);
      if ((after.activeRun && !s.activeRun) || isServerPrompt(after)) return 'run';
      if (after.runner.credits > s.runner.credits) return a.type === 'USE_ABILITY' ? 'abilityMoney' : 'eventMoney';
    } catch {
      /* an illegal guess: kind by type */
    }
    return a.type === 'USE_ABILITY' ? 'ability' : 'event';
  }
  return 'other';
}
const runnerMem = (agent: any): Map<string, string> => new Map(agent?.knownCards?.() ?? []);
function eAgent(t: Tree, memory: Map<string, string>, opts: any = null): any {
  const a = opts ? new t.m['ai/runnerAI.ts'].HeuristicRunnerAI(opts) : t.createAgent('runner', 'normal');
  for (const [k, v] of memory) a.knownCards().set(k, v);
  return a;
}
const work = (t: Tree) => {
  const ev = t.m['ai/evaluate.ts'].evalCalls.n;
  const w = t.m['ai/walk/traversal.ts'].walkWork;
  return { e: ev, q: w.q, w: w.w };
};
const workDiff = (a: { e: number; q: number; w: number }, b: { e: number; q: number; w: number }) => ({ e: b.e - a.e, q: b.q - a.q, u: Math.round(((b.e - a.e) * 10 + (b.q - a.q) + (b.w - a.w) / 3) * 3) / 3 });

// ---------------------------------------------------------------------------------------------------------------- hooks
/** The board being read: who, where, what to log. Hooks read only while it is set. */
interface Ctx {
  pool: string;
  src: string;
  who: 'play' | 'reply' | 'people' | 'aiOnHuman';
  T: number;
  c1: boolean;
  terms?: Record<string, { n: number; rows: Set<string>; sum: number }>;
  breaks?: number[];
  dom?: number;
}
let CTX: Ctx | null = null;
const G = globalThis as any;
let inHook = false;
G.__rc2 = (_tag: string, agent: any, state: any, view: any, before: number, rows: any[], asks: any[]) => {
  if (!CTX?.c1 || inHook) return;
  inHook = true;
  try {
    c1Board(CTX, agent, state, view, before, rows, asks);
  } catch (e) {
    out({ kind: 'err', where: 'c1', src: CTX.src, T: CTX.T, error: (e as Error).stack?.slice(0, 400) });
  } finally {
    inHook = false;
  }
};
G.__rc2t = (action: any, term: string, value: number, view?: any) => {
  const t = CTX?.terms;
  if (!t || inHook || !value) return;
  const name = term === 'nudge' ? nudgeFeatures(action, view) : [term];
  for (const n of name) {
    const x = (t[n] ??= { n: 0, rows: new Set(), sum: 0 });
    x.n++;
    x.rows.add(action?.type ?? 'prompt');
    x.sum += value;
  }
};
/** Which nudge features fired on the row (explained), mapped to C2's families. */
function nudgeFeatures(action: any, view: any): string[] {
  try {
    const r = E.m['ai/synergy.ts'].nudge(view, 'runner', action, true).reasons as string[];
    const out = r.map(x => /\(([a-zA-Z]+)\)/.exec(x)?.[1]).filter(Boolean).map(f => `nudge.${f}`);
    return out.length ? (out as string[]) : ['nudge.synergy'];
  } catch {
    return ['nudge.?'];
  }
}
G.__rc2b = (side: string, clicks: number) => {
  if (side === 'runner' && CTX?.breaks) CTX.breaks.push(clicks);
};
G.__rc2d = (state: any) => {
  if (CTX && CTX.dom !== undefined && state.activePlayer === 'runner') CTX.dom++;
};
const r157: Record<string, number> = {};
let r157On = false;
G.__rc2a = () => {
  if (!r157On) return;
  const frames = (new Error().stack ?? '').split('\n').slice(3, 9).map(f => /at (?:\S+\.)?(\w+) \(.*?([\w.]+\.ts)/.exec(f)).filter(Boolean).map(m => `${m![2]}:${m![1]}`);
  const caller = frames.find(f => !/^runs\.ts:(accessCredits|trashNetNoPurse|trashNet|stealTax)$/.test(f)) ?? frames[0] ?? '?';
  const k = `${frames.slice(0, 3).join('<')}|${caller}`;
  r157[k] = (r157[k] ?? 0) + 1;
};

// ---------------------------------------------------------------------------------------------------------------- C1
function c1Board(c: Ctx, agent: any, state: any, view: any, before: number, rows: any[], asks: any[]) {
  const M = E.m;
  const ev = M['ai/evaluate.ts'];
  const read = M['ai/runner/read.ts'];
  const runLine = M['ai/runner/runLine.ts'].runLine;
  const prompts = M['ai/prompts.ts'];
  const rai = M['ai/runnerAI.ts'];
  const runs = M['ai/runs.ts'];
  const vm = M['ai/valueModel.ts'];
  const syn = M['ai/synergy.ts'];
  const memory = agent.knownCards();
  const wary = !!agent.synergy && syn.tuning.wary;
  const evalR = (s: any) => ev.evaluate(s, 'runner');
  const terms0 = ev.rc2Terms(view);
  const termDiff = (s: any) => {
    const t = ev.rc2Terms(s);
    const d: Record<string, number> = {};
    for (const k of Object.keys(t)) {
      const x = t[k] - terms0[k];
      if (Math.abs(x) > 1e-9) d[k] = r3(x) as number;
    }
    return d;
  };
  const iceOf = (s: any) => ev.rc2Terms(s).cIce;
  const log: any[] = [];
  const scores: { r1: number; a: number; b: number }[] = rows.map((r: any) => ({ r1: r.score, a: r.score, b: r.score }));
  for (const [k, row] of rows.entries()) {
    const action = row.action;
    let rec: any;
    try {
      if (action.type === 'INITIATE_RUN') {
        const server = action.targetServerId;
        const ask = asks.find((x: any) => x.server === server);
        if (!ask) continue;
        const w0 = work(E);
        const a = runLine(view, server, ask.options);
        if (a.refused || !a.parts || !Number.isFinite(a.worth)) {
          rec = { row: 'run', server, r1: r3(row.score), refused: a.refused ?? 'noParts' };
          log.push(rec);
          continue;
        }
        const afterClick = { ...view, runner: { ...view.runner, clicks: view.runner.clicks - 1 } };
        const evClick = evalR(afterClick) - before;
        const a2 = a.worth + a.parts.clicks + evClick + (ask.extra ?? 0);
        const w1 = work(E);
        const o = read.runOutcome(view, server, ask.options);
        let b2 = NaN;
        let art: any = null;
        let tb: any = null;
        if (o) {
          const evEnd = evalR(o.after);
          b2 = o.worth + a.parts.clicks + evEnd - before + (ask.extra ?? 0);
          const own = { ...o.after.runner, clicks: view.runner.clicks - 1 };
          const noRec = { ...o.after, runsThisTurn: view.runsThisTurn };
          const noClk = { ...o.after, runner: own };
          art = { rec: r3(evEnd - evalR(noRec)), clk: r3(evEnd - evalR(noClk)), ice: r3(iceOf(o.after) - iceOf({ ...o.after, runsThisTurn: view.runsThisTurn, runner: own })), kaDev: r3(o.worth + a.parts.clicks - (a.parts.breach - a.parts.labels - a.parts.outside)) };
          tb = termDiff(o.after);
        }
        const w2 = work(E);
        const p = a.parts;
        rec = {
          row: 'run',
          server,
          r1: r3(row.score),
          w: r3(a.worth),
          ex: r3((ask.extra ?? 0)),
          a2: r3(a2),
          b2: r3(b2),
          kind: a.end?.kind ?? null,
          parts: { br: r3(p.breach), mo: r3(p.money), cl: r3(p.clicks), dm: r3(p.damage), tg: r3(p.tags), co: r3(p.counters), lc: r3(p.lostCards), lb: r3(p.labels), os: r3(p.outside), cm: r3(p.corpMoney) },
          ta: termDiff(afterClick),
          tb,
          art,
          cost: { a: workDiff(w0, w1), b: workDiff(w1, w2) },
        };
        // The known-answer check (S4, restated): a sure steal, one known agenda alone in an iceless server
        const sv = state.corp.servers[server];
        const root = sv?.root ?? [];
        if (sv && sv.ice.length === 0 && root.length === 1 && a.end?.kind === 'breach') {
          const card = root[0];
          const known = !M['core/engine/helpers.ts'].hiddenFromRunner(card) || memory.has(card.instanceId);
          if (known && S.core.cardDef(card).type_code === 'agenda') rec.sure = { pts: S.core.cardDef(card).agenda_points, sv: r3(runs.serverValue(view, server, 0, memory, wary)), br: r3(p.breach) };
        }
        scores[k] = { r1: row.score, a: Number.isFinite(row.score) ? a2 : row.score, b: Number.isFinite(row.score) && Number.isFinite(b2) ? b2 : row.score };
        if (!Number.isFinite(row.score)) rec.filtered = true;
        log.push(rec);
        continue;
      }
      if ((action.type !== 'PLAY_OPERATION_OR_EVENT' && action.type !== 'USE_ABILITY') || !Number.isFinite(row.score)) continue;
      const after = prompts.simulate(view, action);
      if (!after) continue;
      const begun = !state.activeRun && after.activeRun;
      const asked = isServerPrompt(after);
      if (!begun && !asked) {
        // Runner money events at cost - 1, cost and cost + 1 (found row 97 d), once per card a board
        if (action.type === 'PLAY_OPERATION_OR_EVENT' && after.runner.credits > state.runner.credits && c.who !== 'reply') moneyCliff(c, agent, state, action);
        continue;
      }
      const code = codeOf(state, action);
      if (code === '35001' /* Window of Opportunity's own branch: listed, not priced here */) {
        log.push({ row: 'event', code, skipped: 'window' });
        continue;
      }
      const paid = state.runner.credits - after.runner.credits;
      const played = action.type === 'PLAY_OPERATION_OR_EVENT';
      const paidView = paid > 0 || played ? rai.paidBoard(view, after) : view;
      const opts = { ...prompts.runEventOptions(code, state), memory, wary };
      // R-C2 Part 3 F5: a tree without the nudge adds nothing
      const extra = agent.synergy && syn.nudge ? syn.nudge(view, 'runner', action).bonus : 0;
      const draws = opts.successDraws ? opts.successDraws * vm.RATES.drawnCard : 0;
      const w0 = work(E);
      let server: string;
      let onto: any;
      let afterPlay: any;
      if (begun) {
        server = after.activeRun.server;
        onto = after;
        afterPlay = { ...after, activeRun: null, pendingPrompts: [], runsThisTurn: view.runsThisTurn };
      } else {
        const p = S.core.activePrompt(after);
        server = read.bestServer(paidView, p.options.map((o: any) => o.id), () => opts).server;
        if (!server) continue;
        afterPlay = { ...after, pendingPrompts: [] };
        onto = { ...afterPlay, runner: { ...afterPlay.runner, clicks: afterPlay.runner.clicks + 1 } };
      }
      const a = runLine(paidView, server, opts);
      if (a.refused || !a.parts || !Number.isFinite(a.worth)) {
        log.push({ row: 'event', code, server, r1: r3(row.score), refused: a.refused ?? 'noParts', branch: begun ? 'begun' : 'prompt' });
        continue;
      }
      const evPlay = evalR(afterPlay) - before;
      const a2 = a.worth + a.parts.clicks + evPlay + extra + (begun ? 0 : draws);
      const w1 = work(E);
      const o = read.runOutcome(paidView, server, opts, onto);
      let b2 = NaN;
      let tb: any = null;
      let art: any = null;
      if (o) {
        const evEnd = evalR(o.after);
        b2 = o.worth + a.parts.clicks + evEnd - before + extra + (begun ? 0 : draws);
        const own = { ...o.after.runner, clicks: afterPlay.runner.clicks };
        art = { rec: r3(evEnd - evalR({ ...o.after, runsThisTurn: view.runsThisTurn })), clk: r3(evEnd - evalR({ ...o.after, runner: own })), ice: r3(iceOf(o.after) - iceOf({ ...o.after, runsThisTurn: view.runsThisTurn, runner: own })) };
        tb = termDiff(o.after);
      }
      const w2 = work(E);
      // reader 1's own row less what 2a deletes (runCard, spendCost): the event's card and money as the ranking prices them
      const spend = runs.spendCost(state, paid);
      rec = { row: 'event', code, server, branch: begun ? 'begun' : 'prompt', r1: r3(row.score), w: r3(a.worth), ex: r3(extra), spend: r3(spend), a2: r3(a2), b2: r3(b2), kind: a.end?.kind ?? null, parts: { br: r3(a.parts.breach), cl: r3(a.parts.clicks), mo: r3(a.parts.money) }, ta: termDiff(afterPlay), tb, art, cost: { a: workDiff(w0, w1), b: workDiff(w1, w2) } };
      scores[k] = { r1: row.score, a: a2, b: Number.isFinite(b2) ? b2 : a2 };
      log.push(rec);
    } catch (e) {
      log.push({ row: action.type, err: (e as Error).message.slice(0, 120) });
    }
  }
  // ONEROWS=1 (the coordinator's 2a follow-up): the one-click non-run rows' boards (GAIN_CREDIT, DRAW_CARD), their term moves
  function oneRows() {
    const res: Record<string, Record<string, number> | null> = {};
    for (const type of ['GAIN_CREDIT', 'DRAW_CARD']) {
      const row = rows.find((r: any) => r.action.type === type);
      const s = row ? prompts.simulate(view, row.action) : null;
      res[type] = s ? termDiff(s) : null;
    }
    res.click = termDiff({ ...view, runner: { ...view.runner, clicks: view.runner.clicks - 1 } });
    return res;
  }
  // The first row and the top four under each scale (finite, END_TURN out: the planner's intake less `dominated`)
  const order = (by: 'r1' | 'a' | 'b') =>
    rows
      .map((r: any, i: number) => ({ i, s: scores[i][by], t: r.action.type }))
      .filter(x => Number.isFinite(x.s) && x.t !== 'END_TURN')
      .sort((x, y) => y.s - x.s)
      .map(x => x.i);
  const o1 = order('r1');
  const oa = order('a');
  const ob = order('b');
  const top4 = (o: number[]) => o.slice(0, 4).sort((x, y) => x - y).join(',');
  const label = (i: number | undefined) => (i === undefined ? '-' : `${kindOf(state, rows[i].action)}:${keyOf(state, rows[i].action)}`);
  out({
    kind: 'c1',
    pool: c.pool,
    src: c.src,
    who: c.who,
    T: c.T,
    clicks: state.runner.clicks,
    credits: state.runner.credits,
    n: rows.length,
    first: { r1: label(o1[0]), a: label(oa[0]), b: label(ob[0]) },
    firstA: o1[0] !== oa[0],
    firstB: o1[0] !== ob[0],
    top4A: top4(o1) !== top4(oa),
    top4B: top4(o1) !== top4(ob),
    rows: log,
    one: process.env.ONEROWS ? oneRows() : undefined,
  });
}

const moneyDone = new Set<string>();
/** A Runner money event's row at cost - 1, cost and cost + 1 credits (the spec's cliff check; found row 97 d). */
function moneyCliff(c: Ctx, agent: any, state: any, action: any) {
  const code = codeOf(state, action);
  const k = `${c.src}|${c.T}|${code}`;
  if (moneyDone.has(k)) return;
  moneyDone.add(k);
  const cost = S.core.cardDef(cardIn(state, action.cardInstanceId)).cost ?? 0;
  const at: Record<string, any> = {};
  const was = CTX!.c1;
  CTX!.c1 = false;
  try {
    for (const d of [-1, 0, 1]) {
      const credits = cost + d;
      if (credits < 0) continue;
      const s = { ...state, runner: { ...state.runner, credits } };
      const fresh = eAgent(E, agent.knownCards(), agent.planner === false ? { planner: false } : null);
      const ranked = fresh.rankMainActions(s);
      const row = ranked.find((r: any) => sameAction(r.action, action));
      const gain = ranked.find((r: any) => r.action.type === 'GAIN_CREDIT');
      at[String(d)] = { ev: row ? r3(row.score) : 'absent', gain: gain ? r3(gain.score) : 'absent', first: keyOf(s, ranked[0]?.action) };
    }
  } finally {
    CTX!.c1 = was;
  }
  out({ kind: 'money', pool: c.pool, src: c.src, who: c.who, T: c.T, code, cost, at });
}

// ---------------------------------------------------------------------------------------------------------------- per board
interface Turn {
  who: string;
  runs: string[];
  breached: string[];
  hqAgenda: boolean;
  moneyBefore: boolean[];
  gained: boolean;
}
const turns: Record<string, Turn[]> = {};
function turnStart(key: string, who: string, s: any): Turn {
  const t: Turn = { who, runs: [], breached: [], hqAgenda: s.corp.hq.some((c: any) => S.core.cardDef(c).type_code === 'agenda'), moneyBefore: [], gained: false };
  (turns[key] ??= []).push(t);
  return t;
}
/** A Runner main-phase move's effect on the turn's tally (runs started, money gained before a remote run). */
function turnMove(t: Turn | null, before: any, after: any, move: any) {
  if (!t || move?.player !== 'runner') return;
  if (!before.activeRun && after.activeRun) {
    t.runs.push(after.activeRun.server);
    if (after.activeRun.server.startsWith('remote')) t.moneyBefore.push(t.gained);
  }
  if (!before.activeRun && !before.pendingPrompts.length && after.runner.credits > before.runner.credits) t.gained = true;
}
function turnEnd(t: Turn | null, s: any) {
  if (!t) return;
  t.breached = (s.runsThisTurn ?? []).filter((r: any) => r.successful).map((r: any) => r.server);
}

/** C5 (R-41, R-178): HQ's unseen cards, their true agenda share, the unseen pool's, and the model's odds. */
function hqDensity(c: Ctx, state: any) {
  try {
    const helpers = E.m['core/engine/helpers.ts'];
    const ev = E.m['ai/evaluate.ts'];
    const eff = E.m['ai/effectValues.ts'];
    const runs = E.m['ai/runs.ts'];
    const sure = new Map<string, number>(helpers.certainInHand(state, 'corp'));
    const hq = [...state.corp.hq];
    // the HQ cards the Runner is sure of, taken out by code (a sure count per code), the rest unseen
    const left = new Map(sure);
    const unseen = hq.filter((card: any) => {
      const n = left.get(card.cardCode) ?? 0;
      if (n > 0) {
        left.set(card.cardCode, n - 1);
        return false;
      }
      return true;
    });
    const isAg = (card: any) => S.core.cardDef(card).type_code === 'agenda';
    // U5 V1 deleted unseenCorpPool: the Runner's one pool (hiddenPool.ts onePool) on trees that have it
    const hp = E.m['ai/hiddenPool.ts'];
    const pool = hp?.onePool ? hp.onePool(state, 'runner').codes.map((cardCode: string) => ({ cardCode })) : ev.unseenCorpPool(state);
    const ao = eff.agendaOdds(state);
    out({ kind: 'hq', pool: c.pool, src: c.src, who: c.who, T: c.T, hq: hq.length, un: unseen.length, unAg: unseen.filter(isAg).length, pool: pool.length, poolAg: pool.filter(isAg).length, odds: r3(ao.odds), hqOdds: r3(runs.hqAgendaOdds(state, ao.odds)) });
  } catch (e) {
    out({ kind: 'err', where: 'hq', src: c.src, error: (e as Error).message.slice(0, 200) });
  }
}

/** RUN=log at a Runner main board: C1 (the ranking's rows), C3 for people (the pick), C5 (HQ density). */
function logBoard(c: Ctx, state: any, memory: Map<string, string>, personMove: any) {
  const agent = eAgent(E, memory);
  CTX = c;
  c.c1 = C1;
  let ranked: any[];
  try {
    ranked = agent.rankMainActions(state);
  } finally {
    c.c1 = false;
  }
  hqDensity(c, state);
  if (c.who === 'people') {
    const open = ranked.filter((r: any) => r.score > -Infinity && r.action.type !== 'END_TURN');
    const pk = kindOf(state, personMove);
    const inTop4 = open.slice(0, 4).some((r: any) => sameAction(r.action, personMove));
    const rank = open.findIndex((r: any) => sameAction(r.action, personMove));
    const topKind = kindOf(state, open[0]?.action);
    let pick: any = null;
    try {
      pick = eAgent(E, memory).chooseAction(structuredClone(state));
    } catch (e) {
      out({ kind: 'err', where: 'pick', src: c.src, error: (e as Error).message.slice(0, 200) });
    }
    // A2: the reply's Runner (planner off), fresh with the same memory: the person's move in its top four
    const reply = eAgent(E, memory, { planner: false });
    const rr = reply.rankMainActions(state).filter((r: any) => r.score > -Infinity && r.action.type !== 'END_TURN');
    // R-C2 Part 3 F6 bar 3 reading 8: a breaker-short board (the rig covers fewer than 3 ice types: the dig check's own test)
    const short = E.m['ai/evaluate.ts'].rigCoverage(state.runner.rig.programs).covered.size < 3;
    out({ kind: 'people', pool: c.pool, src: c.src, T: c.T, clicks: state.runner.clicks, credits: state.runner.credits, pk, short, pkey: keyOf(state, personMove), inTop4, rank, topKind, pickKind: kindOf(state, pick), pickSame: sameAction(pick, personMove), replyTop4: rr.slice(0, 4).some((r: any) => sameAction(r.action, personMove)), replyFirstKind: kindOf(state, rr[0]?.action) });
  }
  CTX = null;
}

/** The reply's Runner from a Corp END_TURN board (deal `k`, or the real grip when k < 0): played as runnerReply.ts does. */
function replyFrom(c: Ctx, board: any, k: number, readC1: boolean): { first: any; firstKind: string; runs: string[]; breached: string[]; stolen: number; credits: number } {
  const M = E.m;
  const start = k < 0 ? structuredClone(board) : M['ai/pricing.ts'].asSide('corp', () => M['ai/runnerReply.ts'].guessHidden(board, k));
  const undo = M['ai/diagnostics.ts'].inReply();
  const runner = new M['ai/runnerAI.ts'].HeuristicRunnerAI({ synergy: true, planner: false });
  const gr = new E.GameRunner(start, { corp: new M['ai/corpAI.ts'].HeuristicCorpAI({ synergy: true, planner: false }), runner }, true);
  let runnerTurn = false;
  let first: any = null;
  let firstKind = 'none';
  const runs: string[] = [];
  let last = gr.state;
  const score0 = start.runner.score;
  try {
    for (let i = 0; i < 300 && !gr.state.winner; i++) {
      const s = gr.state;
      const main = isMainBoard(s);
      if (main && readC1 && C1) {
        CTX = { ...c, who: 'reply', T: s.turnNumber, c1: true };
      }
      let stepped: boolean;
      try {
        stepped = gr.step();
      } finally {
        if (CTX) CTX.c1 = false;
        CTX = null;
      }
      if (!stepped) break;
      if (main && !first) {
        first = gr.last;
        firstKind = kindOf(s, gr.last);
      }
      if (!s.activeRun && gr.state.activeRun) runs.push(gr.state.activeRun.server);
      if (gr.state.activePlayer === 'runner') {
        runnerTurn = true;
        last = gr.state;
      } else if (runnerTurn && !gr.state.activeRun) break;
    }
  } catch (e) {
    out({ kind: 'err', where: 'reply', src: c.src, error: (e as Error).message.slice(0, 200) });
  } finally {
    undo?.();
  }
  return { first, firstKind, runs, breached: (last.runsThisTurn ?? []).filter((r: any) => r.successful).map((r: any) => r.server), stolen: gr.state.runner.score - score0, credits: last.runner.credits };
}

// ---------------------------------------------------------------------------------------------------------------- arms
function armsBoard(c: Ctx, state: any, memory: Map<string, string>, move: any = null) {
  c.terms = {};
  c.breaks = [];
  c.dom = 0;
  CTX = c;
  const res: Record<string, { top: string; pick?: string }> = {};
  let baseRank: any[] = [];
  let planned: boolean;
  try {
    baseRank = eAgent(E, memory).rankMainActions(state);
    const terms = c.terms;
    c.terms = undefined;
    const open = baseRank.filter((r: any) => r.score > -Infinity && r.action.type !== 'END_TURN');
    planned = open.length > 1;
    const pick = eAgent(E, memory).chooseAction(structuredClone(state));
    res.base = { top: keyOf(state, baseRank[0]?.action), pick: keyOf(state, pick) };
    const breaks = c.breaks ?? [];
    const dom = c.dom ?? 0;
    c.breaks = undefined;
    c.dom = undefined;
    const tp = E.m['ai/turnPlanner.ts'];
    const domIn = open.slice(0, 5).some((r: any) => tp.dominated(state, r.action, baseRank));
    // Part 3 (M8): the planner's intake of four on each tree, and its draw row
    const intake = (rk: any[]) => rk.filter((r: any) => r.score > -Infinity && r.action.type !== 'END_TURN' && !tp.dominated(state, r.action, rk)).slice(0, 4);
    const drawIn = (rk: any[]) => intake(rk).some((r: any) => r.action.type === 'DRAW_CARD');
    const baseDraw = drawIn(baseRank);
    const intakeOut: Record<string, string> = {};
    const tagRow = (rk: any[]) => {
      const i = rk.findIndex((r: any) => r.action.type === 'REMOVE_TAG');
      return i < 0 ? null : { at: i, score: r3(rk[i].score) };
    };
    const tags: Record<string, unknown> | null = state.runner.tags > 0 ? { base: tagRow(baseRank) } : null;
    for (const name of ARM_NAMES) {
      const t = A[name];
      t.clear();
      const rk = eAgent(t, memory).rankMainActions(state);
      const p = eAgent(t, memory).chooseAction(structuredClone(state));
      res[name] = { top: keyOf(state, rk[0]?.action), pick: keyOf(state, p) };
      if (name === 'domOff') continue;
      const armDraw = drawIn(rk);
      if (baseDraw !== armDraw) intakeOut[name] = baseDraw ? 'out' : 'in';
      if (tags && name === 'tag') tags.arm = tagRow(rk);
    }
    if (tags) {
      // (d) the clock on this board, as the Runner prices it (its own view's pool; the clock's clear is the flat CLICK + 2)
      const ev = E.m['ai/evaluate.ts'];
      const perTurn = ev.tagLossPerTurn(state, 'runner', 0);
      const clear = 3.25;
      Object.assign(tags, {
        n: state.runner.tags,
        clicks: state.runner.clicks,
        credits: state.runner.credits,
        resources: state.runner.rig.resources.length,
        perTurn: r3(perTurn),
        regime: 1.5 * perTurn <= clear ? 'A' : perTurn <= 2 * clear ? 'B' : 'C',
        clearing: !!E.m['ai/cards/index.ts']?.CARDS?.[state.runner.identity.cardCode]?.tagClear,
        id: state.runner.identity.cardCode,
        worth: r3(ev.tagsWorth(state, 'runner')),
        person: move ? kindOf(state, move) : undefined,
      });
    }
    // C4: the pick under 8 planner seeds (a FLIP share of boards, by hash)
    let seeds: string[] | null = null;
    if (planned && hash(`${c.src}#${c.T}#${state.runner.clicks}#${state.runner.credits}`) < FLIP) {
      seeds = [res.base.pick!];
      for (const salt of SALTS.slice(1)) {
        G.__rc2Salt = salt;
        try {
          E.clear();
          seeds.push(keyOf(state, eAgent(E, memory).chooseAction(structuredClone(state))));
        } finally {
          G.__rc2Salt = 0;
        }
      }
    }
    const termsOut = Object.fromEntries(Object.entries(terms ?? {}).map(([k, v]) => [k, { n: v.n, rows: [...v.rows], sum: r3(v.sum) }]));
    out({ kind: 'arms', pool: c.pool, src: c.src, who: c.who, T: c.T, planned, res, terms: termsOut, breaks: breaks.length, breaksLeft: breaks.filter(x => x > 0).length, dom, domIn, seeds, draw4: baseDraw, intake: intakeOut, tags });
  } catch (e) {
    out({ kind: 'err', where: 'arms', src: c.src, T: c.T, error: (e as Error).stack?.slice(0, 400) });
  } finally {
    CTX = null;
  }
}
/** C2 for the reply's Runner: each arm's top row at each of the base reply's main boards (planner off), deal 0. */
function armsReply(c: Ctx, board: any) {
  const M = E.m;
  const start = M['ai/pricing.ts'].asSide('corp', () => M['ai/runnerReply.ts'].guessHidden(board, 0));
  const undo = M['ai/diagnostics.ts'].inReply();
  const runner = new M['ai/runnerAI.ts'].HeuristicRunnerAI({ synergy: true, planner: false });
  const gr = new E.GameRunner(start, { corp: new M['ai/corpAI.ts'].HeuristicCorpAI({ synergy: true, planner: false }), runner }, true);
  let runnerTurn = false;
  try {
    for (let i = 0; i < 300 && !gr.state.winner; i++) {
      const s = gr.state;
      if (isMainBoard(s)) {
        const mem = runnerMem(runner);
        c.terms = {};
        CTX = c;
        const base = eAgent(E, mem, { synergy: true, planner: false }).rankMainActions(s);
        const terms = c.terms;
        CTX = null;
        c.terms = undefined;
        const res: Record<string, string> = { base: keyOf(s, base[0]?.action) };
        for (const name of ARM_NAMES) {
          if (name === 'domOff') continue;
          A[name].clear();
          res[name] = keyOf(s, eAgent(A[name], mem, { synergy: true, planner: false }).rankMainActions(s)[0]?.action);
        }
        out({ kind: 'armsReply', pool: c.pool, src: c.src, T: s.turnNumber, res, terms: Object.fromEntries(Object.entries(terms ?? {}).map(([k, v]) => [k, { n: v.n, rows: [...v.rows], sum: r3(v.sum) }])) });
      }
      if (!gr.step()) break;
      if (gr.state.activePlayer === 'runner') runnerTurn = true;
      else if (runnerTurn && !gr.state.activeRun) break;
    }
  } catch (e) {
    out({ kind: 'err', where: 'armsReply', src: c.src, error: (e as Error).message.slice(0, 200) });
  } finally {
    CTX = null;
    undo?.();
  }
}
function hash(x: string): number {
  let h = 2166136261;
  for (let i = 0; i < x.length; i++) h = Math.imul(h ^ x.charCodeAt(i), 16777619);
  return (h >>> 0) / 2 ** 32;
}

// ---------------------------------------------------------------------------------------------------------------- F3 (Part 3 step 0 c)
const SOURDOUGH: Record<string, string> = { '36022': 'host', '36020': 'trash' };
/** A board where A5's (Read-Write Share host) or A15's (Methuselah trash) entry is asked. */
const sourdoughAsk = (s: any): boolean => {
  const p = S.core.activePrompt(s);
  return !!p && p.side === 'runner' && p.kind === 'effect_cards' && SOURDOUGH[p.source?.cardCode] === p.source?.step;
};
function sourdoughBoard(c: Ctx, s: any, memory: Map<string, string>, move: any = null) {
  if (!A.sourdough) return;
  const p = S.core.activePrompt(s);
  const codes = (a: any) => (a?.choice?.cardInstanceIds ?? []).map((id: string) => S.core.findCardAnywhere(s, id)?.cardCode ?? '?').join(',') || 'none';
  c.terms = {};
  CTX = c;
  try {
    const base = eAgent(E, memory).chooseAction(structuredClone(s));
    const fired = Object.keys(c.terms ?? {});
    c.terms = undefined;
    CTX = null;
    A.sourdough.clear();
    const arm = eAgent(A.sourdough, memory).chooseAction(structuredClone(s));
    const grip = s.runner.grip.length;
    out({ kind: 'sourdough', pool: c.pool, src: c.src, who: c.who, T: c.T, card: p.source.cardCode, cands: p.candidateIds.length, grip, fired, base: codes(base), arm: codes(arm), person: move ? codes(move) : undefined });
  } catch (e) {
    out({ kind: 'err', where: 'sourdough', src: c.src, error: (e as Error).message.slice(0, 200) });
  } finally {
    CTX = null;
  }
}

// ---------------------------------------------------------------------------------------------------------------- R-77
function offTurn(c: Ctx, state: any, sAgent: any) {
  if (!sAgent) return;
  const carried = { savingFor: sAgent.savingFor ?? null, digForBreakers: !!sAgent.digForBreakers };
  try {
    const memory = runnerMem(sAgent);
    const a = eAgent(E, memory);
    a.rc2SetFields(carried);
    const stale = a.rc2OffTurn(state);
    const b = eAgent(E, memory);
    b.rankMainActions(state);
    const fresh = b.rc2Fields();
    b.rc2SetFields(fresh);
    const now = b.rc2OffTurn(state);
    const top = (x: any[]) => keyOf(state, x.find(r => r.score > -Infinity)?.action);
    out({ kind: 'r77', pool: c.pool, src: c.src, T: state.turnNumber, carried, fresh, n: stale.length, differs: top(stale) !== top(now), fieldsDiffer: JSON.stringify(carried) !== JSON.stringify(fresh) });
  } catch (e) {
    out({ kind: 'err', where: 'r77', src: c.src, error: (e as Error).message.slice(0, 200) });
  }
}

// ---------------------------------------------------------------------------------------------------------------- sources
function playDeal(pool: string, d: Deal) {
  S.clear();
  E.clear();
  for (const t of Object.values(A)) t.clear();
  moneyDone.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const g = new S.GameRunner(S.core.createInitialGameState(S.m['data/decks.ts'].deckGameSetup(d.seed, cd, rd)), agents);
  const src = `${pool}:${d.seed}`;
  const inRun = S.m['ai/runner/inRun.ts'].inRunStats;
  inRun.on = true;
  for (const k of Object.keys(inRun)) if (k !== 'on') inRun[k] = 0;
  const has36001 = Object.keys(rd.cards).includes('Chain Reaction');
  let turn: Turn | null = null;
  let steps = 0;
  for (; steps < MAX_STEPS && !g.state.winner; steps++) {
    const s = g.state;
    if (s.activePlayer === 'runner' && (!turn || (turn as any).T !== s.turnNumber)) {
      turnEnd(turn, prevRunnerState ?? s);
      turn = turnStart(`play|${pool}`, 'play', s);
      (turn as any).T = s.turnNumber;
    }
    const c: Ctx = { pool, src, who: 'play', T: s.turnNumber, c1: false };
    if (isMainBoard(s)) {
      if (RUN === 'log') logBoard(c, s, runnerMem(agents.runner), null);
      else if (RUN === 'arms') armsBoard(c, s, runnerMem(agents.runner));
    } else if (RUN === 'arms' && sourdoughAsk(s)) {
      sourdoughBoard(c, s, runnerMem(agents.runner));
    } else if (RUN === 'log' && s.activePlayer === 'corp' && !s.activeRun && !s.pendingPrompts.length && S.core.actingSide(s) === 'runner') {
      if (S.core.getLegalActions(s, 'runner').some((a: any) => a.type === 'USE_ABILITY')) offTurn(c, s, agents.runner);
    }
    if (!g.step()) break;
    const last = g.last;
    if (s.activePlayer === 'runner') prevRunnerState = g.state.activePlayer === 'runner' ? g.state : s;
    turnMove(turn, s, g.state, last);
    if (last?.type === 'END_TURN' && last.player === 'corp' && !g.state.winner) {
      if (RUN === 'log') {
        const rr = replyFrom({ pool, src, who: 'reply', T: s.turnNumber, c1: false }, s, 0, true);
        out({ kind: 'replyTurn', pool, src, T: s.turnNumber, runs: rr.runs, breached: rr.breached, stolen: rr.stolen, hqAgenda: s.corp.hq.some((x: any) => S.core.cardDef(x).type_code === 'agenda') });
      } else if (RUN === 'arms') armsReply({ pool, src, who: 'reply', T: s.turnNumber, c1: false }, s);
    }
  }
  turnEnd(turn, prevRunnerState ?? g.state);
  prevRunnerState = null;
  out({ kind: 'deal', pool, src, T: g.state.turnNumber, winner: g.state.winner ?? null, steps, chain: has36001, inRun: { ...inRun } });
}
let prevRunnerState: any = null;

function playHuman(file: string) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  if (!r.moves?.length) return;
  const name = file.replace(/^tests\/fixtures\/human-games\//, '').replace(/\.json$/, '');
  const hard = (r.config.level ?? r.config.difficulty) === 'hard';
  const person = r.config.ai === 'corp' ? 'runner' : r.config.ai === 'runner' ? 'corp' : null;
  const set = name.startsWith('rc2/') ? 'new' : 'r0';
  const pool = person === 'runner' ? (hard ? 'peopleHC' : `people-${set}`) : hard ? 'aiHardOnHuman' : 'aiOnHuman';
  S.clear();
  E.clear();
  moneyDone.clear();
  let s: any = r.startsAt === 'state' ? structuredClone(r.state) : S.core.createInitialGameState(S.m['data/decks.ts'].deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
  const obs = E.createAgent('runner', 'normal');
  const src = `human:${name}`;
  let turn: Turn | null = null;
  let prev: any = null;
  let stopped: string | null = null;
  const moves = r.moves as any[];
  for (const [j, move] of moves.entries()) {
    obs.observe?.(s);
    if (s.activePlayer === 'runner' && (!turn || (turn as any).T !== s.turnNumber)) {
      turnEnd(turn, prev ?? s);
      turn = turnStart(`${person === 'runner' ? 'people' : 'aiOnHuman'}|${pool}`, person === 'runner' ? 'people' : 'ai', s);
      (turn as any).T = s.turnNumber;
    }
    const c: Ctx = { pool, src, who: person === 'runner' ? 'people' : 'aiOnHuman', T: s.turnNumber, c1: false };
    if (isMainBoard(s) && move.player === 'runner') {
      try {
        if (RUN === 'log') logBoard(c, s, runnerMem(obs), move);
        else armsBoard(c, s, runnerMem(obs), move);
      } catch (e) {
        out({ kind: 'err', where: 'board', src, error: (e as Error).message.slice(0, 200) });
      }
    }
    if (RUN === 'arms' && sourdoughAsk(s) && move.player === 'runner') sourdoughBoard(c, s, runnerMem(obs), move);
    // Count 4 (A1, A3) at a person-Runner file's Corp END_TURN board: the reply's Runner on the real grip and deal 0
    if (RUN === 'log' && person === 'runner' && move.type === 'END_TURN' && move.player === 'corp') {
      const real = personTurn(s, moves, j);
      if (real) {
        for (const k of [-1, 0]) {
          const rr = replyFrom({ pool, src, who: 'reply', T: s.turnNumber, c1: k === 0 }, s, k, k === 0);
          out({ kind: 'a13', pool, src, T: s.turnNumber, deal: k < 0 ? 'real' : 'd0', first: { same: keyOf(s, rr.first) === real.firstKey, kind: rr.firstKind === real.firstKind, reply: rr.firstKind, person: real.firstKind }, stolen: [rr.stolen, real.stolen], breached: [rr.breached.sort().join(','), real.breached.sort().join(',')], credits: [rr.credits, real.credits], runs: [rr.runs.length, real.runs] });
        }
      }
    }
    let next: any;
    try {
      next = S.core.executeAction(s, move);
    } catch (e) {
      stopped = `moves[${j}]: ${(e as Error).message.slice(0, 100)}`;
      break;
    }
    if (s.activePlayer === 'runner') prev = next.activePlayer === 'runner' ? next : s;
    turnMove(turn, s, next, move);
    s = next;
  }
  turnEnd(turn, prev ?? s);
  out({ kind: 'deal', pool, src, T: s.turnNumber, winner: s.winner ?? null, stopped, person });
}
/** The person's real Runner turn after the Corp END_TURN at moves[j]: its first main action, runs, breaches, points. */
function personTurn(board: any, moves: any[], j: number) {
  let s = board;
  let firstKey: string | null = null;
  let firstKind = 'none';
  let runs = 0;
  let last = s;
  const score0 = board.runner.score;
  for (let i = j; i < moves.length; i++) {
    const before = s;
    if (isMainBoard(before) && !firstKey && moves[i].player === 'runner') {
      firstKey = keyOf(before, moves[i]);
      firstKind = kindOf(before, moves[i]);
    }
    try {
      s = S.core.executeAction(s, moves[i]);
    } catch {
      return null;
    }
    if (!before.activeRun && s.activeRun && s.activePlayer === 'runner') runs++;
    if (s.activePlayer === 'runner') last = s;
    else if (i > j && before.activePlayer === 'runner' && !s.activeRun) break;
  }
  if (last.activePlayer !== 'runner') return null; // the file ends before the Runner's turn
  return { firstKey, firstKind, runs, stolen: s.runner.score - score0, breached: (last.runsThisTurn ?? []).filter((r: any) => r.successful).map((r: any) => r.server), credits: last.runner.credits };
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  S = await loadTree('play', makeTree(root, 'play', []));
  // R-C2 Part 3 (S5): ROLE=branch on a tree whose families are deleted, so their term hooks are skipped, not required
  const role = process.env.ROLE === 'branch' ? 'branch' : 'base';
  E = await loadTree('eval', makeTree(root, 'eval', HOOKS, 'src', role));
  if (RUN === 'arms') for (const name of ARM_NAMES) A[name] = await loadTree(name, makeTree(root, name, [...HOOKS, ...ARMS[name]], 'src', role));
  const sources: { pool: string; id: Deal | string }[] = [];
  for (const pool of POOLS) {
    if (pool === 'batch' || pool === 'nrdb') {
      const recs: Deal[] = JSON.parse(readFileSync(RECORDS[pool], 'utf8'));
      for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, id: d });
    } else if (pool === 'human') {
      for (const dir of ['tests/fixtures/human-games', 'tests/fixtures/human-games/rc2'])
        for (const f of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
          const name = join(dir, f);
          if (!DEALS.length || DEALS.some(w => name.includes(w))) sources.push({ pool, id: name });
        }
    } else throw new Error(`unknown pool ${pool}`);
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, run: RUN, sources: mine.length, arms: RUN === 'arms' ? ARM_NAMES : [] });
  r157On = RUN === 'log';
  for (const src of mine) {
    const t1 = Date.now();
    try {
      if (src.pool === 'human') playHuman(src.id as string);
      else playDeal(src.pool, src.id as Deal);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, src: typeof src.id === 'string' ? src.id : src.id.seed, error: (e as Error).stack?.slice(0, 600) });
    }
    out({ kind: 'time', src: typeof src.id === 'string' ? src.id : `${src.pool}:${src.id.seed}`, s: Math.round((Date.now() - t1) / 1000) });
  }
  out({ kind: 'done', shard, turns, r157, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `rc2p0-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
