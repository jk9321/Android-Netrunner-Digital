/**
 * F127 phase A (brief /mnt/project-files/netrunner-ai/f127-tag-carry/brief.md rev 0): replays batch deals on the tree that
 * played them and records every tagged Corp turn (A1), every Runner turn that ends tagged while a removal was open (A2,
 * A4), and every Corp main decision on a tagged board with a trash open (A3). Measurement only.
 *
 * Trees (RULE-SCRIPT-RULES: the tree that plays the source game is never asked or cleared):
 *   S  plays each deal: `src` and `scripts` of REF (this checkout's when REF is empty), through its own
 *      scripts/lossLog.ts playLogged, exactly as scripts/corp-losses.ts plays a batch deal (so the alarms, the opening
 *      audit and every tracker run as they did in the batch). Its AlarmTracker is wrapped to read each step and each Corp
 *      turn's start and end (read only).
 *   A  asks: `src` of ASKREF (default REF), a separate module instance. At each watched decision it decides on a
 *      structuredClone with a fresh Normal agent given the playing agent's fields, caches cleared, and reads the parts.
 *
 *   npx vite-node scripts/f127-tag-carry/trace.ts -- POOL=seb REF=<sha> ASK=1 DEALS=1251 STOP_TURN=15
 * POOL: seb (DECKS=runner=lib-seb, NRDB, g10), g1 (shipped decks, g1), nrdb (DECKS=vp-,lib-, NRDB, g1); comma list.
 * GAMES / GAME_FROM override the pool's games. SHARD=k/n plays every n-th deal (corp-losses' order). One JSON line per
 * record on stdout: game, corpTurn, runnerKept, corpAsk, err. Summed by scripts/f127-tag-carry/sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ensureCommit } from '../corp-owed/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const i = kv.indexOf('=');
  process.env[kv.slice(0, i)] = kv.slice(i + 1);
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const REF = process.env.REF ?? '';
const ASKREF = process.env.ASKREF ?? REF;
const ASK = process.env.ASK === '1';
const POOLS = (process.env.POOL ?? 'seb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const STOP_TURN = Number(process.env.STOP_TURN ?? 0);
const PLAIN = process.env.PLAIN === '1';
/** ALL_OPEN=1: every Runner turn with a removal open is read, not only those that end tagged (one board's read). */
const ALL_OPEN = process.env.ALL_OPEN === '1';
const MAX_ASK = Number(process.env.MAX_ASK ?? 80);
const MAX_MS = Number(process.env.MAX_MS ?? Infinity);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f127-tag-carry', String(shard));
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));

/** A tree: `src` and `scripts` of a commit (or this checkout), extracted into `dir` (absolute: one module instance a file). */
function makeTree(dir: string, ref: string, withScripts: boolean): string {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const parts = withScripts ? 'src scripts' : 'src';
  if (ref) {
    ensureCommit(ref);
    execSync(`git archive ${ref} ${parts} | tar -x -C ${dir}`);
  } else for (const p of parts.split(' ')) cpSync(p, join(dir, p), { recursive: true });
  return dir;
}

/** Static imports in order through one entry file (scripts/corp-owed/trees.ts loadTree: vite-node and circular graphs). */
async function load(dir: string, modules: [string, string][]): Promise<any> {
  const entry = join(dir, '__f127.ts');
  writeFileSync(entry, modules.map(([n, p]) => `export * as ${n} from '${p}';`).join('\n') + '\n');
  return import(/* @vite-ignore */ entry);
}

const S_MODULES: [string, string][] = [
  ['ai', './src/ai/index'],
  ['core', './src/core/index'],
  ['decks', './src/data/decks'],
  ['vm', './src/ai/valueModel'],
  ['basic', './src/core/engine/actions/basic'],
  ['log', './scripts/lossLog'],
  ['alarms', './scripts/alarms'],
  ['po', './src/ai/playout'],
  ['nsg', './scripts/nsg-sample-decks'],
  ['nrdb', './scripts/nrdb-test-decks'],
];
const A_MODULES: [string, string][] = [
  ['ai', './src/ai/index'],
  ['po', './src/ai/playout'],
  ['core', './src/core/index'],
  ['ev', './src/ai/evaluate'],
  ['hv', './src/ai/handValues'],
  ['vm', './src/ai/valueModel'],
  ['fx', './src/ai/effectValues'],
  ['iv', './src/ai/iceValues'],
  ['tm', './src/ai/threatModel'],
  ['pricing', './src/ai/pricing'],
  ['prompts', './src/ai/prompts'],
  ['tp', './src/ai/turnPlanner'],
  ['diag', './src/ai/diagnostics'],
  ['win', './src/ai/winNow'],
  ['income', './src/ai/incomeLine'],
  ['placement', './src/ai/corp/placement'],
  ['lines', './src/ai/corp/lines'],
  ['rezMoney', './src/ai/corp/rezMoney'],
  ['basic', './src/core/engine/actions/basic'],
];

let S: any;
let A: any;
let diag: any;
const clearA = () => {
  A.hv.clearHandCaches?.();
  A.fx.clearDamageThreats?.();
  A.tm.clearThreatCaches?.();
  A.vm.clearBuildTargets?.();
  A.iv.clearDeckShares?.();
  A.vm.valueLoops?.clear();
};

// ---- the agent's fields onto a fresh asking agent (scripts/value-b5/moves.ts) ----
const classInstance = (v: any) => v && typeof v === 'object' && !(v instanceof Map) && !(v instanceof Set) && !Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype;
function fieldsOf(agent: any): any {
  const o: any = {};
  for (const k of Object.keys(agent ?? {})) {
    const v = agent[k];
    if (typeof v === 'function') continue;
    o[k] = classInstance(v) ? { ...v } : v;
  }
  return structuredClone(o);
}
function copySnap(from: any, to: any) {
  for (const k of Object.keys(from ?? {})) {
    const v = structuredClone(from[k]);
    if (classInstance(to[k]) && v && typeof v === 'object') Object.assign(to[k], v);
    else to[k] = v;
  }
}

const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x === Infinity ? 'inf' : x === -Infinity ? '-inf' : 'nan');
const titleOf = (s: any, id?: string) => {
  if (!id) return '';
  const c = A.core.findCardAnywhere?.(s, id);
  return c ? A.core.cardDef(c).title : id;
};
/** An action in a few words: type and the card's title (and the server). */
function short(s: any, a: any): string {
  if (!a) return 'none';
  const card = a.cardInstanceId ? `:${titleOf(s, a.cardInstanceId)}` : '';
  const server = a.targetServerId ? `@${a.targetServerId}` : a.asNewRemote ? '@new' : '';
  return `${a.type}${card}${server}`;
}
const same = (x: any, y: any) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

function boardOf(s: any) {
  const r = s.runner;
  const c = s.corp;
  const t = (x: any) => S.core.cardDef(x).title;
  return {
    T: s.turnNumber,
    runner: `${r.clicks}c ${r.credits}cr ${r.score}pt tags ${r.tags} grip ${r.grip.length}; res: ${r.rig.resources.map(t).join(', ')}; prog: ${r.rig.programs.map(t).join(', ')}; hw: ${r.rig.hardware.map(t).join(', ')}`,
    corp: `${c.clicks}c ${c.credits}cr ${c.score}pt hq ${c.hq.length}`,
  };
}

/** Inside the asking tree's decision frame for `side` on `state`. */
const inFrame = <T>(side: 'corp' | 'runner', state: any, fn: () => T): T => A.pricing.asSide(side, () => A.hv.inDecision(state, side, fn));

/** The tag clock's numbers on a board, in A: worth of the tags held (both views), perTurn at skip 0 and 1. */
function clockOn(s: any) {
  const o: any = { tags: s.runner.tags, active: s.activePlayer, clicks: s.runner.clicks, credits: s.runner.credits };
  for (const v of ['runner', 'corp'] as const) {
    const st = structuredClone(s);
    inFrame(v, st, () => {
      o[`worth_${v}`] = r2(A.ev.tagsWorth(st, v));
      o[`per0_${v}`] = r2(A.ev.tagLossPerTurn(st, v, 0));
      o[`per1_${v}`] = r2(A.ev.tagLossPerTurn(st, v, 1));
    });
  }
  return o;
}

/**
 * A4: perTurn on the Runner-turn board against the next Corp-turn-start board, one input at a time: each hybrid is the
 * Runner-turn board with one part taken from the Corp-turn board (the Corp's credits, HQ, the rig, the clicks/active
 * side that sets `skip` and `stuck`).
 */
function inputsSplit(runnerBoard: any, corpBoard: any) {
  const o: any = {};
  for (const v of ['runner', 'corp'] as const) {
    const per = (st: any, skip: number) => inFrame(v, st, () => A.ev.tagLossPerTurn(st, v, skip));
    const base = structuredClone(runnerBoard);
    const next = structuredClone(corpBoard);
    const credits = structuredClone(runnerBoard);
    credits.corp.credits = corpBoard.corp.credits;
    const hq = structuredClone(runnerBoard);
    hq.corp.hq = structuredClone(corpBoard.corp.hq);
    const rig = structuredClone(runnerBoard);
    rig.runner.rig = structuredClone(corpBoard.runner.rig);
    const nextSkip = corpBoard.corp.clicks >= 1 && corpBoard.corp.credits >= 2 ? 1 : 0;
    o[v] = { runnerBoard: r2(per(base, 0)), corpBoard: r2(per(next, nextSkip)), corpBoardSkip0: r2(per(structuredClone(corpBoard), 0)), credits: r2(per(credits, 0)), hq: r2(per(hq, 0)), rig: r2(per(rig, 0)), skip: r2(per(structuredClone(runnerBoard), nextSkip)), nextSkip };
    o[v].corpCredits = [runnerBoard.corp.credits, corpBoard.corp.credits];
    o[v].hqSize = [runnerBoard.corp.hq.length, corpBoard.corp.hq.length];
  }
  return o;
}

/** The Runner's decision asked in A: the ranking, REMOVE_TAG's score and rank, the planner's candidates, the clock. */
function askRunner(s: any, agentS: any) {
  clearA();
  const agent: any = A.ai.createAgent('runner', 'normal');
  copySnap(fieldsOf(agentS), agent);
  const st = structuredClone(s);
  let ranked: any[] | null = null;
  const rank = agent.rankMainActions.bind(agent);
  agent.rankMainActions = (x: any, l: any) => (ranked = rank(x, l));
  const cands: any[] = [];
  diag.onCandidates = (side: string, values: number[], actions: any[]) => side === 'runner' && cands.push({ values, actions });
  const t0 = Date.now();
  const chosen = agent.chooseAction(st);
  diag.onCandidates = undefined;
  const ms = Date.now() - t0;
  const list = (ranked ?? []) as any[];
  const removeAt = list.findIndex(r => r.action.type === 'REMOVE_TAG');
  const remove = removeAt >= 0 ? list[removeAt] : null;
  const chosenAt = list.findIndex(r => same(r.action, chosen));
  const plan = cands[cands.length - 1];
  // The clock on the board before, after the chosen move and after a removal, on the Runner's own view (the ranking's)
  const clock: any = {};
  const view = A.tp.runnerDecisionView ? A.tp.runnerDecisionView(structuredClone(s), agent.memory) : structuredClone(s);
  inFrame('runner', view, () => {
    // Each rig card's term (the rig's worth with it, less without it): which cards' terms the chosen move and a removal move
    const terms = (st: any) => {
      const all = A.ev.runnerRigValue(st);
      const o: Record<string, number> = {};
      for (const k of ['programs', 'hardware', 'resources'])
        for (const c of st.runner.rig[k]) {
          const less = { ...st, runner: { ...st.runner, rig: { ...st.runner.rig, [k]: st.runner.rig[k].filter((x: any) => x !== c) } } };
          o[c.instanceId] = all - A.ev.runnerRigValue(less);
        }
      return o;
    };
    const t0 = terms(view);
    const moved = (st: any) => {
      const t1 = terms(st);
      const o: Record<string, number> = {};
      for (const id of new Set([...Object.keys(t0), ...Object.keys(t1)])) {
        const d = (t1[id] ?? 0) - (t0[id] ?? 0);
        if (Math.abs(d) > 0.05) o[titleOf(view, id)] = r2(d);
      }
      return o;
    };
    clock.tagTaken = A.ev.tagTaken ? r2(A.ev.tagTaken(view)) : null;
    clock.tagRemoved = A.ev.tagRemoved ? r2(A.ev.tagRemoved(view)) : null;
    clock.now = r2(A.ev.tagsWorth(view, 'runner'));
    clock.per0 = r2(A.ev.tagLossPerTurn(view, 'runner', 0));
    const afterChosen = A.prompts.simulate(view, chosen);
    if (afterChosen) {
      clock.afterChosen = r2(A.ev.tagsWorth(afterChosen, 'runner'));
      clock.stuckAfterChosen = !(afterChosen.activePlayer === 'runner' && afterChosen.runner.clicks >= 1 && afterChosen.runner.credits >= 2);
      clock.evalChosen = r2(A.ev.evaluate(afterChosen, 'runner') - A.ev.evaluate(view, 'runner'));
      clock.termsChosen = moved(afterChosen);
      if (afterChosen.runner.tags > 0 && A.ev.tagRemoved) clock.tagRemovedAfterChosen = r2(A.ev.tagRemoved(afterChosen));
      if (A.ev.tagTaken) clock.tagTakenAfterChosen = r2(A.ev.tagTaken(afterChosen));
    }
    if (remove) {
      const afterRemove = A.prompts.simulate(view, remove.action);
      if (afterRemove) {
        clock.afterRemove = r2(A.ev.tagsWorth(afterRemove, 'runner'));
        clock.evalRemove = r2(A.ev.evaluate(afterRemove, 'runner') - A.ev.evaluate(view, 'runner'));
        clock.termsRemove = moved(afterRemove);
      }
    }
  });
  return {
    board: boardOf(s),
    s: structuredClone(s),
    ms,
    chosen: short(s, chosen),
    chosenRaw: chosen,
    chosenScore: chosenAt >= 0 ? r2(list[chosenAt].score) : null,
    chosenRank: chosenAt,
    removeScore: remove ? r2(remove.score) : null,
    removeRank: removeAt,
    top: list.slice(0, 6).map(r => [short(s, r.action), r2(r.score)]),
    planner: plan ? { n: plan.actions.length, best: short(s, plan.actions[plan.values.indexOf(Math.max(...plan.values))]), removeIn: plan.actions.some((a: any) => a.type === 'REMOVE_TAG'), removeValue: r2(plan.values[plan.actions.findIndex((a: any) => a.type === 'REMOVE_TAG')] ?? NaN), chosenValue: r2(plan.values[plan.actions.findIndex((a: any) => same(a, chosen))] ?? NaN), bestValue: r2(Math.max(...plan.values)) } : null,
    clock,
  };
}

/** The Corp's resolved board after a move (corp/candidates.ts resolved: its own prompts followed three steps). */
function resolvedCorp(st: any, a: any) {
  let after = A.prompts.simulate(st, a);
  for (let i = 0; after && i < 3 && A.core.activePrompt(after)?.side === 'corp'; i++) {
    const next = A.prompts.simulate(after, A.prompts.answerPrompt(after, 'corp'));
    if (!next) break;
    after = next;
  }
  return after;
}

/** The Corp's decision asked in A: the counted questions, the order with every trash's line and parts, the planner. */
function askCorp(s: any, agentS: any) {
  clearA();
  const agent: any = A.ai.createAgent('corp', 'normal');
  copySnap(fieldsOf(agentS), agent);
  const held = structuredClone(agent.memory?.heldLine ?? null);
  const st = structuredClone(s);
  let ranked: any[] | null = null;
  const rank = agent.rankMainActions.bind(agent);
  agent.rankMainActions = (x: any, l?: any, h?: any) => {
    const r = rank(x, l, h);
    if (!ranked) ranked = r;
    return r;
  };
  const cands: any[] = [];
  diag.onCandidates = (side: string, values: number[], actions: any[]) => side === 'corp' && cands.push({ values, actions });
  const t0 = Date.now();
  const chosen = agent.chooseAction(st);
  diag.onCandidates = undefined;
  const ms = Date.now() - t0;
  const list = (ranked ?? []) as any[];
  const plan = cands[cands.length - 1];
  const planBest = plan ? plan.actions[plan.values.indexOf(Math.max(...plan.values))] : null;
  // The counted questions on the deciding Corp's view (corp/core.ts decideIn), read again
  const view = A.tp.corpDecisionView(structuredClone(s));
  const q: any = {};
  const trashes: any[] = [];
  inFrame('corp', view, () => {
    q.win = short(s, A.win.winNowAction(view));
    const score = A.win.scoreNowPlan(view);
    q.scoreNow = score ? short(s, score.first) : 'none';
    q.later = short(s, A.lines.heldLaterStep(view, held));
    q.lineStep = short(s, A.placement.lineStep(view, held ? structuredClone(held) : null));
    q.money = short(s, A.income.moneyPick(view, planBest ?? list[0]?.action));
    // Every trash the engine offers: its order entry and the parts of its play value (corp/candidates.ts play, line 1)
    const corp = view.corp;
    const legal = A.core.getLegalActions(s, 'corp');
    const before = A.ev.evaluate(view, 'corp');
    const credit = legal.find((a: any) => a.type === 'GAIN_CREDIT');
    const creditAfter = credit ? resolvedCorp(view, credit) : null;
    const creditValue = creditAfter ? A.ev.evaluate(creditAfter, 'corp') - before : 0;
    const keep = A.rezMoney.rezMoney(view).keep;
    const clockBefore = A.ev.tagsWorth(view, 'corp');
    for (const a of legal.filter((x: any) => x.type === 'TRASH_RESOURCE')) {
      const resource = view.runner.rig.resources.find((c: any) => c.instanceId === a.cardInstanceId);
      const k = resource ? A.basic.resourceTrashHqCost(view, resource) : 0;
      const size = corp.hq.length;
      const hqPart = resource && k > 0 && A.pricing.plan().hqTrashCost ? A.ev.handValue(size, corp.handSizeLimit, 'corp') - A.ev.handValue(size - k, corp.handSizeLimit, 'corp') - A.ev.hqTrashCardsLoss(view, resource) : 0;
      const after = resolvedCorp(view, a);
      const v = after ? A.ev.evaluate(after, 'corp') - before : NaN;
      const clicks = after ? corp.clicks - after.corp.clicks : 0;
      const creditTest = v + hqPart <= Math.max(0, clicks) * creditValue;
      const keepTest = !!after && after.corp.credits < keep && after.corp.credits < corp.credits;
      const at = list.findIndex(r => same(r.action, a));
      trashes.push({
        resource: resource ? A.core.cardDef(resource).title : a.cardInstanceId,
        hqCost: k,
        v: r2(v),
        hqPart: r2(hqPart),
        play: r2(v + hqPart),
        creditValue: r2(creditValue),
        keep,
        creditsAfter: after?.corp.credits ?? null,
        behindCredit: creditTest,
        behindKeep: keepTest,
        orderAt: at,
        orderLine: at >= 0 ? list[at].line : null,
        orderBehind: at >= 0 ? list[at].behind : null,
        tagFirst: at >= 0 ? !!list[at].tagFirst : false,
        inPlanner: plan ? plan.actions.some((x: any) => same(x, a)) : null,
        plannerValue: plan ? r2(plan.values[plan.actions.findIndex((x: any) => same(x, a))] ?? NaN) : null,
        clockBefore: r2(clockBefore),
        clockAfter: after ? r2(A.ev.tagsWorth(after, 'corp')) : null,
        runnerTagsAfter: after?.runner.tags ?? null,
      });
    }
    const chosenAfter = A.core.activePrompt(view) ? null : resolvedCorp(view, chosen);
    q.chosenV = chosenAfter ? r2(A.ev.evaluate(chosenAfter, 'corp') - before) : null;
  });
  const chosenAt = list.findIndex(r => same(r.action, chosen));
  return {
    board: boardOf(s),
    ms,
    chosen: short(s, chosen),
    chosenRaw: chosen,
    chosenAt,
    chosenLine: chosenAt >= 0 ? list[chosenAt].line : null,
    top: list.slice(0, 8).map(r => [short(s, r.action), r.line, r.behind ? 'b' : '']),
    planner: plan ? { n: plan.actions.length, best: short(s, planBest), values: plan.actions.map((a: any, i: number) => [short(s, a), r2(plan.values[i])]) } : null,
    q,
    trashes,
  };
}

// ---- the game: what the wrapped AlarmTracker and the watched agents see ----
interface Game {
  seed: number;
  pool: string;
  corpTurns: any[];
  runnerTurn: { turn: number; tagsStart: number; open: number; removals: number; asks: any[]; lastOpen: any | null } | null;
  pendingKept: { row: any; asks: any[]; lastOpen: any } | null;
  corpAsks: any[];
  corpRow: any | null;
  asked: { corp: number; runner: number };
}
let G: Game | null = null;

function startRunnerTurn(s: any) {
  if (!G) return;
  G.runnerTurn = { turn: s.turnNumber, tagsStart: s.runner.tags, open: 0, removals: 0, asks: [], lastOpen: null };
}

function onStep(before: any, after: any, action: any) {
  if (!G) return;
  if (after.activePlayer === 'runner' && G.runnerTurn?.turn !== after.turnNumber) startRunnerTurn(after);
  if (before.activePlayer === 'runner' && action?.type === 'REMOVE_TAG' && G.runnerTurn) G.runnerTurn.removals++;
  if (before.activePlayer === 'runner' && after.activePlayer === 'corp' && G.runnerTurn) {
    const t = G.runnerTurn;
    const row = { kind: 'runnerTurn', seed: G.seed, pool: G.pool, T: t.turn, tagsStart: t.tagsStart, tagsEnd: after.runner.tags, open: t.open, removals: t.removals, resources: after.runner.rig.resources.length };
    if ((after.runner.tags > 0 || ALL_OPEN) && t.open > 0) G.pendingKept = { row, asks: t.asks, lastOpen: t.lastOpen };
    out(row);
    G.runnerTurn = null;
  }
}

function onCorpStart(s: any) {
  if (!G) return;
  const res = s.runner.rig.resources;
  const hqCosts = res.map((r: any) => S.basic.resourceTrashHqCost(s, r));
  const payableNoHq = s.runner.tags > 0 && res.length > 0 && s.corp.credits >= 2 && s.corp.clicks >= 1;
  G.corpRow = {
    kind: 'corpTurn',
    seed: G.seed,
    pool: G.pool,
    T: s.turnNumber,
    tagsStart: s.runner.tags,
    resources: res.length,
    credits: s.corp.credits,
    clicks: s.corp.clicks,
    hq: s.corp.hq.length,
    hqCosts,
    payableNoHq,
    payable: payableNoHq && hqCosts.some((k: number) => k <= s.corp.hq.length),
    hqCostAny: hqCosts.some((k: number) => k > 0),
    trashes: 0,
  };
  G.corpAsks = [];
  // A2/A4: the Runner turn before ended tagged with a removal open: its asks with the clock on this board
  if (G.pendingKept) {
    const k = G.pendingKept;
    G.pendingKept = null;
    if (ASK && k.lastOpen) {
      try {
        const next = clockOn(s);
        const split = inputsSplit(k.lastOpen.s, s);
        // DUMP=1: the last open board and the next Corp-turn board as JSON in OUT_DIR (a local deep read of one board)
        if (process.env.DUMP === '1') writeFileSync(join(process.env.OUT_DIR ?? '.', `kept-${G.seed}-T${k.row.T}.json`), JSON.stringify({ runner: k.lastOpen.s, corp: s }));
        out({ ...k.row, kind: 'runnerKept', next, split, asks: k.asks.map(a => ({ ...a, s: undefined, chosenRaw: undefined })) });
      } catch (e) {
        out({ kind: 'err', where: 'runnerKept', seed: G.seed, T: k.row.T, error: (e as Error).stack?.slice(0, 400) });
      }
    }
  }
}

function onCorpEnd(after: any, tracker: any, fired: boolean) {
  if (!G || !G.corpRow) return;
  const row = { ...G.corpRow, tagsEnd: after.runner.tags, used: !!tracker.corpTurnUsedTags, idle: tracker.corpTurnIdleClicks, alarm: fired };
  out(row);
  if (ASK && G.corpAsks.length && row.tagsStart > 0) out({ kind: 'corpAsk', seed: G.seed, pool: G.pool, T: row.T, alarm: fired, used: row.used, hqCostAny: row.hqCostAny, asks: G.corpAsks });
  G.corpRow = null;
  G.corpAsks = [];
}

/** A board the Runner could clear a tag on (REMOVE_TAG: the basic action, a click and 2 credits), read before it decides. */
const runnerOpen = (s: any) => s.runner.tags > 0 && s.runner.clicks >= 1 && s.runner.credits >= 2;
/** A Corp main decision with the Runner tagged and a trash the Corp has the click and 2 credits for. */
const corpOpen = (s: any) => s.turnStep?.kind !== 'corp_turn_start' && s.runner.tags > 0 && s.corp.clicks >= 1 && s.corp.credits >= 2 && s.runner.rig.resources.length > 0;

function decide(side: 'corp' | 'runner', method: string, s: any, agent: any, own: () => any) {
  const main = !!G && method === 'chooseAction' && !s.activeRun && !s.pendingPrompts.length && s.activePlayer === side;
  if (!main) return own();
  const g = G!;
  const watchR = side === 'runner' && runnerOpen(s) && !!g.runnerTurn;
  const watchC = side === 'corp' && ASK && corpOpen(s) && g.asked.corp < MAX_ASK;
  const askR = watchR && ASK && g.asked.runner < MAX_ASK;
  // The playing agent's fields as this decision starts (the asking agent starts from them)
  const snap = askR || watchC ? fieldsOf(agent) : null;
  const action = own();
  try {
    if (watchR) {
      g.runnerTurn!.open++;
      if (askR) {
        g.asked.runner++;
        const a: any = askRunner(s, snap);
        a.played = short(s, action);
        a.reproduced = same(a.chosenRaw, action);
        g.runnerTurn!.asks.push(a);
        g.runnerTurn!.lastOpen = a;
      } else g.runnerTurn!.lastOpen = { s: structuredClone(s) };
    }
    if (watchC) {
      g.asked.corp++;
      const a: any = askCorp(s, snap);
      a.played = short(s, action);
      a.reproduced = same(a.chosenRaw, action);
      delete a.chosenRaw;
      g.corpAsks.push(a);
    }
    if (side === 'corp' && action?.type === 'TRASH_RESOURCE' && g.corpRow) g.corpRow.trashes++;
  } catch (e) {
    out({ kind: 'err', where: `ask ${side}`, seed: g.seed, T: s.turnNumber, error: (e as Error).stack?.slice(0, 600) });
  }
  return action;
}

/** The playing agent, watched (scripts/value-b5/moves.ts): its methods run as they are; decide() reads around them. */
function watched(side: 'corp' | 'runner', agent: any) {
  return new Proxy(agent, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (prop !== 'chooseAction' && prop !== 'chooseRez' && prop !== 'chooseOffTurn') return v;
      return (s: any, ...rest: unknown[]) => decide(side, prop as string, s, target, () => v.apply(target, [s, ...rest]));
    },
  });
}

function wrapTracker() {
  const P = S.alarms.AlarmTracker.prototype;
  const step0 = P.step;
  P.step = function (this: any, before: any, after: any, action: any) {
    // Read first: the step's own startCorpTurn (inside step0) then finds the Runner turn that just ended
    onStep(before, after, action);
    const r = step0.call(this, before, after, action);
    if (STOP_TURN && after.turnNumber >= STOP_TURN) throw new Error(`STOP_TURN ${STOP_TURN}`);
    return r;
  };
  const start0 = P.startCorpTurn;
  P.startCorpTurn = function (this: any, s: any) {
    onCorpStart(s);
    return start0.call(this, s);
  };
  const end0 = P.endCorpTurn;
  P.endCorpTurn = function (this: any, after: any) {
    const n = this.alarms.length;
    const used = this.corpTurnUsedTags;
    const idle = this.corpTurnIdleClicks;
    const r = end0.call(this, after);
    const fired = this.alarms.slice(n).some((a: any) => a.kind === 'tag not used');
    onCorpEnd(after, { corpTurnUsedTags: used, corpTurnIdleClicks: idle }, fired);
    return r;
  };
}

const POOL_SETTINGS: Record<string, { decks: string; nrdb: boolean; games: number }> = {
  seb: { decks: 'runner=lib-seb', nrdb: true, games: 10 },
  g1: { decks: '', nrdb: false, games: 1 },
  nrdb: { decks: 'vp-,lib-', nrdb: true, games: 1 },
};

/** The deals of a pool in corp-losses.ts's order: [seed, corp deck, runner deck]. */
function dealsOf(pool: string): [number, any, any][] {
  const set = POOL_SETTINGS[pool];
  if (!set) throw new Error(`unknown pool ${pool}`);
  const games = Number(process.env.GAMES ?? set.games);
  const from = Number(process.env.GAME_FROM ?? 0);
  const DECKS = [...S.nsg.ALL_DECKS, ...(set.nrdb ? S.nrdb.NRDB_TEST_DECKS : [])];
  const entries = set.decks.split(',').filter(Boolean);
  const prefixes = (side: string) => {
    const own = entries.filter(e => e.startsWith(side + '=')).map(e => e.slice(side.length + 1));
    return own.length ? own : entries.filter(e => !e.includes('='));
  };
  const inPool = (side: string, id: string) => {
    const p = prefixes(side);
    return p.length === 0 || p.some(x => id.startsWith(x));
  };
  const corp = DECKS.filter((d: any) => d.side === 'corp' && inPool('corp', d.id));
  const runner = DECKS.filter((d: any) => d.side === 'runner' && inPool('runner', d.id));
  const stride = Math.max(10, games);
  const list: [number, any, any][] = [];
  let pairing = 0;
  for (const c of corp)
    for (const r of runner) {
      pairing++;
      for (let g = from; g < games; g++) list.push([1000 + (pairing - 1) * stride + g + 1, c, r]);
    }
  return list;
}

function play(pool: string, seed: number, c: any, r: any) {
  const t0 = Date.now();
  G = { seed, pool, corpTurns: [], runnerTurn: null, pendingKept: null, corpAsks: [], corpRow: null, asked: { corp: 0, runner: 0 } };
  S.vm.valueLoops.clear();
  let record: any;
  try {
    const start = S.core.createInitialGameState(S.decks.deckGameSetup(seed, c, r));
    const agents = { corp: watched('corp', S.ai.createAgent('corp', 'normal', {})), runner: watched('runner', S.ai.createAgent('runner', 'normal', {})) };
    if (PLAIN) {
      // PLAIN=1: a bare GameRunner (scripts/value-b5/moves.ts plays this way) with an AlarmTracker beside it, no other tracker
      const g = new S.po.GameRunner(start, agents);
      const tracker = new S.alarms.AlarmTracker();
      for (let j = 0; j < 4000 && g.state.turnNumber <= 80; j++) {
        const before = g.state;
        if (!g.step()) break;
        tracker.step(before, g.state, g.last ?? undefined);
      }
      record = { winner: g.state.winner, alarms: tracker.alarms, money: {} };
    } else record = S.log.playLogged(start, agents, { corp: c.name, runner: r.name });
  } catch (e) {
    const msg = (e as Error).message;
    out({ kind: msg.startsWith('STOP_TURN') ? 'stopped' : 'err', where: 'game', seed, error: (e as Error).stack?.slice(0, 600) });
    G = null;
    return;
  }
  out({
    kind: 'game',
    pool,
    seed,
    corpDeck: c.name,
    runnerDeck: r.name,
    winner: record.winner,
    cr: record.money?.creditsAtTurnStart,
    sc: record.money?.scoreAtTurnStart,
    alarms: (record.alarms ?? []).filter((a: any) => a.kind === 'tag not used').map((a: any) => a.turn),
    asked: G.asked,
    ms: Date.now() - t0,
  });
  G = null;
}

async function main() {
  const started = Date.now();
  const sDir = makeTree(join(root, 'S'), REF, true);
  S = await load(sDir, S_MODULES);
  if (ASK) {
    const aDir = makeTree(join(root, 'A'), ASKREF, false);
    A = await load(aDir, A_MODULES);
    diag = A.diag.installDiagnostics();
  }
  wrapTracker();
  const list = POOLS.flatMap(pool => dealsOf(pool).map(d => ({ pool, d })));
  let k = -1;
  for (const { pool, d } of list) {
    if (DEALS.length && !DEALS.includes(d[0])) continue;
    k++;
    if (k % shards !== shard) continue;
    if (Date.now() - started > MAX_MS) {
      out({ kind: 'skipped', pool, seed: d[0] });
      continue;
    }
    play(pool, ...d);
  }
  out({ kind: 's', shard, ref: REF, askRef: ASKREF, ms: Date.now() - started });
}
main().catch(err => {
  console.error(err);
  process.exit(1);
});
