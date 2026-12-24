/**
 * R-464, steal lines (test script, no src change): at the start of a Runner turn, a line (nothing, credits, or one or two
 * set-up plays, then a run) that steals from a remote today's own plan does not run, found and judged on guessed boards.
 * The form is class-a's A4 (r-d/r464/a4.md); this file adds playing the line. Readers: partb.ts, checks.ts.
 */
import { activePrompt, cardDef, executeAction, findCardAnywhere, getLegalActions, type GameAction, type GameState } from '../../src/core';
import { stealCost } from '../../src/core/engine/actions/run';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { trapCost, stealWorth } from '../../src/ai/accessPrices';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { accessDamage } from '../../src/ai/effectValues';
import { K } from '../../src/ai/params';
import { GameRunner } from '../../src/ai/playout';
import { P, withPricing } from '../../src/ai/pricing';
import { runEventOptions } from '../../src/ai/prompts';
import { HeuristicRunnerAI, paidBoard } from '../../src/ai/runnerAI';
import { guessRunnerView } from '../../src/ai/runnerReply';
import { runLine } from '../../src/ai/runner/runLine';
import { runOutcome } from '../../src/ai/runner/read';
import { unseenTraps } from '../../src/ai/serverOdds';
import { decisionSeedFor, HIDDEN_DRAW_SAMPLE, planTurn } from '../../src/ai/turnPlanner';
import { Traversal, walkWork } from '../../src/ai/walk/traversal';
import { aiCacheClears } from '../cache-clears';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Line = { acts: GameAction[]; target: string };
export const deck = (name: string) => STANDARD_POOL_DECKS.find(x => x.name === name)! as never;
export const clear = () => { for (const c of Object.values(aiCacheClears)) (c as () => void)(); };
export const mix = (seed: number, j: number) => (Math.imul(seed ^ (j * 0x9e3779b9), 0x85ebca6b) ^ (j * 0xc2b2ae35)) >>> 0;
const agents = () => ({ corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const isAg = (c: any) => cardDef(c).type_code === 'agenda';
const nm = (q: GameState, id: string) => { const c = findCardAnywhere(q, id); return c ? cardDef(c).title : id; };
export const show = (q: GameState, a: any): string => a.type + ' ' + ['cardInstanceId', 'hostInstanceId', 'targetServerId'].filter(k => a[k]).map(k => nm(q, a[k])).join('->') + (a.trashFirst?.length ? ' (trash ' + a.trashFirst.map((x: string) => nm(q, x)) + ')' : '');
/** A line's plays apart by the Runner's own cards and the places on the table, never by what a facedown card is. */
export const lineKey = (s: GameState, l: Line) => l.acts.map((a: any) => [a.type, a.cardInstanceId ? nm(s, a.cardInstanceId) : '', a.hostInstanceId ?? '', a.targetServerId ?? '', a.abilityIndex ?? 0, ...(a.trashFirst ?? [])].join(' ')).join('>') + l.target;
const key = (s: GameState, a: any) => show(s, a) + (a.abilityIndex ?? 0);

// ---- The work cap: a memo state and an end-board price are 1 unit, an ask 8, a played-out run 150 (set before A4)
const CAP = 1800;
class Over extends Error {}
let meter: { used: number } | undefined;
const charge = (n: number) => { if (meter && (meter.used += n) > CAP) throw new Over(); };
const proto = Traversal.prototype as any;
const remember = proto.remember;
proto.remember = function (this: unknown, k: string, v: unknown) { charge(1); return remember.call(this, k, v); };
// An end board worked out adds 1; a memo's hit adds its answer's work back at once (chargeWork) and is not counted here
let prices = walkWork.w;
Object.defineProperty(walkWork, 'w', { get: () => prices, set: (n: number) => { const by = n - prices; prices = n; if (by === 1) charge(1); } });

// ---- Plays on a board, prompts answered by today's players
const mayRun = (s: GameState, server: string) => getLegalActions(s, 'runner').some(a => a.type === 'INITIATE_RUN' && a.targetServerId === server);
const RUN = (id: string) => ({ type: 'INITIATE_RUN', player: 'runner', targetServerId: id }) as GameAction;
/** The run made from here with both players' own play. */
export function forced(s0: GameState, server: string): GameState {
  if (!mayRun(s0, server)) return s0;
  clear();
  const g = new GameRunner(executeAction(s0, RUN(server)), agents());
  for (let q = 0; q < 120 && g.state.activeRun && !g.state.winner; q++) if (!g.step()) break;
  return g.state;
}
const play = (s0: GameState, a: GameAction): GameState | undefined => {
  try {
    const g = new GameRunner(executeAction(s0, a), agents());
    for (let q = 0; q < 20 && activePrompt(g.state); q++) if (!g.step()) return undefined;
    const s = g.state;
    return s.winner || s.activeRun || s.activePlayer !== 'runner' || activePrompt(s) ? undefined : s;
  } catch {
    return undefined;
  }
};
/** The set-up plays worth trying: every install, money or draw event and paid ability. */
function setups(s: GameState): GameAction[] {
  const seen = new Set<string>();
  return getLegalActions(s, 'runner').filter(a => {
    if (a.type !== 'INSTALL_CARD' && a.type !== 'USE_ABILITY' && a.type !== 'PLAY_OPERATION_OR_EVENT') return false;
    const c = [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(x => x.instanceId === a.cardInstanceId);
    if (!c || (a.type === 'PLAY_OPERATION_OR_EVENT' && !/^(gain|draw)/i.test(cardDef(c).stripped_text ?? ''))) return false;
    const k = JSON.stringify({ ...a, cardInstanceId: cardDef(c).title });
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---- The walk's word, the guessed cards of the server marked known (copies, given to runLine only)
const known = (s: GameState, id: string): GameState => {
  const sv = s.corp.servers[id];
  const k = (c: any) => (c.isRezzed ? c : { ...c, runnerKnows: true });
  return sv ? { ...s, corp: { ...s.corp, servers: { ...s.corp.servers, [id]: { ...sv, ice: sv.ice.map(k), root: sv.root.map(k) } } } } : s;
};
const steals = (s0: GameState, id: string) => {
  charge(8);
  const s = known(s0, id);
  const a: any = runLine(s, id);
  return { yes: a.reaches && (s.corp.servers[id]?.root ?? []).some(isAg) && !a.end?.noSteal, spent: a.end ? s.runner.credits - a.end.pool : NaN };
};
const rich = (s: GameState, n: number): GameState => ({ ...s, runner: { ...s.runner, credits: s.runner.credits + n } });
const less = (s: GameState, n: number): GameState => ({ ...s, runner: { ...s.runner, clicks: s.runner.clicks - n } });
const GAIN = { type: 'GAIN_CREDIT', player: 'runner' } as GameAction;

/** Lines on one guessed board, shortest first. A first step is kept when it changes the run's price, gains credits or cards, or makes a new play legal. */
function* lines(w: GameState, skip: Set<string>): Generator<Line> {
  const ids = Object.values(w.corp.servers).filter(v => v.isRemote && !skip.has(v.id) && v.root.some(isAg)).map(v => v.id);
  const ks = (s: GameState, id: string): number => {
    const c = s.runner.clicks;
    if (c < 1 || (c > 1 && !steals(rich(s, c - 1), id).yes)) return -1;
    for (let k = 0; k < c; k++) if (steals(less(rich(s, k), k), id).yes) return k;
    return -1;
  };
  const line = (acts: GameAction[], k: number, id: string): Line => ({ acts: [...acts, ...Array<GameAction>(k).fill(GAIN)], target: id });
  for (const id of ids) { const k = ks(w, id); if (k >= 0) yield line([], k, id); }
  if (w.runner.clicks < 2) return;
  const base = new Map(ids.map(id => [id, steals(rich(w, 40), id)]));
  const own = new Set(setups(w).map(a => key(w, a)));
  const keep: { s: GameState; a: GameAction }[] = [];
  for (const a of setups(w)) {
    const y = play(w, a);
    if (!y) continue;
    const gain = y.runner.credits - w.runner.credits > 1 || y.runner.grip.length > w.runner.grip.length;
    let on = gain || setups(y).some(b => !own.has(key(y, b)));
    for (const id of ids) {
      if (!y.corp.servers[id]) continue;
      const p = steals(rich(y, 40), id), b = base.get(id)!;
      if (p.yes !== b.yes || Math.abs(p.spent - b.spent) >= 0.01) on = true;
      else if (!gain) continue;
      const k = ks(y, id);
      if (k >= 0) yield line([a], k, id);
    }
    if (on) keep.push({ s: y, a });
  }
  for (const b of keep) if (b.s.runner.clicks > 1) for (const a of setups(b.s)) {
    const y = play(b.s, a);
    if (y) for (const id of ids) if (y.corp.servers[id]) { const k = ks(y, id); if (k >= 0) yield line([b.a, a], k, id); }
  }
}
const after = (x: GameState, l: Line): GameState | undefined => { let q: GameState | undefined = x; for (const a of l.acts) q = q && play(q, a); return q?.corp.servers[l.target] ? q : undefined; };

// ---- The search
export type Found = { line?: Line; text?: string[]; pts?: number; used: number; ms: number; over: boolean; outs: number; refusedByTrap: number };
/** `only`: judge that one line and look for no other (the run asked again before it starts). */
export function search(s: GameState, skip: Set<string>, only?: Line): Found {
  const seed = decisionSeedFor(s, 'runner');
  const t0 = performance.now();
  const traps = [...new Set(withPricing({ decisionSeed: seed }, () => unseenTraps(s).traps))];
  const hiddenRoots = new Set(Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root).filter(c => !c.isRezzed && !c.runnerKnows && !c.faceUp).map(c => c.instanceId));
  const deals = new Map<number, GameState>();
  const world = (w: number): GameState => {
    const had = deals.get(w);
    if (had) return had;
    const q: any = structuredClone(withPricing({ decisionSeed: mix(seed, 100 + w) }, () => guessRunnerView(s, HIDDEN_DRAW_SAMPLE)));
    q.rng = { ...q.rng, seed: mix(seed, w), state: mix(seed, w) };
    deals.set(w, q);
    return q;
  };
  clear();
  const out: Found = { used: 0, ms: 0, over: false, outs: 0, refusedByTrap: 0 };
  const my = (meter = { used: 0 });
  const on = <T>(m: number, f: () => T): T => withPricing({ frozen: true, decisionSeed: mix(seed, 100 + m) }, f);
  /** One judging board: points it can pay to steal, less a trap that doesn't kill; death by a trap there, or by one still unseen in the list. */
  const says = (q: GameState, id: string) => {
    charge(8);
    const a: any = runLine(known(q, id), id);
    if (!a.reaches) return { p: 0, dead: false, trap: 0 };
    const grip = q.runner.grip.length - a.end.damage - a.end.discard;
    const root = q.corp.servers[id].root;
    let p = 0, trap = 0, clicks = a.end.clicks, credits = a.end.pool;
    let dead = root.some(c => hiddenRoots.has(c.instanceId) && traps.some(t => accessDamage(q, t, c.advancementCounters) > grip));
    for (const c of root) {
      if (isAg(c)) {
        if (a.end.noSteal) continue;
        const k = stealCost(q, c);
        if (k.clicks > clicks || k.credits > credits || k.gripToBottom > grip || (k.programs ?? 0) > q.runner.rig.programs.length) continue;
        clicks -= k.clicks; credits -= k.credits; p += cardDef(c).agenda_points ?? 0;
      } else if (!c.isRezzed) {
        if (accessDamage(q, c.cardCode, c.advancementCounters) > grip) dead = true;
        else trap += trapCost(q, c.cardCode, c.advancementCounters, 'remote', grip) / stealWorth(q, 1, P(K.denyRemote));
      }
    }
    return { p, dead, trap };
  };
  /** `n` fresh boards, stopped once the line can't reach 1 point a board (3 at most on each); a death on any refuses it. */
  const judge = (l: Line, n: number, f: (q: GameState, m: number) => { p: number; dead: boolean }): number | null => {
    let sum = 0;
    for (let m = 0; m < n; m++) {
      const q = after(world(20 + m), l);
      if (q) { const x = f(q, 20 + m); if (x.dead) return null; sum += x.p; }
      if (sum + 3 * (n - 1 - m) < n) return null;
    }
    return sum / n;
  };
  /** Points a board; 'walk' or 'run' says which check failed. */
  const verdict = (l: Line): number | 'walk' | 'run' => {
    const cost = new Map<number, number>();
    const w = judge(l, 8, (q, m) => { const x = on(m, () => says(q, l.target)); if (x.dead) out.refusedByTrap++; cost.set(m, x.trap); return { p: x.p - x.trap, dead: x.dead }; });
    if (w === null || w < 1) return 'walk';
    const r = judge(l, 3, (q, m) => {
      out.outs++;
      charge(150);
      meter = undefined;
      const e = forced(q, l.target);
      meter = my;
      return { p: e.runner.score - s.runner.score - (cost.get(m) ?? 0), dead: e.winner === 'corp' };
    });
    return r === null || r < 1 ? 'run' : r;
  };
  const hit = (l: Line, pts: number) => { out.line = l; out.pts = pts; out.text = l.acts.map(a => show(s, a)); };
  try {
    if (only) {
      const v = verdict(only);
      if (typeof v === 'number') hit(only, v);
    } else if (Object.values(s.corp.servers).some(v => v.isRemote && !skip.has(v.id) && v.root.length)) {
      const seen = new Set<string>();
      for (let j = 0, looked = 0; j < 5 && looked < 2 && !out.line; j++) {
        const w = world(j);
        if (!Object.values(w.corp.servers).some(v => v.isRemote && !skip.has(v.id) && v.root.some(isAg))) continue;
        looked++;
        const it = lines(w, skip);
        let more: Line | undefined;
        for (let n = 0; n < 4; ) {
          let l: Line;
          if (more) { l = more; more = undefined; } else { const nx = on(j, () => it.next()); if (nx.done) break; l = nx.value; }
          const k = lineKey(s, l);
          if (seen.has(k)) continue;
          seen.add(k);
          n++;
          const v = verdict(l);
          if (typeof v === 'number') { hit(l, v); break; }
          // Right line, one credit short
          if (v === 'run' && s.runner.clicks - l.acts.length > 1) more = { acts: [...l.acts, GAIN], target: l.target };
        }
      }
    }
  } catch (e) {
    if (!(e instanceof Over)) throw e;
    out.over = true;
    delete out.line; delete out.text; delete out.pts;
  } finally {
    meter = undefined;
  }
  out.used = my.used;
  out.ms = performance.now() - t0;
  clear();
  return out;
}

// ---- Today's pick, with the server its own line runs
export type Pick = { ran?: string; win: boolean };
/** The Runner's agent, whose look-ahead also says which server the picked line runs (the same calls as runnerAI.ts plan, watched). */
export function watchedRunner(): { agent: any; pick: () => Pick; forget: () => void } {
  const agent: any = createAgent('runner', 'normal');
  if (!(agent instanceof HeuristicRunnerAI)) throw new Error('not the Runner agent');
  const a: any = agent;
  let last: Pick = { win: false };
  a.plan = (state: GameState, ranked: any[]) => {
    const rollout: any = new HeuristicRunnerAI({ planner: false });
    rollout.memory = new Map(a.memory);
    const options = { memory: a.memory };
    let cur: any;
    const ran = new Map<any, string>();
    // The look-ahead reads a row's action as it starts that row's playout
    const rows = ranked.map(r => ({ score: r.score, get action() { cur = r.action; return r.action; } }));
    let values: number[] = [], acts: any[] = [];
    const best = withDiagnostics(d => {
      d.onCandidates = (side, v, x) => { if (side === 'runner') { values = v; acts = x; } };
      return planTurn(state, 'runner', rows as any, {
        rank: s => rollout.rankMainActions(s),
        answer: s => rollout.chooseAction(s),
        runOutcome: (s, id, code, onto) => { ran.set(cur, id); return runOutcome(code && onto ? paidBoard(s, onto) : s, id, code ? { ...runEventOptions(code, s, id), ...options } : options, onto); },
        memory: a.planMemory,
        known: a.memory
      });
    });
    last = { ran: ran.get(best), win: (values[acts.indexOf(best)] ?? 0) >= 900 };
    return best;
  };
  return { agent, pick: () => last, forget: () => { last = { win: false }; } };
}

/** What a person sees of the Corp's side of the table: rezzed and facedown cards, counters, scores. */
const table = (s: GameState) => JSON.stringify([s.corp.score, s.corp.archives.faceUp.length, s.corp.archives.faceDown.length, ...Object.values(s.corp.servers).map(v => [v.id, ...[...v.ice, ...v.root].map((c: any) => [c.instanceId, c.isRezzed, c.isRezzed || c.faceUp ? c.cardCode : 0, c.advancementCounters, c.counters])])]);
export type Played = Found & { turn: number; to?: string; ran?: string; pick: string; did?: 'ran' | 'stopped' | 'asked again: no'; asked?: boolean; before: number; got?: number; died?: boolean; next?: number };

const atMain = (s: GameState) => s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s) && !s.winner;
/**
 * One step of the game; at the start of a Runner turn the search first, and its line played if there is one. `turn`: the
 * last turn searched. The line's plays are the game's own (its agents answer the prompts); the run is asked again when
 * the Corp's table changed since the line was found.
 */
export function stepWithSteals(g: GameRunner, w: ReturnType<typeof watchedRunner>, turn: number, playIt = true): { ok: boolean; row?: Played; ms: number } {
  const s = g.state;
  const first = atMain(s) && s.turnNumber !== turn;
  w.forget();
  const t = performance.now();
  const ok = g.step();
  const ms = performance.now() - t;
  if (!first || !ok) return { ok, ms };
  const a = g.last!;
  const p = w.pick();
  const ran = a.type === 'INITIATE_RUN' ? a.targetServerId : (g.state.activeRun?.server ?? p.ran);
  const row: Played = { turn: s.turnNumber, pick: show(s, a), ran, before: s.runner.score, used: 0, ms: 0, over: false, outs: 0, refusedByTrap: 0 };
  if (p.win) return { ok, row, ms };
  Object.assign(row, search(s, new Set(ran && s.corp.servers[ran]?.isRemote ? [ran] : [])));
  const l = row.line;
  delete row.line;
  if (!l) return { ok, row, ms };
  row.to = l.target;
  if (!playIt) return { ok, row, ms };
  // Back to the turn's start: today's pick is not played
  g.state = s;
  w.agent.planMemory.line = [];
  const seen = table(s);
  for (const act of l.acts) {
    try { g.apply(act); } catch { row.did = 'stopped'; return { ok, row, ms }; }
    for (let q = 0; q < 40 && !g.state.winner && !atMain(g.state) && (activePrompt(g.state) || g.state.priority) && g.state.activePlayer === 'runner'; q++) if (!g.step()) break;
    if (!atMain(g.state)) { row.did = 'stopped'; return { ok, row, ms }; }
  }
  if (!mayRun(g.state, l.target)) { row.did = 'stopped'; return { ok, row, ms }; }
  if (table(g.state) !== seen) {
    row.asked = true;
    const again = search(g.state, new Set(), { acts: [], target: l.target });
    row.ms += again.ms;
    if (!again.line) { row.did = 'asked again: no'; return { ok, row, ms }; }
  }
  row.did = 'ran';
  g.apply(RUN(l.target));
  for (let q = 0; q < 200 && g.state.activeRun && !g.state.winner; q++) if (!g.step()) break;
  row.got = g.state.runner.score - s.runner.score;
  row.died = g.state.winner === 'corp';
  return { ok: true, row, ms };
}
