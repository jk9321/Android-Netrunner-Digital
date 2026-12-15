import { CardInstance, GameState } from '../core';
import { breakerScript, iceSubtypes, installedIcebreakers, isIcebreaker } from '../core/engine/ice';
import { runnerInstallCost } from '../core/engine/actions/install';
import type { IceSubtype } from '../core/scripts/types';
import { runnerHidden } from './hiddenPool';
import { nextTurnClicks, runnerEarnings } from './nextTurnMoney';

/**
 * The Runner's breaker odds: the chance that on its next turn it has icebreakers that break every subtype of an ice line,
 * from its rig, else from its deck list less what is public (RULE-HIDDEN-INFO: the Corp may know the list, not the grip).
 * A pure find chance, no Corp policy, and no reader in play yet: Jeff asked for it as a reusable piece for the level-up
 * search, which is to deal the Runner's hidden cards with it; a belief model may replace it. Its pins are
 * tests/breakerOdds.test.ts.
 *
 * The model (`rig`: the rig alone covers the line):
 *  - A subtype an installed icebreaker breaks (its script's `breaks`; 'any' breaks all) is covered: a line the rig covers
 *    gives 1. What the rig pays to break, and its strength, are the hold walk's (corp/hold.ts), not this.
 *  - A list card covers a subtype it breaks if the Runner can pay its install (runnerInstallCost, rules 8.5) from its credits
 *    and its next turn's start money (runnerEarnings with no click spent); one it cannot pay covers nothing.
 *  - A grip card the Corp has seen is found. The rest (the grip's unseen cards and the stack, as the Corp's guesses deal
 *    them: runnerHidden) are found if dealt within the grip or the draws its clicks leave: a click to install each open
 *    subtype's breaker and one to run (5.2.7c, 5.2.7d, 5.2.7f), so the draws are the clicks less 1 less the open
 *    subtypes.
 *  - The chance every open subtype has a found card that covers it, exact for one deal of the pool (inclusion-exclusion
 *    over the subtypes left uncovered).
 */
export function breakerOdds(state: GameState, ice: CardInstance[]): { chance: number; rig: boolean } {
  const rig = installedIcebreakers(state).map(c => breakerScript(c)?.breaks);
  const open = new Set<IceSubtype>(rig.includes('any') ? [] : ice.flatMap(c => iceSubtypes(c, state)).filter(t => !rig.includes(t)));
  return open.size ? { chance: listChance(state, open), rig: false } : { chance: 1, rig: true };
}

/** breakerOdds' list part: the chance found list cards cover every subtype in `open`. */
function listChance(state: GameState, open: Set<IceSubtype>): number {
  const budget = state.runner.credits + runnerEarnings(state)[0];
  // The open subtypes a card covers: none if it is no icebreaker or the Runner cannot pay to install it
  const covers = (card: CardInstance): IceSubtype[] => {
    const breaks = isIcebreaker(card) ? breakerScript(card)?.breaks : undefined;
    if (!breaks || runnerInstallCost(state, card) > budget) return [];
    return breaks === 'any' ? [...open] : open.has(breaks) ? [breaks] : [];
  };
  const { seen, unseen, grip } = runnerHidden(state);
  for (const card of seen) for (const t of covers(card)) open.delete(t);
  if (!open.size) return 1;
  const depth = grip + Math.max(0, nextTurnClicks(state, 'runner') - 1 - open.size);
  const n = unseen.length;
  const cover = unseen.map(covers);
  const subtypes = [...open];
  let chance = 0;
  // Inclusion-exclusion: each set S of open subtypes adds (-1)^|S| times the chance no card covering any of S is found
  for (let mask = 0; mask < 1 << subtypes.length; mask++) {
    const missing = subtypes.filter((_, i) => mask & (1 << i));
    const marked = cover.filter(c => c.some(t => missing.includes(t))).length;
    chance += (missing.length % 2 ? -1 : 1) * noneFound(n, marked, Math.min(depth, n));
  }
  return Math.min(1, Math.max(0, chance));
}

/** The chance the first `k` cards of a random order of `n` hold none of `marked` given ones (hypergeometric). */
export function noneFound(n: number, marked: number, k: number): number {
  let p = 1;
  for (let i = 0; i < k && p > 0; i++) p *= Math.max(0, n - marked - i) / (n - i);
  return p;
}
