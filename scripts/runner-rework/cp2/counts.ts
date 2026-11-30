/**
 * R-C1 checkpoint 2, the counts first (brief netrunner-ai/runner-rework/r-c1/cp2/counts-brief.md rev 0; bars in
 * r-c1/cp2/counts/bars.md, written before the runs). Measurement only: src is read, never patched (a copy of it is asked).
 *
 * Two module graphs (RULE-SCRIPT-RULES: the tree that plays the source game is never asked):
 *   source  this checkout's src (or, with BASE=<sha>, that commit's src by git archive): it plays the deals by the pools'
 *           Normal agents (GameRunner, so the Corp's rez window is played) and is never asked.
 *   eval    a plain copy of this checkout's src: every question below is asked of it, in the deciding Runner's pricing (its
 *           side, pricing.ts asSide, and its frame, handValues.ts inDecision) and on its view (turnPlanner.ts
 *           runnerDecisionView with the playing Runner's memory). Off with BASE (W1's code has other readers): LITE.
 *
 * Per run the Runner starts (its origin: the last Runner main-phase state and action before the run began; a run begun
 * by a card, an event or an ability, is that card's):
 *   V5   repeats: a run on a server where a run of its own failed this Runner turn or its previous one; why the earlier
 *        run failed (ice, toll, jackOut, corp (corp:leo: LEO Construction 35035's identity), prompt, flatline, other);
 *        the walk's line at the repeat (runLine with the ranking's options) and whether it reaches the breach; got in.
 *   V7   run events (a PLAY_OPERATION_OR_EVENT whose card has a run entry): the eval Runner's ranking score of the play,
 *        the walk's worth and reach on the paid board (runnerAI.ts paidBoard), runCard, the card's held worth
 *        (handValues.ts heldWorth), the best other action's score (not the same card), and the flip: the margin under
 *        runCard + heldWorth.
 *   V8   known unrezzed ice (not rezzed, runnerKnows) on the run's server: the walk asked as it is (outsidePrice's flat
 *        guess) and again with each such ice rezzed when the Corp can pay its printed rez cost (its credits less the
 *        cost), else as it is; the worth gap and the credit gap (the flat guess against iceCreditNeed of the card).
 *   R-150  runs and successes on servers with rezzed tag-or-damage ice at the run's start (a subroutine label naming a tag
 *        or damage), by class; bioroid clicks and got in (w2-behaviour.ts's count); at each main ranking the run actions
 *        scored minus infinity (barred), and a seeded sample forced on a copy, played by copies of the agents: got in.
 *   R-146  runs in which credits on the Runner's cards fall (hosted or stealth credits paid); the walk's line spending
 *        them (startCards against the end board); the gap between spendCost and the leaf's countersWorth for those
 *        credits; plan departures (line's card spend against the counters spent).
 *   R-161  runs begun with two or more clicks spent by the starting action; those that jack out with no encounter.
 * Rules: 6.9 (runs), 6.9.4c (jack-out), 6.9.5 (successful run), 6.9.2c (rez on approach), 1.12.5 (a derezzed card stays
 * known), 10.6.3a (run credits).
 *
 *   ARGS="POOL=batch DEALS=1001" npx vite-node scripts/runner-rework/cp2/counts.ts
 *   SHARD=0/256 npx vite-node scripts/runner-rework/cp2/counts.ts -- POOL=batch,nrdb [BASE=e1efe7e]
 *   sum: node scripts/runner-rework/cp2/counts-sum.mjs <dir of shard .txt files>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { armSource } from '../../tag-owner/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
const BASE = process.env.BASE ?? '';
const LITE = !!BASE || process.env.LITE === '1';
/** Every FORCE_EVERY-th barred run (seeded) is forced on a copy; 0: none. */
const FORCE_EVERY = Number(process.env.FORCE_EVERY ?? 3);
const FORCE_STEPS = Number(process.env.FORCE_STEPS ?? 400);
const SAMPLES = Number(process.env.SAMPLES ?? 8);
const root = process.env.TROOT ?? join(tmpdir(), `cp2-counts-${shard}-${process.pid}`);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const LEO = '35035';
const TAG_OR_DAMAGE = /\btags?\b|damage/i;
const TRASH = /^Runner paid \d+ \[credit\] to trash /;

let S: any; // source tree
let E: any; // eval tree

const rows: Record<string, number> = {};
const bump = (k: string, n = 1) => void (rows[k] = (rows[k] ?? 0) + n);
const samples: unknown[] = [];
const kept: Record<string, number> = {};
function sample(cls: string, x: Record<string, unknown>) {
  const n = (kept[cls] = (kept[cls] ?? 0) + 1);
  if (n <= SAMPLES) samples.push({ cls, ...x });
}
const cls = (server: string) => (server.startsWith('remote') ? 'remote' : server);
const hash = (a: number, b: number) => (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35)) >>> 0;
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);

async function load(dir: string, files: string[]): Promise<any[]> {
  const mods: any[] = [];
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const p of files) mods.push(await import(/* @vite-ignore */ join(dir, 'src', p)));
  return mods;
}
const clearOf = (hv: any, ev: any, vm: any, iv: any) => () => {
  hv.clearHandCaches();
  ev.clearDamageThreats();
  vm.clearBuildTargets?.();
  iv.clearDeckShares?.();
  vm.valueLoops?.clear();
};

/** The playing agent's own fields onto `to` (an agent of the eval tree): plain data, Maps and Sets copied (v3-access.ts). */
function copyFields(from: any, to: any) {
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (v === null || typeof v !== 'object') to[k] = v;
    else if (Array.isArray(v) || v instanceof Map || v instanceof Set || Object.getPrototypeOf(v) === Object.prototype) to[k] = structuredClone(v);
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone({ ...v }));
  }
  return to;
}

const isMain = (s: any) => !s.winner && S.core.actingSide(s) === 'runner' && s.activePlayer === 'runner' && !s.activeRun && !S.core.activePrompt(s) && (!s.priority || s.priority.holder === s.activePlayer);
const tagOrDamage = (s: any, server: string): boolean =>
  (s.corp.servers[server]?.ice ?? []).some((c: any) => c.isRezzed && S.ice.iceSubroutines(s, c).some((x: any) => TAG_OR_DAMAGE.test(x.label ?? '')));
const cardCredits = (s: any): number => {
  const r = s.runner.rig;
  return [...r.programs, ...r.hardware, ...r.resources].reduce((n: number, c: any) => n + S.effects.counters(c, 'credit'), 0);
};

/** The deciding Runner's pricing: its side and the decision's frame. */
const asRunner = <T>(board: any, fn: () => T): T => E.pricing.asSide('runner', () => E.hv.inDecision(board, 'runner', fn));

interface Origin {
  state: any;
  action: any;
  memory: Map<string, string>;
  synergy: boolean;
  /** The eval Runner's ranking of this state (ranking()), read by V7. */
  ranked?: { action: any; score: number }[];
}
/** The board and options the ranking asks a run from `o` on (runnerAI.ts rankMainActions / scoreMain). */
function askBoard(o: Origin, server: string): { view: any; board: any; options: any; code: string | null } {
  const view = E.tp.runnerDecisionView(o.state, o.memory);
  const base = { memory: o.memory, wary: o.synergy && E.synergy.tuning.wary };
  const a = o.action;
  if (a?.type === 'INITIATE_RUN') return { view, board: view, options: { ...base, successBonus: E.runs.chainReactionBonus(view, server) }, code: null };
  const card = 'cardInstanceId' in (a ?? {}) ? [...o.state.runner.grip, ...o.state.runner.rig.resources, ...o.state.runner.rig.programs, ...o.state.runner.rig.hardware].find((c: any) => c.instanceId === a.cardInstanceId) : undefined;
  const code = card?.cardCode ?? null;
  const after = a ? E.prompts.simulate(view, a) : null;
  const board = after && (a.type === 'PLAY_OPERATION_OR_EVENT' || after.runner.credits < view.runner.credits) ? E.runnerAI.paidBoard(view, after) : view;
  return { view, board, options: { ...E.prompts.runEventOptions(code ?? '', o.state), ...base }, code };
}
function walkAt(o: Origin, server: string, board?: any): any {
  return asRunner(o.state, () => {
    const b = askBoard(o, server);
    return { ask: E.runLine.runLine(board ?? b.board, server, b.options), ...b };
  });
}

interface Run {
  server: string;
  turn: number;
  idx: number;
  origin: Origin | null;
  kind: 'plain' | 'event' | 'card' | 'none';
  credits0: number;
  clicksByStart: number;
  encounters: number;
  bio: number;
  tagDmg: boolean;
  plan?: { reaches: boolean; worth: number; cardSpend: number } | null;
}
interface Done {
  server: string;
  turn: number;
  ok: boolean;
  why: string;
}

function playDeal(pool: string, d: Deal) {
  S.clear();
  E?.clear();
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const g = new S.GameRunner(S.core.createInitialGameState(S.decks.deckGameSetup(d.seed, c, r)), agents);
  const before0 = { ...rows };
  const P = (k: string, n = 1) => bump(`${pool}:${k}`, n);
  P('games');
  let turn = 0; // the Runner's turns
  let last: Origin | null = null;
  let run: Run | null = null;
  const done: Done[] = [];
  let barredSeen = 0;
  const leo = g.state.corp.identity?.cardCode === LEO;
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const s = g.state;
    const main = isMain(s);
    if (!g.step()) break;
    const a: any = g.last;
    const after = g.state;
    if (s.activePlayer === 'runner' && after.activePlayer === 'corp') turn++;
    if (main && s.activePlayer === 'runner') {
      const origin: Origin = { state: s, action: a, memory: new Map(agents.runner.memory ?? agents.runner.knownCards?.() ?? []), synergy: !!agents.runner.synergy };
      last = origin;
      if (!LITE) ranking(pool, d.seed, origin, agents, () => barredSeen++);
    }
    // A run begins
    if (!s.activeRun && after.activeRun && !after.activeRun.accessOnly) {
      const server = after.activeRun.server;
      const o = last && last.state.turnNumber === s.turnNumber ? last : null;
      const kind: Run['kind'] = !o ? 'none' : o.action.type === 'INITIATE_RUN' ? 'plain' : o.action.type === 'PLAY_OPERATION_OR_EVENT' ? 'event' : 'card';
      const clicksByStart = o ? o.state.runner.clicks - after.runner.clicks : 0;
      run = { server, turn, idx: after.runsThisTurn.length - 1, origin: o, kind, credits0: cardCredits(after), clicksByStart, encounters: 0, bio: 0, tagDmg: tagOrDamage(after, server) };
      P('runs');
      P(`runs:${cls(server)}`);
      P(`runs:kind:${kind}`);
      if (run.tagDmg) P('r150:tagDmg:runs');
      if (clicksByStart >= 2) P('r161:twoClick');
      startRun(pool, d.seed, run, done, leo);
      last = null; // a later run needs its own origin
    }
    if (run) {
      if (after.activeRun?.encounter && !s.activeRun?.encounter) run.encounters++;
      if (a?.type === 'BIOROID_BREAK') run.bio += Math.max(0, s.runner.clicks - after.runner.clicks);
    }
    // A run ends
    if (run && s.activeRun && (!after.activeRun || after.winner)) {
      const br = s.activeRun;
      const got = !!after.runsThisTurn[run.idx]?.successful || !!br.isSuccessful;
      const flat = after.winner === 'corp' && /flatline/i.test(after.winReason ?? '');
      const why = got ? 'success' : flat ? 'flatline' : a?.type === 'JACK_OUT' ? 'jackOut' : br.encounter ? 'ice' : br.phase === 'approach_server' ? 'toll' : a?.player === 'corp' ? (leo ? 'corp:leo' : 'corp') : a?.type === 'RESOLVE_PROMPT' ? 'prompt' : 'other';
      P(`end:${why}`);
      if (got) P(`in:${cls(run.server)}`);
      if (run.tagDmg && got) P('r150:tagDmg:in');
      if (!run.tagDmg) {
        P('r150:other:runs');
        if (got) P('r150:other:in');
      }
      if (run.bio) {
        P('bioroid:runs');
        P('bioroid:clicks', run.bio);
        if (got) P('bioroid:in');
      }
      if (run.clicksByStart >= 2 && why === 'jackOut') {
        P('r161:twoClick:jackOut');
        if (run.encounters === 0) {
          P('r161:twoClick:jackOutAtOnce');
          sample('r161', { pool, seed: d.seed, T: s.turnNumber, server: run.server, code: run.origin?.action?.cardInstanceId ?? null });
        }
      }
      // R-146: credits on cards paid in the run
      const spent = run.credits0 - cardCredits(after);
      if (spent > 0) {
        P('r146:runs');
        P('r146:credits', spent);
        if (run.plan) {
          if (run.plan.cardSpend > 0) P('r146:planned');
          if (run.plan.cardSpend !== spent) P('r146:departed');
        }
      }
      if (run.kind === 'event' && run.plan && !run.plan.reaches) P(got ? 'v7:noReach:in' : 'v7:noReach:out');
      done.push({ server: run.server, turn: run.turn, ok: got, why });
      run = null;
    }
  }
  const delta = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v - (before0[k] ?? 0)]).filter(([, v]) => v));
  out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, winner: g.state.winner ?? null, rows: delta, barred: barredSeen });
}

/** At a run's start: V5's repeat, V7's event, V8's known unrezzed ice, R-146's plan. */
function startRun(pool: string, seed: number, run: Run, done: Done[], leo: boolean) {
  const P = (k: string, n = 1) => bump(`${pool}:${k}`, n);
  const failed = done.filter(x => x.server === run.server && !x.ok && (x.turn === run.turn || x.turn === run.turn - 1));
  const repeat = failed.length > 0;
  if (repeat) {
    const latest = failed[failed.length - 1];
    const when = latest.turn === run.turn ? 'same' : 'next';
    P('v5:repeats');
    P(`v5:repeat:${when}:${latest.why}`);
  }
  if (LITE || !run.origin) {
    if (repeat) P('v5:repeat:noAsk');
    return;
  }
  const o = run.origin;
  let w: any;
  try {
    E.clear();
    w = walkAt(o, run.server);
  } catch (e) {
    P('askError');
    if ((kept.askError = (kept.askError ?? 0) + 1) <= 3) out({ kind: 'askError', pool, seed, T: o.state.turnNumber, error: (e as Error).stack?.slice(0, 400) });
    return;
  }
  const a = w.ask;
  const cardSpend = a.startCards && a.end ? a.startCards.hosted + a.startCards.stealth - (a.end.hosted + a.end.stealth) : 0;
  run.plan = { reaches: !!a.reaches, worth: a.worth, cardSpend };
  if (repeat) {
    const latest = failed[failed.length - 1];
    const when = latest.turn === run.turn ? 'same' : 'next';
    if (!a.reaches) {
      P('v5:repeat:noReach');
      P(`v5:repeat:noReach:${when}:${latest.why}`);
      sample('v5:noReach', { pool, seed, T: o.state.turnNumber, server: run.server, why: latest.why, when, worth: r2(a.worth), first: a.first, refused: a.refused ?? null, kind: run.kind });
    } else P(`v5:repeat:reach:${when}:${latest.why}`);
  }
  // R-146: the line spends credits on cards
  if (cardSpend > 0) {
    P('r146:lineSpends');
    asRunner(o.state, () => {
      const v = w.view;
      const cards = [...v.runner.rig.programs, ...v.runner.rig.hardware, ...v.runner.rig.resources].filter((c: any) => E.cardEffects.counters(c, 'credit') > 0);
      const n = cards.reduce((x: number, c: any) => x + E.cardEffects.counters(c, 'credit'), 0);
      const leaf = cards.reduce((x: number, c: any) => x + E.cv.countersWorth(v, c, 'credit'), 0);
      const per = n ? leaf / n : 0;
      const gap = E.runs.spendCost(v, cardSpend) - cardSpend * per;
      P('r146:gapSum', gap);
      P('r146:gapAbsSum', Math.abs(gap));
      sample('r146', { pool, seed, T: o.state.turnNumber, server: run.server, cardSpend, spendCost: r2(E.runs.spendCost(v, cardSpend)), leafPerCredit: r2(per), gap: r2(gap) });
    });
  }
  // V7: a run event's run
  if (run.kind === 'event') v7(pool, seed, run, w);
  // V8: known unrezzed ice on the server, in the Runner's view
  v8(pool, seed, run, w, 'run');
  void leo;
}

function v7(pool: string, seed: number, run: Run, w: any) {
  const P = (k: string, n = 1) => bump(`${pool}:${k}`, n);
  const o = run.origin!;
  P('v7:events');
  if (!w.ask.reaches) P('v7:noReach');
  try {
    const ranked = o.ranked;
    if (!ranked) throw new Error('V7: no ranking at the origin');
    const key = (x: any) => JSON.stringify(x);
    const mine = ranked.find(x => key(x.action) === key(o.action));
    const others = ranked.filter(x => key(x.action) !== key(o.action) && x.action.cardInstanceId !== o.action.cardInstanceId && Number.isFinite(x.score));
    const next = others.length ? Math.max(...others.map(x => x.score)) : -Infinity;
    const card = o.state.runner.grip.find((c: any) => c.instanceId === o.action.cardInstanceId);
    const held = card ? asRunner(o.state, () => E.hv.heldWorth(w.view, card, 'runner')) : 0;
    const flat = E.terms.RUNNER_TERMS.runCard;
    const score = mine?.score ?? NaN;
    const margin = score - next;
    P('v7:heldSum', held);
    if (Number.isFinite(margin) && margin < flat + held) {
      P('v7:flip');
      if (margin < flat) P('v7:flip:flatAlone');
    }
    if (!w.ask.reaches || (Number.isFinite(margin) && margin < flat + held))
      sample('v7', { pool, seed, T: o.state.turnNumber, server: run.server, code: card?.cardCode ?? w.code, score: r2(score), worth: r2(w.ask.worth), reaches: !!w.ask.reaches, next: r2(next), nextAction: others.sort((x, y) => y.score - x.score)[0]?.action?.type ?? null, held: r2(held), flat });
  } catch (e) {
    P('v7:error');
    if ((kept.v7Error = (kept.v7Error ?? 0) + 1) <= 3) out({ kind: 'v7Error', pool, seed, error: (e as Error).stack?.slice(0, 400) });
  }
}

function v8(pool: string, seed: number, run: Run, w: any, where: string) {
  const P = (k: string, n = 1) => bump(`${pool}:${k}`, n);
  const o = run.origin!;
  const view = w.board;
  const sv = view.corp.servers[run.server];
  if (!sv) return;
  const known = sv.ice.filter((c: any) => !c.isRezzed && c.runnerKnows);
  if (!known.length) return;
  P(`v8:${where}:met`);
  P(`v8:${where}:ice`, known.length);
  try {
    asRunner(o.state, () => {
      let corp = view.corp.credits;
      let credGuess = 0;
      let credCard = 0;
      const ice = sv.ice.map((c: any) => {
        if (c.isRezzed || !c.runnerKnows) return c;
        credGuess += view.corp.credits >= 3 ? 1.5 : 0.5;
        const cost = E.core.getCardDefinition(c.cardCode)?.cost ?? 0;
        if (corp < cost) return c;
        corp -= cost;
        return { ...c, isRezzed: true };
      });
      const rezzedBoard = { ...view, corp: { ...view.corp, credits: corp, servers: { ...view.corp.servers, [run.server]: { ...sv, ice } } } };
      for (const c of ice) if (c.isRezzed && known.some((k: any) => k.instanceId === c.instanceId)) credCard += E.runs.iceCreditNeed(rezzedBoard, c);
      const b = askBoard(o, run.server);
      const asCard = E.runLine.runLine(rezzedBoard, run.server, b.options);
      const gap = Number.isFinite(w.ask.worth) && Number.isFinite(asCard.worth) ? w.ask.worth - asCard.worth : NaN;
      if (Number.isFinite(gap)) {
        P(`v8:${where}:priced`);
        P(`v8:${where}:gapAbsSum`, Math.abs(gap));
        P(`v8:${where}:gapSum`, gap);
        P(`v8:${where}:credGapAbsSum`, Math.abs(credGuess - credCard));
      } else P(`v8:${where}:unpriced`);
      if (!!w.ask.reaches !== !!asCard.reaches) P(`v8:${where}:reachFlip`);
      sample(`v8:${where}`, { pool, seed, T: o.state.turnNumber, server: run.server, ice: known.map((c: any) => c.cardCode), guess: r2(w.ask.worth), asCard: r2(asCard.worth), reaches: [!!w.ask.reaches, !!asCard.reaches], credGuess, credCard: r2(credCard) });
    });
  } catch (e) {
    P(`v8:${where}:error`);
    if ((kept.v8Error = (kept.v8Error ?? 0) + 1) <= 3) out({ kind: 'v8Error', pool, seed, error: (e as Error).stack?.slice(0, 400) });
  }
}

/** At each Runner main decision: the eval Runner's ranking; barred runs (R-150), ranked runs meeting known unrezzed ice (V8). */
function ranking(pool: string, seed: number, o: Origin, agents: any, seen: () => void) {
  const P = (k: string, n = 1) => bump(`${pool}:${k}`, n);
  let ranked: { action: any; score: number }[];
  try {
    E.clear();
    const ranker = copyFields(agents.runner, E.createAgent('runner', 'normal'));
    ranked = E.pricing.asSide('runner', () => ranker.rankMainActions(o.state));
  } catch (e) {
    P('rankError');
    if ((kept.rankError = (kept.rankError ?? 0) + 1) <= 3) out({ kind: 'rankError', pool, seed, error: (e as Error).stack?.slice(0, 400) });
    return;
  }
  P('rankings');
  o.ranked = ranked;
  const s = o.state;
  for (const x of ranked) {
    if (x.action.type !== 'INITIATE_RUN') continue;
    const server = x.action.targetServerId;
    P('ranked:runs');
    const sv = s.corp.servers[server];
    if (sv?.ice.some((c: any) => !c.isRezzed && c.runnerKnows)) P('v8:ranked:met');
    if (Number.isFinite(x.score)) continue;
    const td = tagOrDamage(s, server);
    P(`r150:barred:${cls(server)}`);
    P('r150:barred');
    if (td) P('r150:barred:tagDmg');
    seen();
    if (FORCE_EVERY > 0 && hash(seed, s.turnNumber * 131 + (kept.forceN = (kept.forceN ?? 0) + 1)) % FORCE_EVERY === 0) forceRun(pool, seed, o, agents, x.action, td);
  }
}

/** A barred run forced on a copy and played by copies of the agents to its end: got in or not. */
function forceRun(pool: string, seed: number, o: Origin, agents: any, action: any, td: boolean) {
  const P = (k: string, n = 1) => bump(`${pool}:${k}`, n);
  try {
    E.clear();
    const copy = { runner: copyFields(agents.runner, E.createAgent('runner', 'normal')), corp: copyFields(agents.corp, E.createAgent('corp', 'normal')) };
    const g = new E.GameRunner(structuredClone(o.state), copy);
    g.apply(action);
    const idx = g.state.runsThisTurn.length - 1;
    const score0 = o.state.runner.score;
    const log0 = g.state.log.length;
    let got = false;
    for (let i = 0; i < FORCE_STEPS && g.state.activeRun && !g.state.winner; i++) {
      const b = g.state;
      if (!g.step()) break;
      if (b.activeRun?.isSuccessful) got = true;
    }
    got = got || !!g.state.runsThisTurn[idx]?.successful;
    // Got in for something: a point stolen or a card trashed by paying (an empty server got into is no loss to the bar)
    const gain = g.state.runner.score > score0 || g.state.log.slice(log0).some((x: any) => TRASH.test(x.message));
    const k = cls(action.targetServerId);
    P('r150:forced');
    P(`r150:forced:${k}`);
    if (got) P('r150:forced:in');
    if (got) P(`r150:forced:${k}:in`);
    if (gain) P('r150:forced:gain');
    if (gain) P(`r150:forced:${k}:gain`);
    if (td) {
      P('r150:forced:tagDmg');
      if (got) P('r150:forced:tagDmg:in');
      if (gain) P('r150:forced:tagDmg:gain');
    }
    if (gain) sample('r150:forcedIn', { pool, seed, T: o.state.turnNumber, server: action.targetServerId, tagDmg: td });
  } catch (e) {
    P('r150:forced:error');
    if ((kept.forceError = (kept.forceError ?? 0) + 1) <= 3) out({ kind: 'forceError', pool, seed, error: (e as Error).stack?.slice(0, 400) });
  }
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  // The source tree: this checkout's src, or BASE's (git archive), never asked
  const srcDir = BASE ? (process.env.ARM_BASE = BASE, dirname(armSource(root, shard))) : process.cwd();
  {
    const [ai, po, core, decks, hv, ev, vm, iv, ice, effects] = await load(srcDir, ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'core/engine/ice.ts', 'core/engine/cardEffects.ts']);
    S = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, decks, ice, effects, clear: clearOf(hv, ev, vm, iv) };
  }
  if (!LITE) {
    const edir = join(root, 'eval');
    mkdirSync(edir, { recursive: true });
    cpSync(resolve('src'), join(edir, 'src'), { recursive: true });
    const files = ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'ai/runs.ts', 'ai/runner/runLine.ts', 'ai/turnPlanner.ts', 'ai/handValues.ts', 'ai/prompts.ts', 'ai/valueModel.ts', 'ai/pricing.ts', 'ai/effectValues.ts', 'ai/iceValues.ts', 'core/engine/cardEffects.ts', 'ai/synergy.ts', 'ai/runnerAI.ts', 'ai/runner/terms.ts', 'ai/counterValues.ts'];
    const [ai, po, core, runs, runLine, tp, hv, prompts, vm, pricing, ev, iv, cardEffects, synergy, runnerAI, terms, cv] = await load(edir, files);
    E = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, runs, runLine, tp, hv, prompts, vm, pricing, cardEffects, synergy, runnerAI, terms, cv, clear: clearOf(hv, ev, vm, iv) };
  }
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool === 'batch' ? 0 : 1]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base: BASE || null, lite: LITE, forceEvery: FORCE_EVERY });
  for (const src of mine) {
    try {
      playDeal(src.pool, src.d);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, seed: src.d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, rows, samples, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `cp2-counts-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
