import type { GameState } from '../core';
import { pricing } from './pricing';

/**
 * A throwaway test branch: the pieces of the search-card deck plan, each off unless a script turns it on, and read
 * in the deciding Runner's own decisions only, for a deck built around search cards (landingTurn.ts).
 *   use     a search card that installs as it searches (Muse) is played for a run that uses what it brings (landingTurn.ts)
 *   fetch   its memory charged in full under a program, without its flat 1 (cards/liberation.ts)
 *   strike  it is installed from the hand at an ice met in a run (keptInstall.ts, runner/runInstall.ts)
 *   guess   ice counts as seen for `use` also where the Runner's own guess of a facedown ice stands (iceGuess.ts)
 *   hold    no piece is spent on an iced remote with no sure agenda (hold.ts)
 */
export const testPlan = { use: false, fetch: false, strike: false, guess: false, hold: false };
/** The deck test, set by landingTurn.ts as it loads: the card entries read this file, so it can't read them. */
export const planDeck: { is: (state: GameState) => boolean } = { is: () => false };
export const planOn = (state: GameState, piece: keyof typeof testPlan): boolean => testPlan[piece] && pricing().rootSide === 'runner' && planDeck.is(state);
/** `state` with every guess of a facedown ice that stands on it, set by iceGuess.ts as it loads (the import would be a cycle). */
export const planGuess: { board: (state: GameState) => GameState } = { board: s => s };
