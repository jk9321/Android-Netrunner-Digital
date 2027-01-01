import type { GameState } from '../core';
import { pricing } from './pricing';

/**
 * R-557, a throwaway test branch: the pieces of the search-card deck plan, each off unless a script turns it on, and read
 * in the deciding Runner's own decisions only, for a deck built around search cards (landingTurn.ts searchDeck).
 *   use     a search card is played for a run that uses what it brings (landingTurn.ts)
 *   fetch   Muse's memory charged in full under a program, without its flat 1 (cards/liberation.ts)
 *   strike  Muse from the hand installed at an ice met in a run (keptInstall.ts, runner/runInstall.ts)
 */
export const testPlan = { use: false, fetch: false, strike: false };
/** The deck test, set by landingTurn.ts as it loads: the card entries read this file, so it can't read them. */
export const planDeck: { is: (state: GameState) => boolean } = { is: () => false };
export const planOn = (state: GameState, piece: keyof typeof testPlan): boolean => testPlan[piece] && pricing().rootSide === 'runner' && planDeck.is(state);
