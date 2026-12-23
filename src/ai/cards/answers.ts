import { CardInstance, findCardAnywhere, GameState } from '../../core';

/** The cards a prompt offers, as found on the state (an entry's `promptAnswer`; B3 commit 1). */
export const promptCards = (state: Parameters<typeof findCardAnywhere>[0], ids: string[]): CardInstance[] => ids.map(id => findCardAnywhere(state, id)).filter((c): c is CardInstance => !!c);

/**
 * The own-turn damage (CardAI corpTurnDamage) of an asset that hits "when your turn begins": its printed damage `n` on the
 * Corp's own turn, when a copy in HQ can still be installed for the next turn's start; 0 on the Runner's, since the Corp's
 * turn begins (5.6.1d) before its first install (5.6.2b). A copy the Runner knows is installed is a certain hit (boardDamage).
 * Here because the entries call it as they load: this file imports no AI code, so no import cycle leaves it undefined.
 */
export const turnStartDamage = (n: number) => (state: GameState): number => (state.activePlayer === 'corp' ? n : 0);
