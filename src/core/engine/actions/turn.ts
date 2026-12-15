import { ConcedeAction, EndTurnAction, StartTurnAction } from '../../types/actions';
import { SideCode } from '../../types/card';
import { GameState } from '../../types/state';
import { cardDef } from '../../cards';
import { addLog } from '../log';
import { requireActionPhase, illegal, noteArchived } from '../helpers';
import { pushPrompt, sideName } from '../prompts';
import { eachActiveCard, fireTrigger } from '../triggers';
import { getCardScript } from '../../scripts';
import { maxHandSize, refillRecurringCredits, turnFlag, TurnFlag } from '../cardEffects';
import { flatline } from '../damage';
import { onWindowClose, openWindow, passPriority } from '../priority';
import { holdProbeWrite } from '../rdKnowledge';
import { noteRunnerTurnStart } from '../holdRecord';

export function handSize(state: GameState, side: SideCode): number {
  return side === 'corp' ? state.corp.hq.length : state.runner.grip.length;
}

/** A player may concede at any time, even mid-run or while a decision is pending; the other side wins. */
export function concede(state: GameState, action: ConcedeAction): void {
  const winner: SideCode = action.player === 'corp' ? 'runner' : 'corp';
  state.winner = winner;
  state.winReason = `${sideName(action.player)} conceded`;
  addLog(state, 'system', `${sideName(winner)} wins: ${sideName(action.player)} conceded.`);
}

/**
 * Ends the action phase. The rest of the turn (discard phase, handing over)
 * is a sequence of steps that pauses whenever a card ability asks a question
 * and carries on from resumeTurn() once it is answered.
 */
export function endTurn(state: GameState, action: EndTurnAction): void {
  const side = action.player;
  requireActionPhase(state, side);
  if (state[side].clicks > 0) illegal('You must spend all clicks before ending your turn');
  if (state.turnStep) illegal('The turn is already ending');
  state.turnStep = { kind: 'end_turn', side, stage: 'action_ended' };
  fireTrigger(state, { type: 'action_phase_ends', side });
  resumeTurn(state);
}

/**
 * The engine fuzzer's record of the last discard step as it finished (rules 5.5.4): the hand and the limit the moment
 * the step's discards were made, before the abilities they trigger resolve (Steelskin Scarring "when trashed from your
 * grip... draw 2"), the paid ability window and the turn's formal end (5.6.3b-d, 5.7.2b-d), where abilities may still
 * draw ("When a discard phase ends": The Class Act). Off in play; play never reads it. Trial runs write it too; a
 * legality check's board taken as the real move writes it again when taken (holdProbeWrite).
 */
export const discardStepCheck: { on: boolean; last: { side: SideCode; hand: number; limit: number; skipped: boolean } | null } = { on: false, last: null };

function noteDiscardStep(state: GameState, side: SideCode): void {
  if (!discardStepCheck.on) return;
  const last = { side, hand: handSize(state, side), limit: maxHandSize(state, side), skipped: turnFlag(state, TurnFlag.skipDiscard) > 0 };
  discardStepCheck.last = last;
  holdProbeWrite(() => (discardStepCheck.last = last));
}

/** Carries the end of a turn or the Corp's draw forward until a prompt needs an answer. */
export function resumeTurn(state: GameState): void {
  while (state.turnStep && state.pendingPrompts.length === 0 && !state.winner) {
    const step = state.turnStep;
    if (step.kind === 'corp_draw') {
      state.turnStep = null;
      mandatoryDraw(state);
      continue;
    }
    if (step.kind === 'corp_turn_start' || step.kind === 'runner_turn_start') return; // a paid ability window is open
    const side = step.side;
    switch (step.stage) {
      case 'action_ended': {
        const limit = maxHandSize(state, side);
        if (side === 'runner' && limit < 0) {
          // Core damage can push the maximum hand size below 0: the Runner is flatlined.
          state.turnStep = null;
          flatline(state);
          return;
        }
        // Skipping the discard step (Midnight-3 Arcology) skips its hand-size check too (rules 5.5.4d)
        const excess = turnFlag(state, TurnFlag.skipDiscard) ? 0 : handSize(state, side) - Math.max(0, limit);
        if (excess > 0) {
          step.stage = 'discarding';
          pushPrompt(state, {
            kind: 'discard',
            side,
            count: excess,
            message: `${sideName(side)}: discard ${excess} card(s) down to your maximum hand size of ${limit}.`,
          });
          return;
        }
        noteDiscardStep(state, side);
        step.stage = 'discarded';
        break;
      }
      case 'discarding':
        return; // waiting on the discard prompt
      case 'discarded':
        // The paid ability window after discarding (rules 5.6.3b, 5.7.2b); the turn ends when it closes
        step.stage = 'discard_window';
        openWindow(state, side === 'corp' ? 'corp_discard' : 'runner_discard');
        return;
      case 'discard_window':
        return; // waiting on the window
      case 'handover':
        state.turnStep = null;
        handOver(state, side);
        break;
    }
  }
}

/** After the discard prompt is answered: the discard phase continues. */
export function finishDiscard(state: GameState): void {
  const step = state.turnStep;
  if (step?.kind === 'end_turn' && step.stage === 'discarding') {
    noteDiscardStep(state, step.side);
    step.stage = 'discarded';
  }
}

/** Allotted clicks active cards add for each of a side's turns (Basilar Synthgland 2KVJ; rules 1.11.2). */
function allottedClickChange(state: GameState, side: SideCode): number {
  let n = 0;
  eachActiveCard(state, side, c => {
    n += getCardScript(c.cardCode)?.modifiers?.allottedClicks ?? 0;
  });
  return n;
}

/**
 * The clicks a side gains as its next turn begins (rules 1.11.2, 5.6.1a, 5.7.1a), in two parts: `allotted`, every
 * turn's (maxClicks plus active cards' allotted clicks, Basilar Synthgland 2KVJ), and `bonus`, the next turn's only
 * (bonusClicksNextTurn: Hypoxia, Caveat Emptor, Aggressive Trendsetting). The turn begins with max(0, allotted + bonus).
 * Read before the turn is handed over: handOver and beginCorpTurn add the bonus into `clicks` and clear it.
 */
export function turnStartClicks(state: GameState, side: SideCode): { allotted: number; bonus: number } {
  return { allotted: state[side].maxClicks + allottedClickChange(state, side), bonus: state[side].bonusClicksNextTurn ?? 0 };
}

/** Hands the turn to the other player. */
function handOver(state: GameState, side: SideCode): void {
  if (side === 'runner') {
    state.runnerLastTurnRuns = state.runsThisTurn;
    // "Play only if the Runner stole or trashed a Corp card during their last turn" (Oppo Research)
    state.runnerLastTurnStoleOrTrashed = turnFlag(state, TurnFlag.agendasStolen) + turnFlag(state, TurnFlag.runnerTrashedCorpCards) > 0;
    // Kept only once true, so states (and fixtures) from before Distributed Tracing keep their shape
    if (turnFlag(state, TurnFlag.agendasStolen) > 0) state.runnerLastTurnStole = true;
    else delete state.runnerLastTurnStole;
  }
  state.runsThisTurn = [];
  state.turnFlags = {};
  if (side === 'corp') {
    // Assets with no ice in front of them, facing the Runner's turn (state.bareAssets)
    const bare = Object.values(state.corp.servers).filter(s => s.isRemote && s.ice.length === 0).flatMap(s => s.root).filter(c => cardDef(c).type_code === 'asset').length;
    if (bare > 0) (state.bareAssets ??= { exposed: 0, trashed: 0 }).exposed += bare;
    state.activePlayer = 'runner';
    state.phase = 'runner_turn';
    noteRunnerTurnStart(state);
    // Caveat Emptor: +1 or -1 allotted click for this turn
    const start = turnStartClicks(state, 'runner');
    state.runner.clicks = Math.max(0, start.allotted + start.bonus);
    state.runner.bonusClicksNextTurn = 0;
    addLog(state, 'corp', `Corp ended turn. Runner turn begins (${state.runner.clicks} clicks).`);
    // The paid ability window before the Runner's turn formally begins (rules 5.7.1b)
    state.turnStep = { kind: 'runner_turn_start' };
    openWindow(state, 'runner_turn_start');
    return;
  }
  state.turnNumber += 1;
  addLog(state, 'system', `--- Turn ${state.turnNumber} ---`);
  beginCorpTurn(state);
}

/**
 * Starts a Corp turn (rules 5.6.1): the Corp gains clicks, then gets a paid
 * ability window (rez non-ice cards, score, paid abilities) before the turn
 * formally begins. START_TURN is the Corp passing in it.
 */
export function beginCorpTurn(state: GameState): void {
  state.activePlayer = 'corp';
  state.phase = 'corp_turn';
  const start = turnStartClicks(state, 'corp');
  const bonus = start.allotted + start.bonus - state.corp.maxClicks;
  state.corp.clicks = Math.max(0, start.allotted + start.bonus);
  state.corp.bonusClicksNextTurn = 0;
  if (bonus > 0) addLog(state, 'corp', `Corp gets ${bonus} extra [click] this turn.`);
  state.turnStep = { kind: 'corp_turn_start' };
  openWindow(state, 'corp_draw');
}

/** The Corp passes in the window before their turn begins (gameEngine treats START_TURN as passing). */
export function startTurn(state: GameState, action: StartTurnAction): void {
  if (action.player !== 'corp' || state.turnStep?.kind !== 'corp_turn_start') illegal('Not waiting to start a turn');
  passPriority(state, 'corp');
}

// The window before the Corp's turn begins closed: recurring credits, "when your turn begins", then the mandatory draw
onWindowClose('corp_draw', state => {
  state.turnStep = null;
  continueCorpTurnStart(state);
});

// The window before the Runner's turn begins closed: recurring credits, then "when your turn begins" (5.7.1c-d)
onWindowClose('runner_turn_start', state => {
  state.turnStep = null;
  refillRecurringCredits(state, 'runner');
  fireTrigger(state, { type: 'turn_begins', side: 'runner' });
});

// The window after discarding closed: the turn formally ends (5.6.3d, 5.7.2d)
for (const step of ['corp_discard', 'runner_discard'] as const) {
  onWindowClose(step, state => {
    const turn = state.turnStep;
    if (turn?.kind !== 'end_turn' || turn.stage !== 'discard_window') return;
    turn.stage = 'handover';
    fireTrigger(state, { type: 'discard_phase_ends', side: turn.side });
    resumeTurn(state);
  });
}

function continueCorpTurnStart(state: GameState): void {
  // The active lockdown expires as the turn begins and is trashed before "when your turn begins" (rules 3.5.1c)
  const lockdown = state.corp.lockdown;
  if (lockdown) {
    delete state.corp.lockdown;
    delete lockdown.chosenServerId;
    state.corp.archives.faceUp.push(lockdown);
    noteArchived(state);
    addLog(state, 'corp', `${cardDef(lockdown).title} (lockdown) was trashed.`);
  }
  refillRecurringCredits(state, 'corp');
  fireTrigger(state, { type: 'turn_begins', side: 'corp' });
  if (state.winner) return;
  state.turnStep = { kind: 'corp_draw' };
  resumeTurn(state);
}

function mandatoryDraw(state: GameState): void {
  if (state.corp.rd.length === 0) {
    state.winner = 'runner';
    state.winReason = 'Corp decked out (R&D empty during mandatory draw)';
    addLog(state, 'system', 'Runner wins: Corp cannot perform mandatory draw from empty R&D.');
    return;
  }
  state.corp.hq.push(state.corp.rd.shift()!);
  addLog(state, 'corp', `Corp gained ${state.corp.clicks} clicks and drew 1 card (Mandatory Draw).`);
}
