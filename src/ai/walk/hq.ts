import type { SubEffect } from '../subroutineCosts';

/** The Corp's own draw texts of two cards (a subroutine's `corpSide`, lower case): Vampyronassa, Unsmiling Tsarevna. */
export const DRAWS_2 = new Set(['you may draw 1 or 2 cards', 'you may draw 2 cards']);
/**
 * The Corp's draw a subroutine effect makes (a `corpSide` of DRAWS' or DRAWS_2's draw texts; Drafter's "add 1 card from
 * Archives to HQ" is not a draw): how many cards, at most, and whether it is the Corp's "may". Read where the walk carries
 * HQ's size and by endRunIfHqBigger's row. Absent: no draw.
 */
export function corpDraws(e: SubEffect): { n: number; may: boolean } | undefined {
  if (e.kind !== 'corpSide') return undefined;
  if (e.text === 'draw 1 card') return { n: 1, may: false };
  if (e.text === 'you may draw 1 card') return { n: 1, may: true };
  if (DRAWS_2.has(e.text)) return { n: 2, may: true };
  return undefined;
}
/** "End the run if there are more cards in HQ than in the grip" (Piranhas), as it resolves: the walk's and the price row's one rule. */
export const hqEndsRun = (hq: number, grip: number): boolean => hq > grip;

/** Whether a subroutine effect may install a card in or protecting the attacked server ("protecting another server" may not). */
export const corpInstalls = (e: SubEffect): boolean => e.kind === 'corpSide' && /^(?:you may )?install /.test(e.text) && !e.text.includes('another server');
