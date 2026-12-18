import { ResolvePromptAction } from '../../types/actions';
import { EffectSource, PromptChoice } from '../../types/prompts';
import { GameState } from '../../types/state';
import { SideCode } from '../../types/card';
import { cardDef } from '../../cards';
import { shuffleRD } from '../rdKnowledge';
import { addLog } from '../log';
import { findCardAnywhere, illegal, locateCorpCard, namesRepeat, noteTrashedFromHand, offeredCandidates, removeCard, noteArchived } from '../helpers';
import { getCardScript } from '../../scripts';
import { NOTHING_QUALIFIES_STEP } from '../../scripts/types';
import { activePrompt, sideName } from '../prompts';
import { beginCorpTurn, finishDiscard, resumeTurn } from './turn';
import { initiationWindow, chooseBreachCandidate, continueAccess, finishAccess, gripToBottomOfStack, resolveStealCost, resolveStealPrograms, STEAL_COST_STEP, STEAL_PROGRAMS_STEP, succeedRun, trashAccessedCard } from './run';
import { availableCredits, optionPayable, spendCredits } from '../cardEffects';
import { resumeEncounter, resumeOnEncounter } from '../ice';
import { ABILITY_ORDER_STEP, answerAbilityOrder, fireTrigger, resumeTriggers } from '../triggers';
import { finishResourceTrash, RESOURCE_TRASH_STEP } from './basic';
import { answerMemoryLimit, MEMORY_LIMIT_STEP } from '../checkpoint';
import { emitSignal, resolveFrom, withSource, shuffleRunnerStack } from '../signals';

export function resolvePrompt(state: GameState, action: ResolvePromptAction): void {
  answerPrompt(state, action);
  resumeTriggers(state);
  resumeRun(state);
  resumeTurn(state);
}

/**
 * Once no decision is pending, picks up whatever run step was waiting:
 * resolving subroutines, the success of a run whose "when the Runner
 * approaches this server" abilities asked something, or accessing the rest of the breach.
 */
function resumeRun(state: GameState): void {
  if (state.pendingPrompts.length > 0 || state.winner) return;
  const run = state.activeRun;
  if (!run) return;
  if (run.encounter?.onEncounterPending) resumeOnEncounter(state);
  else if (run.encounter?.resolvingIndex != null) resumeEncounter(state);
  else if (run.phase === 'approach_server' && run.serverApproached) succeedRun(state);
  else if (run.phase === 'initiation') initiationWindow(state);
  else if (run.phase === 'access') continueAccess(state);
}

function answerPrompt(state: GameState, action: ResolvePromptAction): void {
  const prompt = activePrompt(state);
  if (!prompt || prompt.id !== action.promptId) illegal('That prompt is not waiting for an answer');
  if (prompt.side !== action.player) illegal(`Waiting on the ${sideName(prompt.side)}`);
  if (prompt.kind !== action.choice.kind) illegal('Answer does not match the prompt');

  state.pendingPrompts.shift();
  const choice = action.choice;

  switch (prompt.kind) {
    case 'mulligan': {
      if (choice.kind !== 'mulligan') return;
      if (choice.mulligan) mulligan(state, prompt.side);
      else addLog(state, prompt.side, `${sideName(prompt.side)} kept their opening hand.`);
      // Once both players have decided, the Corp's first turn begins.
      if (!state.pendingPrompts.some(p => p.kind === 'mulligan')) beginCorpTurn(state);
      return;
    }

    case 'discard': {
      if (choice.kind !== 'discard') return;
      const ids = new Set(choice.cardInstanceIds);
      const hand = prompt.side === 'corp' ? state.corp.hq : state.runner.grip;
      const chosen = hand.filter(c => ids.has(c.instanceId));
      // Each card once: [a, a, b] has 2 distinct cards but is not an answer of 2 (rules 4.3.6: discard down to maximum hand size)
      if (choice.cardInstanceIds.length !== prompt.count || ids.size !== prompt.count || chosen.length !== prompt.count) {
        illegal(`Choose exactly ${prompt.count} card(s) from your hand`);
      }
      for (const card of chosen) {
        removeCard(hand, card);
        if (prompt.side === 'corp') {
          state.corp.archives.faceDown.push(card);
          noteArchived(state);
        } else state.runner.heap.push(card);
      }
      addLog(
        state,
        prompt.side,
        prompt.side === 'corp'
          ? `Corp discarded ${chosen.length} card(s) to Archives.`
          : `Runner discarded ${chosen.map(c => cardDef(c).title).join(', ')}.`
      );
      finishDiscard(state);
      fireTrigger(state, { type: 'discarded_to_hand_size', side: prompt.side, cards: chosen });
      if (prompt.side === 'runner') noteTrashedFromHand(state, chosen);
      for (const card of chosen) if (cardDef(card).type_code === 'hardware') fireTrigger(state, { type: 'hardware_trashed', card });
      return;
    }

    case 'effect_choice': {
      if (choice.kind !== 'effect_choice') return;
      const option = prompt.options.find(o => o.id === choice.optionId);
      if (!option) illegal('Not one of the options');
      if (!optionPayable(state, prompt.side, option)) illegal('That cost cannot be paid in full now');
      if (choice.trashFirst?.length && !prompt.source.data?.install) illegal('This choice does not install a card');
      if (prompt.source.step === STEAL_COST_STEP) {
        const data = prompt.source.data ?? {};
        resolveStealCost(state, prompt.source.instanceId, choice.optionId === 'steal', {
          clicks: Number(data.clicks ?? 0),
          credits: Number(data.credits ?? 0),
          gripToBottom: Number(data.gripToBottom ?? 0),
          programs: Number(data.programs ?? 0),
        });
        return;
      }
      runScriptAnswer(state, prompt.source, choice);
      return;
    }

    case 'effect_cards': {
      if (choice.kind !== 'effect_cards') return;
      const ids = choice.cardInstanceIds;
      const offered = offeredCandidates(state, prompt.candidateIds, prompt.source.data);
      if (new Set(ids).size !== ids.length || ids.some(id => !offered.includes(id))) {
        illegal('Choose only from the offered cards');
      }
      if (choice.trashFirst?.length && !prompt.source.data?.install) illegal('This choice does not install a card');
      if (ids.length < prompt.min || ids.length > prompt.max) {
        illegal(prompt.min === prompt.max ? `Choose exactly ${prompt.min} card(s)` : `Choose ${prompt.min}-${prompt.max} card(s)`);
      }
      if (prompt.differentNames && namesRepeat(state, ids)) illegal('Choose cards with different names');
      if (prompt.source.step === STEAL_PROGRAMS_STEP) {
        const data = prompt.source.data ?? {};
        resolveStealPrograms(state, prompt.source.instanceId, ids, {
          clicks: Number(data.clicks ?? 0),
          credits: Number(data.credits ?? 0),
          gripToBottom: Number(data.gripToBottom ?? 0),
          programs: 0,
        });
        return;
      }
      if (prompt.source.step === RESOURCE_TRASH_STEP) {
        finishResourceTrash(state, String(prompt.source.data?.resourceId ?? ''), ids);
        return;
      }
      runScriptAnswer(state, prompt.source, choice);
      return;
    }

    case 'access_order': {
      if (choice.kind !== 'access_order') return;
      chooseBreachCandidate(state, choice.optionId);
      return; // resumeRun carries on accessing
    }

    case 'access_trash': {
      if (choice.kind !== 'access_trash') return;
      const found = locateCorpCard(state, prompt.cardInstanceId);
      if (!found) return;
      if (choice.alternativeId) {
        const alt = prompt.alternatives?.find(a => a.id === choice.alternativeId);
        const source = alt && findCardAnywhere(state, alt.id);
        const ability = source && getCardScript(source.cardCode)?.accessAbility;
        if (!source || !ability) illegal('That ability is not available');
        withSource(source, () => ability.use({ state, card: source, side: 'runner' }, found.card));
        return;
      }
      if (choice.trash) {
        if (prompt.trashCost === null) illegal('This card cannot be trashed by paying its trash cost');
        const purpose = { kind: 'trash' as const, card: found.card };
        if (availableCredits(state, 'runner', purpose) < prompt.trashCost) illegal('Not enough credits to trash');
        const gripCost = getCardScript(found.card.cardCode)?.trashGripCost ?? 0;
        if (state.runner.grip.length < gripCost) illegal('Not enough cards in the grip to pay the additional cost');
        spendCredits(state, 'runner', prompt.trashCost, purpose);
        addLog(state, 'runner', `Runner paid ${prompt.trashCost} [credit] to trash ${cardDef(found.card).title}.`);
        gripToBottomOfStack(state, gripCost);
        trashAccessedCard(state, found.card);
        return;
      }
      finishAccess(state, found.card, found.zone);
      return;
    }
  }
}

function runScriptAnswer(
  state: GameState,
  source: EffectSource,
  answer: Extract<PromptChoice, { kind: 'effect_choice' | 'effect_cards' }>
): void {
  // A question asked only so the wait looks the same (askEvenIfNone, rules 4.2.2, 4.6.3): nothing to resolve
  if (source.step === NOTHING_QUALIFIES_STEP) return;
  // Trashing programs over the memory limit (rules 3.9.3c, 10.3.1e) is the game's, not a card's
  if (source.step === MEMORY_LIMIT_STEP && answer.kind === 'effect_choice') return answerMemoryLimit(state, answer.optionId);
  // The order of abilities that triggered together (rules 9.2.8d) is the game's, not a card's
  if (source.step === ABILITY_ORDER_STEP && answer.kind === 'effect_choice') {
    const d = source.data as { ids: string[]; withdraw: string[]; logAt: number; logged: number; unrun?: boolean };
    return answerAbilityOrder(state, d.ids, d.withdraw, { at: d.logAt, n: d.logged }, answer.optionId, d.unrun);
  }
  const card = findCardAnywhere(state, source.instanceId);
  const script = getCardScript(source.cardCode);
  if (!card || !script?.onPromptAnswer) illegal('The effect waiting on this prompt is gone');
  // The card's controller resolves the effect even when the other side answers.
  const controller = cardDef(card).side_code;
  resolveFrom(state, card, () => script.onPromptAnswer!({ state, card, side: controller }, source, answer));
}

/** Shuffles the hand back into the deck and draws 5 new cards. */
function mulligan(state: GameState, side: SideCode): void {
  if (side === 'corp') {
    state.corp.rd.push(...state.corp.hq.splice(0));
    shuffleRD(state);
    state.corp.hq = state.corp.rd.splice(0, 5);
  } else {
    state.runner.stack.push(...state.runner.grip.splice(0));
    shuffleRunnerStack(state);
    state.runner.grip = state.runner.stack.splice(0, 5);
  }
  addLog(state, side, `${sideName(side)} took a mulligan and drew a new hand of 5.`);
  emitSignal(state, { type: 'mulligan', side });
}
