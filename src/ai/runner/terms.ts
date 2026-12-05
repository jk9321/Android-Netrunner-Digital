/**
 * The flat numbers of the Runner's ranking (runnerAI.ts scoreMain, rankMainActions), named. Each is
 * HAND-PICKED (no source in the game state or a recorded rate); none is a learnable setting yet and none may be
 * adjusted for win rate (docs/ai-process.md, numbers and switches).
 * They are move scores and thresholds of the ranking, not prices of a quantity (docs/ai-priced-quantities.md, ruling 11),
 * so they are not in RATES. One key per site: the same number may stand for different terms,
 * and each key is read at exactly one place in src (tests/codeHealth.test.ts). The tag-removal keys are an L-48 debt.
 * A trojan installed on a facedown host (scoreMain), equal across facedown hosts so it never picks among them, scores the
 * settings entry facedownTrojanHost (params.ts; learned round 1 part 1): the host's worth itself is trojanHostWorth's.
 */
const terms = {
  // Scores (added to a move's score, or the score itself)
  /** REMOVE_TAG's score with a resource installed (scoreMain), while plan.runnerDebts.tag is on. Hand-picked; an L-48
   * debt covering for the clear's price (tracker F134, F166). */
  tagRemovalResource: 1.2,
  /** REMOVE_TAG's score with no resource installed (scoreMain), while plan.runnerDebts.tag is on. The same debt. */
  tagRemovalNoResource: 0.3,
};
/** The table, frozen; typed as plain numbers, so a reader holds a number, not the literal's type. */
export const RUNNER_TERMS: Readonly<typeof terms> = Object.freeze(terms);
