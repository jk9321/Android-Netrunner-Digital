import { CardInstance, GameState, activePrompt, cardDef } from '../core';
import { evaluate } from './evaluate';
import { answerPrompt, simulate } from './prompts';
import { BLOCK, asRezzed, bypassesAhead, iceCost, iceCreditNeed } from './runs';
import { paidBoard, rezPayments, type RezPayment } from './rezPayment';
import { runDestination } from '../core/engine/priority';
import { iceStop } from './iceValues';
import { certainWin, runLoss, stakeServer, stealPrice } from './corp/pools';
import { stealWins } from './valueModel';
import { runnerPorts, type RezLine } from './runnerPorts';
import { asSide } from './pricing';
import { CARDS } from './cards';
import { memo } from './valueModel';
import type { LineStep } from './walk/traversal';

/**
 * The rez model (Jeff's rule): what rezzing the
 * approached ice in a run is worth to the Corp, in the value model's credits. The Corp may rez the approached ice only in the approach-ice paid
 * ability window (rules 6.4.3, 6.9.2b); ice left unrezzed is not encountered and the Runner moves past it (6.9.2c).
 *
 * The run is played out both ways and the boards compared with evaluate, Corp view, with the run over:
 *   pass: the Runner goes on to the ice further in (restOfRun: rezzed ice stops it or takes its toll, and the Corp
 *         rezzes the unrezzed ice there when that plays out better) and, if nothing stops it, gets in.
 *   rez:  the rez cost on the Corp's credit slide (a broke Corp pays more per credit, and the slide's need counts the
 *         unrezzed ice on centrals and agenda remotes, which is what agendaMoney charged), the ice's worth rezzed
 *         rather than unrezzed (iceWorth), any on-rez effect (Ping's tag); then the ice stops the run if the Runner
 *         can't pay to get past it (iceCreditNeed), or the Runner pays its toll (iceCost) and goes on in as above, poorer.
 * Getting in takes the agendas in the root (stolen), the root cards the Runner has the credits left to trash (rules
 * 7.1.5), and on HQ, R&D and Archives the agendas by the odds (runLoss).
 *
 * Comparing after the run matters: evaluate on a board mid-run counts affordable unrezzed ice as protecting an agenda
 * the Runner is about to walk past, so "before" would look safer than the run really leaves it.
 * Breakable ice off an agenda server only earns its toll.
 *
 * Not priced: inner ice rezzed in the playout is flipped by hand, so its on-rez effects (Ping's
 * tag) count only for the approached ice, which goes through the engine; and both branches leave the Runner's
 * remaining clicks as they are (a stopped Runner may run again this turn).
 */
export function modelRezGain(state: GameState, ice: CardInstance): number {
  const parts = modelRezParts(state, ice);
  return parts ? parts.rez - parts.pass : -Infinity;
}

/** Both outcomes of modelRezGain, and whether the rez stops the run (undefined: the rez can't be played out). */
export function modelRezParts(state: GameState, ice: CardInstance): { pass: number; rez: number; stops: boolean } | undefined {
  const run = state.activeRun;
  if (!run || run.icePosition === null) return undefined;
  let after = simulate(state, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId });
  for (let i = 0; after && i < 3 && activePrompt(after)?.side === 'corp'; i++) after = simulate(after, answerPrompt(after, 'corp'));
  if (!after?.activeRun) return undefined;
  const rezzed = after.corp.servers[run.server]?.ice.find(c => c.instanceId === ice.instanceId);
  if (!rezzed?.isRezzed) return undefined;
  // With no unrezzed ice further in, the walk's reading of the rest of the run (rezReading); elsewhere, and where the
  // walk refuses a branch, today's reading below (tracker F168 owns joining the two)
  const walked = rezReading(state, ice, after);
  if (walked) return { pass: walked.pass, rez: walked.rez, stops: walked.stops };
  const pass = restOfRun(state, run.icePosition - 1);
  if (runBypassed(after, rezzed)) return { pass, rez: restOfRun(after, run.icePosition - 1), stops: false };
  const need = iceCreditNeed(after, rezzed);
  const stops = need === BLOCK || need > after.runner.credits;
  return { pass, rez: stops ? evaluate(ended(after), 'corp') : throughIce(after, rezzed, run.icePosition), stops };
}

/**
 * The approached ice, rezzed in this state, is one the declared run bypasses (S-Dobrado's event, Alarm
 * Clock, the rig's bypass cards and their counters: all public, runs.ts bypassesAhead; 6.5.8a).
 */
export function runBypassed(state: GameState, ice: CardInstance): boolean {
  const run = state.activeRun;
  if (!run || run.icePosition === null) return false;
  return bypassesAhead(state, state.corp.servers[run.server].ice.slice(0, run.icePosition + 1), true).has(ice.instanceId);
}

/**
 * The rest of the run from the ice at `position` inward (-1: the server), Corp view: rezzed ice stops a Runner that
 * can't pay to get past it (iceCreditNeed) or takes its toll; at unrezzed ice the Corp can afford, the better of
 * rezzing it and not (it will get that window too: rules 6.4.3, 6.9.2b), so a toll here can set up a stop further in.
 */
function restOfRun(state: GameState, position: number): number {
  const server = state.activeRun ? state.corp.servers[state.activeRun.server] : undefined;
  // Past the attacked server's ice: the breach is at the server the run breaches (stakeServer, F169: Maintenance
  // Access and Baker take the Runner elsewhere), not the attacked server's root
  if (!server || position < 0) return gotIn(state, state.runner.credits, state.activeRun && stakeServer(state.activeRun));
  const ice = server.ice[position];
  if (!ice) return gotIn(state, state.runner.credits, state.activeRun && stakeServer(state.activeRun));
  if (!ice.isRezzed) {
    let best = restOfRun(state, position - 1);
    // Each way the Corp can pay for it (rezPayment.ts: credits, Biawak's forfeit, hosted credits; none where it cannot
    // be rezzed money aside), its board after the payment (the forfeited agenda's points gone, Greenmail's credits back)
    // read by evaluate as the rest of the run is
    const rezzed = asRezzed(state, ice);
    for (const way of payWays(state, ice)) {
      const paid = paidBoard(state, way);
      const sv = paid.corp.servers[server.id];
      const after: GameState = { ...paid, corp: { ...paid.corp, servers: { ...paid.corp.servers, [server.id]: { ...sv, ice: sv.ice.map((c, i) => (i === position ? rezzed : c)) } } } };
      best = Math.max(best, atRezzed(after, rezzed, position));
    }
    return best;
  }
  return atRezzed(state, ice, position);
}

function atRezzed(state: GameState, ice: CardInstance, position: number): number {
  const need = iceCreditNeed(state, ice);
  if (need === BLOCK || need > state.runner.credits) return evaluate(ended(state), 'corp');
  return throughIce(state, ice, position);
}

/** The Runner pays to get past this rezzed ice (in credits where it can, the rest at a credit each) and goes on in. */
function throughIce(state: GameState, ice: CardInstance, position: number): number {
  const need = iceCreditNeed(state, ice);
  const toll = Math.min(iceCost(state, ice), iceStop(state));
  const paid = Math.min(Math.max(toll, need), Math.max(0, state.runner.credits));
  const poorer: GameState = { ...state, runner: { ...state.runner, credits: state.runner.credits - paid } };
  return restOfRun(poorer, position - 1) + Math.max(0, toll - paid);
}

const ended = (state: GameState): GameState => ({ ...state, activeRun: null });

/**
 * The ways restOfRun plays out for an inner rez: the cheapest in credits alone, and the first agenda to give up
 * (rezPayment.ts forfeits' order) where a forfeit pays part of it; additional costs (liability's bad publicity or tag)
 * at their first option, as the walk's rez is.
 */
function payWays(state: GameState, ice: CardInstance): RezPayment[] {
  const ways = rezPayments(state, ice);
  const plain = ways.find(w => !w.forfeit);
  const forfeit = ways.find(w => w.forfeit);
  return [...(plain ? [plain] : []), ...(forfeit ? [forfeit] : [])];
}

/**
 * The board after the Runner gets into the server `at` (the server the run breaches: stakeServer, or the walk's line's `breachAs`; every caller names it) with `spare` credits for trash costs, Corp view: agendas in
 * the root stolen, the root cards it can afford trashed (cheapest first), and the central's agendas by the odds.
 */
function gotIn(state: GameState, spare: number, at: string | null | undefined): number {
  const server = state.activeRun && at ? state.corp.servers[at] : undefined;
  if (!server) return evaluate(ended(state), 'corp');
  const agendas = server.root.filter(c => cardDef(c).type_code === 'agenda');
  const trashable = server.root
    .filter(c => cardDef(c).type_code !== 'agenda' && typeof cardDef(c).trash_cost === 'number')
    .sort((a, b) => (cardDef(a).trash_cost ?? 0) - (cardDef(b).trash_cost ?? 0));
  const trashed: CardInstance[] = [];
  let money = Math.max(0, spare);
  for (const card of trashable) {
    const cost = cardDef(card).trash_cost ?? 0;
    if (cost > money) break;
    money -= cost;
    trashed.push(card);
  }
  const gone = new Set([...agendas, ...trashed].map(c => c.instanceId));
  const points = agendas.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0);
  const after: GameState = {
    ...state,
    corp: {
      ...state.corp,
      servers: { ...state.corp.servers, [server.id]: { ...server, root: server.root.filter(c => !gone.has(c.instanceId)) } },
      archives: { ...state.corp.archives, faceUp: [...state.corp.archives.faceUp, ...trashed.map(c => ({ ...c, isRezzed: false }))] },
    },
    runner: {
      ...state.runner,
      credits: state.runner.credits - (Math.max(0, spare) - money),
      score: state.runner.score + points,
      scoreArea: [...state.runner.scoreArea, ...agendas],
    },
  };
  // F173: a root set that wins ends the game (10.3.1c). Certain (stealable: certainWin) is the lost game, on
  // evaluate's sentinel; otherwise its price on the clock (stealPrice), off the board with the agendas gone and the score unchanged
  if (stealWins(state, points)) {
    if (certainWin(state, server.id, 1)) return evaluate({ ...after, winner: 'runner' }, 'corp');
    const kept: GameState = { ...after, runner: { ...after.runner, score: state.runner.score, scoreArea: state.runner.scoreArea } };
    return evaluate(ended(kept), 'corp') - stealPrice(state, points) - runLoss(kept);
  }
  // runLoss on the board with the root agendas already taken: what HQ, R&D or Archives would still give up
  return evaluate(ended(after), 'corp') - runLoss(after);
}

/**
 * The rest of the run read by the walk, at an approach-ice window with no unrezzed ice further in (elsewhere today's
 * restOfRun reads it, tracker F168). Two branches on the Corp's decision view `state`, each the Runner's line through the
 * rest of the run (runnerPorts.rezLine: the Runner's view, its grip the Corp's guess) and the Corp's value of where it ends:
 *   rez   the board after the rez, as modelRezParts plays it (`after`);
 *   pass  the engine's PASS: the unrezzed ice is passed (6.9.2c).
 * A prompt the rez or the pass leaves open (Baz Wong's install as ice is rezzed) is answered first by that side's generic
 * answer. The end board (rezEnd) is priced with this file's own end of a run: a breach is gotIn on the server the line
 * breaches (its `breachAs`: Eru's, Beatriz's R&D), at the pool plus the credits kept back for unknown ice; a breach with no
 * steal (Ansel's noSteal) or no breach (`noBreach`), and every other end, evaluate with the run over. The walk's own
 * refusal 'past' (no toll at the server, nothing to choose) is straight in. Any other refusal: undefined, today's reading
 * (tallied). Named debts: the Corp-side subroutine effects the line carries as labels (Ansel's, Brân's installs) are
 * not on the end board. F195: a line that breaches the attacked server meets the Corp's own stop
 * there (corp/rez.ts stopEnd through rezEndPorts: the window's policy, learned round 1 part 2) on the board at the
 * approach to the server; a priced stop counts only where its end is final (stopGain's rerun gate); a stopper kept for a
 * later run this turn is not priced. Not on it: the 'past' refusal and a redirected breach.
 * `bypass`: the rez branch's line bypasses this ice: free (no cost: countedRez's 'pass') or paid (a cost: priced through
 * the end board, F155's one owner). `stops`: the rez branch's run ends at this ice (the walk's own end). `stopper`: the rez
 * branch ends by the Corp's own stopper at the server (F195; countedRez sends a free bypass to the priced compare).
 * Memoized per decision board and ice (countedRez and modelRezGain ask on the same board in one decideRez).
 */
export interface RezReading {
  pass: number;
  rez: number;
  stops: boolean;
  bypass: 'free' | 'paid' | 'no';
  stopper: boolean;
}

/**
 * The Corp's own stop on a branch's end board (F195; learned round 1 part 2 item 6, any stopper the window's policy fires):
 * corp/rez.ts registers stopEnd as it loads (corp/ reads this file; this file reaches corp/rez.ts only through here, as
 * the valuation layer reaches corp/ through corpPorts).
 */
export const rezEndPorts: { stopEnd: (board: GameState) => number | undefined } = {
  stopEnd: () => {
    throw new Error('rezEndPorts.stopEnd is not registered: src/ai/corp/rez.ts has not loaded; import src/ai, not one module alone');
  },
};

/** What the walk's rez reading did (a measurement turns it on; play never reads it). */
export const rezWalkStats = { on: false, asked: 0, outOfScope: 0, refused: 0, kept: 0 };
const tally = (k: 'asked' | 'outOfScope' | 'refused' | 'kept') => {
  if (rezWalkStats.on) rezWalkStats[k]++;
};


/** The walk's reading at this window, or undefined: out of scope (an unrezzed ice further in) or a branch refused. */
export function rezReading(state: GameState, ice: CardInstance, after?: GameState): RezReading | undefined {
  const run = state.activeRun;
  if (!run || run.icePosition === null || run.phase !== 'approach_ice') return undefined;
  const sv = state.corp.servers[run.server];
  if (!sv || sv.ice[run.icePosition]?.instanceId !== ice.instanceId) return undefined;
  const inward = sv.ice.slice(0, run.icePosition);
  if (inward.some(c => !c.isRezzed)) return (tally('outOfScope'), undefined);
  const r = memo(state, `rezReading:${ice.instanceId}`, () => {
    tally('asked');
    const read = readWalk(state, ice, inward, after) ?? null;
    if (!read) tally('refused');
    return read;
  });
  return r ?? undefined;
}

function readWalk(state: GameState, ice: CardInstance, inward: CardInstance[], after?: GameState): RezReading | undefined {
  const server = state.activeRun!.server;
  if (!after) {
    let a = simulate(state, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId });
    for (let i = 0; a && i < 3 && activePrompt(a)?.side === 'corp'; i++) a = simulate(a, answerPrompt(a, 'corp'));
    after = a ?? undefined;
  }
  let passed = simulate(state, { type: 'PASS', player: 'corp' });
  for (let i = 0; passed && i < 3 && activePrompt(passed)?.side === 'corp'; i++) passed = simulate(passed, answerPrompt(passed, 'corp'));
  const rezB = settled(after);
  const passB = settled(passed ?? undefined);
  if (!rezB || !passB) return undefined;
  const rez = branch(rezB, server);
  const pass = branch(passB, server);
  if (!rez || !pass) return undefined;
  const inner = new Set(inward.map(c => c.instanceId));
  const line = rez.line ?? [];
  const step = line.find(s => s.kind === 'bypass' && s.ice === ice.instanceId);
  return {
    pass: pass.value,
    rez: rez.value,
    // The run ends at this ice: stopped there (an end-the-run, out), not jacked out by choice nor stopped further in
    stops: rez.end === 'out' && !line.some(s => 'ice' in s && inner.has(s.ice)),
    bypass: step && step.kind === 'bypass' ? (bypassPaid(rezB, ice, step, rez.rig ?? []) ? 'paid' : 'free') : 'no',
    stopper: rez.stopper ?? false,
  };
}

/** A prompt the rez or the pass left open, answered by that side's generic answer (at most four). */
function settled(s: GameState | undefined): GameState | undefined {
  for (let n = 0; s && n < 4; n++) {
    const pr = activePrompt(s);
    if (!pr) break;
    const b: GameState = s;
    s = simulate(b, pr.side === 'runner' ? asSide('runner', () => answerPrompt(b, 'runner')) : answerPrompt(b, 'corp')) ?? undefined;
  }
  return s;
}

/** One branch: the Runner's line from board B and the Corp's value of where it ends; undefined where the walk refuses. */
function branch(B: GameState, server: string): { value: number; end: string; line?: LineStep[]; rig?: string[]; stopper?: boolean } | undefined {
  // The run ended as the rez or the pass resolved: the board as it stands
  if (!B.activeRun || B.activeRun.server !== server) return { value: evaluate(ended(B), 'corp'), end: 'out' };
  const l: RezLine = runnerPorts.rezLine(B);
  // At the server the run breaches (stakeServer, F169: its retry line); null, no breach (Burner): evaluate with the run over
  if (l.refused === 'past') return { value: gotIn(B, B.runner.credits, stakeServer(B.activeRun)), end: 'breach' };
  if (l.refused !== undefined) return undefined;
  if (l.kept > 0) tally('kept');
  const E = l.end;
  const credits = Math.max(0, E.pool + l.kept);
  const board = rezEnd(B, server, l, credits);
  const breach = E.kind === 'breach' && !E.noSteal && !l.noBreach;
  const at = l.breachAs ?? runDestination(B.activeRun);
  // F195: the line reaches the attacked server; the Corp's own stop there (part 2: the window's policy, stopEnd) on the
  // board at its approach. `end` stays the walk's: only the value is the stopper's
  const stop = breach && at === server ? rezEndPorts.stopEnd(rezEndBoard(board)) : undefined;
  const value = stop ?? (breach ? gotIn(board, credits, at) : evaluate(ended(board), 'corp'));
  return { value, end: E.kind, line: l.line, rig: l.rig, stopper: stop !== undefined };
}

/** The end board at the approach to the server, a new object: the Corp's paid-ability window there (6.9.4g). Exported for its pin. */
export const rezEndBoard = (b: GameState): GameState => ({
  ...b,
  pendingPrompts: [],
  priority: { step: 'approach_server', holder: 'corp', received: true },
  activeRun: { ...b.activeRun!, phase: 'approach_server', icePosition: null, serverApproached: false, encounter: null },
});

/** The branch board with the line's end on it: the Runner's credits, clicks, tags, grip losses and rig cards gone; the
 * Corp's credits and the ice rezzed on the line. Not carried (named): counters spent, credits spent from cards. */
function rezEnd(B: GameState, server: string, l: Extract<RezLine, { line: LineStep[] }>, credits: number): GameState {
  const E = l.end;
  const gone = new Set(E.gone.map(i => l.rig[i]));
  const lost = Math.max(0, Math.min(B.runner.grip.length, E.damage + E.discard));
  const rig = [...B.runner.rig.programs, ...B.runner.rig.hardware, ...B.runner.rig.resources];
  const keep = (cs: CardInstance[]) => cs.filter(c => !gone.has(c.instanceId));
  const up = new Set(E.up);
  const sv = B.corp.servers[server];
  return {
    ...B,
    runner: {
      ...B.runner,
      credits,
      clicks: E.clicks,
      tags: E.tags,
      grip: B.runner.grip.slice(0, B.runner.grip.length - lost),
      heap: [...B.runner.heap, ...B.runner.grip.slice(B.runner.grip.length - lost), ...rig.filter(c => gone.has(c.instanceId))],
      rig: { ...B.runner.rig, programs: keep(B.runner.rig.programs), hardware: keep(B.runner.rig.hardware), resources: keep(B.runner.rig.resources) },
    },
    corp: { ...B.corp, credits: E.corp, servers: { ...B.corp.servers, [server]: { ...sv, ice: sv.ice.map(c => (up.has(c.instanceId) ? asRezzed(B, c) : c)) } } },
  };
}

/** The line's bypass step at this ice has a cost (F155): a first-ice bypass for clicks (Alarm Clock), a hosted bypass for
 * credits (Physarum), a rig mode that spends a counter or the card. A cost in kind only (its price is the end board's). */
function bypassPaid(after: GameState, ice: CardInstance, step: Extract<LineStep, { kind: 'bypass' }>, rig: string[]): boolean {
  if (step.card === 'run') {
    const run = after.activeRun;
    const src = run ? [run.eventCode, ...run.runEffects.map(e => e.cardCode)].find(c => c && CARDS[c]?.runFacts?.firstIce) : undefined;
    const f = src ? CARDS[src].runFacts!.firstIce! : undefined;
    return (!f ? 0 : step.mode <= 1 ? f.clicks : (f.next?.clicks ?? 0)) > 0;
  }
  const id = rig[step.card];
  const card = [...after.runner.rig.programs, ...after.runner.rig.hardware, ...after.runner.rig.resources].find(c => c.instanceId === id);
  if (!card) return true;
  const host = CARDS[card.cardCode]?.holdFacts?.hostBypass;
  if (host && card.hostedOnId === ice.instanceId) return host.creditsPerSubroutine > 0;
  const cost = CARDS[card.cardCode]?.runFacts?.bypass?.[step.mode]?.cost;
  return !!(cost?.counter || cost?.trashed || cost?.removed);
}
