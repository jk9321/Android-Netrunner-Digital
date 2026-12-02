/**
 * R-B B2 (runner-rework briefs/b2-run.md rev 1, part 2; R0 count 2's ruling, r0/count2-rank-cost/ruling.md section 3):
 * the flat numbers of the Runner's ranking (runnerAI.ts scoreMain, rankMainActions), named so that R-C2
 * replaces named things. Each is HAND-PICKED (no source in the game state or a recorded rate) and is REPLACED IN R-C2;
 * none is a learnable setting yet and none may be adjusted for win rate (docs/ai-process.md, numbers and switches).
 * They are move scores and thresholds of the ranking, not prices of a quantity (docs/ai-priced-quantities.md, ruling 11),
 * so they are not in RATES. One key per site: the same number stands for different terms,
 * and each key is read at exactly one place in src (tests/codeHealth.test.ts). Each value is the literal it replaced,
 * the same double. R-C2 Part 3 deleted F1's bigHand and F4's saving keys; F5 kept the tag-removal keys as an L-48 debt.
 */
const terms = {
  // Scores (added to a move's score, or the score itself)
  /** REMOVE_TAG's score with a resource installed (scoreMain), while plan.runnerDebts.tag is on. Hand-picked; an L-48
   * debt (R-C2 Part 3 F5) covering for the clear's price (tracker F134, F166). */
  tagRemovalResource: 1.2,
  /** REMOVE_TAG's score with no resource installed (scoreMain), while plan.runnerDebts.tag is on. The same debt. */
  tagRemovalNoResource: 0.3,
  /** A draw while digging for breakers (scoreMain, digForBreakers). Hand-picked; replaced in R-C2. */
  digDraw: 1.2,
  /** A trojan installed on a facedown host (scoreMain), equal across facedown hosts, so it never picks among them; the
   * host's worth itself is trojanHostWorth's (B3b, S2). Hand-picked; the registry's debt row for R-D. */
  facedownTrojanHost: -3,
  // Thresholds (compared with a count of the board)
  /** Cards the stack must hold for the dig-for-breakers draw (scoreMain). Hand-picked; replaced in R-C2. */
  digStackFloor: 5,
};
/** The table, frozen; typed as plain numbers, so a reader holds a number, not the literal's type. */
export const RUNNER_TERMS: Readonly<typeof terms> = Object.freeze(terms);
