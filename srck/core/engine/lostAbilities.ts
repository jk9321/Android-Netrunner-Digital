import { CardInstance } from '../types/card';
import { GameState } from '../types/state';
import { getCardScript } from '../scripts';
import { IceScript } from '../scripts/types';
import { IDENTITIES_BLANK_RESOLVING, RunFlag } from './flags';

/**
 * Cards that lose all their abilities (rules 9.1.9a: a lost ability is completely ignored):
 * - ice hosting a program whose script says `hostLosesAbilities` (Hush: "Host ice cannot gain abilities and loses all
 *   abilities except its printed subroutines");
 * - a card marked `losesAbilitiesThroughCorpTurn` (Klevetnik: "That resource loses all abilities until your next turn
 *   ends"), until the Corp turn of that number ends;
 * - a card in the root of the attacked server during a run with RunFlag.rootLosesAbilities (Light the Fire!);
 * - each player's identity during a run with RunFlag.identitiesLoseAbilities (Direct Access).
 *
 * eachActiveCard (triggers.ts) leaves such a card out, so its triggers, constant effects and paid abilities do
 * nothing; activeIceScript() strips a hushed ice's script down to its printed subroutines.
 */

/** The ice hosting a program that takes its abilities (Hush), worked out once per call; null when there is none. */
export function hushedIce(state: GameState): Set<string> | null {
  let out: Set<string> | null = null;
  for (const p of state.runner.rig.programs) {
    if (p.hostedOnId && getCardScript(p.cardCode)?.hostLosesAbilities) (out ??= new Set()).add(p.hostedOnId);
  }
  return out;
}

/** The Corp turn number through which `card`'s abilities are lost still holds now. */
function lostThroughNow(state: GameState, card: CardInstance): boolean {
  const through = card.losesAbilitiesThroughCorpTurn;
  if (through === undefined) return false;
  return state.turnNumber < through || (state.turnNumber === through && state.activePlayer === 'corp');
}

/** Does this card have no abilities now? `hushed` is hushedIce(state), when the caller already has it. */
export function abilitiesLost(state: GameState, card: CardInstance, hushed: Set<string> | null = hushedIce(state)): boolean {
  return lostThroughNow(state, card) || !!hushed?.has(card.instanceId) || inDousedRoot(state, card) || blankIdentity(state, card);
}

/** An identity during a run whose identities lose all abilities, or while the event making it resolves (Direct Access). */
function blankIdentity(state: GameState, card: CardInstance): boolean {
  if (!state.activeRun?.runFlags?.[RunFlag.identitiesLoseAbilities] && !state.turnFlags[IDENTITIES_BLANK_RESOLVING]) return false;
  return card.instanceId === state.corp.identity.instanceId || card.instanceId === state.runner.identity.instanceId;
}

/** A card in the root of the server attacked by a run whose root cards lose all abilities (Light the Fire!, RunFlag.rootLosesAbilities). */
function inDousedRoot(state: GameState, card: CardInstance): boolean {
  const run = state.activeRun;
  if (!run?.runFlags?.[RunFlag.rootLosesAbilities]) return false;
  return !!state.corp.servers[run.server]?.root.some(c => c.instanceId === card.instanceId);
}

/** The ice's script as it applies now: only its printed subroutines while it has lost its other abilities (Hush). */
export function activeIceScript(state: GameState, ice: CardInstance): IceScript | undefined {
  const script = getCardScript(ice.cardCode)?.ice;
  if (!script || !hushedIce(state)?.has(ice.instanceId)) return script;
  return { subroutines: script.subroutines };
}

/** The ice has lost its abilities but its printed subroutines, and cannot gain any (Hush). */
export function iceHushed(state: GameState, ice: CardInstance): boolean {
  return !!hushedIce(state)?.has(ice.instanceId);
}
