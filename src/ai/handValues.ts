import { CardInstance, GameState, SideCode, advancementRequirement, cardDef } from '../core';
import { isIcebreaker } from '../core/engine/ice';
import { sameNameUniques } from '../core/engine/cardEffects';
import { CARD_PROFILES, payoutWait, runnerPayouts } from './cardProfiles';
import { CARDS } from './cards';
import { printedGain } from './printedGains';
import { corpKeepValue, runnerCardValue } from './cardValues';
import { iceWorth, placedIceWorth } from './iceValues';
import { agendaWorth, coverageWorth, rootAssetKeep, runnerRigValue, threatSteps } from './evaluate';
import { counterWorth } from './counterValues';
import { handPlanWorth } from './cardPlans';
import { DrawWhen, RATES, cardRate, creditsLessCost, handFilter, logValue, pricingApart, reachCard, setDeckCard, stateEntries, clearStateEntries, memo, positionSerial, freezeAsked, turnsLeft } from './valueModel';
import { Anchor, actingSide, frameKeys, leafHandByCard, pricing, runnerFrame, valueSet, withPricing } from './pricing';
import { corpDrawPool, corpKnowsRd } from './oracle';
import { nextTurn, runnerEarnings } from './nextTurnMoney';
import { boardsTop } from './boards';
import { corpPorts } from './corpPorts';
import { P } from './pricing';
import { K } from './params';
import { chargeMeter, meterMark, meterSince, type MeterWork } from './workMeter';

/**
 * Cards in hand by what they do (Jeff's rule). A card
 * in hand is worth what it will add once played, less what playing it
 * costs, scaled down by how soon it can be played. Installing a card then
 * gains the part of its worth that waiting held back, so a card worth
 * installing gets installed, and a hand of cards the AI won't play isn't
 * worth drawing into. Cards the deciding side hasn't seen yet (just drawn
 * in a look-ahead) are worth the average of the cards left in its deck, so
 * the AI never learns what it would draw.
 */

/*
 * Share of a card's worth held while it waits in hand, playable now or not yet: the entries soonNow and soonLater. A
 * card in hand is always worth something (the entry handFloor): it can be discarded to damage or a hand-size limit.
 */

/**
 * An agenda from HQ installed with `counters` advancement counters on it (an effect's), before its
 * install click: in the safest remote it could go in (or a new, bare one), as the board will value it. A remote whose
 * root holds an asset is open too, less what that asset is worth on the board (rule 8.5.6a: the install trashes it), so
 * an asset never costs the hand the iced remote it sits in; a remote holding an agenda is not. In the Runner's frames
 * (pricing.ts runnerFrame) an asset closes it, as the frozen Runner reads it. Read by the hand's agenda (playedWorth)
 * and an effect's counters placed on an agenda from HQ (placedCounters.ts countersPlacedWorth).
 */
export function hqAgendaInstallWorth(state: GameState, requirement: number, points: number, counters = 0): number {
  const closed = runnerFrame() ? ['agenda', 'asset'] : ['agenda'];
  const remotes = Object.values(state.corp.servers).filter(s => s.isRemote && !s.root.some(c => closed.includes(cardDef(c).type_code ?? '')));
  const trashed = (s: (typeof remotes)[number]) => rootAssetKeep(s.root, state);
  return Math.max(agendaWorth(state, counters, requirement, points, undefined, 1, true), ...remotes.map(s => agendaWorth(state, counters, requirement, points, s.id, undefined, true) - trashed(s)));
}

/** The card as an install leaves it, its load still to come: one that has been in play carries nothing over. */
const newlyInstalled = (card: CardInstance): CardInstance => (card.installedTurn === undefined ? card : { ...card, installedTurn: undefined, tokens: {} });

/** Worth of a card once played, less its cost and click (credits), before the wait. */
export function playedWorth(state: GameState, card: CardInstance): number {
  logValue('click', 'playedWorth', state, P(K.click), card); // the flat click every branch but an event's or operation's charges
  const def = cardDef(card);
  const cost = def.cost ?? 0;
  switch (def.type_code) {
    case 'event':
    case 'operation': {
      // A conditional card by its plan: payoff scaled by how ready its condition is (cardPlans.ts);
      // not inside the deck's average card, which a plan's payoff can be priced from (Chain Reaction > Corp card > damage > average)
      const planned = pricing().averaging ? undefined : handPlanWorth(state, card);
      if (planned !== undefined) return planned;
      // Played out when chosen (one-step simulation); in hand, a money card is worth its net gain
      const gain = printedGain(card.cardCode);
      const average = cardRate(state, def.side_code, 'now');
      return gain !== undefined ? Math.max(average, gain - cost) : average;
    }
    case 'agenda':
      return hqAgendaInstallWorth(state, advancementRequirement(state, card), def.agenda_points ?? 1) - P(K.click);
    case 'ice':
      // Installed unrezzed, as the board values it (the same check of what the Corp can rez). An ice still in R&D is
      // priced by deckPlayedWorth
      return iceWorth(state, { ...card, isRezzed: false }, 'corp') - P(K.click);
    case 'asset':
    case 'upgrade':
      return corpKeepValue(card.cardCode, state) - P(K.click);
  }
  // Runner rig cards (a profiled one, Telework Contract or Open Market, by the owner's payout at its load, below)
  const profile = CARD_PROFILES[card.cardCode];
  // (Not while the deck's average card is worked out, nor inside any breaker's pricing: its rig walks the hosted breakers,
  // which nesting would price at 1 + 2k R(k-1) rig values for k hosted (minutes with four on Madani); depth 1 is 1 + 2k)
  if (isIcebreaker(card) && !pricing().pricingBreaker && !pricing().averaging) {
    // What it adds to the rig's coverage once installed (Mayfly's one use included), as the board will see it.
    // A breaker hosted on Bling or Madani is priced inside the rig too: while it is, the rule-based worth below
    // Once per board, card and frame (valueModel memo; the frame's context holds the known hands the stack average
    // reads): a hand's breaker is asked for by evaluate's hand and again by each prompt answer's keep on the same board,
    // and each ask prices the scratch rig, the stack average its cards read included, afresh
    const adds = memo(state, `breakerAdds:${card.instanceId}:${frameKeys().context}`, () => {
      const rig = state.runner.rig;
      const after = { ...state, runner: { ...state.runner, rig: { ...rig, programs: [...rig.programs, newlyInstalled(card)] } } } as GameState;
      return withPricing({ pricingBreaker: true }, () => runnerRigValue(after) - runnerRigValue(state));
    });
    return adds - cost - P(K.click);
  }
  if (isIcebreaker(card)) {
    // In the average, or inside another breaker's pricing: what it adds to the rig's coverage alone (evaluate.ts
    // coverageWorth), which prices no hosted breaker and so does not nest. A hosted breaker being priced is on the rig
    // twice, installed and still on its host: its own installed copy is left out, or it would read as a spare of itself
    const rig = state.runner.rig.programs.filter(p => p.instanceId !== card.instanceId);
    const worth = coverageWorth(state, [...rig, newlyInstalled(card)]) - coverageWorth(state, rig);
    return worth - cost - P(K.click);
  }
  if (deadCopy(state, card)) return -cost - P(K.click); // a second copy only replaces the first
  return RATES.rigCardScale * runnerCardValue(card.cardCode, state, card, profile?.load) + (profile ? 0 : loadedWorth(state, card)) - cost - P(K.click);
}

/**
 * An ice still in R&D, priced as installed unrezzed where the Corp's ice rules would install it
 * (corpPorts.iceServers: the clean-sheet Corp's ice steps; the best of them if several), by the ice's owner (iceValues.ts
 * placedIceWorth): its share of the Corp's money for the rez once the install is paid (1 credit per ice already
 * protecting the server, rule 8.5.11a) and what it would protect there, less the install. `install` is the credits that
 * install costs, which the soon test adds to the rez (heldFromPlayed). With no install offered or payable, the ice as
 * installed with no share of the money. Once per board and ice card (memo): copies of a card price alike.
 */
function placedIce(state: GameState, card: CardInstance): { worth: number; install: number } {
  // The pricing context's other fields too (frameKeys().context: the known hands, the decision), as drawWorth's map: the
  // placement's look at lines and the prices it reads see the hands the decision knows
  return memo(state, `placedIce:${card.cardCode}:${frameKeys().context}`, () => {
    const corp = state.corp;
    let best = { worth: iceWorth(state, { ...card, isRezzed: false }, 'corp'), install: 0 };
    let placed = false;
    for (const id of iceServers(state, card)) {
      const server = id === 'new' ? null : corp.servers[id];
      if (server === undefined) continue;
      const install = server?.ice.length ?? 0;
      if (install > corp.credits) continue;
      const worth = placedIceWorth(state, card, server, install);
      if (!placed || worth > best.worth) best = { worth, install };
      placed = true;
    }
    return best;
  });
}

/**
 * Where the Corp's ice rules would install the ice `card` (corpPorts.iceServers), asked once per decision on its root
 * board (the anchor inDecision made) and read on every board the decision prices, as the deck's average card prices its
 * cards (rootDeckAverage): the rules read the hold walk (iceFit.ts), too slow to ask on every look-ahead board.
 * A server the asking board no longer has is skipped. Outside a decision, the asking board's own.
 */
function iceServers(state: GameState, card: CardInstance): string[] {
  const root = pricing().anchor?.root ?? state;
  return memo(root, `iceServers:${card.cardCode}:${frameKeys().context}`, () => corpPorts.iceServers(root, card));
}

/** Counters a card puts on itself when installed (Red Team's 12 credits, Devadatta's 2 power counters...), at their worth. */
function loadedWorth(state: GameState, card: CardInstance): number {
  const load = CARDS[card.cardCode]?.installLoads;
  return load ? load.n * counterWorth(state, card, load.counter) : 0;
}

/**
 * A Runner card whose install now gains nothing: a unique card with a same-name copy already active, which its install
 * would only trash and replace (sameNameUniques, rule 10.1.1). A console of another name is not one: installing it
 * swaps the installed console for itself (enforceInstallLimits), which can gain.
 */
export function deadCopy(state: GameState, card: CardInstance): boolean {
  return cardDef(card).side_code === 'runner' && sameNameUniques(state, card).length > 0;
}

/**
 * A Runner card that pays by the turn (its profile: Daily Casts, Open Market), payable now, as the same card installed next
 * turn: its payouts from one turn later, less its cost on the Runner's money slide (what installing it now costs too) and
 * its click. Waiting costs it the payout it puts off, not a share of its worth. Undefined for any other card, on either side.
 */
function playedNextTurn(state: GameState, card: CardInstance): number | undefined {
  const def = cardDef(card);
  const profile = def.side_code === 'runner' ? CARD_PROFILES[card.cardCode] : undefined;
  if (profile?.every !== 'turn' || (def.cost ?? 0) > state.runner.credits) return undefined;
  return payoutWait(state, profile, 'runner') * runnerPayouts(state, profile, profile.load, turnsLeft(state) - 1) - creditsLessCost(state, 'runner', 'runner', def.cost ?? 0) - P(K.click);
}

/**
 * Worth of one card waiting in hand: the card-level input of a hand's owner, ownHandValue (registry, valuation table).
 * A dead copy (deadCopy) is held at 0, below the floor, so a removal choice gives it up before a live card the floor
 * also holds; the hand's count part (ownHandValue's first cards, a damage buffer) still counts it. Its worth as a
 * spare, if the installed copy is trashed, is left unpriced. A card that pays by the turn: playedNextTurn, never under the floor.
 */
export function heldWorth(state: GameState, card: CardInstance, side: SideCode, freeInstall = false): number {
  if (side === 'runner' && deadCopy(state, card)) return 0;
  const later = playedNextTurn(state, card);
  if (later !== undefined) return Math.max(P(K.handFloor), later + (freeInstall ? P(K.click) : 0));
  // Installed later without spending a click (a program hosted on Madani): the click playedWorth charges is saved
  return heldFromPlayed(card, playedWorth(state, card) + (freeInstall ? P(K.click) : 0), side === 'corp' ? state.corp.credits : state.runner.credits);
}

/**
 * A deck card's worth played, for what a draw brings (drawWorth, rootDeckAverage): playedWorth, but in the Corp's own
 * decisions an ice priced where its order would install it with its share of the money (placedIce), less the click. An
 * ice already in HQ keeps playedWorth's price (the board's worth of it installed unrezzed), so installing it now keeps its
 * gain over holding it. The Runner, which knows
 * neither the installed unrezzed ice nor what the Corp's money is kept for (RULE-HIDDEN-INFO), reads playedWorth.
 */
function deckPlayedWorth(state: GameState, card: CardInstance): number {
  if (cardDef(card).type_code !== 'ice' || actingSide() !== 'corp') return playedWorth(state, card);
  return placedIce(state, card).worth - P(K.click);
}

/** A deck card's worth drawn: its deckPlayedWorth, held against `money` with its install (heldFromPlayed). */
export function drawnWorth(state: GameState, card: CardInstance, money: number): number {
  return heldFromPlayed(card, deckPlayedWorth(state, card), money, installCredits(state, card));
}

/** Credits an install of `card` costs before it is played: an ice's at the server placedIce puts it on, 0 for any other card. */
function installCredits(state: GameState, card: CardInstance): number {
  return cardDef(card).type_code === 'ice' && actingSide() === 'corp' ? placedIce(state, card).install : 0;
}

/**
 * A card's worth held in hand, from its worth played: soon if `credits` pay for it (an ice's rez and its `install`), never under the floor. A held card
 * is tested against the board's credits (heldWorth); a deck card against the money it would be played with (drawMoney).
 */
function heldFromPlayed(card: CardInstance, played: number, credits: number, install = 0): number {
  const soon = (cardDef(card).cost ?? 0) + install <= credits ? P(K.soonNow) : P(K.soonLater);
  return Math.max(P(K.handFloor), soon * played);
}

/**
 * Runs `fn` as `side`'s decision on `state` (one frame per decision, made where the decision enters): what it
 * knows as it starts, in a new pricing frame: which cards are in `side`'s hand now (anything that arrives later in a
 * look-ahead is unknown) and the decision's anchor (its board, side and the Runner's credits: iceValues.ts stopCredits).
 * The other side's slot is the enclosing frame's (empty at the top level). Not while a planner plays a turn out
 * (frozen): the hands stay as the decision saw them, and only whether a run can still come this turn is the choice's own.
 */
export function inDecision<T>(state: GameState, side: SideCode, fn: () => T): T {
  const runsAhead = side === 'runner' && state.activePlayer === 'runner' && (state.runner.clicks > 0 || !!state.activeRun);
  if (pricing().frozen) return withPricing({ runsAhead }, fn);
  // Already this decision's frame (the Runner's ranking inside runnerDecide): no
  // second frame. Outside one (a caller that asks the ranking on its own: tests, scripts), the ranking is the entry
  const at = pricing().anchor;
  // A top-level decision (no anchor yet) begins: the shared boards held are counted from 0 (boards.ts BOARDS_CAP)
  if (!at) boardsTop();
  if (at?.root === state && at.side === side && pricing().known[side]) return fn();
  const hand = side === 'corp' ? state.corp.hq : state.runner.grip;
  // The deck's card prices at this decision's root (rootDeckAverage), kept while a decision inside notes the same board again
  const was = pricing().anchor;
  const deckValues = was?.root === state && was.side === side ? was.deckValues : undefined;
  return withPricing({ known: { ...pricing().known, [side]: valueSet(hand.map(c => c.instanceId)) }, runsAhead, anchor: anchorAt(state, side, deckValues) }, fn);
}

/**
 * Runs `fn` with `ids` added to what the deciding AI knows of `side`'s hand (the seen arrivals of an answer or a
 * planner line, priced by the hand's owner like any card it holds). A new frame, the current one's set and `ids`; none
 * when every id is known already. The null slot: where `side`'s set is null (the modelled other side: every card of that
 * hand counts as known) no frame is made and nothing is added, since a set "the old one plus ids" made from null would
 * turn every other card of that hand unseen.
 */
export function withKnownCards<T>(side: SideCode, ids: Iterable<string>, fn: () => T): T {
  const was = pricing().known[side];
  if (!was) return fn();
  let add: string[] | undefined;
  for (const id of ids) if (!was.has(id)) (add ??= []).push(id);
  if (!add) return fn();
  return withPricing({ known: { ...pricing().known, [side]: valueSet([...was, ...add]) } }, fn);
}

/** A decision's anchor on `root` (its identity is a cache home: hold.ts; never copied). Its root's number in the context key is valueModel positionSerial's. */
export function anchorAt(root: GameState, side: SideCode, deckValues: Anchor['deckValues'] = new Map()): Anchor {
  return { id: root.id, credits: root.runner.credits, root, side, serial: positionSerial(root), deckValues, prices: { asked: 0, kept: new Map() } };
}

/** Cards in `side`'s hand the deciding AI hasn't seen (drawn in a look-ahead): it can't know what they are. */
export function unseenInHand(state: GameState, side: SideCode): CardInstance[] {
  // plan.oracle.rd: a card the Corp drew in a look-ahead is one it knew was coming
  if (side === 'corp' && corpKnowsRd()) return [];
  const seen = pricing().known[side];
  const hand = side === 'corp' ? state.corp.hq : state.runner.grip;
  return seen ? hand.filter(c => !seen.has(c.instanceId)) : [];
}

/**
 * The key part of a cached value that reads what the deciding AI knows of HQ: the ids of the
 * board's HQ cards it hasn't seen (unseenInHand). A value that reads `known` only through unseenInHand(state, 'corp')
 * (centralAccess, and the iceProtects entries above it) depends on the frame only through these ids, so a board asked in
 * two frames that see its HQ alike shares one entry, and a board seen apart gets one entry per reading.
 */
export function unseenKey(state: GameState): string {
  return unseenInHand(state, 'corp').map(c => c.instanceId).join(',');
}

const deckAverage = new WeakMap<GameState, Map<string, number>>();
/**
 * On-hit audits of handValues' maps (test-only: tests/handCacheAudit.test.ts, scripts/cache-bisect.ts): with `on`, every
 * value served from the map is worked out again on the asking board and compared; a mismatch is a hit the key let
 * through for another board. `copies` / `copyMismatches`: deckSum's copies of a card served the first copy's worth,
 * each worked out again for itself.
 */
export const drawAudit = { on: false, checked: 0, mismatches: 0, errors: [] as number[], copies: 0, copyMismatches: 0 };

/**
 * A deck card's copy key: every field of the instance but its id. A card that has been in play keeps what it carried
 * there (installedTurn, counters), so it is not a copy of one that never was.
 */
const copyKey = (c: CardInstance): string => JSON.stringify({ ...c, instanceId: '' });

/**
 * The per-board average's sum: each deck card's drawnWorth, in deck order, a copy of a card already priced on this board
 * served that copy's worth (a card in a deck is priced by what it is: its code and the state it carries, the board and the
 * money; copyKey), so a deck of three copies a card prices each card once. Summed in the same order as one by one, so the
 * total is the same number.
 */
function deckSum(state: GameState, deck: CardInstance[], money: number): number {
  const byCopy = new Map<string, { worth: number; work: MeterWork }>();
  let sum = 0;
  for (const c of deck) {
    const key = copyKey(c);
    let priced = byCopy.get(key);
    if (priced === undefined) {
      const from = meterMark();
      const worth = drawnWorth(state, c, money);
      byCopy.set(key, (priced = { worth, work: meterSince(from) }));
    } else {
      // A copy charges the work meter what the first copy cost (the walk questions its pricing asked), so the work caps read the same
      chargeMeter(priced.work);
      if (drawAudit.on) {
        drawAudit.copies++;
        if (drawnWorth(state, c, money) !== priced.worth) drawAudit.copyMismatches++;
      }
    }
    sum += priced.worth;
  }
  return sum;
}
export const clickAudit = { on: false, checked: 0, mismatches: 0, errors: [] as number[] };
/** Empties handValues' maps (test-only: scripts/cache-bisect.ts). */
export function clearHandCaches(): void {
  // A WeakMap can't be cleared: a new generation of each (valueModel clearStateEntries)
  clearStateEntries(deckAverage);
  clearStateEntries(clickCache);
  boardSums.maps = new WeakMap();
}

/**
 * Whether drawWorth on this board takes the decision root's prices (rootDeckAverage): either side's deck, on every board
 * of a decision of either side, its playouts and prompt answers included. A deck card is priced on the root's board: what
 * a line or an answer changes moves its price at the next decision, not inside this one. Not outside a decision, nor
 * while a deck card is being priced on the root (priceAtRoot): what that asks for is priced per board, so a value
 * cached there doesn't depend on which cards the decision had priced so far.
 */
function atDeckRoot(state: GameState): boolean {
  const { anchor, pricingRootDeck, side } = pricing();
  return !pricingRootDeck && !!anchor?.root && anchor.root.id === state.id && side !== null;
}
/**
 * The money a deck card drawn `when` is tested against (heldFromPlayed: payable soon or not): the side's credits on the
 * board for a card in hand now or lost from it now ('now'). For a card that arrives on a later turn ('later'), the money
 * it is played with on that turn (issue #65; the form ruled at step 0.3, runner-rework/r14h-fix/ and rulings 16):
 * the Runner, its credits and what its cards and every click but two make on its next turn (two clicks kept: one draws
 * the card, one plays it), read from the next-turn money's owner (nextTurnMoney.ts runnerEarnings), never a copy, and
 * worked out once per board (memo). The Corp, its credits on the board, as 'now': its 'later' rows keep their class as plumbing, with today's money; its own form is not built.
 */
function drawMoney(state: GameState, side: SideCode, when: DrawWhen): number {
  if (side === 'corp') return state.corp.credits;
  if (when === 'now') return state.runner.credits;
  // Once per position (valueModel memo: kept on the state, frozen once asked)
  return memo(state, 'laterMoney', () => state.runner.credits + runnerEarnings(state, nextTurn(state))[Math.max(0, nextTurn(state).clicks - 2)]);
}

/** Average held worth of the cards left in a side's deck (what a draw is expected to bring), each card tested against the money it is played with (drawMoney). */
function drawWorth(state: GameState, side: SideCode, when: DrawWhen): number {
  // plan.oracle.rd: the Corp's next draw is R&D's top card itself
  const deck = side === 'corp' ? corpDrawPool(state) : state.runner.stack;
  // The cards, not just the count: the Runner reply deals guessed decks of the same size (runnerReply.ts).
  // And the side's credits, which decide what each card would cost to play (heldWorth's SOON): without them the average
  // from the turn's first credit count would hold all turn, and in look-aheads that spend or gain money
  // (tests/brokeCorp.test.ts)
  const money = drawMoney(state, side, when);
  const rootAvg = rootDeckAverage(state, side, deck, money);
  if (rootAvg !== undefined) return rootAvg;
  // By position: the map is on the asked state (stateEntries), the inner key only what is not in the state: the pricing
  // key, the side, the money the cards are tested against (drawMoney, not `when`) and the pricing fields outside the
  // pricing key (frameKeys().context)
  const keys = frameKeys();
  const key = `${keys.deck}:${side}:${money}:${keys.context}`;
  const entries = stateEntries(deckAverage, state);
  const cached = entries.get(key);
  if (cached !== undefined && !drawAudit.on) return cached;
  // While the average is worked out, a card's worth that needs the average card (cardRate) gets the flat rate:
  // the deck's average card can't depend on itself (a value loop otherwise, valueModel.ts guardLoop)
  const value = withPricing({ averaging: true }, () => (deck.length ? deckSum(state, deck, money) / deck.length : P(K.drawnCard)));
  if (cached !== undefined) {
    // The audit (test-only): a value served from the map, worked out again on the asking board
    drawAudit.checked++;
    if (value !== cached) {
      drawAudit.mismatches++;
      drawAudit.errors.push(Math.abs(value - cached));
    }
    return cached;
  }
  entries.set(key, value);
  return value;
}

/**
 * Counts for scripts: averages served from the root prices, deck cards priced at a root, and averages a board had
 * already summed for that money (`sumHits`). With `audit` on
 * (tests/rootDeckAverage.test.ts), every price served from the decision's cache is priced again and compared.
 */
export const deckAvgStats = { served: 0, priced: 0, sumHits: 0, audit: false, checked: 0, mismatches: 0 };
/**
 * In a decision, either side's deck average prices each
 * deck card's played worth once, on the decision's own board (its root, the anchor inDecision made), and averages
 * them over the deck the asking board holds (a card the line drew is out of it), held as soon as that board's
 * credits allow (repricing every deck card on every board cost 59% of the Corp's decision
 * time). Undefined (the per-board price) where atDeckRoot says no.
 * Cache: anchor.deckValues, per decision (a new anchor each time inDecision opens another board), keyed by the
 * pricing context and side, then the card itself (copyKey: copies share a price, and an instance the Runner's view deals
 * as another card gets that card's). Audited by tests/rootDeckAverage.test.ts (every hit priced again).
 */
function rootDeckAverage(state: GameState, side: SideCode, deck: CardInstance[], money: number): number | undefined {
  if (!atDeckRoot(state)) return undefined;
  const anchor = pricing().anchor!;
  if (!deck.length) return P(K.drawnCard);
  const all = anchor.deckValues;
  if (!all) throw new Error('an anchor without deckValues: make it with anchorAt');
  const key = `${frameKeys().deck}:${side}`;
  let values = all.get(key);
  if (!values) all.set(key, (values = new Map()));
  const root = anchor.root!;
  deckAvgStats.served++;
  // Once per board and money for this decision's prices (`values`, which also fixes the side, the frame's deck key and
  // its table): a board's average is asked by its hand, its clicks and every card formula that reads the average card,
  // about 4 times a board. `values` only grows and a priced card keeps its price, and an asked board is read only
  // (freezeAsked), so the sum is the same number every time. The audit (deckAvgStats.audit) works every hit out again
  let byBoard = boardSums.maps.get(values);
  if (!byBoard) boardSums.maps.set(values, (byBoard = new WeakMap()));
  let sums = byBoard.get(state);
  if (!sums) byBoard.set(freezeAsked(state), (sums = new Map()));
  const kept = sums.get(money);
  if (kept !== undefined) deckAvgStats.sumHits++;
  if (kept !== undefined && !deckAvgStats.audit) return kept;
  // The asking board's money (drawMoney) decides which cards could be played soon (heldFromPlayed), as in the per-board
  // average: a line that spends its money down sees its draws worth less. Only the
  // card's played worth is kept from the root.
  let sum = 0;
  for (const c of deck) {
    const copy = copyKey(c);
    let played = values.get(copy);
    if (played !== undefined && deckAvgStats.audit) {
      deckAvgStats.checked++;
      if (priceAtRoot(root, c, deckPlayedWorth) !== played) deckAvgStats.mismatches++;
    }
    if (played === undefined) {
      played = priceAtRoot(root, c, deckPlayedWorth);
      values.set(copy, played);
      // An ice's install credits, from the same root placement (installCredits)
      values.set(`${copy}:install`, priceAtRoot(root, c, installCredits));
      deckAvgStats.priced++;
    }
    sum += heldFromPlayed(c, played, money, values.get(`${copy}:install`) ?? 0);
  }
  const average = sum / deck.length;
  if (kept !== undefined) {
    deckAvgStats.checked++;
    if (kept !== average) deckAvgStats.mismatches++;
    return kept;
  }
  sums.set(money, average);
  return average;
}
/** rootDeckAverage's sums by the decision's prices, then the board, then the money (a new map on clearHandCaches). */
const boardSums = { maps: new WeakMap<Map<string, number>, WeakMap<GameState, Map<number, number>>>() };

/**
 * A deck card's played worth on the decision's root. As the per-board average does: inside it, a card's worth that
 * needs the average card gets the flat rate. Priced apart from the lookups that asked (pricingApart), so the decision
 * keeps one price per card whatever card was being priced when the average was first asked for (a card pricing its
 * own effects otherwise met itself: a value loop, and its flat value kept all decision).
 */
function priceAtRoot(root: GameState, card: CardInstance, price: (state: GameState, card: CardInstance) => number = playedWorth): number {
  return pricingApart(() => withPricing({ averaging: true, pricingRootDeck: true }, () => price(root, card)));
}

/** The deck's average card for valueModel's cardRate; the flat rate while it is being worked out. */
setDeckCard((state, side, when) => (pricing().averaging ? P(K.drawnCard) : drawWorth(state, side, when)));

/**
 * Worth of a side's own hand: the best `limit` cards by held worth, the
 * first over the limit as a filter (Jeff's rule), the rest nothing. The first few
 * cards keep their extra worth as cards to have at all (life against damage). Owner of a hand, HQ or the grip (registry).
 */
export function ownHandValue(state: GameState, side: SideCode): number {
  const hand = side === 'corp' ? state.corp.hq : state.runner.grip;
  const limit = (side === 'corp' ? state.corp.handSizeLimit : state.runner.handSizeLimit) ?? 5;
  const seen = pricing().known[side];
  // The money operation moneyReach already puts on the Corp's credit slide isn't counted again in HQ
  const reach = side === 'corp' ? reachCard(state) : undefined;
  // A tag punisher in HQ pays its threat on the tag clock too: the smaller of the two comes back (threatSteps)
  const steps = side === 'corp' ? threatSteps(state) : undefined;
  const values = hand
    // plan.oracle.rd: a card the Corp drew in a look-ahead is one it knew was coming
    .map(c => ({ c, worth: seen && !seen.has(c.instanceId) && !(side === 'corp' && corpKnowsRd()) ? logValue('cardDrawn', 'ownHandValue drawWorth', state, side === actingSide() ? cardRate(state, side, 'now') : drawWorth(state, side, 'now'), side) : c === reach ? P(K.handFloor) : heldWorth(state, c, side) }))
    .sort((a, b) => b.worth - a.worth);
  let value = 0;
  for (let i = 0; i < values.length; i++) {
    if (i < RATES.handCoreCards) value += P(K.handCore) - P(K.drawnCard); // having cards at all
    value += i < limit ? values[i].worth - Math.min(steps?.get(values[i].c.instanceId) ?? 0, Math.max(0, values[i].worth)) : i === limit ? handFilter() : 0;
  }
  return value;
}

export const handByCard = (side: SideCode): boolean => leafHandByCard(side);

/**
 * What a click spent playing `card` adds: its worth played (playedWorth charges the click: added back) over what it already
 * holds in hand, P(K.soonNow) of it; for a card that pays by the turn, over heldWorth, both with its cost on the money slide.
 */
function playGain(state: GameState, card: CardInstance, side: SideCode): number {
  const played = playedWorth(state, card) + P(K.click);
  if (playedNextTurn(state, card) === undefined) return (1 - P(K.soonNow)) * played;
  const cost = cardDef(card).cost ?? 0;
  return Math.max(0, played + cost - creditsLessCost(state, 'runner', 'runner', cost) - heldWorth(state, card, side));
}

/**
 * A click priced by the best plays in hand (Jeff's rule):
 * at least a credit (1 on the credit slide, Jeff's floor), usually more.
 * Each card in hand can be played once, so with k clicks left a click is
 * worth the average of the k best uses: playing the best cards, drawing
 * (the deck average) or taking a credit, which can be repeated. A card in
 * hand already holds part of its worth (playGain), so playing it now is
 * worth only the rest: what a click left unspent loses.
 */
export function clickWorth(state: GameState, side: SideCode): number {
  const player = side === 'corp' ? state.corp : state.runner;
  const clicks = Math.max(1, player.clicks);
  // By position (valueModel stateEntries): the map hangs on the GameState object, so the board is the key; inside it,
  // the pricing context (frameKeys().pricing, frameKeys().context) and the side. A key built from game, turn, clicks,
  // credits, hand and fingerprint serves hits from another board
  const keys = frameKeys();
  const key = `${keys.pricing}:${side}:${keys.context}`;
  const entries = stateEntries(clickCache, state);
  const cached = entries.get(key);
  if (cached !== undefined && !clickAudit.on) return cached;
  const hand = side === 'corp' ? state.corp.hq : state.runner.grip;
  const credits = player.credits;
  const plays = hand
    .filter(c => (cardDef(c).cost ?? 0) <= credits && cardDef(c).type_code !== 'agenda')
    .map(c => playGain(state, c, side))
    .sort((a, b) => b - a);
  const repeatable = Math.max(1, logValue('cardDrawn', 'clickWorth drawWorth', state, side === actingSide() ? cardRate(state, side, 'now') : drawWorth(state, side, 'now'), side)); // the decider's own deck through cardRate
  let total = 0;
  for (let i = 0; i < clicks; i++) total += Math.max(repeatable, plays[i] ?? 0);
  const value = Math.max(1, Math.min(P(K.clickWorthCap), total / clicks));
  if (cached !== undefined) {
    clickAudit.checked++;
    if (value !== cached) {
      clickAudit.mismatches++;
      clickAudit.errors.push(Math.abs(value - cached));
    }
    return cached;
  }
  entries.set(key, value);
  return value;
}
const clickCache = new WeakMap<GameState, Map<string, number>>();

/** Price of a click left to `side`, as `viewer` sees it: best play in hand for its own, the 1.25 default for the other side's. Owner of a click (registry). */
export function clickPrice(state: GameState, side: SideCode, viewer: SideCode): number {
  return logValue('click', 'clickPrice', state, side === viewer && viewer === 'runner' ? clickWorth(state, side) : P(K.click), side, viewer);
}

