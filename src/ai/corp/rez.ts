import { CardInstance, GameAction, GameState, ServerState, activePrompt, cardDef, copyBoard, findCardAnywhere, getLegalActions } from '../../core';
import { RunFlag, runFlagOf } from '../../core/engine/flags';
import { CARDS, stolenPointsOf } from '../cards';
import type { StopperCost, StopperEffect, StopperFacts } from '../cards/types';
import { certainWin, runLoss, stakeServer, stealPrice } from './pools';
import { stealWins } from '../valueModel';
import { serverHold } from './hold';
import { serverStoppers } from '../walk/stoppers';
import { K } from '../params';
import { evaluate } from '../evaluate';
import { answerPrompt, simulate } from '../prompts';
import { P } from '../pricing';
import { isEconAsset } from '../cardValues';

const type = (card: CardInstance) => cardDef(card).type_code;

// The run-stopper thresholds the gated stoppers keep (registry debt; their retirement, F197/F198, waits on F212's re-price)
const STOP_IMPORTANCE = 6;
const SELF_TRASH_IMPORTANCE = 7;
type StopperUse = { action: GameAction; stopper: StopperFacts };
type StopStep = { cost: StopperCost['kind'] } & ({ priced: true } | { priced: false; fires: (state: GameState, use: StopperUse, importance: number) => boolean });

/**
 * The run-stopper policy, keyed by the card entry's cost (CardAI.stopper; learned round 1 part 2, brief rev 2, the
 * hybrid). Fire or not:
 *  - `priced` (LEO's trashBioroid, Event Horizon's trashSelf): the use fires when its stopGain is above 0 (the stop
 *    against letting the run in, less its cost; the rerun gate inside: S3).
 *  - the others keep today's gate (`fires`): a hosted counter at STOP_IMPORTANCE (counterStopFires), a tag removed to
 *    end the run (B-1001, F111) only for a run that would take an agenda (SELF_TRASH_IMPORTANCE). Their counter worth is
 *    re-priced first (tracker F212), then they join the compare.
 * Which one (Jeff's ruling, "price them, LEO wins ties"): every use that fires is priced by stopGain and the highest
 * fires; LEO wins a tie (the array's order is otherwise the legal-action order). No step for `creditsAndHq` (Anoetic
 * Void, a prompt: prompts.ts runAnswer). No card code: a new stopper is a card entry.
 */
export const STOPPER_POLICY: StopStep[] = [
  { cost: 'trashBioroid', priced: true },
  { cost: 'counter', priced: false, fires: (state, use, importance) => importance >= STOP_IMPORTANCE && counterStopFires(state, use.stopper.effect) },
  { cost: 'removeTag', priced: false, fires: (_state, use, importance) => importance >= SELF_TRASH_IMPORTANCE && use.stopper.effect.kind === 'endRun' },
  { cost: 'trashSelf', priced: true },
  { cost: 'removeSelf', priced: true },
];

/**
 * An agenda in Archives, faceup or facedown (F185's Archives half): every card in Archives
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
 * What a stopper use costs beyond the board evaluate reads after it (part 2 rev 1 item 3, S1): a trashed stopper card
 * its future stops (K.stopCardKept, Event Horizon); 0 for a counter (evaluate's counterWorth already charges it), a
 * bioroid trashed and a tag removed (evaluate sees the bioroid gone and the tag removed).
 */
const stopCost = (use: StopperUse): number => (use.stopper.cost.kind === 'trashSelf' ? P(K.stopCardKept) : 0);

/**
 * A stopper use against letting the run in (part 2 rev 1 item 2): the board after the use (played in the engine, the
 * Corp's own prompts answered, at most three) less its cost less the let-in (letInValue). The after-board: an end
 * (`endRun`) is the run over, the turn handed on when the Runner has no click (`next`); a redirect (Proprionegation) or
 * protected titles (Perfect Recall) leave the run going on, valued by the let-in on the after-board (rev 0 item 2; an
 * Archives run read as a breach, M3's stated limit). `gate` (S3, the priced uses): with a Runner click left, the server
 * open for the rest of the turn (serverHold restOfTurn) and no other stopper use left for this server this turn, the
 * use only delays a breach that still comes: gain 0 (F195's gate, LEO's since corp-cp-fix). `value`: the after-board
 * less the cost. A run that breaches nothing (Burner) takes nothing to stop: gain 0.
 */
function stopGain(state: GameState, use: StopperUse, gate: boolean): { gain: number; value: number } {
  let after = simulate(state, use.action);
  for (let i = 0; after && i < 3 && activePrompt(after)?.side === 'corp'; i++) after = simulate(after, answerPrompt(after, 'corp'));
  if (!after) return { gain: -Infinity, value: -Infinity };
  const at = stakeServer(state.activeRun!);
  if (!at || !state.corp.servers[at]) return { gain: 0, value: -Infinity };
  if (gate && use.stopper.effect.kind === 'endRun' && after.runner.clicks > 0 && !serverHold(after, at, { when: 'restOfTurn' }).holds && !otherStopLeft(after, at)) return { gain: 0, value: -Infinity };
  const letIn = letInValue(state)!;
  const going = use.stopper.effect.kind !== 'endRun' ? letInValue(after) : undefined;
  const value = (going ?? evaluate(next(after), 'corp')) - stopCost(use);
  return { gain: value - letIn, value };
}

/**
 * S3 (part 2 rev 1, the red team's option 2): another stopper use left for this run's server this turn on the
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

/** Out of clicks, the Runner can't come back this turn: the Corp moves next (protects or scores the agenda). */
// The Runner out of clicks: the board handed to the Corp's turn about to begin (the engine's corp_turn_start marker: its
// allotted clicks still to come, evaluate.ts runnerTurnsUntil, and that turn before the next run, remoteAgendasExposure),
// not a Corp turn already spent
const next = (st: GameState): GameState => (st.runner.clicks > 0 ? st : { ...st, activePlayer: 'corp', turnStep: { kind: 'corp_turn_start' } });

/**
 * The let-in owner (learned round 1 part 2, RULE-ONE-OWNER): the Corp's value of letting the run under way on `state` in,
 * at the server it breaches (stakeServer, F169). Root agendas stolen (the turn handed on by `next`); a winning root set
 * the Runner may not be able to steal priced on the clock (stealPrice, F173); else the board with the run over and the
 * turn handed on (F184) less the run's loss (runLoss, the centrals by the odds). Read by every stopper use (stopGain). undefined: the run breaches nothing (Burner).
 */
export function letInValue(state: GameState): number | undefined {
  const run = state.activeRun;
  const at = run ? stakeServer(run) : null;
  const server = at ? state.corp.servers[at] : undefined;
  if (!run || !server) return undefined;
  // The access still happens with nothing stolen or trashed for the rest of this run (the engine's
  // RunFlag.cannotStealOrTrash: Trebuchet's trace): no agenda leaves and runLoss takes nothing
  const blocked = runFlagOf(run, RunFlag.cannotStealOrTrash) > 0;
  // Perfect Recall's revealed titles: their copies can't be stolen this run (rules text; the engine's run flag)
  const titles = new Set(run.protectedTitles ?? []);
  const agendas = blocked ? [] : server.root.filter(c => type(c) === 'agenda' && !titles.has(cardDef(c).title));
  const rootPoints = agendas.reduce((n, a) => n + stolenPointsOf(a.cardCode, server.id), 0);
  if (agendas.length > 0 && stealWins(state, rootPoints) && !certainWin(state, server.id, 1)) {
    // F173 (S2): a winning root set the Runner may not be able to steal: its price on the clock (stealPrice), off the
    // board with the agendas gone and the score unchanged
    const gone = copyBoard(state);
    const root = gone.corp.servers[server.id].root;
    for (const a of agendas) root.splice(root.findIndex(c => c.instanceId === a.instanceId), 1);
    gone.activeRun = null;
    return evaluate(next(gone), 'corp') - stealPrice(state, rootPoints);
  }
  if (agendas.length > 0) {
    const stolen = copyBoard(state);
    const root = stolen.corp.servers[server.id].root;
    for (const a of agendas) {
      const i = root.findIndex(c => c.instanceId === a.instanceId);
      stolen.runner.scoreArea.push(...root.splice(i, 1));
      stolen.runner.score += stolenPointsOf(a.cardCode, server.id);
    }
    stolen.activeRun = null;
    // F173: a certain winning root set ends the game (10.3.1c): evaluate's sentinel
    if (stealWins(state, rootPoints)) stolen.winner = 'runner';
    return evaluate(next(stolen), 'corp');
  }
  // runLoss reads the breached server itself (stakeServer, F169), with the protected copies out of its pool (shielded).
  // F184: the board is valued with the run over and the turn handed on as a stop's after-board is (`next`), so both sides
  // of a stop's compare hand over the turn the same way
  return evaluate(next({ ...state, activeRun: null }), 'corp') - (blocked ? 0 : runLoss(shielded(state, titles)));
}

/** A non-agenda card (Hedge Fund, an operation) in place of a protected copy, so runLoss's pool keeps its size (part 2 rev 1 M4). */
const NOT_AN_AGENDA = '30075';

/**
 * The board runLoss reads for a run with protected titles (Perfect Recall): every copy of a protected agenda, in HQ, R&D,
 * Archives or a root, swapped for NOT_AN_AGENDA on a clone (pools.ts, runLoss's owner, stays as it is). `state` itself
 * when no title is protected.
 */
function shielded(state: GameState, titles: Set<string>): GameState {
  if (!titles.size) return state;
  const board = copyBoard(state);
  const swap = (cards: CardInstance[]) => {
    for (const c of cards) if (type(c) === 'agenda' && titles.has(cardDef(c).title)) c.cardCode = NOT_AN_AGENDA;
  };
  const corp = board.corp;
  for (const pile of [corp.hq, corp.rd, corp.archives.faceUp, corp.archives.faceDown, ...Object.values(corp.servers).map(v => v.root)]) swap(pile);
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
  const breached = stakeServer(run); // HQ on a Maintenance Access run (F158), R&D on Eru's and Beatriz's (F169), none on Burner's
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
