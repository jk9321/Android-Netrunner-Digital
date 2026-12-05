/**
 * Jeff's rule: money that arrives on its own when the
 * turn begins can't be hoarded, so it keeps its full worth less the real
 * risk of losing the card. Money taken with a click keeps a small wait, so
 * the AI cashes it rather than banking it (Smartware);
 * the click it costs is counted against each payout as well.
 */
/*
 * The guesses are settings entries (params.ts; learned round 1 part 1): payoutWait (a credit that comes a turn later,
 * or a few at a time, is worth this much now: the Runner may trash the card first; the one wait for payouts, paid-out
 * counters and Petty Cash's replay), payoutClickWait (taken with a click: worth this much per turn it waits),
 * payoutCorpBare (a Corp card that is not an asset trashed by the Runner, per turn) and payoutRunnerUntagged (a Runner
 * card, tagged or not; F108: a tag's loss is the tag clock's, tagsWorth). The measured rates stay here.
 */
export const PAYOUT_RISK = {
  /**
   * A money asset (CARD_PROFILES) trashed by the Runner, per Runner turn: in a remote with ice, and
   * without. Measured (scripts/lossLog.ts assetRisk, 2,210 self-play games at 5f827e6): 7.8% of 1,660
   * turns behind ice, 26.8% of 6,507 bare.
   */
  moneyIced: 0.078,
  moneyBare: 0.268,
};
