import { activePrompt, cardDef, findCardAnywhere, getLegalActions, isLegalAction, type CardInstance, type GameAction, type GameState } from '../../core';
import { hiddenFromRunner } from '../../core/engine/helpers';
import { rezCost } from '../../core/engine/cardEffects';
import { canPaySteal, serverDeny, stealHit, stealWorth, trapCost, unseenAgendas } from '../accessPrices';
import { builtBoard } from '../boards';
import { CARDS, stolenPointsOf } from '../cards';
import { note } from '../diagnostics';
import { accessDamage, stealDamage } from '../effectValues';
import { GameRunner } from '../playout';
import { withPricing } from '../pricing';
import { guessRunnerView, replyAgents } from '../runnerReply';
import type { RunnerMemory } from '../runs';
import { unseenTraps } from '../serverOdds';
import { noteSwallowed } from '../stepCounts';
import { decisionSeedFor, decisionWork, HIDDEN_DRAW_SAMPLE, type PlanMemory } from '../turnPlanner';
import { progress, stealWins } from '../valueModel';
import { simulate } from '../promptOutcome';
import { stealEnd } from './read';

/**
 * Prepare, then steal: at the start of the Runner's turn, a line that steals from a remote today's own
 * plan does not run: nothing, credits, or one or two set-up plays, then the run. turnPlanner.ts planTurn asks `find` once
 * a turn, after its own pick, and `next` before every later decision, so the line found is played through.
 *
 * The line is looked for on guessed boards that hold an agenda (guessRunnerView, rule 10.2.2a), judged on fresh ones by
 * the walk (runLine), and played out on some of those by the reply's players. It is played when it steals a point or more a board and
 * kills the Runner on none. Nothing here reads a hidden card of the real board: that board gives the deals, the table's
 * public shape and the Runner's own cards (tests/stealLine.test.ts deals the hidden cards again).
 */
export const STEAL = {
  /** Guessed boards dealt to look for a line on, and the most of them with an agenda looked at. */
  deals: 5,
  looks: 2,
  /** Lines judged on one of them. */
  tries: 4,
  /** Fresh boards the walk judges a line on, and how many of those it is played out on. */
  judged: 8,
  played: 3,
  /** Points a board a line has to steal. */
  bar: 1,
  /**
   * The work cap on one search (turnPlanner.ts decisionWork's unit): once over, today's pick is played. Sized on the
   * slowest 186 of 28,731 searches (one over 2 s) and on 572 lines (3 to 4 in 100 lost to it).
   */
  workCap: 2500,
};

/** A set-up play and the Runner's answers to the prompts it asked, kept so the line played is the line judged. */
export interface StealStep {
  action: GameAction;
  answers: GameAction[];
}
/** A line: the set-up plays, then the run on `target`. */
interface Steal {
  steps: StealStep[];
  target: string;
}
/** What the Runner's own side shows of a play made: its clicks, its credits, its cards in hand and play with their counters, its runs. */
interface Mark {
  clicks: number;
  runs: number;
  own: string;
}
/**
 * The search of one turn: the turn it was made on, and the line still held (none: no line, or it is over). Asking changes
 * nothing: the line moves on when the position shows the play last offered was made, so a position asked twice gets the
 * same answer.
 */
export interface HeldSteal {
  turn: string;
  line?: Steal;
  /** The step offered next (steps.length: the run), and the Runner's side as it was offered (none yet: not offered). */
  at: number;
  mark?: Mark;
  /** The kept answers of the step under way still to give, and the prompt last answered with its answer. */
  answers: GameAction[];
  answered?: { prompt: string; answer: GameAction | null };
  /** What the Runner sees of the Corp's side when the line was judged (seenTable). */
  table: string;
}

/** Measurement: a turn with no line is searched again on the guessed boards with a click spent and the Corp poorer. */
export type DrainArm = 'click' | 'cheap' | 'dear' | 'any' | 'zero' | 'none';
export const DRAIN: { on?: (state: GameState, ran: string | undefined, again: (arm: DrainArm) => { line: Steal | null; drains: number[]; capped: boolean }) => void } = {};
function drained(b: GameState, arm: DrainArm, drains: number[]): GameState {
  const costs = Object.values(b.corp.servers).filter(v => !v.isRemote || (arm === 'any' && !v.root.some(isAgenda))).flatMap(v => v.ice).filter(c => !c.isRezzed).map(c => rezCost(b, c)).filter(c => c > 0 && c <= b.corp.credits);
  const by = arm === 'click' ? 0 : arm === 'zero' ? b.corp.credits : !costs.length ? 0 : arm === 'cheap' ? Math.min(...costs) : Math.max(...costs);
  drains.push(by);
  return { ...b, runner: { ...b.runner, clicks: b.runner.clicks - 1 }, corp: { ...b.corp, credits: b.corp.credits - by } };
}

/** The work cap reached: the search ends with no line. */
class OverWork extends Error {}

const GAIN: GameAction = { type: 'GAIN_CREDIT', player: 'runner' };
/** The run on `id` where it is legal now. */
const runOn = (s: GameState, id: string): GameAction | undefined => getLegalActions(s, 'runner').find(a => a.type === 'INITIATE_RUN' && a.targetServerId === id);
const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
/** The first of the fresh deals a line is judged on (the ones it is looked for on come before). */
const FRESH = 20;
const mix = (seed: number, j: number) => (Math.imul(seed ^ (j * 0x9e3779b9), 0x85ebca6b) ^ (j * 0xc2b2ae35)) >>> 0;
const turnOf = (state: GameState) => `${state.id}|${state.turnNumber}`;
/** The Runner's action phase with nothing under way. */
const atMain = (s: GameState) => s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s) && !s.winner;
const withClicksAndCredits = (s: GameState, clicks: number, credits: number): GameState => ({ ...s, runner: { ...s.runner, clicks: s.runner.clicks + clicks, credits: s.runner.credits + credits } });

/** What a person sees of the Corp's side of the table: its cards as they lie, their counters, the scores. */
const seenTable = (s: GameState): string =>
  JSON.stringify([
    s.corp.scoreArea.length,
    s.corp.archives.faceUp.length,
    s.corp.archives.faceDown.length,
    ...Object.values(s.corp.servers).map(v => [v.id, ...[...v.ice, ...v.root].map(c => [c.instanceId, !!c.isRezzed, c.isRezzed || c.faceUp ? c.cardCode : 0, c.advancementCounters, c.tokens])]),
  ]);

/** The board with the server's guessed cards known to the Runner: a copy, given to the walk only. */
function shown(s: GameState, id: string): GameState {
  const server = s.corp.servers[id];
  if (!server) return s;
  const show = (c: CardInstance): CardInstance => (c.isRezzed ? c : { ...c, runnerKnows: true });
  return { ...s, corp: { ...s.corp, servers: { ...s.corp.servers, [id]: { ...server, ice: server.ice.map(show), root: server.root.map(show) } } } };
}

/** The set-up plays worth trying: every install and paid ability, and the events that only gain or draw (CardAI gainOnly). Copies count once. */
function setups(s: GameState): GameAction[] {
  const own = [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
  const seen = new Set<string>();
  return getLegalActions(s, 'runner').filter(a => {
    if (a.type !== 'INSTALL_CARD' && a.type !== 'USE_ABILITY' && a.type !== 'PLAY_OPERATION_OR_EVENT') return false;
    const card = own.find(c => c.instanceId === a.cardInstanceId);
    if (!card || (a.type === 'PLAY_OPERATION_OR_EVENT' && !CARDS[card.cardCode]?.gainOnly)) return false;
    const play = JSON.stringify({ ...a, cardInstanceId: card.cardCode });
    return !seen.has(play) && !!seen.add(play);
  });
}

/** A play told apart by the Runner's own card and the places on the table, never by what a facedown card is. */
const playKey = (s: GameState, a: GameAction): string => {
  const id = 'cardInstanceId' in a ? a.cardInstanceId : undefined;
  return JSON.stringify({ ...a, cardInstanceId: id && (findCardAnywhere(s, id)?.cardCode ?? id) });
};
const lineKey = (s: GameState, l: Steal): string => [...l.steps.map(x => playKey(s, x.action)), l.target].join('>');

/** The next kept answer for the Runner's prompt, where it is a legal one here; the rest are dropped at the first that is not. */
function keptAnswer(state: GameState, kept: GameAction[]): GameAction | null {
  const prompt = activePrompt(state);
  const next = kept.shift();
  if (!next || prompt?.side !== 'runner' || next.type !== 'RESOLVE_PROMPT') return null;
  const answer: GameAction = { ...next, promptId: prompt.id };
  if (isLegalAction(state, answer)) return answer;
  kept.length = 0;
  return null;
}

/**
 * The Corp's quick answer in a run played out here to a card that fetches or installs its own cards (Drafter, Ablative
 * Barrier, Tucana): it does so, with the most cards, first in the legal order, away from the server under attack. That hardly touches the
 * run under way, and pricing those picks was most of the slowest searches' work. Null for every other prompt, a choice
 * with an answer that ends the run among them: the Corp's own answer.
 */
function plainAnswer(state: GameState): GameAction | null {
  const prompt = activePrompt(state);
  if (prompt?.side !== 'corp' || !state.activeRun) return null;
  if (picksOwn(state)) {
    const taken = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds.length : -1);
    return getLegalActions(state, 'corp').reduce<GameAction | null>((best, a) => (taken(a) > (best ? taken(best) : -1) ? a : best), null);
  }
  if (prompt.kind !== 'effect_choice') return null;
  const answers = getLegalActions(state, 'corp').filter(a => a.type === 'RESOLVE_PROMPT');
  if (prompt.options.some(o => state.corp.servers[o.id])) {
    const at = state.activeRun.server;
    return answers.find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && a.choice.optionId !== at) ?? null;
  }
  const boards = answers.map(a => simulate(state, a));
  return boards.every(b => b?.activeRun) ? (answers.find((_, i) => picksOwn(boards[i]!)) ?? null) : null;
}
/** Whether the Corp is asked to pick among its own cards in HQ, R&D or Archives. */
function picksOwn(state: GameState): boolean {
  const prompt = activePrompt(state);
  if (prompt?.side !== 'corp' || prompt.kind !== 'effect_cards' || !prompt.candidateIds.length) return false;
  const { hq, rd, archives } = state.corp;
  const away = new Set([...hq, ...rd, ...archives.faceUp, ...archives.faceDown].map(c => c.instanceId));
  return prompt.candidateIds.every(id => away.has(id));
}

/** The search on `state` (the real board), for lines on the remotes not in `skip`; `only`: judges that one line. */
function search(state: GameState, skip: ReadonlySet<string>, known: RunnerMemory, only?: Steal, arm?: { arm: DrainArm; drains: number[]; capped: boolean }): Steal | null {
  const players = replyAgents();
  if (!players) throw new Error('stealLine.ts: no reply agents registered (index.ts registers them as the AI loads)');
  const started = performance.now();
  const seed = decisionSeedFor(state, 'runner');
  const work = decisionWork();
  const spend = () => {
    if (work() >= STEAL.workCap) throw new OverWork();
  };
  const as = <T>(j: number, fn: () => T): T => withPricing({ frozen: true, decisionSeed: mix(seed, 100 + j) }, fn);
  const dealt = new Map<number, GameState>();
  const board = (j: number): GameState => {
    let b = dealt.get(j);
    if (!b) {
      b = as(j, () => guessRunnerView(state, HIDDEN_DRAW_SAMPLE, known));
      if (arm && arm.arm !== 'none') b = drained(b, arm.arm, arm.drains);
      dealt.set(j, b);
    }
    return b;
  };

  /** The board after a set-up play, its prompts answered (the kept answers first), with the Runner's answers; null when it does not come back to the action phase. */
  const play = (from: GameState, { action, answers }: StealStep): { board: GameState; step: StealStep } | null => {
    const kept = [...answers];
    const given: GameAction[] = [];
    let game: GameRunner;
    try {
      game = new GameRunner(builtBoard(from, action), { corp: players.corp(), runner: players.runner() }, true);
      for (let i = 0; i < 20 && activePrompt(game.state); i++) {
        const mine = activePrompt(game.state)!.side === 'runner';
        const answer = mine ? keptAnswer(game.state, kept) : null;
        if (answer) game.apply(answer);
        else if (!game.step()) return null;
        if (mine) given.push(game.last!);
        spend();
      }
    } catch (e) {
      if (e instanceof OverWork) throw e;
      noteSwallowed(e, 'steal line set-up');
      return null;
    }
    const end = game.state;
    return end.activePlayer === 'runner' && !end.winner && !end.activeRun && !activePrompt(end) ? { board: end, step: { action, answers: given } } : null;
  };
  const after = (from: GameState, line: Steal): GameState | null => {
    let b: GameState | null = from;
    for (const step of line.steps) b = b && (play(b, step)?.board ?? null);
    return b?.corp.servers[line.target] ? b : null;
  };
  /** The run played out from here by the reply's players. */
  const ranFrom = (b: GameState, id: string): GameState => {
    const run = runOn(b, id);
    if (!run) return b;
    const game = new GameRunner(builtBoard(b, run), { corp: players.corp(), runner: players.runner() }, true);
    for (let i = 0; i < 120 && game.state.activeRun && !game.state.winner; i++) {
      const plain = plainAnswer(game.state);
      if (plain) game.apply(plain);
      else if (!game.step()) break;
      spend();
    }
    return game.state;
  };

  /** Whether the walk steals from the server on this board, and the credits it spends. */
  const steals = (b: GameState, id: string): { yes: boolean; spent: number } => {
    spend();
    const { reaches, end } = stealEnd(shown(b, id), id);
    return { yes: reaches && !end?.noSteal && b.corp.servers[id].root.some(isAgenda), spent: end ? b.runner.credits - end.pool : NaN };
  };
  /** The clicks for credits the run needs first; -1 when no number of them is enough. */
  const creditsFirst = (b: GameState, id: string): number => {
    const clicks = b.runner.clicks;
    if (clicks < 1 || (clicks > 1 && !steals(withClicksAndCredits(b, 0, clicks - 1), id).yes)) return -1;
    for (let k = 0; k < clicks; k++) if (steals(withClicksAndCredits(b, -k, k), id).yes) return k;
    return -1;
  };

  /**
   * The lines that steal on one guessed board, shortest first. A first play goes on to a second when it changes whether or for how much the
   * run steals, gains credits or cards, or makes a new play legal.
   */
  function* lines(b: GameState): Generator<Steal> {
    const targets = Object.values(b.corp.servers).filter(v => v.isRemote && !skip.has(v.id) && v.root.some(isAgenda)).map(v => v.id);
    const line = (steps: StealStep[], credits: number, target: string): Steal => ({ steps: [...steps, ...Array.from({ length: credits }, () => ({ action: GAIN, answers: [] }))], target });
    for (const id of targets) {
      const k = creditsFirst(b, id);
      if (k >= 0) yield line([], k, id);
    }
    if (b.runner.clicks < 2) return;
    const RICH = 40;
    const base = new Map(targets.map(id => [id, steals(withClicksAndCredits(b, 0, RICH), id)] as const));
    const first = setups(b);
    const legal = new Set(first.map(a => playKey(b, a)));
    const further: { board: GameState; step: StealStep }[] = [];
    for (const action of first) {
      const done = play(b, { action, answers: [] });
      if (!done) continue;
      const gains = done.board.runner.credits - b.runner.credits > 1 || done.board.runner.grip.length > b.runner.grip.length;
      let on = gains || setups(done.board).some(a => !legal.has(playKey(done.board, a)));
      for (const id of targets) {
        if (!done.board.corp.servers[id]) continue;
        const now = steals(withClicksAndCredits(done.board, 0, RICH), id);
        const was = base.get(id)!;
        if (now.yes !== was.yes || Math.abs(now.spent - was.spent) >= 0.01) on = true;
        else if (!gains) continue;
        const k = creditsFirst(done.board, id);
        if (k >= 0) yield line([done.step], k, id);
      }
      if (on) further.push(done);
    }
    for (const one of further) {
      if (one.board.runner.clicks < 2) continue;
      for (const action of setups(one.board)) {
        const two = play(one.board, { action, answers: [] });
        if (!two) continue;
        for (const id of targets) {
          const k = two.board.corp.servers[id] ? creditsFirst(two.board, id) : -1;
          if (k >= 0) yield line([one.step, two.step], k, id);
        }
      }
    }
  }

  const traps = [...new Set(as(0, () => unseenTraps(state).traps))];
  const agendas = [...new Set(as(0, () => unseenAgendas(state).codes))];
  /** The root cards the Runner can't see: any may be a trap or an agenda the list still holds. */
  const unseen = new Set(Object.values(state.corp.servers).flatMap(v => (v.isRemote ? v.root : [])).filter(hiddenFromRunner).map(c => c.instanceId));
  /** The walk's word on one board: the points it can pay to steal where they are worth the cards and tags the run and the steal cost, a trap's cost in points, and whether the steal, a trap there, or a trap or agenda still unseen would kill. */
  const walked = (b: GameState, id: string): { points: number; trap: number; dead: boolean } => {
    spend();
    const got = stealEnd(shown(b, id), id);
    const { end } = got;
    if (!got.reaches || !end) return { points: 0, trap: 0, dead: false };
    const grip = Math.max(0, b.runner.grip.length - end.damage - end.discard);
    const purse = got.purse();
    const root = b.corp.servers[id].root;
    // The board the steal's additional cost is paid on (1.16.10b)
    const there: GameState = { ...b, runner: { ...b.runner, clicks: end.clicks, credits: end.pool, tags: end.tags, grip: b.runner.grip.slice(0, grip) } };
    const inPoints = (cost: number) => (cost ? cost / stealWorth(b, 1, serverDeny(b, id)) : 0);
    let points = 0;
    let trap = 0;
    let hurt = 0;
    let wins = false;
    // A facedown one too as if rezzed: the Corp may rez it before the access (Angelique, Mavirus)
    const kills = (code: string, at: CardInstance) => accessDamage(b, code, at.advancementCounters, 'rezzed') > grip;
    // An agenda's own damage kills as a trap's does, unless its steal wins first (10.3.1a, c)
    const kill = (code: string) => !end.noSteal && stealDamage(code, b) > grip && !stealWins(b, stolenPointsOf(code, id));
    let dead = root.some(c => unseen.has(c.instanceId) && (traps.some(code => kills(code, c)) || agendas.some(kill)));
    for (const c of root) {
      if (isAgenda(c)) {
        if (end.noSteal || !canPaySteal(there, id, c, purse)) continue;
        points += stolenPointsOf(c.cardCode, id);
        // A steal that wins takes none of its own damage (10.3.1a, c); any other kills with more than the grip (10.4.4)
        if ((wins ||= stealWins(b, points))) continue;
        const hit = stealHit(there, id, c, grip, purse);
        hurt += hit.price;
        if (hit.damage > grip) dead = true;
      } else if (kills(c.cardCode, c)) dead = true;
      else trap += inPoints(trapCost(b, c.cardCode, c.advancementCounters, c.isRezzed ? 'rezzed' : 'remote', grip));
    }
    return { points: points && inPoints(got.harm() + hurt) < points ? points : 0, trap, dead };
  };
  /** The mean points over `n` fresh boards; null once a death or too few points refuse the line (at most 3 a board still to come). */
  const judge = (line: Steal, n: number, on: (b: GameState, j: number) => { points: number; dead: boolean }): number | null => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const j = FRESH + i;
      const b = as(j, () => after(board(j), line));
      if (b) {
        const got = as(j, () => on(b, j));
        if (got.dead) return null;
        sum += got.points;
      }
      if (sum + 3 * (n - 1 - i) < STEAL.bar * n) return null;
    }
    return sum / n;
  };
  const verdict = (line: Steal): 'steals' | 'walk' | 'played' => {
    const trap = new Map<number, number>();
    const said = judge(line, STEAL.judged, (b, j) => {
      const w = walked(b, line.target);
      trap.set(j, w.trap);
      return { points: w.points - w.trap, dead: w.dead };
    });
    if (said === null || said < STEAL.bar) return 'walk';
    const got = judge(line, STEAL.played, (b, j) => {
      const end = ranFrom(b, line.target);
      return { points: progress(end, 'runner') - progress(state, 'runner') - (trap.get(j) ?? 0), dead: end.winner === 'corp' };
    });
    return got === null || got < STEAL.bar ? 'played' : 'steals';
  };

  const told = (line: Steal | null, capped = false): Steal | null => {
    note(d => d.onSteal?.(line && { plays: line.steps.map(x => x.action), target: line.target }, work(), capped, performance.now() - started));
    return line;
  };
  try {
    if (only) return told(verdict(only) === 'steals' ? only : null);
    if (!Object.values(state.corp.servers).some(v => v.isRemote && !skip.has(v.id) && v.root.length)) return null;
    const tried = new Set<string>();
    for (let j = 0, looked = 0; j < STEAL.deals && looked < STEAL.looks; j++) {
      const b = board(j);
      if (!Object.values(b.corp.servers).some(v => v.isRemote && !skip.has(v.id) && v.root.some(isAgenda))) continue;
      looked++;
      const found = lines(b);
      let more: Steal | undefined;
      for (let n = 0; n < STEAL.tries; ) {
        const next: Steal | undefined = more ?? as(j, () => found.next()).value;
        more = undefined;
        if (!next) break;
        const key = lineKey(state, next);
        if (tried.has(key)) continue;
        tried.add(key);
        n++;
        const v = verdict(next);
        if (v === 'steals') return told(next);
        // The walk steals and the play does not: the right line is often one credit short
        if (v === 'played' && state.runner.clicks - next.steps.length > 1) more = { steps: [...next.steps, { action: GAIN, answers: [] }], target: next.target };
      }
    }
    return told(null);
  } catch (e) {
    if (arm && e instanceof OverWork) arm.capped = true;
    if (e instanceof OverWork) return told(null, true);
    throw e;
  }
}

/** The steal lines of one agent (runnerAI.ts), kept in its plan memory. */
export interface StealLines {
  /** The next play of the line under way, or null: none, or it no longer holds. */
  next(state: GameState): GameAction | null;
  /** A new line's first play, asked once a turn; `ran`: the server today's own plan runs. */
  find(state: GameState, ran?: string): GameAction | null;
}

const markOf = (s: GameState): Mark => {
  const { grip, rig, stack, heap } = s.runner;
  const cards = [...rig.programs, ...rig.hardware, ...rig.resources].map(c => [c.instanceId, c.tokens, c.hostedCards?.length, c.chosenCardId]);
  return { clicks: s.runner.clicks, runs: s.runsThisTurn.length, own: JSON.stringify([s.runner.clicks, s.runner.credits, grip.map(c => c.instanceId), cards, stack.length, heap.length, s.turnFlags]) };
};
/** Whether the play offered at `was` has been made since: its card has left the hand, its click is spent, its run was made, or (an ability) the Runner's side changed. */
function made(s: GameState, play: GameAction | undefined, was: Mark): boolean {
  const now = markOf(s);
  if (!play) return now.runs > was.runs;
  if (play.type === 'INSTALL_CARD' || play.type === 'PLAY_OPERATION_OR_EVENT') return !s.runner.grip.some(c => c.instanceId === play.cardInstanceId);
  return play.type === 'GAIN_CREDIT' ? now.clicks < was.clicks : now.own !== was.own;
}

/** Measurement: the search asked now, on every remote, whatever was asked before this turn. */
export function searchNow(state: GameState, known: RunnerMemory): { held: HeldSteal | null; capped: boolean; work: number } {
  const out = { arm: 'none' as DrainArm, drains: [] as number[], capped: false };
  const work = decisionWork();
  const line = atMain(state) ? search(state, new Set(), known, undefined, out) : null;
  return { held: line && { turn: turnOf(state), at: 0, answers: [], table: seenTable(state), line }, capped: out.capped, work: work() };
}

export function stealLines(memory: PlanMemory, known: RunnerMemory): StealLines {
  const step = (state: GameState): GameAction | null => {
    const held = memory.steal;
    const line = held?.line;
    if (!held || !line) return null;
    if (held.mark && made(state, line.steps[held.at]?.action, held.mark)) {
      held.at++;
      delete held.mark;
    }
    const next = line.steps[held.at];
    // The Corp's side changed on the way: the run is judged again as things stand
    const play = next
      ? isLegalAction(state, next.action) && next.action
      : held.at === line.steps.length && (seenTable(state) === held.table || search(state, new Set(), known, line)) && runOn(state, line.target);
    if (!play) {
      delete held.line;
      return null;
    }
    if (!held.mark) {
      held.mark = markOf(state);
      held.answers = next ? [...next.answers] : [];
      delete held.answered;
    }
    return play;
  };
  return {
    next: state => (memory.steal?.turn === turnOf(state) && atMain(state) ? step(state) : null),
    find: (state, ran) => {
      if (memory.steal?.turn === turnOf(state) || !atMain(state)) return null;
      const line = search(state, new Set(ran ? [ran] : []), known);
      memory.steal = { turn: turnOf(state), at: 0, answers: [], table: seenTable(state), ...(line ? { line } : {}) };
      if (!line && DRAIN.on) {
        const mark = memory.steal;
        DRAIN.on(state, ran, arm => {
          const out = { arm, drains: [] as number[], capped: false };
          return { line: search(state, new Set(ran ? [ran] : []), known, undefined, out), drains: out.drains, capped: out.capped };
        });
        memory.steal = mark;
      }
      return step(state);
    },
  };
}

/** The answer kept for the Runner's prompt while a line's set-up play is under way, or null (runnerAI.ts asks it before its own); a prompt asked twice gets the same. */
export function heldStealAnswer(state: GameState, memory: PlanMemory): GameAction | null {
  const held = memory.steal;
  const prompt = activePrompt(state);
  if (!held?.line || !prompt || held.turn !== turnOf(state) || state.activeRun) return null;
  if (held.answered?.prompt !== prompt.id) held.answered = { prompt: prompt.id, answer: keptAnswer(state, held.answers) };
  const { answer } = held.answered;
  return answer && isLegalAction(state, answer) ? answer : null;
}
