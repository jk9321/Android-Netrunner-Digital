import { CardInstance, GameState, cardDef } from '../core';
import { payoutWait, payoutWorth, profileOf, turnsLeft, unrezzedWorth } from './cardProfiles';
import { corpEffect, effectAt, effectsOn, runnerEffect } from './effectValues';
import { RATES, cardRate, guardLoop, logValue, payoutSlide } from './valueModel';
import { CARD_VALUES, type RootSlot } from './cards';
import { P } from './pricing';
import { K } from './params';

/**
 * The AI's per-card numbers, by card code (each card's `value` in its set's
 * file in src/ai/cards/). Every Corp asset and upgrade and every Runner
 * program, hardware and resource that isn't an icebreaker needs an entry or a card profile, which prices it by its payouts
 * (tests/aiCardValues.test.ts lists any that are missing), so a new
 * set's cards are valued on purpose rather than falling to a default.
 * Card behaviour the AI special-cases (Urtica, Funhouse, LEO, run
 * events...) stays with the logic that uses it.
 */
export interface CardValue {
  /** Corp asset or upgrade: its worth installed, to the Corp keeping it and the Runner trashing it. */
  keep?: number;
  /** Corp econ asset: worth installing in its own remote and rezzing for money or cards. */
  econ?: number;
  /** Corp upgrade: [worth in a scoring remote, worth on HQ or R&D]. */
  upgrade?: [number, number];
  /** Runner program, hardware or resource (not an icebreaker): its worth installed beyond icebreaker coverage. */
  rig?: number;
  /** Cards it draws (a turn, or once): adds to keep, econ and rig worth. */
  draws?: number;
}


/** Extra worth of the cards a card draws, now that a card in hand is worth about a credit. */
const drawBonus = (code: string): number => logValue('cardDrawn', 'drawBonus', undefined, P(K.cardDrawn) * (CARD_VALUES[code]?.draws ?? 0), code);

/**
 * Worth of an installed Corp asset or upgrade (1 if not listed). With a game state, a card profile (step 4) prices it instead.
 * Owner of a Corp card's worth before it is installed (docs/ai-priced-quantities.md, valuation table).
 * `at`, for a card in a server's root (evaluate.ts corpCardWorth): an asset's trash risk reads whether ice protects
 * the server (the Runner's frames only), and an upgrade is worth its formula's value for that server, a remote's or a
 * central's (CorpEffect.upgrade; the Corp's view, plan.rezPlacement.upgradeWorth). Without it (a card in HQ or R&D, a
 * hidden card's odds): the bare risk and the formula's keep.
 */
export const corpKeepValue = (code: string, state?: GameState, rezzed = false, at?: RootPlace): number =>
  logValue('cardBeforeInstall', 'corpKeepValue', state, (state ? unrezzedWorth(state, code, at?.iced) ?? effectAt(effect(state, code, rezzed, at?.iced, at?.slot), at?.slot?.central) : undefined) ?? (CARD_VALUES[code]?.keep ?? P(K.defaultKeep)) + drawBonus(code), code, rezzed, at?.iced, at?.slot?.server);
/**
 * What an agenda installed in a remote root gives up: the root's assets, each at its listed keep (corpKeepValue with no
 * state: the priced worth reads the hand and the server's ice, a value loop), trashed by the install (rule 8.5.6a).
 * Upgrades stay (8.5.6a trashes only an agenda or asset).
 */
export const rootAssetKeep = (root: readonly CardInstance[]): number => root.reduce((n, c) => n + (cardDef(c).type_code === 'asset' ? Math.max(0, corpKeepValue(c.cardCode)) : 0), 0);
/**
 * Where a root card sits, as its worth reads it: ice in front of its server, and its server's slot (effectValues.ts
 * rootSlot: central or remote, the runs made there and an access there; undefined for an upgrade that moves itself).
 */
export interface RootPlace {
  iced: boolean;
  slot: RootSlot | undefined;
}
/** A card's worth from what it does (effectValues.ts). */
const effect = (state: GameState, code: string, rezzed = false, iced = false, slot?: RootSlot) => (effectsOn() ? corpEffect(state, code, rezzed, iced, slot) : undefined);
/** An econ asset (a card profile or an `econ` entry): a type test, not a price. */
export const isEconAsset = (code: string): boolean => !!profileOf(code) || CARD_VALUES[code]?.econ !== undefined;
/** An upgrade's worth in a scoring remote and on HQ or R&D; at `slot` (an installed one, effectValues.ts rootSlot) both read that server. */
export const upgradeValue = (code: string, state?: GameState, slot?: RootSlot): [number, number] => {
  const fx = state ? effect(state, code, false, false, slot)?.upgrade : undefined;
  const pair: [number, number] = fx ? [P(K.econScale) * fx[0], P(K.econScale) * fx[1]] : CARD_VALUES[code]?.upgrade ?? [1, 0.5]; // never reached in the pool (learned round 1 proof 7: 0 reads in 690 games; part 0 rows 18/19 deleted)
  logValue('cardBeforeInstall', 'upgradeValue', state, pair[0], code, pair[1]);
  return pair;
};
/**
 * Worth of an installed Runner card beyond icebreaker coverage (2 if not listed). Owner of a Runner rig card's worth (registry).
 * A card with a profile (Telework Contract, Open Market) is worth what it will still pay out: its payouts from `hosted`
 * credits over the turns left, each payout's wait, on the Runner's money slide, in rig points (L-02 item 35, one owner
 * for addRigCard and the grip's price). The hosted credits are the caller's and must be passed: the board's credit
 * counters, or the profile's load for a card not installed (a default would price either a half-spent card at its load
 * or a grip card at 0). Its credits are its payouts, so its readers do not add them again as counters. Asked before the
 * formula's loop guard, as the copies were: no path from the payout reaches the same card on the same position, and the
 * guard's fallback would be an unrelated flat.
 */
export const runnerCardValue = (code: string, state?: GameState, card?: CardInstance, hosted?: number): number => {
  const profile = state ? profileOf(code) : undefined;
  if (state && profile) {
    if (hosted === undefined) throw new Error(`runnerCardValue: profiled card ${code} priced without its hosted credits`);
    const pays = payoutWorth(profile, turnsLeft(state), hosted, payoutWait(state, profile, 'runner'), cardRate(state, 'runner', 'later')) * payoutSlide(state, 'runner', hosted);
    return logValue('rigCard', 'runnerCardValue', state, pays / RATES.rigCardScale, code, card, hosted);
  }
  const flat = () => logValue('rigCard', 'runnerCardValue flat', state, (CARD_VALUES[code]?.rig ?? P(K.defaultRig)) + drawBonus(code), code, card);
  // Effect formulas give credits; rig worth is on the board at RATES.rigCardScale per point
  const fx = state && effectsOn() ? guardLoop(state, `runner card ${code} ${card?.instanceId ?? ''}`, () => undefined, () => runnerEffect(state, code, card)) : undefined;
  return logValue('rigCard', 'runnerCardValue', state, fx !== undefined ? fx / RATES.rigCardScale : flat(), code, card);
};
