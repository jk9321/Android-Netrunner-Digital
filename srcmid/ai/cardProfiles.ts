import { CardInstance, GameState, getCardDefinition } from '../core';
import { cardRate, logValue, payoutClick, progress } from './valueModel';
import { CARD_PROFILES } from './cards';
import { PAYOUT_RISK } from './payoutRisk';
import { P, runnerFrame } from './pricing';
import { K } from './params';

/**
 * Money cards (docs/ai-value-model-plan.md) described
 * by what they pay out, so their worth comes from the exchange rates and
 * the turns left in the game instead of a hand-set number. Each payout is
 * worth 15% less per turn it waits, and payouts past the end of the game
 * are worth nothing (stacked payouts lose worth).
 * tests/cardProfiles.test.ts works each one through. Each card's profile is
 * its `profile` in its set's file in src/ai/cards/.
 */
export interface CardProfile {
  /** Credits loaded onto it when rezzed or installed. */
  load: number;
  /** Credits taken per payout. */
  pay: number;
  /** 'turn': taken free when the turn begins; 'click': a click per payout. */
  every: 'turn' | 'click';
  /** Payouts a turn at most (clicks: how many the AI will spend on it). */
  perTurn: number;
  /** Cards drawn with each payout, and once when it empties. */
  drawEach?: number;
  drawAtEnd?: number;
  /** Clicks gained when it empties (Otto Campaign). */
  clicksAtEnd?: number;
}

/** By card code: built from the per-set card files (src/ai/cards/). */
export { CARD_PROFILES } from './cards';


/**
 * Worth kept per turn a payout of this card waits. `left`: the card as the other side would leave it (the Runner pricing
 * its own trash-or-leave choice): the wait only, without the chance that side trashes it, which is
 * the choice being priced.
 */
export function payoutWait(state: GameState, profile: CardProfile, owner: 'corp' | 'runner', iced = false, left = false): number {
  const time = profile.every === 'click' ? P(K.payoutClickWait) : 1;
  if (left) return time;
  // A Runner card: the untagged rate, tagged or not: a tag's loss is priced once, by the tag clock
  const risk = owner === 'corp' ? assetRisk(state, iced) : P(K.payoutRunnerUntagged);
  return time * (1 - risk);
}

/**
 * Owner of a Corp asset's risk of being trashed, per Runner turn (V10; read by every asset): measured. Iced:
 * the measured iced rate, never above the bare rate (bareAssetRisk follows this game's record and can fall below it
 * against a Runner who leaves bare assets alone; ice in front of an asset never makes it riskier) in the Runner's frames
 * (pricing.ts runnerFrame, as the frozen Runner reads it); the Corp's frames read the iced rate alone. Shared by every iced
 * reader (rezzed profiled assets, Spin Doctor).
 */
export const assetRisk = (state: GameState, iced: boolean): number =>
  iced ? (runnerFrame() ? Math.min(PAYOUT_RISK.moneyIced, bareAssetRisk(state)) : PAYOUT_RISK.moneyIced) : bareAssetRisk(state);

/** Whether a Corp root card sits in a server with ice in front of it. */
export function inIcedServer(state: GameState, card: CardInstance): boolean {
  return Object.values(state.corp.servers).some(s => s.ice.length > 0 && s.root.some(c => c.instanceId === card.instanceId));
}

/* Weight of the measured bare-asset risk against this game's own record, in Runner turns: the entry barePriorTurns. */

/**
 * Per Runner turn risk of a money asset with no ice being trashed: the self-play average, moved toward what this
 * Runner has done this game (state.bareAssets) in the Corp's frames. The Runner's frames (pricing.ts runnerFrame) read the
 * average alone: the record counts facedown assets, which the Runner cannot see (RULE-HIDDEN-INFO).
 */
export function bareAssetRisk(state: GameState): number {
  const seen = runnerFrame() ? undefined : state.bareAssets;
  if (!seen) return PAYOUT_RISK.moneyBare;
  const prior = P(K.barePriorTurns);
  return (prior * PAYOUT_RISK.moneyBare + seen.trashed) / (prior + seen.exposed);
}

/**
 * Measured turns left: the turns each side
 * really had left in self-play by the higher score, 1,280 games over every deck (scripts/turns-left.ts, logged
 * docs/batch-logs/2026-11-05-turns-left-report.txt): 13.6 at 0 points, 11.6, 9.9, 8.6, 6.9, 4.9, 4.3 at 6.
 */
const MEASURED_TURNS_LEFT = [14, 12, 10, 9, 7, 5, 4];

/** Turns each side has left, guessed from the score (Jeff's rule: mostly points). */
export function turnsLeft(state: GameState): number {
  const top = Math.max(progress(state, 'corp'), progress(state, 'runner'));
  return MEASURED_TURNS_LEFT[Math.min(top, MEASURED_TURNS_LEFT.length - 1)];
}

/**
 * Worth of what a card will still pay out: all of its load, or `hosted`
 * credits once it has been rezzed or installed. Clicks spent taking money
 * count against it at the click rate; draws at a drawn card's worth. With payoutWait (the risk) and turnsLeft (the
 * horizon), owner of an effect over turns (docs/ai-priced-quantities.md, valuation table).
 */
export function payoutWorth(profile: CardProfile, turns: number, hosted = profile.load, wait = P(K.payoutWait), card: number = P(K.drawnCard)): number {
  const payouts = Math.ceil(hosted / profile.pay);
  let value = 0;
  let turn = 0;
  for (let i = 0; i < payouts; i++) {
    turn = Math.floor(i / profile.perTurn) + 1;
    if (turn > turns) return logValue('effectOverTurns', 'payoutWorth', undefined, value, profile, turns, hosted, wait, card);
    const pay = Math.min(profile.pay, hosted - i * profile.pay);
    const click = profile.every === 'click' ? payoutClick() : 0;
    value += wait ** turn * (pay - click + (profile.drawEach ?? 0) * card);
  }
  if (turn + 1 <= turns) value += wait ** (turn + 1) * ((profile.drawAtEnd ?? 0) * card + (profile.clicksAtEnd ?? 0) * payoutClick());
  return logValue('effectOverTurns', 'payoutWorth', undefined, value, profile, turns, hosted, wait, card);
}

/** The card's profile. */
export const profileOf = (code: string): CardProfile | undefined => CARD_PROFILES[code];

/** Worth of a profiled card still to be rezzed (Corp): its payouts less its rez cost; `left` as payoutWait's. */
export function unrezzedWorth(state: GameState, code: string, iced = false, left = false): number | undefined {
  const profile = profileOf(code);
  if (!profile) return undefined;
  return logValue('cardBeforeInstall', 'unrezzedWorth', state, payoutWorth(profile, turnsLeft(state), profile.load, payoutWait(state, profile, 'corp', iced, left), cardRate(state, 'corp', 'later')) - (getCardDefinition(code).cost ?? 0), code, iced, left);
}

/* The install score a profiled Corp econ asset gets, the entry econScale. */
