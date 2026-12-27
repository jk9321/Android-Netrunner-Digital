import { CardInstance, GameAction, GameState, ServerState, activePrompt, cardDef, copyBoard, findCardAnywhere, getLegalActions } from '../../core';
import { mayAccess } from '../../core/engine/actions/run';
import { RunFlag, runFlagOf } from '../../core/engine/flags';
import { CARDS, stolenPointsOf } from '../cards';
import type { StopperCost, StopperEffect, StopperFacts } from '../cards/types';
import { runLoss, stakeServer } from './pools';
import { stealWins } from '../valueModel';
import { breachPool, fixedAgendas } from '../accessRisk';
import { canPaySteal, stealSet } from '../accessPrices';
import { serverHold } from './hold';
import { serverStoppers } from '../walk/stoppers';
import { K } from '../params';
import { evaluate } from '../evaluate';
import { answerPrompt } from '../prompts';
import { simulate } from '../promptOutcome';
import { P } from '../pricing';
import { isEconAsset } from '../cardValues';

const type = (card: CardInstance) => cardDef(card).type_code;

// The run-stopper thresholds the gated stoppers keep (registry debt, until their counters are re-priced)
const STOP_IMPORTANCE = 6;
const SELF_TRASH_IMPORTANCE = 7;
type StopperUse = { action: GameAction; stopper: StopperFacts };
type StopStep = { cost: StopperCost['kind'] } & ({ priced: true } | { priced: false; fires: (state: GameState, use: StopperUse, importance: number) => boolean });

/**
 * The run-stopper policy, keyed by the card entry's cost (CardAI.stopper; the priced and gated
 * hybrid). Fire or not:
 *  - `priced` (LEO's trashBioroid, Event Horizon's trashSelf): the use fires when its stopGain is above 0 (the stop
 *    against letting the run in, less its cost; the rerun gate inside).
 *  - the others keep today's gate (`fires`): a hosted counter at STOP_IMPORTANCE (counterStopFires), a tag removed to
 *    end the run (B-1001) only for a run that would take an agenda (SELF_TRASH_IMPORTANCE). Their counter worth is
 *    re-priced first, then they join the compare.
 * Which one (Jeff's ruling, "price them, LEO wins ties"): every use that fires is priced by stopGain and the highest
 * fires; LEO wins a tie (the array's order is otherwise the legal-action order). No step for `creditsAndHq` (Anoetic
 * Void, a prompt: promptChain.ts runAnswer). No card code: a new stopper is a card entry.
 */
export const STOPPER_POLICY: StopStep[] = [
  { cost: 'trashBioroid', priced: true },
  { cost: 'counter', priced: false, fires: (state, use, importance) => importance >= STOP_IMPORTANCE && counterStopFires(state, use.stopper.effect) },
  { cost: 'removeTag', priced: false, fires: (_state, use, importance) => importance >= SELF_TRASH_IMPORTANCE && use.stopper.effect.kind === 'endRun' },
  { cost: 'trashSelf', priced: true },
  { cost: 'removeSelf', priced: true },
];

/**
 * An agenda in Archives, faceup or facedown: every card in Archives
 * is a candidate when it is breached (rules 7.4.1d), the facedown ones turned faceup first (7.3.2), and an accessed agenda
 * is stolen (7.2.3). pools.ts runLoss reads both piles the same way.
 */
const archivesAgenda = (state: GameState): boolean => [...state.corp.archives.faceDown, ...state.corp.archives.faceUp].some(c => type(c) === 'agenda');

/** A hosted counter's stop by its effect: an end always; a redirect to Archives unless Archives holds an agenda
 * (archivesAgenda) or the attacked server (not runDestination: a pending redirect would still apply) is Archives; titles
 * with a target. */
function counterStopFires(state: GameState, effect: StopperEffect): boolean {
  if (effect.kind === 'endRun') return true;
  if (effect.kind === 'protectedTitles') return !!perfectRecallTarget(state);
  return effect.kind === 'redirect' && effect.to === 'archives' && !archivesAgenda(state) && state.activeRun?.server !== 'archives';
}

/** The legal uses of cards with a stopper entry on this board, with their entries. */
function stopperUses(state: GameState): StopperUse[] {
  return getLegalActions(state, 'corp').flatMap((action): StopperUse[] => {
    const stopper = action.type === 'USE_ABILITY' ? CARDS[findCardAnywhere(state, action.cardInstanceId)?.cardCode ?? '']?.stopper : undefined;
    return stopper ? [{ action, stopper }] : [];
  });
}

/**
 * The pins' reading (tests): each legal stopper use on `state` (the Corp's window at the approach to the server), whether
 * its own rule fires it (priced: stopGain above 0; gated: its gate at the breached server's importance) and its stopGain
 * (priced with the rerun gate, gated without). SimpleCorpAI's stopper uses read it.
 */
export function stopReadings(state: GameState): { action: GameAction; cost: StopperCost['kind']; fires: boolean; gain: number }[] {
  const at = state.activeRun ? stakeServer(state.activeRun) : null;
  const importance = serverImportance(state, at ? state.corp.servers[at] : undefined);
  return stopperUses(state).flatMap(use => {
    const step = STOPPER_POLICY.find(x => x.cost === use.stopper.cost.kind);
    if (!step) return [];
    const gain = stopGain(state, use, step.priced).gain;
    return [{ action: use.action, cost: use.stopper.cost.kind, fires: step.priced ? gain > 0 : step.fires(state, use, importance), gain }];
  });
}

/**
 * What a stopper use costs beyond the board evaluate reads after it: a trashed stopper card
 * its future stops (K.stopCardKept, Event Horizon); 0 for a counter (evaluate's counterWorth already charges it), a
 * bioroid trashed and a tag removed (evaluate sees the bioroid gone and the tag removed).
 */
const stopCost = (use: StopperUse): number => (use.stopper.cost.kind === 'trashSelf' ? P(K.stopCardKept) : 0);

/**
 * A stopper use against letting the run in: the board after the use (played in the engine, the
 * Corp's own prompts answered, at most three) less its cost less the let-in (letInValue). The after-board: an end
 * (`endRun`) is the run over, the turn handed on when the Runner has no click (`next`); a redirect (Proprionegation) or
 * protected titles (Perfect Recall) leave the run going on, valued by the let-in on the after-board (an
 * Archives run read as a breach, a stated limit). `gate` (the priced uses): with a Runner click left, the server
 * open for the rest of the turn (serverHold restOfTurn) and no other stopper use left for this server this turn, the
 * use only delays a breach that still comes: gain 0 (LEO's gate too), unless the Runner back
 * there can't pay to steal anything (canStealOnReturn). `value`: the after-board
 * less the cost. A run that breaches nothing (Burner) takes nothing to stop: gain 0.
 */
function stopGain(state: GameState, use: StopperUse, gate: boolean): { gain: number; value: number } {
  let after = simulate(state, use.action);
  for (let i = 0; after && i < 3 && activePrompt(after)?.side === 'corp'; i++) after = simulate(after, answerPrompt(after, 'corp'));
  if (!after) return { gain: -Infinity, value: -Infinity };
  const at = stakeServer(state.activeRun!);
  if (!at || !state.corp.servers[at]) return { gain: 0, value: -Infinity };
  if (gate && use.stopper.effect.kind === 'endRun' && after.runner.clicks > 0 && !serverHold(after, at, { when: 'restOfTurn' }).holds && !otherStopLeft(after, at) && canStealOnReturn(after, at)) return { gain: 0, value: -Infinity };
  const letIn = letInValue(state)!;
  const going = use.stopper.effect.kind !== 'endRun' ? letInValue(after) : undefined;
  const value = (going ?? evaluate(next(after), 'corp')) - stopCost(use);
  return { gain: value - letIn, value };
}

/**
 * Another stopper use left for this run's server this turn on the
 * after-board, the run over: an end the stopper gather reads (walk/stoppers.ts serverStoppers: the once-per-turn flags,
 * the counters, LEO's targets), or a rezzed card or scored agenda with a redirect or titles counter still hosted.
 */
function otherStopLeft(after: GameState, server: string): boolean {
  const board: GameState = { ...after, activeRun: null };
  const facts = (c: CardInstance) => CARDS[c.cardCode]?.stopper;
  if (serverStoppers(board, server, false, facts, () => 0, () => 0).length > 0) return true;
  const hosted = [...Object.values(board.corp.servers).flatMap(v => v.root.filter(c => c.isRezzed)), ...board.corp.scoreArea];
  return hosted.some(c => {
    const f = facts(c);
    return !!f && f.cost.kind === 'counter' && f.effect.kind !== 'endRun' && (c.tokens?.[f.cost.counter] ?? 0) >= f.cost.n;
  });
}

/**
 * Could a second run on this server, on the after-board with the run over, still steal: some agenda its breach can reach
 * (breachPool's 'real' view: the root's or Archives', HQ's as the Corp holds it, R&D's by the deck list, never its cards)
 * whose additional cost the Runner could pay then (canPaySteal: its clicks and credits after that run; 1.16.10b)? True
 * with no agenda to ask about: the delay is what the gate reads there. False where the server went with the use.
 */
function canStealOnReturn(after: GameState, server: string): boolean {
  if (!after.corp.servers[server]) return false;
  const board: GameState = { ...after, activeRun: null };
  const { fixed, drawn } = breachPool(board, server, 'real');
  const agendas = [...fixed, ...(drawn?.agendas ?? [])];
  return agendas.length === 0 || agendas.some(c => canPaySteal(board, server, c));
}

/** Out of clicks, the Runner can't come back this turn: the Corp moves next (protects or scores the agenda). */
// The Runner out of clicks: the board handed to the Corp's turn about to begin (the engine's corp_turn_start marker: its
// allotted clicks still to come, evaluate.ts runnerTurnsUntil, and that turn before the next run, remoteAgendasExposure),
// not a Corp turn already spent
const next = (st: GameState): GameState => (st.runner.clicks > 0 ? st : handedOn(st));
const handedOn = (st: GameState): GameState => ({ ...st, activePlayer: 'corp', turnStep: { kind: 'corp_turn_start' } });

/**
 * The let-in owner (RULE-ONE-OWNER): the Corp's value of letting the run under way on `state` in,
 * at the server it breaches (stakeServer). Of the agendas the breach is sure to reach (fixedAgendas) the Runner steals the
 * ones accessPrices' stealSet takes: a steal whose additional cost it can't pay is not made (1.16.10b), nor one it would
 * decline (1.16.10a), and that agenda stays on the board valued here. Root agendas stolen (the turn handed on by `next`);
 * else the board with the run over and the turn handed on less the run's loss (runLoss, the centrals by the odds).
 * Read by every stopper use (stopGain). undefined: the run breaches nothing (Burner). `after`: how the board after the run
 * hands the turn on (runWorth's always does).
 */
export function letInValue(state: GameState, after = next): number | undefined {
  const run = state.activeRun;
  const at = run ? stakeServer(run) : null;
  const server = at ? state.corp.servers[at] : undefined;
  if (!run || !server) return undefined;
  // The access still happens with nothing stolen or trashed for the rest of this run (the engine's
  // RunFlag.cannotStealOrTrash: Trebuchet's trace): no agenda leaves and runLoss takes nothing
  const blocked = runFlagOf(run, RunFlag.cannotStealOrTrash) > 0;
  // Perfect Recall's revealed titles: their copies can't be stolen this run (rules text; the engine's run flag)
  const titles = new Set(run.protectedTitles ?? []);
  // Cards this run may not access (the engine's mayAccess: Adrian Seis's psi game) are not reached
  const barred = (c: CardInstance) => titles.has(cardDef(c).title) || !mayAccess(state, c.instanceId);
  const open = blocked ? [] : fixedAgendas(state, server.id).filter(c => !barred(c));
  const set = stealSet(state, server.id, open, undefined, state.runner.grip.length);
  const taken = new Set(set.steps.map(step => step.card.instanceId));
  const agendas = server.root.filter(c => taken.has(c.instanceId));
  const rootPoints = agendas.reduce((n, a) => n + stolenPointsOf(a.cardCode, server.id), 0);
  if (agendas.length > 0) {
    const stolen = copyBoard(state);
    const root = stolen.corp.servers[server.id].root;
    for (const a of agendas) {
      const i = root.findIndex(c => c.instanceId === a.instanceId);
      stolen.runner.scoreArea.push(...root.splice(i, 1));
      stolen.runner.score += stolenPointsOf(a.cardCode, server.id);
    }
    stolen.activeRun = null;
    // A certain winning root set ends the game (10.3.1c): evaluate's sentinel
    if (stealWins(state, rootPoints)) stolen.winner = 'runner';
    return evaluate(after(stolen), 'corp');
  }
  // What this breach can't take: a protected title, a card it may not access, a sure agenda the set leaves, and in the pool (HQ, R&D) one whose
  // steal the Runner can't pay on the purse the set left
  const sure = new Set(open.map(c => c.instanceId));
  const kept = (c: CardInstance) => barred(c) || (sure.has(c.instanceId) ? !taken.has(c.instanceId) : !canPaySteal(state, server.id, c, set.purse));
  // runLoss reads the breached server itself (stakeServer), with the kept agendas out of its pool (shielded).
  // The board is valued with the run over and the turn handed on as a stop's after-board is (`next`), so both sides
  // of a stop's compare hand over the turn the same way
  // With only named cards left to access (accessOnlyIds), HQ and R&D are out of reach whole, their pools with them
  return evaluate(after({ ...state, activeRun: null }), 'corp') - (blocked || state.activeRun?.accessOnlyIds ? 0 : runLoss(shielded(state, kept)));
}

/**
 * The Corp's value of a board whose run is at its breach (letInValue) or over (ended before it, or breaching nothing), the
 * Runner's turn over on both. With clicks left the board would price an agenda the run was just kept from as open to the
 * next one, and keeping the Runner out as worth nothing; but the card that asks this (a Psi Game's, psiBid.ts) asks again
 * on that run.
 */
export function runWorth(state: GameState): number {
  const over = (st: GameState): GameState => handedOn({ ...st, runner: { ...st.runner, clicks: 0 } });
  return letInValue(state, over) ?? evaluate(over({ ...state, activeRun: null }), 'corp');
}

/** A non-agenda card (Hedge Fund, an operation) in place of an agenda the run can't take, so runLoss's pool keeps its size. */
const NOT_AN_AGENDA = '30075';

/**
 * The board runLoss reads: every agenda the run under way can't take (`kept`: Perfect Recall's protected copies, steals
 * the Runner can't pay), in HQ, R&D, Archives or a root, swapped for NOT_AN_AGENDA on a clone (pools.ts, runLoss's owner,
 * stays as it is). `state` itself when there is none.
 */
function shielded(state: GameState, kept: (agenda: CardInstance) => boolean): GameState {
  const piles = ({ corp }: GameState) => [corp.hq, corp.rd, corp.archives.faceUp, corp.archives.faceDown, ...Object.values(corp.servers).map(v => v.root)].flat();
  const ids = new Set(piles(state).filter(c => type(c) === 'agenda' && kept(c)).map(c => c.instanceId));
  if (!ids.size) return state;
  const board = copyBoard(state);
  for (const c of piles(board)) if (ids.has(c.instanceId)) c.cardCode = NOT_AN_AGENDA;
  return board;
}

export function agendaStakes(state: GameState, agenda: CardInstance): number {
  const points = cardDef(agenda).agenda_points ?? 1;
  return points + (stealWins(state, points) ? 3 : 0) + 0.25 * Math.min(agenda.advancementCounters, 4);
}

/**
 * Perfect Recall: the card in HQ to reveal so the Runner can't steal it on
 * this run: on an HQ run the agenda worth most there; on a run where the
 * root holds an agenda, a copy of it in HQ. Undefined: nothing worth it.
 */
export function perfectRecallTarget(state: GameState): string | undefined {
  const run = state.activeRun;
  if (!run || (run.protectedTitles?.length ?? 0) > 0) return undefined;
  const agendas = state.corp.hq.filter(c => type(c) === 'agenda');
  const breached = stakeServer(run); // HQ on a Maintenance Access run, R&D on Eru's and Beatriz's, none on Burner's
  if (!breached) return undefined;
  if (breached === 'hq') return [...agendas].sort((a, b) => (cardDef(b).agenda_points ?? 0) - (cardDef(a).agenda_points ?? 0))[0]?.instanceId;
  const target = state.corp.servers[breached]?.root.find(c => type(c) === 'agenda');
  return target ? agendas.find(c => cardDef(c).title === cardDef(target).title)?.instanceId : undefined;
}

/** How much the Corp cares about keeping the Runner out of this server (for rez decisions). */
function serverImportance(state: GameState, server: ServerState | undefined): number {
  if (!server) return 0;
  const agenda = server.root.find(c => type(c) === 'agenda');
  if (agenda) return 7 + 1.5 * agendaStakes(state, agenda);
  if (server.id === 'hq') {
    const inHq = state.corp.hq.filter(c => type(c) === 'agenda');
    return 3 + inHq.reduce((n, a) => n + agendaStakes(state, a), 0);
  }
  if (server.id === 'rd') return 4;
  if (server.id === 'archives') return archivesAgenda(state) ? 6 : 0.5;
  if (server.root.some(c => c.advancementCounters > 0)) return 1; // a trap: let them in
  if (server.root.some(c => c.isRezzed && isEconAsset(c.cardCode))) return 3;
  return server.root.length > 0 ? 2 : 0.5;
}
