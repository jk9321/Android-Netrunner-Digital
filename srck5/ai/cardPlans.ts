import { CardInstance, GameState, SideCode, cardDef } from '../core';
import { threatLevel } from '../core/engine/cardEffects';
import { turnKey } from '../core/engine/helpers';
import { corpCardValue, rigCardLost, tagsWorth } from './evaluate';
import { clockCountsCard, damageWorth } from './damageClock';
import { paysOrPrice, trashedCardCost } from './subroutineCosts';
import { runStealthCredits } from './breakPlans';
import { cardRate, pointGain, progress } from './valueModel';
import { CARDS } from './cards';
import { pricing, withPricing } from './pricing';
import { P } from './pricing';
import { K } from './params';

/**
 * Card plans (Jeff's rule): cards that pay off only
 * once something is set up, often over more than one turn.
 *
 * A hand plan prices a conditional event or operation in hand as its payoff
 * scaled by how ready its condition is (0 to 1), instead of the deck's
 * average card. The whole-turn planner scores the hand at the end of each
 * turn it plays out, so a turn that moves a condition along (credits saved
 * for Myōshu, a tag on the Runner before Retribution) scores higher.
 *
 * A board plan is an installed card whose worth depends on others in play
 * (Knickknack O'Brian burning Principia, Baker running on stealth credits):
 * it adds what the combo is worth on top of each card's own worth.
 *
 * Adding a set: scan its conditional cards ("play only if", "as an
 * additional cost", combos the generic value misses) and add a plan here,
 * with a test in tests/cardPlans.test.ts.
 */
export interface CardPlan {
  /** Whose card it is. */
  side: SideCode;
  /** In hand: worth in credits once the condition holds (net of its cost and click), and how ready it is now (0 to 1). */
  hand?: { payoff(state: GameState, card: CardInstance): number; ready(state: GameState, card: CardInstance): number };
  /** Installed: what the combo adds to the board while this card is in play. */
  board?(state: GameState, card: CardInstance): number;
}

export const PRINCIPIA = '35032';
export const KNICKKNACK = '35033';
export const BAKER = '36015';
export const MYOSHU = '36061';

const tagged = (state: GameState) => state.runner.tags > 0;
/**
 * A Corp card in HQ that tags the Runner when played or scored: the setup for tag punishers, read from its
 * card entry: an operation whose synergy gives tags, or an agenda that gives them on score
 * (`onScore`; Oracle Thinktank tags on a steal, which the Corp does not set up). Assets, upgrades and ice are installed,
 * not played from HQ. Approximation: a tagger that ends the action phase or tags at its end (Oppo Research,
 * Witch Hunt) counts as one a punisher can follow this turn.
 */
export const isTagger = (card: CardInstance): boolean => {
  const type = cardDef(card).type_code;
  const s = CARDS[card.cardCode]?.synergy;
  if (!s || !((s.gives?.tags ?? 0) > 0) || cardDef(card).side_code !== 'corp') return false;
  return type === 'operation' || (type === 'agenda' && !!s.when?.includes('onScore'));
};
const ranLastTurn = (state: GameState) => state.runnerLastTurnRuns.some(r => r.successful);
const installedCorp = (state: GameState) => Object.values(state.corp.servers).flatMap(s => [...s.ice, ...s.root]);
const net = (_state: GameState, card: CardInstance, worth: number) => worth - (cardDef(card).cost ?? 0) - P(K.click);
/** A tag use's effect (CardAI tagUse) with the Runner's tags, at least the 1 its play needs (the payoff once ready). */
const tagUseEffect = (state: GameState, card: CardInstance) => CARDS[card.cardCode]?.tagUse?.does(state, Math.max(1, state.runner.tags)) ?? {};
/** A tag punisher is ready when the Runner is tagged, half ready with a tagger in HQ (tagReadyInHand), else a long shot (tagReadyNone). */
export const tagReady = (state: GameState) => (tagged(state) ? 1 : state.corp.hq.some(isTagger) ? P(K.tagReadyInHand) : P(K.tagReadyNone));

export const CARD_PLANS: Record<string, CardPlan> = {
  // ---- Corp ----
  // Myōshu: play only after scoring an agenda installed on an earlier turn; 10 credits for 2 points
  [MYOSHU]: {
    side: 'corp',
    hand: {
      payoff: (state, card) => net(state, card, pointGain(progress(state, 'corp'), 2)),
      ready: state => {
        const now = turnKey(state);
        const agendas = Object.values(state.corp.servers).filter(s => s.isRemote).flatMap(s => s.root).filter(c => cardDef(c).type_code === 'agenda');
        const older = agendas.some(c => c.installedTurn !== now) ? 1 : agendas.length > 0 ? 0.6 : 0.3;
        return older * Math.min(1, state.corp.credits / 10);
      },
    },
  },
  // Retribution: play only if the Runner is tagged; trash a program or hardware
  '30065': { side: 'corp', hand: { payoff: (state, card) => net(state, card, (tagUseEffect(state, card).trashRig ?? 0) * rigCardLost(state, [...state.runner.rig.programs, ...state.runner.rig.hardware])), ready: tagReady } },
  // Bigger Picture: play only if the Runner is tagged; each tag removed is 5 credits from the Runner to the Corp
  '35065': {
    side: 'corp',
    // The credits the Runner loses and the Corp gains, from its tag use (today's 2 * min(credits, 5 * max(1, tags)))
    hand: {
      payoff: (state, card) => {
        const e = tagUseEffect(state, card);
        return net(state, card, (e.runnerCredits ?? 0) + (e.corpCredits ?? 0));
      },
      ready: tagReady,
    },
  },
  // Backroom Machinations: a tag removed for 1 agenda point (its tag use); the tag's worth to the Corp given up
  '33055': {
    side: 'corp',
    hand: {
      payoff: (state, card) => {
        const tags = Math.max(1, state.runner.tags);
        const tag = tagsWorth(state, 'corp', tags) - tagsWorth(state, 'corp', tags - 1);
        return net(state, card, pointGain(progress(state, 'corp'), tagUseEffect(state, card).corpPoints ?? 0) - tag);
      },
      ready: tagReady,
    },
  },
  // Trust Operation: play only if the Runner is tagged; a resource trashed (what the rig loses, as Retribution's) and the
  // best card the Corp knows in its Archives installed and rezzed free (its worth as a rezzed card, no rez cost paid)
  '33065': {
    side: 'corp',
    hand: {
      payoff: (state, card) => {
        const e = tagUseEffect(state, card);
        const archived = Math.max(0, ...archivedInstallables(state).map(c => corpCardValue({ ...c, isRezzed: true, faceUp: true }, state)));
        const resource = rigCardLost(state, state.runner.rig.resources);
        return net(state, card, (e.trashRig ?? 0) * resource + (e.install ?? 0) * archived);
      },
      ready: tagReady,
    },
  },
  // Public Trail: play only if the Runner made a successful run last turn; a tag unless they pay 8
  '30057': {
    side: 'corp',
    hand: { payoff: (state, card) => net(state, card, paysOrPrice(state, 8, tagsWorth(state, 'corp', state.runner.tags + 1) - tagsWorth(state, 'corp', state.runner.tags))), ready: state => (ranLastTurn(state) ? 1 : 0.7) },
  },
  // Measured Response: play only at threat level 4 or more after a successful run; 4 meat damage unless the Runner pays 8.
  // Damage the Corp's clock already counts from its hand (clockCountsCard) is not paid here too: the card is then worth the
  // average card, as every other damage operation without a plan
  '35078': {
    side: 'corp',
    hand: {
      payoff: (state, card) => (clockCountsCard(state, card) ? cardRate(state, 'corp', 'now') : net(state, card, paysOrPrice(state, 8, damageWorth(state, 4)))),
      ready: state => Math.min(1, threatLevel(state) / 4) * (ranLastTurn(state) ? 1 : 0.7),
    },
  },

  // ---- Runner ----
  // Chain Reaction: play only after successful runs on HQ, R&D and Archives this turn; 2 Corp cards trashed for 1 of ours
  '36001': {
    side: 'runner',
    hand: {
      payoff: (state, card) => {
        const corp = installedCorp(state).map(c => corpCardValue(c, state, 'runner')).sort((a, b) => b - a);
        return net(state, card, (corp[0] ?? 0) + (corp[1] ?? 0) - trashedCardCost(state) / 2);
      },
      // Runs aren't played out in a planned turn: the centrals already run this turn, else a share for a later turn
      ready: state => Math.max(0.25, new Set(state.runsThisTurn.filter(r => r.successful && ['hq', 'rd', 'archives'].includes(r.server)).map(r => r.server)).size / 3),
    },
  },
  // Illumination: run R&D; if successful, install up to 3 cards from the grip for 1 less each
  '35025': {
    side: 'runner',
    hand: {
      payoff: (state, card) => net(state, card, Math.min(3, installable(state, card)) * (1 + P(K.click))),
      ready: (state, card) => Math.min(1, installable(state, card) / 2),
    },
  },
  // Sell Out: trash an installed resource as a cost; 4 credits and 2 cards
  '36011': {
    side: 'runner',
    hand: { payoff: (state, card) => net(state, card, 4 + 2 * cardRate(state, 'runner', 'now')), ready: state => (state.runner.rig.resources.length > 0 ? 1 : 0) },
  },
  // Scrounge: install a program from the heap
  '35004': {
    side: 'runner',
    hand: {
      payoff: (state, card) => net(state, card, P(K.click) + 2),
      ready: state => (state.runner.heap.some(c => cardDef(c).type_code === 'program') ? 1 : 0),
    },
  },
  // Knickknack O'Brian: Principia pays its printed 4 but reinstalls for 1 less per other breaker, so an installed
  // Principia is fuel (a credit-and-card payout waiting for the next run) on top of the barriers it covers
  [KNICKKNACK]: { side: 'runner', board: state => state.runner.rig.programs.filter(c => c.cardCode === PRINCIPIA).reduce((n, c) => n + principiaFuel(state, c), 0) },
  // Baker: the first stealth credit each turn is a Baker run past HQ's or R&D's ice instead of run money
  [BAKER]: { side: 'runner', board: (state, card) => (runStealthCredits(state, card) >= 1 ? 1.6 : 0) },
};

/** Grip cards Illumination could install (not events, not itself). */
const installable = (state: GameState, card: CardInstance) => state.runner.grip.filter(c => c !== card && cardDef(c).type_code !== 'event').length;

/** An installed Principia's worth as Knickknack fuel. */
export function principiaFuel(state: GameState, card: CardInstance): number {
  if (card.cardCode !== PRINCIPIA || !state.runner.rig.resources.some(r => r.cardCode === KNICKKNACK)) return 0;
  return 0.6 * ((cardDef(card).cost ?? 0) + cardRate(state, 'runner', 'now'));
}


/** A card's worth in hand by its plan (before the wait), or undefined if it has none. */
export function handPlanWorth(state: GameState, card: CardInstance): number | undefined {
  const hand = CARD_PLANS[card.cardCode]?.hand;
  // A payoff priced from card values can come back here (the deck's average card counts this one): the average then
  if (!hand || pricing().planning) return undefined;
  return withPricing({ planning: true }, () => {
    const ready = Math.max(0, Math.min(1, hand.ready(state, card)));
    // No floor here: a card whose setup is far off is worth little (heldWorth keeps the hand floor)
    return ready * hand.payoff(state, card);
  });
}

/** The cards of `side` whose board plan is in play: the one card list and test of boardPlansWorth and hasBoardPlan. */
function boardPlanCards(state: GameState, side: SideCode): CardInstance[] {
  const cards = side === 'runner' ? [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources, state.runner.identity] : [...installedCorp(state), state.corp.identity];
  return cards.filter(card => card && CARD_PLANS[card.cardCode]?.board && CARD_PLANS[card.cardCode].side === side);
}

/** What the installed board plans of `side` add to its board. */
export function boardPlansWorth(state: GameState, side: SideCode): number {
  let worth = 0;
  for (const card of boardPlanCards(state, side)) worth += CARD_PLANS[card.cardCode].board?.(state, card) ?? 0;
  return worth;
}

/** Whether any card of `side` has a board plan in play (if none has, boardPlansWorth is 0 on that board and every part of it). */
export const hasBoardPlan = (state: GameState, side: SideCode): boolean => boardPlanCards(state, side).length > 0;

/** Baker installed and no stealth credit to run it on: worth feeding Methuselah for. */
export const bakerWantsFuel = (state: GameState): boolean => {
  const baker = state.runner.rig.programs.find(c => c.cardCode === BAKER);
  return !!baker && runStealthCredits(state, baker) < 1;
};

/** The Archives cards an "install from Archives" can put on the board: everything but operations and agendas (the Corp sees all of Archives). */
function archivedInstallables(state: GameState): CardInstance[] {
  return [...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(c => {
    const type = cardDef(c).type_code;
    return type !== 'operation' && type !== 'agenda';
  });
}
