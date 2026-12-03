/**
 * R-C2 Part 2a step 1 (brief netrunner-ai/runner-rework/briefs/rc2-part2a-one-scale.md rev 1, S7): predict, before the
 * build, the people's readings and the HQ runs under 2a. A local re-read of rankings, not a batch: each board's ranking is
 * asked once on today's tree (rc2/trees.ts HOOKS: the `rank` hook hands over the rows as ranked) and the run and run-event
 * rows are re-priced in the hook on rev 1's row (S1, S2, S3):
 *   row = W1 + p.clicks + evaluate(B1) - evaluate(B0)
 * with W1 the row's walk worth (one LINED ask), p.clicks its click part, n = 1 + startClicks - end.clicks (the count),
 * B0 the board before, B1 the board the walk was asked on less n clicks (clamped at 0, counted): the view for a plain run,
 * paidView for the server-prompt and run-begun rows; spendCost and RUNNER_TERMS.runCard out of the event rows; the nudge
 * and Jailbreak's draws kept. Window of Opportunity's rows are left as ranked (counted). Rows the walk refuses or W2's
 * filter drops stay minus infinity; a LINED ask with no parts leaves the row as ranked.
 *
 * Sources: POOL=human (the person-as-Runner files, the R0 set and the new set apart): per main board the person's move in
 * the top four (finite, END_TURN out) and the first row's kind, today and under 2a; POOL=batch,nrdb (self-play deals played
 * by today's tree): per playing-Runner main board, the first row's kind and whether it is an HQ run, today and under 2a, with
 * whether HQ holds an agenda (true state). Summed by part2a-predict-sum.mjs.
 *   ARGS="POOL=human" npx vite-node scripts/archive/runner-rework/rc2/part2a-predict.ts
 *   SHARD=0/4 npx vite-node scripts/archive/runner-rework/rc2/part2a-predict.ts -- POOL=batch DEALS=1001,1011
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { HOOKS, type Tree, loadTree, makeTree } from '../../../runner-rework/rc2/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
/** BOARDS=src:j,... (people only): those boards alone, each with its rows today and under 2a and the run rows' parts (kind 'detail'). */
const BOARDS = new Set((process.env.BOARDS ?? '').split(',').filter(Boolean));
const parts: Map<number, Record<string, number>> = new Map();
/** N1=1 (bar 4, R-162): each plain run row with n > 1 on people's boards, its row today and under 2a and the board difference with the Corp's side of it (cIce) apart (kind 'n1'). */
const N1 = process.env.N1 === '1';
let cur = '';
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const root = process.env.TROOT ?? join(tmpdir(), `rc2p2a-${shard}-${process.pid}`);
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const r3 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : String(x));
const WINDOW = '34077';
type Deal = { seed: number; corpDeck: string; runnerDeck: string };

let S: Tree;
let E: Tree;
const G = globalThis as any;
let want: ((rows: any[], scores: number[], meta: any) => void) | null = null;
let inHook = false;
G.__rc2 = (_tag: string, agent: any, state: any, view: any, before: number, rows: any[], asks: any[]) => {
  if (!want || inHook) return;
  inHook = true;
  try {
    const meta = { n1: 0, clamps: 0, window: 0, noParts: 0, events: 0 };
    want(rows, reprice(agent, state, view, before, rows, asks, meta), meta);
  } finally {
    inHook = false;
  }
};

const sameAction = (x: any, y: any) => x && y && x.type === y.type && (x.cardInstanceId ?? '') === (y.cardInstanceId ?? '') && (x.targetServerId ?? '') === (y.targetServerId ?? '') && (x.abilityIndex ?? '') === (y.abilityIndex ?? '') && (x.hostInstanceId ?? '') === (y.hostInstanceId ?? '') && JSON.stringify(x.trashFirst ?? []) === JSON.stringify(y.trashFirst ?? []);
const isServerPrompt = (s: any) => {
  const p = S.core.activePrompt(s);
  return p?.kind === 'effect_choice' && p.side === 'runner' && p.options.length > 0 && p.options.every((o: any) => s.corp.servers[o.id]);
};
const isMainBoard = (s: any): boolean => !s.winner && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && S.core.actingSide(s) === 'runner' && (!s.priority || s.priority.holder === s.activePlayer) && s.runner.clicks > 0;
/** A move's kind (part0.ts kindOf: a card or ability that starts a run is a run). */
function kindOf(s: any, a: any): string {
  if (!a) return 'none';
  const k: Record<string, string> = { INITIATE_RUN: 'run', GAIN_CREDIT: 'credit', DRAW_CARD: 'draw', REMOVE_TAG: 'tag', END_TURN: 'end', INSTALL_CARD: 'install' };
  if (k[a.type]) return k[a.type];
  if (a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'USE_ABILITY') {
    try {
      const after = S.core.executeAction(structuredClone(s), a);
      if ((after.activeRun && !s.activeRun) || isServerPrompt(after)) return 'run';
      if (after.runner.credits > s.runner.credits) return a.type === 'USE_ABILITY' ? 'abilityMoney' : 'eventMoney';
    } catch {
      /* kind by type */
    }
    return a.type === 'USE_ABILITY' ? 'ability' : 'event';
  }
  return 'other';
}
/** The run's server of a run row (a plain run's target; a run event's begun or ranked server), or null. */
const hqRun = (s: any, a: any) => a?.type === 'INITIATE_RUN' && a.targetServerId === 'hq';

/** Rev 1's row for each run and run-event row of the ranking; every other row as ranked. */
function reprice(agent: any, state: any, view: any, before: number, rows: any[], asks: any[], meta: any): number[] {
  const M = E.m;
  const ev = M['ai/evaluate.ts'];
  const runLine = M['ai/runner/runLine.ts'].runLine;
  const prompts = M['ai/prompts.ts'];
  const rai = M['ai/runnerAI.ts'];
  const runs = M['ai/runs.ts'];
  const syn = M['ai/synergy.ts'];
  const memory = agent.knownCards();
  const wary = !!agent.synergy && syn.tuning.wary;
  const evalR = (s: any) => ev.evaluate(s, 'runner');
  const less = (b: any, n: number) => {
    if (n > b.runner.clicks) meta.clamps++;
    return { ...b, runner: { ...b.runner, clicks: Math.max(0, b.runner.clicks - n) } };
  };
  const memo = new Map<number, number>();
  return rows.map((row: any) => {
    const action = row.action;
    if (!Number.isFinite(row.score)) return row.score;
    if (action.type === 'INITIATE_RUN') {
      const ask = asks.find((x: any) => x.server === action.targetServerId);
      if (!ask) return row.score;
      const a = runLine(view, action.targetServerId, ask.options);
      if (a.refused || !a.parts || !a.end || a.startClicks === undefined) {
        meta.noParts++;
        return row.score;
      }
      const n = 1 + a.startClicks - a.end.clicks;
      if (n > 1) meta.n1++;
      let e1 = memo.get(n);
      if (e1 === undefined) memo.set(n, (e1 = evalR(less(view, n))));
      if (BOARDS.size) parts.set(rows.indexOf(row), { w1: row.score, clicks: a.parts.clicks, n, board: e1 - before, breach: a.parts.breach, money: a.parts.money });
      if (N1 && n > 1) {
        const corp = (b: any) => -ev.sideStrength(b, 'corp', 'runner');
        const b1 = Math.max(0, view.runner.clicks - n);
        out({ kind: 'n1', src: cur, server: action.targetServerId, clicks: view.runner.clicks, n, clamped: n > view.runner.clicks, w1: r3(row.score), pClicks: r3(a.parts.clicks), board: r3(e1 - before), corp: r3(corp({ ...view, runner: { ...view.runner, clicks: b1 } }) - corp(view)), row2a: r3(row.score + a.parts.clicks + e1 - before) });
      }
      return row.score + a.parts.clicks + e1 - before;
    }
    if (action.type !== 'PLAY_OPERATION_OR_EVENT' && action.type !== 'USE_ABILITY') return row.score;
    const after = prompts.simulate(view, action);
    if (!after) return row.score;
    const begun = !state.activeRun && after.activeRun;
    const asked = isServerPrompt(after);
    if (!begun && !asked) return row.score;
    const code = S.core.findCardAnywhere(state, action.cardInstanceId)?.cardCode ?? '';
    if (code === WINDOW) {
      meta.window++;
      return row.score;
    }
    meta.events++;
    const paid = state.runner.credits - after.runner.credits;
    const played = action.type === 'PLAY_OPERATION_OR_EVENT';
    const paidView = paid > 0 || played ? rai.paidBoard(view, after) : view;
    const opts = { ...prompts.runEventOptions(code, state), memory, wary };
    let server: string | null;
    if (begun) server = after.activeRun.server;
    else server = M['ai/runner/read.ts'].bestServer(paidView, S.core.activePrompt(after).options.map((o: any) => o.id), () => opts).server;
    if (!server) return row.score;
    const a = runLine(paidView, server, opts);
    if (a.refused || !a.parts || !a.end || a.startClicks === undefined) {
      meta.noParts++;
      return row.score;
    }
    const n = 1 + a.startClicks - a.end.clicks;
    if (n > 1) meta.n1++;
    const spend = runs.spendCost(state, paid);
    const card = begun ? M['ai/runner/terms.ts'].RUNNER_TERMS.runCard : 0;
    if (BOARDS.size) {
      // Bar 4 (minor 3): the event row's board difference by term, B1 (paid board less n) against B0 (the view)
      const b1 = less(paidView, n);
      const t = (b: any) => {
        const hc = ev.handAndClicks(b, 'runner', 'runner');
        const rig = ev.runnerRigValue(b);
        const mine = ev.sideStrength(b, 'runner', 'runner');
        const vm = M['ai/valueModel.ts'];
        const fx = M['ai/effectValues.ts'];
        const credits = vm.sideCreditValue(b, 'runner', 'runner');
        const clock = vm.flatlineWorth(b) * fx.flatlineOdds(b, fx.lifeGrip(b), true);
        return { handClicks: hc, rig, credits, clock: -clock, rest: mine - hc - rig - credits + clock, corp: -ev.sideStrength(b, 'corp', 'runner') };
      };
      const t0 = t(view);
      const t1 = t(b1);
      const bare = runLine(paidView, server, { ...opts, successBonus: 0, successCredits: 0, breachAs: undefined, extraAccesses: 0 });
      parts.set(rows.indexOf(row), { w1: row.score + spend - card, w1Line: a.worth, w1Bare: bare.refused ? -Infinity : bare.worth, payoff: a.worth - (bare.refused ? -Infinity : bare.worth), successBonus: opts.successBonus ?? 0, successCredits: opts.successCredits ?? 0, todayRow: row.score, spend, runCard: card, clicks: a.parts.clicks, n, board: evalR(b1) - before, ...Object.fromEntries(Object.keys(t0).map(k => [`d_${k}`, (t1 as any)[k] - (t0 as any)[k]])) });
    }
    return row.score + spend - card + a.parts.clicks + evalR(less(paidView, n)) - before;
  });
}

/** The open order (finite, END_TURN out) under the given scores, as row indexes. */
const order = (rows: any[], scores: number[]) =>
  rows
    .map((r: any, i: number) => ({ i, s: scores[i], t: r.action.type }))
    .filter(x => Number.isFinite(x.s) && x.t !== 'END_TURN')
    .sort((x, y) => y.s - x.s)
    .map(x => x.i);

function eAgent(memory: Map<string, string>): any {
  const a = E.createAgent('runner', 'normal');
  for (const [k, v] of memory) a.knownCards().set(k, v);
  return a;
}

/** One board: the ranking (today) and rev 1's re-pricing; returns the two orders and the counts. */
function board(state: any, memory: Map<string, string>): { rows: any[]; o1: number[]; oa: number[]; sa: number[]; meta: any } | null {
  let res: { rows: any[]; o1: number[]; oa: number[]; sa: number[]; meta: any } | null = null;
  // A copy: the ranking sorts its rows in place after the hook
  want = (rows0, scores, meta) => {
    const rows = rows0.slice();
    res = { rows, o1: order(rows, rows.map((r: any) => r.score)), oa: order(rows, scores), sa: scores, meta };
  };
  try {
    eAgent(memory).rankMainActions(state);
  } finally {
    want = null;
  }
  return res;
}

function playHuman(file: string) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  if (!r.moves?.length || r.config.ai !== 'corp') return;
  if ((r.config.level ?? r.config.difficulty) === 'hard') return;
  const name = file.replace(/^tests\/fixtures\/human-games\//, '').replace(/\.json$/, '');
  const set = name.startsWith('rc2/') ? 'new' : name === 'report-33' ? 'r33' : 'r0';
  S.clear();
  E.clear();
  let s: any = r.startsAt === 'state' ? structuredClone(r.state) : S.core.createInitialGameState(S.m['data/decks.ts'].deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startsAt !== 'state' && r.startStops) s = { ...s, stops: r.startStops };
  const obs = E.createAgent('runner', 'normal');
  for (const [j, move] of (r.moves as any[]).entries()) {
    obs.observe?.(s);
    if (isMainBoard(s) && move.player === 'runner') {
      try {
        const key = `${name}:${j}`;
        cur = key;
        parts.clear();
        const b = BOARDS.size && !BOARDS.has(key) ? null : board(s, new Map(obs.knownCards()));
        if (b && BOARDS.size) {
          const label = (a: any) => `${a.type}${a.targetServerId ? ':' + a.targetServerId : ''}${a.cardInstanceId ? ':' + (S.core.findCardAnywhere(s, a.cardInstanceId)?.cardCode ?? a.cardInstanceId) : ''}`;
          const top = (o: number[], sc: (i: number) => number) => o.slice(0, 6).map(i => `${label(b.rows[i].action)}=${r3(sc(i))}`);
          out({ kind: 'detail', src: name, T: s.turnNumber, j, clicks: s.runner.clicks, credits: s.runner.credits, move: label(move), today: top(b.o1, i => b.rows[i].score), twoA: top(b.oa, i => b.sa[i]), runs: [...parts.entries()].map(([i, p]) => ({ row: label(b.rows[i].action), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, r3(v)])) })) });
        }
        if (b) {
          const rank = (o: number[]) => o.findIndex(i => sameAction(b.rows[i].action, move));
          const first = (o: number[]) => kindOf(s, b.rows[o[0]]?.action);
          out({ kind: 'people', set, src: name, T: s.turnNumber, j, pk: kindOf(s, move), r1: rank(b.o1), a: rank(b.oa), f1: first(b.o1), fa: first(b.oa), meta: b.meta });
        }
      } catch (e) {
        out({ kind: 'err', src: name, j, error: (e as Error).message.slice(0, 200) });
      }
    }
    try {
      s = S.core.executeAction(s, move);
    } catch {
      break;
    }
  }
}

function playDeal(pool: string, d: Deal) {
  S.clear();
  E.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const g = new S.GameRunner(S.core.createInitialGameState(S.m['data/decks.ts'].deckGameSetup(d.seed, cd, rd)), agents);
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const s = g.state;
    if (isMainBoard(s)) {
      try {
        const b = board(s, new Map(agents.runner.knownCards()));
        if (b) {
          const hqAg = s.corp.hq.some((c: any) => S.core.cardDef(c).type_code === 'agenda');
          const f1 = b.rows[b.o1[0]]?.action;
          const fa = b.rows[b.oa[0]]?.action;
          out({ kind: 'play', pool, src: `${pool}:${d.seed}`, T: s.turnNumber, clicks: s.runner.clicks, hqAg, f1: kindOf(s, f1), fa: kindOf(s, fa), hq1: hqRun(s, f1), hqa: hqRun(s, fa), meta: b.meta });
        }
      } catch (e) {
        out({ kind: 'err', src: `${pool}:${d.seed}`, error: (e as Error).message.slice(0, 200) });
      }
    }
    if (!g.step()) break;
  }
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  // FROM: a src directory to build the trees from (the pre-2a src after 2a is in the checkout)
  const from = process.env.FROM ?? 'src';
  S = await loadTree('play', makeTree(root, 'play', [], from));
  E = await loadTree('eval', makeTree(root, 'eval', HOOKS, from));
  const sources: { pool: string; id: Deal | string }[] = [];
  for (const pool of POOLS) {
    if (pool === 'human') {
      for (const dir of ['tests/fixtures/human-games', 'tests/fixtures/human-games/rc2'])
        for (const f of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) if (!DEALS.length || DEALS.some(w => f.includes(w))) sources.push({ pool, id: join(dir, f) });
    } else {
      const recs: Deal[] = JSON.parse(readFileSync(RECORDS[pool], 'utf8'));
      for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, id: d });
    }
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length });
  for (const src of mine) {
    try {
      if (src.pool === 'human') playHuman(src.id as string);
      else playDeal(src.pool, src.id as Deal);
    } catch (e) {
      out({ kind: 'error', src: String(typeof src.id === 'string' ? src.id : src.id.seed), error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard, seconds: Math.round((Date.now() - t0) / 1000) });
  rmSync(root, { recursive: true, force: true });
}
main();
