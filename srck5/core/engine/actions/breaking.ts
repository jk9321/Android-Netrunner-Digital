import { BioroidBreakAction, BoostBreakerAction, BreakSubroutineAction } from '../../types/actions';
import { CardInstance } from '../../types/card';
import { EncounterState, GameState } from '../../types/state';
import { cardDef } from '../../cards';
import { addLog } from '../log';
import { availableCredits, counters, removeCounters, spendCredits } from '../cardEffects';
import { pushPrompt } from '../prompts';
import { resolveFrom } from '../signals';

/** The step of the engine's "trash a card from your grip to boost" prompt (Audrey v2); the breaker's script answers it with answerBoostDiscard(). */
export const BOOST_DISCARD_STEP = 'boost-discard';
import { illegal, noteTrashedFromHand } from '../helpers';
import { activeIceScript, iceHushed } from '../lostAbilities';
import { trashInstalledRunnerCard } from '../damage';
import { BIOROID_PAID_LOCKED } from '../flags';
import {
  addBreakerStrength,
  boostCostOf,
  breakerScript,
  breakerStrength,
  breakBlocker,
  breakUseCost,
  encounteredIce,
  iceStrength,
  iceSubtypes,
  isBioroid,
  markSubroutinesBroken,
  onlyIcebreakersBlocker,
} from '../ice';

/** The encounter in its break window (before subroutines start resolving). */
function breakWindow(state: GameState, player: string): { encounter: EncounterState; ice: CardInstance } {
  if (player !== 'runner') illegal('Only the Runner can break subroutines');
  const encounter = state.activeRun?.encounter;
  const ice = encounteredIce(state);
  if (!encounter || !ice || state.activeRun?.phase !== 'encounter_ice') illegal('Not encountering ice');
  if (encounter.resolvingIndex !== null) illegal('Subroutines are already resolving');
  return { encounter, ice };
}

function installedBreaker(state: GameState, instanceId: string): CardInstance {
  const card = state.runner.rig.programs.find(c => c.instanceId === instanceId);
  if (!card || !breakerScript(card)) illegal('Not an installed icebreaker');
  return card;
}

export function breakSubroutine(state: GameState, action: BreakSubroutineAction): void {
  const { encounter, ice } = breakWindow(state, action.player);
  const breaker = installedBreaker(state, action.breakerInstanceId);
  const script = breakerScript(breaker)!;
  const name = cardDef(breaker).title;

  const also = script.alsoBreaks?.(state, breaker);
  if (script.breaks !== 'any' && !iceSubtypes(ice, state).includes(script.breaks) && !(also && iceSubtypes(ice, state).includes(also))) {
    illegal(`${name} can only interface with ${script.breaks} ice`);
  }
  const blocked = breakBlocker(state, ice, breaker);
  if (blocked) illegal(blocked);
  const cannot = script.canInterface?.(state, breaker, ice);
  if (cannot) illegal(cannot);
  if (breakerStrength(state, breaker) < iceStrength(state, ice)) {
    illegal(`${name} needs strength ${iceStrength(state, ice)} (has ${breakerStrength(state, breaker)})`);
  }

  const indices = action.subroutineIndices;
  if (indices.length === 0 || indices.length > script.breakMax) {
    illegal(`${name} breaks 1${script.breakMax > 1 ? `-${script.breakMax}` : ''} subroutine(s) per use`);
  }
  if (new Set(indices).size !== indices.length) illegal('Duplicate subroutine');
  for (const i of indices) {
    if (i < 0 || i >= encounter.broken.length) illegal('No such subroutine');
    if (encounter.broken[i]) illegal('Subroutine already broken');
  }

  const restricted = activeIceScript(state, ice)?.breakRestriction?.(state, ice, breaker, indices);
  if (restricted) illegal(restricted);

  if (script.breakCounter && script.breakOrTrashSelf && counters(breaker, script.breakCounter) < 1) {
    // Revolver: "[trash] or hosted power counter": with no counter left, it trashes itself to break
    addLog(state, 'runner', `Runner trashed ${name} to break ${indices.length} subroutine(s) on ${cardDef(ice).title}.`);
    markSubroutinesBroken(state, indices, breaker);
    trashInstalledRunnerCard(state, breaker, 'runner');
    return;
  }
  if (script.breakCounter) {
    // Audrey v2: "Hosted virus counter: Break up to 2 subroutines"
    if (counters(breaker, script.breakCounter) < 1) illegal(`${name} needs a hosted ${script.breakCounter} counter`);
    removeCounters(breaker, script.breakCounter, 1);
    addLog(state, 'runner', `Runner spent a hosted ${script.breakCounter} counter to break ${indices.length} subroutine(s) on ${cardDef(ice).title} with ${name}.`);
    if (script.onBreakUsed) resolveFrom(state, breaker, () => script.onBreakUsed!(state, breaker));
    markSubroutinesBroken(state, indices, breaker);
    return;
  }
  const cost = breakUseCost(state, breaker, indices.length);
  const purpose = { kind: 'program', card: breaker } as const;
  if (availableCredits(state, 'runner', purpose) < cost) illegal(`Need ${cost} credits`);
  spendCredits(state, 'runner', cost, purpose);
  addLog(state, 'runner', `Runner paid ${cost} [credit] to break ${indices.length} subroutine(s) on ${cardDef(ice).title} with ${name}.`);
  if (script.onBreakUsed) resolveFrom(state, breaker, () => script.onBreakUsed!(state, breaker));
  markSubroutinesBroken(state, indices, breaker);
}

export function boostBreaker(state: GameState, action: BoostBreakerAction): void {
  breakWindow(state, action.player);
  const breaker = installedBreaker(state, action.breakerInstanceId);
  const script = breakerScript(breaker)!;
  if (script.boostDiscard) {
    // Audrey v2: "Trash 1 card from your grip: +3 strength" (the Runner picks the card)
    if (state.runner.grip.length === 0) illegal('No card in the grip to trash');
    pushPrompt(state, {
      kind: 'effect_cards',
      side: 'runner',
      message: `${cardDef(breaker).title}: trash 1 card from your grip for +${script.boostAmount(state, breaker)} strength.`,
      candidateIds: state.runner.grip.map(c => c.instanceId),
      min: 1,
      max: 1,
      source: { cardCode: breaker.cardCode, instanceId: breaker.instanceId, step: BOOST_DISCARD_STEP },
    });
    return;
  }
  if (script.boostCounter) {
    // Propeller: "Hosted power counter: +2 strength"
    if (counters(breaker, script.boostCounter) < 1) illegal(`${cardDef(breaker).title} needs a hosted ${script.boostCounter} counter`);
    const gained = script.boostAmount(state, breaker);
    removeCounters(breaker, script.boostCounter, 1);
    addBreakerStrength(state, breaker, gained);
    addLog(state, 'runner', `Runner spent a hosted ${script.boostCounter} counter: ${cardDef(breaker).title} +${gained} strength (now ${breakerStrength(state, breaker)}).`);
    return;
  }
  const cost = boostCostOf(state, breaker);
  const own = { kind: 'program', card: breaker } as const;
  const purpose = script.boostStealthOnly ? ({ kind: 'stealth', for: own } as const) : own;
  if (availableCredits(state, 'runner', purpose) < cost) illegal(`Need ${cost} credits`);
  const amount = script.boostAmount(state, breaker);
  if (amount <= 0) illegal(`${cardDef(breaker).title} has no strength ability`);
  spendCredits(state, 'runner', cost, purpose);
  addBreakerStrength(state, breaker, amount);
  addLog(state, 'runner', `Runner paid ${cost} [credit]: ${cardDef(breaker).title} +${amount} strength (now ${breakerStrength(state, breaker)}).`);
}

/**
 * An ability on the ice that only the Runner can use to break 1 of its
 * subroutines: "[Lose click]" on bioroids, or a credit cost (N-Pot).
 */
export function bioroidBreak(state: GameState, action: BioroidBreakAction): void {
  const { encounter, ice } = breakWindow(state, action.player);
  const script = activeIceScript(state, ice);
  const credits = script?.runnerBreakCost;
  // A bioroid's "[Lose click]: Break 1 subroutine" is its ability too: gone while it has lost its abilities (Hush)
  if (credits === undefined && (!isBioroid(ice) || iceHushed(state, ice))) illegal('This ice has no ability to break its subroutines');
  if (isBioroid(ice) && state.turnFlags[BIOROID_PAID_LOCKED]) illegal('The Runner cannot use paid abilities on bioroid ice this turn (Hákarl 1.0)');
  // "[Lose click]: Break 1 subroutine", or the ice's own version (Ansel 2.0: lose 2 clicks, break up to 2)
  const clickBreak = script?.clickBreak ?? { clicks: 1, max: 1 };
  const indices = action.subroutineIndices ?? [action.subroutineIndex];
  const max = credits !== undefined ? 1 : clickBreak.max;
  if (indices.length === 0 || indices.length > max || !indices.includes(action.subroutineIndex)) illegal(`Break 1${max > 1 ? `-${max}` : ''} subroutine(s) per use`);
  if (new Set(indices).size !== indices.length) illegal('Duplicate subroutine');
  for (const i of indices) {
    if (i < 0 || i >= encounter.broken.length) illegal('No such subroutine');
    if (encounter.broken[i]) illegal('Subroutine already broken');
  }
  // The ice's own break ability is not an icebreaker's (NSG ruling on NEXT Activation Command)
  const restricted = script?.breakRestriction?.(state, ice, null, indices) ?? script?.ownBreakBlocked?.(state, ice) ?? onlyIcebreakersBlocker(state);
  if (restricted) illegal(restricted);
  if (credits !== undefined) {
    if (availableCredits(state, 'runner') < credits) illegal(`Need ${credits} credits`);
    spendCredits(state, 'runner', credits);
    addLog(state, 'runner', `Runner paid ${credits} [credit] to break a subroutine on ${cardDef(ice).title}.`);
  } else {
    if (state.runner.clicks < clickBreak.clicks) illegal(clickBreak.clicks === 1 ? 'No clicks left to lose' : `Need ${clickBreak.clicks} clicks to lose`);
    state.runner.clicks -= clickBreak.clicks;
    addLog(state, 'runner', `Runner lost ${'[click]'.repeat(clickBreak.clicks)} to break ${indices.length} subroutine(s) on ${cardDef(ice).title}.`);
  }
  markSubroutinesBroken(state, indices, null);
  script?.onOwnBreak?.(state, ice);
}

/** Finishes a boostDiscard strength ability: trashes the chosen grip card and adds the strength. */
export function answerBoostDiscard(state: GameState, breaker: CardInstance, cardId: string): void {
  const card = state.runner.grip.find(c => c.instanceId === cardId);
  const script = breakerScript(breaker);
  if (!card || !script || !state.activeRun?.encounter) return;
  state.runner.grip.splice(state.runner.grip.indexOf(card), 1);
  state.runner.heap.push(card);
  noteTrashedFromHand(state, [card]);
  const amount = script.boostAmount(state, breaker);
  addBreakerStrength(state, breaker, amount);
  addLog(state, 'runner', `Runner trashed ${cardDef(card).title} from the grip: ${cardDef(breaker).title} +${amount} strength (now ${breakerStrength(state, breaker)}).`);
}
