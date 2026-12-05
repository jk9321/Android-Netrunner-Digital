/**
 * Learned round 1, part 3a: the opponent family (spec D4).
 *
 * Half the pairs of a step play the opponent's published table; the other half play a draw around it: every search
 * coordinate of the opponent's space moved by N(0, sigma), with sigma = ln(1.25) / 1.96 so about 95% of draws fall
 * within x/÷1.25 ("+/-25%" in log space). Pairs alternate by index: even pairs published, odd pairs drawn. A draw
 * depends only on its seed (block, step, pair), never on the arm, so both arms of a pair meet the same opponent; its
 * integer entries round with the same seed's dither.
 * The draw is the opponent's PLAYED table (`PARAMS_OPPONENT` in 3b); the published table (`PARAMS_PUBLISHED`, what the
 * tuned side's models read) stays at the centre, never drawn (round coordinator 2026-12-05: the Runner barely reads
 * published.corp, so a draw on published alone would move almost nothing).
 */
import { clip, toSearch, toValues, type Space, type Values } from './entries';
import { Rng, seedOf } from './rng';

export const FAMILY_SIGMA = Math.log(1.25) / 1.96;

export type OpponentPick = { kind: 'published' } | { kind: 'draw'; seed: number };

/** Which opponent pair `pair` of a step meets (stored in the step file). */
export function opponentFor(block: string, step: number, pair: number): OpponentPick {
  return pair % 2 === 0 ? { kind: 'published' } : { kind: 'draw', seed: seedOf(block, step, pair, 'opponent') };
}

/** The opponent's played table for a pick: the published table itself, or the draw (a whole table: `published` plus the moved entries). */
export function opponentTable(space: Space, published: Values, pick: OpponentPick, sigma = FAMILY_SIGMA): Values {
  if (pick.kind === 'published') return { ...published };
  const rng = new Rng(pick.seed);
  const centre = toSearch(space, published);
  const x = clip(
    space,
    centre.map(c => c + sigma * rng.normal()),
  );
  // the dither stream is the draw's seed moved on, so it never reuses the normals' draws
  return toValues(space, x, seedOf(pick.seed, 'dither'), published);
}
