import { CardInstance, GameState, ServerState, SideCode, cardDef, getCardDefinition, getCardScript } from '../core';
import { counters, rezCost } from '../core/engine/cardEffects';
import { isTrap } from './serverOdds';
import { iceCost, rezzableAside } from './iceCosts';
import { openedIce } from './keptInstall';
import { asRezzed, runnerTurnToBegin } from './subroutineCosts';
import { findInstalledCorpCard, isAdvanceable, turnKey } from '../core/engine/helpers';
import { breakerScript } from '../core/engine/ice';
import { CARDS, runnerTurnStartCountersOf } from './cards';
import { RATES, StealPrice, freezeAsked, guardLoop, logValue, memo, stolenAgendaCost, turnsLeft } from './valueModel';
import { advanceTempo, archivedAgendaLoss, corpCardValue, rezzedCover } from './evaluate';
import { corpKeepValue, runnerCardValue } from './cardValues';
import { centralAccess, encounterShare, runRate } from './accessRisk';
import { freeRezTargets } from './freeRez';
import { actingSide, leafHandByCard, P, plan, pricing, runnerFrame } from './pricing';
import { K } from './params';
import { nextAgendaRemote } from './board';
import { unseenKey } from './handValues';
import { corpPorts } from './corpPorts';
import { allottedClicks, corpTurnIncome, runnerTurnIncome } from './nextTurnMoney';

/**
 * Ice priced in credits, as what it costs the Runner to get past it with
 * the rig they have (Jeff's rule),
 * subroutine costs included (subroutineCosts.ts prices clicks, tags, damage, trashed
 * cards and the end of the run). Ice they can't get past counts as a full
 * stop. Unrezzed ice counts only while the Corp can pay to rez it (Jeff's rule), and the Runner, who can't see it, values it by the odds.
 */

/* Worth of ice that stops the Runner outright: the entry iceStop (8; breakerTypeWorth keeps this base rate). */
/**
 * Most a piece of ice is worth (Jeff's rule): what a full stop counts as. Past what this Runner can raise in about two turns, more cost buys nothing, so the cap is
 * their credits plus two turns of income (nextTurnMoney.ts runnerTurnIncome; at least the base 8), and unbreakable ice counts
 * at that ceiling. Both read the decision's start (stopCredits).
 */
export function iceStop(state?: GameState): number {
  if (state) return Math.max(P(K.iceStop), stopCredits(state) + 2 * stopIncome(state));
  return P(K.iceStop);
}

/**
 * The cap reads the Runner's credits as they were when the deciding AI started its decision, not in each
 * position it looks at. Otherwise every credit the Runner gains would raise each ice it can't break by a
 * credit too, so Sure Gamble would score below clicking for a credit (and spending would look like a gain).
 * The credits are noted in the pricing context as the decision starts (handValues.ts inDecision).
 */
function stopCredits(state: GameState): number {
  return pricing().anchor?.id === state.id ? pricing().anchor!.credits : state.runner.credits;
}

/** The Runner's turn of income as the decision started (an econ card installed in a line raises no ice's cap). */
function stopIncome(state: GameState): number {
  const root = pricing().anchor?.id === state.id ? pricing().anchor!.root : undefined;
  const board = root ?? state;
  return memo(board, 'runnerTurnIncome', () => runnerTurnIncome(board));
}

/** More counters than one ice takes to break, so a standing price reads a stocked breaker's later counters only. */
const STOCKED = 8;

/**
 * The board with `to` counters on each breaker that spends its own counters and earns them back (its first counter priced
 * apart, CardAI firstCounter: Audrey v2), where `when` its count holds; itself where none does.
 */
function recounted(state: GameState, to: number, key: string, when: (held: number) => boolean): GameState {
  const kindOf = (c: CardInstance): 'virus' | 'power' | undefined => {
    const entry = CARDS[c.cardCode];
    const kind = entry?.firstCounter ? entry.runFacts?.breaker?.breakByCounter?.kind : undefined;
    return kind && entry.firstCounter?.[kind] !== undefined && when(counters(c, kind)) ? kind : undefined;
  };
  if (!state.runner.rig.programs.some(kindOf)) return state;
  return memo(state, `recounted:${key}`, () => {
    const programs = state.runner.rig.programs.map(c => {
      const kind = kindOf(c);
      return kind ? { ...c, tokens: { ...c.tokens, [kind]: to } } : c;
    });
    return { ...state, runner: { ...state.runner, rig: { ...state.runner.rig, programs } } };
  });
}

/**
 * The board the odds that a run gets in read (stealOdds and runSuccess, effectValues.ts): such a breaker that holds a
 * counter holds enough, an empty one stays empty, since its ice stops the Runner until a refill.
 */
export const heldStocked = (state: GameState): GameState => recounted(state, STOCKED, 'held', n => n > 0 && n < STOCKED);

/**
 * The board a standing price of ice reads in the Runner's view: such a breaker holds enough counters, an empty one too.
 * The Runner prices the counters on the card, so its ice prices must not move with the count as well. In the Corp's view it is
 * the other way round, once each: the ice reads the real count, and the Corp's board takes no price for the counters
 * (evaluate.ts addRigCard).
 */
const stocked = (state: GameState): GameState => recounted(heldStocked(state), STOCKED, 'empty', n => n === 0);

/**
 * The board as the Corp's ice meets it on later turns, the Runner's next turn,
 * the one place a standing price reads it (iceWorthOf; stealOdds and runSuccess, effectValues.ts). The runs and turn flags
 * the engine clears as the turn passes (turn.ts handOver) are cleared, e.g. Marjanah's "If you made a successful run this
 * turn, this ability costs 1 credit less to use"; the Runner has its full turn's clicks (rule 5.7.1a: the clicks left now
 * are this turn's, which the walk and the planner price; a bioroid's click-break, damage's draw-back and the tag clock read
 * them inside iceCost), no run under way (an encounter's boosts are this run's; an in-run board and the board after the run
 * read one footing: corp/rez.ts stopGain, prompts.ts's Corp chain). The grip's discard to its hand size (rules 5.5.4,
 * 5.7.2a) is iceWorthOf's own, not repeated here. On the Corp's turn too: the ice is met on the Runner's next turn, so a Corp-turn
 * board becomes the Runner's turn (the Runner active with its clicks; a tag can be cleared and damage drawn back, as on its own turn).
 * A program installed this turn is by then one installed on an earlier turn, so what its card gives only on that turn is off (Euler's
 * 0-credit break, Penrose's barriers); it stays installed, except in a choice this turn's runs are still ahead of (runStillAhead). One
 * board per board (memo), so the prices asked on it share their caches; a board already on this footing is itself.
 */
export function laterTurns(state: GameState): GameState {
  const r = state.runner;
  const clicks = allottedClicks(state, 'runner'); // a later turn's clicks, Basilar's included, no one-turn bonus
  const now = turnKey(state);
  const fresh = !runStillAhead() && r.rig.programs.some(c => c.installedTurn === now);
  if (state.activePlayer === 'runner' && !state.runsThisTurn.length && !Object.keys(state.turnFlags).length && !state.activeRun && r.clicks === clicks && !fresh) return state;
  return memo(state, 'laterTurns', () => {
    const rig = fresh ? { ...r.rig, programs: r.rig.programs.map(c => (c.installedTurn === now ? { ...c, installedTurn: turnKey({ ...state, turnNumber: state.turnNumber - 1 }) } : c)) } : r.rig;
    return { ...state, activePlayer: 'runner', activeRun: null, runsThisTurn: [], turnFlags: {}, runner: { ...r, clicks, rig } };
  });
}

/**
 * Whether the Runner compares boards in a choice that has runs of this turn still to come (its ranking, a prompt's answers, a
 * search's shortlist; pricing.ts runsAhead): there a program installed this turn does what it does only now. Asked of the
 * choice, not of each board: the board after the last click is compared with the one before it. Not on the Runner's leaf,
 * the board handed on (leafHandByCard), nor in the Corp's prices.
 */
const runStillAhead = (): boolean => pricing().runsAhead && actingSide() === 'runner' && !leafHandByCard('runner');

/**
 * The board an ice's standing price reads (iceWorthOf: the ice is met on every later run): the rig without the cards that
 * break by trashing themselves (RunFacts.cardBreaks pay 'trash': Boomerang), each spent at its first use. That one use is
 * the card's own board worth (its entry's `runner`) and the walk's on the run it is used on, not a lower price on every run.
 * One board per board (memo); a rig holding none is the board itself.
 */
function spentAtFirstUse(state: GameState): GameState {
  const spent = (c: CardInstance) => CARDS[c.cardCode]?.runFacts?.cardBreaks?.pay === 'trash';
  const { programs, hardware, resources } = state.runner.rig;
  if (![programs, hardware, resources].some(list => list.some(spent))) return state;
  return memo(state, 'spentAtFirstUse', () => {
    const rig = state.runner.rig;
    return { ...state, runner: { ...state.runner, rig: { ...rig, programs: rig.programs.filter(c => !spent(c)), hardware: rig.hardware.filter(c => !spent(c)), resources: rig.resources.filter(c => !spent(c)) } } };
  });
}

/** The counters `c` breaks subroutines of `ice` with as its host (CardAI holdFacts.breaksHostSubroutine: Botulus); undefined for any other card. */
const breaksHost = (ice: CardInstance, c: CardInstance): 'virus' | undefined =>
  c.hostedOnId === ice.instanceId ? CARDS[c.cardCode]?.holdFacts?.breaksHostSubroutine?.counter : undefined;

/** `c`, a trojan that breaks its host's subroutines, as the Runner's next encounter of the host finds it: `held` counters and
 * those it places as that turn begins (rule 5.7.1d), which botulusBreaks counts itself while that turn has not begun. */
function atNextEncounter(state: GameState, c: CardInstance, held: number, kind: 'virus'): CardInstance {
  return { ...c, tokens: { ...c.tokens, [kind]: held + (runnerTurnToBegin(state) ? 0 : runnerTurnStartCountersOf(c.cardCode, kind)) } };
}

/** The board with `programs` as the Runner's installed programs. */
const withPrograms = (state: GameState, programs: CardInstance[]): GameState => ({ ...state, runner: { ...state.runner, rig: { ...state.runner.rig, programs } } });

/** The board without the installed programs `gone` picks: one board per set taken out (memo), so the prices asked on it share their caches. */
function without(state: GameState, gone: (c: CardInstance) => boolean): GameState {
  const programs = state.runner.rig.programs;
  const out = programs.filter(gone);
  return out.length ? memo(state, `without:${out.map(c => c.instanceId).join()}`, () => withPrograms(state, programs.filter(c => !gone(c)))) : state;
}

/** The ice's break cost, at most the stop. */
const stopOrCost = (state: GameState, ice: CardInstance): number => Math.min(iceStop(state), iceCost(state, ice));

/** The share of what a trojan's counters take off this ice's price that counts (accessRisk.ts encounterShare); 0 for ice not installed. */
function hostShare(state: GameState, iceId: string): number {
  const server = findInstalledCorpCard(state, iceId)?.server;
  return server ? encounterShare(state, server.id) : 0;
}

/**
 * An installed ice's break cost as a standing price reads it, at most the stop: the one owner of what a trojan that opens
 * its host (opensHost) is worth on rezzed ice, for both sides. Without counters that break its subroutines (Botulus) it is
 * iceCost, which reads the others in full (Chromatophores, Physarum Entangler); with them it is the cost without them, less
 * hostShare of what they take off it. They are read together, each with the counter its next
 * turn places, so a second copy counts for what it opens beside the first. `ice` as rezzed.
 */
function standingCost(state: GameState, ice: CardInstance): number {
  const programs = state.runner.rig.programs;
  if (!programs.some(c => breaksHost(ice, c))) return stopOrCost(state, ice);
  return memo(state, `standingCost:${ice.instanceId}:${ice.isRezzed}:${ice.advancementCounters}`, () => {
    const bare = stopOrCost(without(state, c => !!breaksHost(ice, c)), ice);
    const kept = programs.map(c => {
      const kind = breaksHost(ice, c);
      return kind ? atNextEncounter(state, c, counters(c, kind), kind) : c;
    });
    return bare - hostShare(state, ice.instanceId) * (bare - stopOrCost(withPrograms(state, kept), ice));
  });
}

/** What a trojan does to its host that the host's break cost reads: the counters it breaks subroutines with (Botulus), or
 * 'always' for one that works at every encounter (holdFacts.hostBypass: Physarum Entangler; the script's
 * grantsIceSubtypes: Chromatophores); undefined for any other card. */
function opensHost(code: string): 'virus' | 'always' | undefined {
  const facts = CARDS[code]?.holdFacts;
  return facts?.breaksHostSubroutine?.counter ?? (facts?.hostBypass || getCardScript(code)?.grantsIceSubtypes ? 'always' : undefined);
}

/**
 * What `card`, a trojan that opens its host (opensHost), takes off standingCost of `host` as rezzed, holding `held`
 * counters beside the others there: its worth where no price of the ice carries it (in the grip, on ice the Runner can't
 * see), and by difference what leaving or spending counters gives back (heldRelief). `host` may stand in for the ice `card`
 * is on (counterValues.ts trojanHostWorth's unseen pool); the server and the other trojans are the real host's. Off unrezzed
 * ice all the trojans there together take no more than the Runner's own guess of that ice's price (iceCost), the most its
 * board charges for it, each priced beside those installed before it, so a second copy adds only what the first leaves.
 * - Off rezzed ice one that works at every encounter counts in full, as standingCost reads it; counters, and any trojan on
 *   ice still unrezzed, by hostShare.
 * - Off unrezzed ice it is read without the breakers that work on any ice hosting a trojan (Umbrella): any other trojan
 *   there would open it for them just the same.
 */
export function trojanRelief(state: GameState, card: CardInstance, host: CardInstance, held: number): number {
  const kind = opensHost(card.cardCode);
  if (!kind) return 0;
  const always = kind === 'always';
  const board = standingBoard(stocked(state));
  const home = card.hostedOnId ?? host.instanceId;
  const share = always && host.isRezzed ? 1 : hostShare(board, home);
  if (share === 0) return 0;
  const ice = asRezzed(board, host);
  const programs = board.runner.rig.programs;
  const mine = programs.findIndex(c => c.instanceId === card.instanceId);
  const kindBeside = (c: CardInstance) => (c.hostedOnId === home && c.instanceId !== card.instanceId ? opensHost(c.cardCode) : undefined);
  const met = (c: CardInstance, how: 'virus' | 'always', n: number) => ({ ...(how === 'always' ? c : atNextEncounter(board, c, n, how)), hostedOnId: host.instanceId });
  const anyTrojan = (c: CardInstance) => always && !host.isRezzed && !!CARDS[c.cardCode]?.runFacts?.breaker?.worksOnIceHosting;
  // Without `card` and the trojans beside it, then with those it is priced beside
  const alone = without(board, c => c.instanceId === card.instanceId || !!kindBeside(c) || anyTrojan(c));
  const others = programs.flatMap((c, i) => {
    const other = kindBeside(c);
    return other && (host.isRezzed || mine < 0 || i < mine) ? [met(c, other, other === 'always' ? 0 : counters(c, other))] : [];
  });
  const beside = others.length ? withPrograms(alone, [...alone.runner.rig.programs, ...others]) : alone;
  const before = stopOrCost(beside, ice);
  if (before <= 0) return 0;
  const after = stopOrCost(withPrograms(beside, [...beside.runner.rig.programs, met(card, kind, held)]), ice);
  if (host.isRezzed) return share * Math.max(0, before - after);
  const bare = others.length ? stopOrCost(alone, ice) : before;
  const most = iceCost(board, host);
  return share * Math.max(0, Math.min(most, bare - after) - Math.min(most, bare - before));
}

/** `side`'s installed cards whose entry prices what they do to the installed ice (CardAI onIce); a Corp card once rezzed (rule 8.5.2). */
function onIceCards(state: GameState, side: SideCode): CardInstance[] {
  const { programs, hardware, resources } = state.runner.rig;
  const lists = side === 'runner' ? [programs, hardware, resources] : Object.values(state.corp.servers).map(s => s.root);
  return lists.flatMap(list => list.filter(c => CARDS[c.cardCode]?.onIce && (side === 'runner' || c.isRezzed)));
}
/** The Runner's installed icebreakers: their cover for the ice rezzed already (evaluate.ts rezzedCover) is paid by that ice's price as well. */
const breakersOnIce = (state: GameState): CardInstance[] => state.runner.rig.programs.filter(c => breakerScript(c) && !CARDS[c.cardCode]?.onIce);
/** What the entry of a card acting on ice pays on the board (evaluate.ts addRigCard, corpCardValue). */
const ownOnIce = (state: GameState, card: CardInstance, viewer: SideCode): number =>
  cardDef(card).side_code === 'corp' ? corpCardValue(card, state, viewer) : RATES.rigCardScale * runnerCardValue(card.cardCode, state, card);

/** Prices already worked out for the installed ice of one board and view, by instance (corpBoardValue's own loop). */
type IcePrices = ReadonlyMap<string, number>;

/** The installed ice as `viewer` prices it (iceWorth) on the board without the installed cards `gone`. */
function iceWithout(state: GameState, gone: readonly CardInstance[], viewer: SideCode, priced?: IcePrices): number {
  const total = (board: GameState) => Object.values(board.corp.servers).reduce((n, s) => s.ice.reduce((m, c) => m + (board === state && priced?.get(c.instanceId) || iceWorth(board, c, viewer)), n), 0);
  if (!gone.length) return total(state);
  return memo(state, `iceWithout:${gone.map(c => c.instanceId).sort().join()}:${viewer}`, () => {
    const stays = (c: CardInstance) => !gone.some(x => x.instanceId === c.instanceId);
    const rig = state.runner.rig;
    const board: GameState = {
      ...state,
      runner: { ...state.runner, rig: { ...rig, programs: rig.programs.filter(stays), hardware: rig.hardware.filter(stays), resources: rig.resources.filter(stays) } },
      corp: { ...state.corp, servers: Object.fromEntries(Object.entries(state.corp.servers).map(([id, s]) => [id, s.root.every(stays) ? s : { ...s, root: s.root.filter(stays) }])) },
    };
    return total(board);
  });
}

/** One group's two payments for the same thing: by itself (`own`), and by what the ice's price moves by in its side's favour (`ice`, at least 0; asked only where it can matter: it prices all the ice again). */
type IcePart = { own: number; ice: () => number };
/**
 * One side's groups that act on ice, each paid by itself and by the ice's price: its cards acting on ice (onIceCards, `own` their
 * entries), then the Runner's icebreakers (`own` their cover for the ice rezzed already). Strength and rez costs matter to the
 * ice's price through the breakers, so the acting cards' `ice` is read beside the breakers and the breakers' without them.
 * `but`: with that one card gone already.
 */
function onIceParts(state: GameState, side: SideCode, viewer: SideCode, but?: CardInstance, priced?: IcePrices): IcePart[] {
  const stays = (c: CardInstance) => c.instanceId !== but?.instanceId;
  const acting = onIceCards(state, side).filter(stays), breakers = side === 'runner' ? breakersOnIce(state).filter(stays) : [];
  const groups: [CardInstance[], () => number][] = [
    [acting, () => acting.reduce((n, c) => n + ownOnIce(state, c, viewer), 0)],
    [breakers, () => rezzedCover(state, but ? state.runner.rig.programs.filter(stays) : state.runner.rig.programs)],
  ];
  let gone = but ? [but] : [];
  return groups.filter(([cards]) => cards.length).map(([cards, own]) => {
    const before = gone;
    const after = (gone = [...gone, ...cards]);
    const ice = () => {
      const moved = iceWithout(state, after, viewer) - iceWithout(state, before, viewer, before.length ? undefined : priced);
      return Math.max(0, side === 'runner' ? moved : -moved);
    };
    return { own: own(), ice };
  });
}

/**
 * The part of the installed ice's price (iceWorth, as `viewer` has it) that the entries of the cards acting on ice (CardAI
 * onIce) and the breakers' cover for rezzed ice pay already, taken back once: each group (onIceParts) is worth the larger of
 * what it is paid for itself and what it does to the ice, never both; the cover for ice still to come stands beside. What the
 * Runner's cards take off the ice is added again, what the Corp's add to it is taken off. One of the ice's terms (evaluate.ts
 * corpBoardValue), so an in-run answer leaves both out (promptOutcome.ts walkBoardTerms).
 * What losing a Runner card costs past its entry: heldRelief; a breaker, past its cover: breakerRelief.
 */
export function paidOnIce(state: GameState, viewer: SideCode, priced?: IcePrices): number {
  const paid = (side: SideCode) => onIceParts(state, side, viewer, undefined, priced).reduce((n, p) => n + (p.own <= 0 ? p.own : Math.min(p.own, p.ice())), 0);
  return paid('runner') - paid('corp');
}

/** What the board loses past its own entry, or past the cover lost with it, when `card`, a Runner card acting on ice or a breaker, leaves: the larger of the two payments of each group (paidOnIce) with it and without it. */
function onIceRelief(state: GameState, card: CardInstance, viewer: SideCode): number {
  const worth = (but?: CardInstance) => onIceParts(state, 'runner', viewer, but).reduce((n, p) => n + Math.max(p.own, p.ice()), 0);
  const programs = state.runner.rig.programs;
  const own = CARDS[card.cardCode]?.onIce ? ownOnIce(state, card, viewer) : rezzedCover(state, programs) - rezzedCover(state, programs.filter(c => c.instanceId !== card.instanceId));
  return worth() - worth(card) - own;
}

/**
 * What losing an installed card gives back in the ice's price beyond what its own entry pays:
 * - a trojan that opens its host (opensHost), with `held` counters, on rezzed ice: all it takes off that price, its entry
 *   being 0 there. A run that spends counters gives back the difference. 0 off rezzed ice (the entry pays there).
 * - a card whose entry prices what it does to ice (CardAI onIce): what the board loses past that entry (onIceRelief), below 0
 *   where another such card saves the same credits.
 * 0 for any other card; an icebreaker's is breakerRelief.
 */
export function heldRelief(state: GameState, card: CardInstance, held: number): number {
  if (CARDS[card.cardCode]?.onIce) return onIceRelief(state, card, runnerFrame() ? 'runner' : 'corp');
  if (!card.hostedOnId || !opensHost(card.cardCode)) return 0;
  const host = findInstalledCorpCard(state, card.hostedOnId)?.card;
  return host?.isRezzed ? memo(state, `heldRelief:${card.instanceId}:${held}`, () => trojanRelief(state, card, host, held)) : 0;
}

/**
 * What the board loses past the coverage lost with an installed icebreaker (evaluate.ts coverageLost) when it leaves: the ice's
 * price rises by more than its cover for that ice (onIceRelief), below 0 where another breaker saves the same credits; 0 for
 * any other card. The walk's price of a breaker lost (walkWorth.ts lostCardPrice) is the rig-wide trashedCardCost, without it.
 */
export function breakerRelief(state: GameState, card: CardInstance): number {
  return breakersOnIce(state).some(c => c.instanceId === card.instanceId) ? onIceRelief(state, card, runnerFrame() ? 'runner' : 'corp') : 0;
}

/**
 * The board a standing price of ice reads: a later turn (laterTurns), the break cards spent at their first use gone
 * (spentAtFirstUse), and the grip at most the hand size (rule 1.7.2b: the rest is discarded as the turn ends), else drawing
 * to 7 cards halves what Empiricist's damage looks worth; as the damage clock reads it (damageClock lifeGrip).
 */
function standingBoard(state: GameState): GameState {
  const limit = state.runner.handSizeLimit;
  const board = spentAtFirstUse(laterTurns(state));
  return board.runner.grip.length > limit ? memo(board, 'gripAtLimit', () => ({ ...board, runner: { ...board.runner, grip: board.runner.grip.slice(0, limit) } })) : board;
}

/** Worth of one installed piece of ice, as `viewer` can judge it. Owner of installed ice (docs/ai-priced-quantities.md, valuation table). */
export function iceWorth(state: GameState, ice: CardInstance, viewer: SideCode): number {
  return logValue('ice', 'iceWorth', state, guardLoop(state, `ice ${cardDef(ice).title} ${ice.instanceId}`, () => flatIceWorth(ice), () => iceWorthOf(state, ice, viewer)), ice, viewer);
}

function iceWorthOf(state: GameState, ice: CardInstance, viewer: SideCode): number {
  if (viewer === 'runner') state = stocked(state);
  // (What the ice protects doesn't depend on the grip: priced on the state as given, so its memo holds)
  const original = state;
  // The ice protects on later turns, so its break price reads the board as they see it
  state = standingBoard(state);
  if (ice.isRezzed) {
    // A kept search card or a trojan in the grip opens one ice (keptInstall.ts)
    const now = openedIce(state, iceStop(state), i => standingCost(state, i)).get(ice.instanceId) ?? standingCost(state, ice);
    if (viewer !== 'corp') return P(K.ice) + now * protects(original, ice, viewer);
    return P(K.ice) + counteredCost(state, original, ice, now, (x, d) => x * protects(original, ice, viewer, d), 1, installedIn(original, ice));
  }
  // The Runner doesn't know what it is: iceCost's guess for unrezzed ice
  if (viewer === 'runner') return P(K.ice) + iceCost(state, ice);
  // The Corp knows: what it would cost the Runner once rezzed, held back a little for the rez still to pay, by the
  // share of the Corp's one pool of credits this ice can count on (rezBudget)
  const share = rezBudget(state).get(ice.instanceId) ?? 0;
  // (No share, nothing to scale: ice in HQ skips protects' look over every server. The break cost
  // is still worked out: skipping it changed play with every switch off, so something it calls keeps state; audit item)
  const rezzed = asRezzed(state, ice);
  const stop = standingCost(state, rezzed);
  if (share <= 0) return P(K.ice);
  return P(K.ice) + counteredCost(state, original, rezzed, stop, (x, d) => share * x * protects(original, ice, viewer, d), share, installedIn(original, ice));
}

/**
 * Hosted advancement counters the ice counter owner looks ahead to on advanceable ice without a printed threshold of its
 * own (CardAI counterBonus: Pharos, Akhet, Syailendra and Colossus each print 3). Ice that grows a counter at a time (Tree
 * Line, Logjam) looks as far ahead; growth past it is the board's (the cost at the counters hosted).
 */
export const ICE_COUNTER_THRESHOLD = 3;

/** The hosted advancement counters at which this ice gets its printed bonus: its entry's counterBonus, else ICE_COUNTER_THRESHOLD. */
export const counterThreshold = (ice: CardInstance): number => CARDS[ice.cardCode]?.counterBonus ?? ICE_COUNTER_THRESHOLD;

/** The ice's break cost as rezzed at `counters` hosted advancement counters, at most the stop. */
export function breakCostAt(state: GameState, ice: CardInstance, counters: number): number {
  return standingCost(state, asRezzed(state, ice, counters));
}

/**
 * Owner of advancement counters on ice (docs/ai-priced-quantities.md, "advancement counters on ice"): an installed ice's break
 * cost in the Corp's view with what its hosted counters carry, read by iceWorth and placedIceWorth, so ADVANCE, every
 * placement answer (Tree Line, Syailendra, Sericulture, Wall to Wall, Seamless Launch, ...) and the planner's leaf read one
 * price. `ice` as rezzed (asRezzed: Logjam's rez counters in), `now` its break cost at the stop, `scale` iceWorth's scaling
 * of a break cost with the server's summed break costs moved by `delta` (protects; for unrezzed ice rezBudget's share too),
 * `own` the share for the entry's own worth, `installed` false for ice in HQ (no counters go on it there).
 * - cost(k): the break cost at k counters, at most the stop (the engine's strength and the entries' counter subroutines, so
 *   counters that do nothing read 0 and Isaac Liberdade's +2 reads through the engine). A counter spent as a toll
 *   (holdFacts.encounter.whileAdvanced: Mestnichestvo) is not priced here: at an undiscounted toll, keeping it ties with
 *   spending it, so the Corp would never spend it.
 * - V(n) = s cost(n) + own(n) + q(n) (V*(T) - V*(n)), V* the first two terms, T the threshold, own(n) the entry's thresholdWorth
 *   from T on (Syailendra's placements). q(n), the share of the rest of the jump the Corp can count on now, comes from the
 *   board: 0 for ice the Corp can't advance (engine isAdvanceable) or past T; else waited x max(0, 1 - price / jump), with
 *   the T - n advances still to pay, their price and the turns the Corp waits for the clicks and credits (advanceTempo, the
 *   agendas' own count), read on `turn`, the board as it stands (the break prices read `state`, the Runner's next turn).
 * - Telescoping: a step from n to n + k counters is V(n + k) - V(n) (iceCounterStep), never a sum of per-step shares.
 * In the Runner's frames (pricing.ts runnerFrame): the break cost alone, as the frozen Runner reads it.
 */
function counteredCost(state: GameState, turn: GameState, ice: CardInstance, now: number, scale: (cost: number, delta: number) => number, own: number, installed: boolean): number {
  if (runnerFrame()) return scale(now, 0);
  const n = ice.advancementCounters;
  const at = counterThreshold(ice);
  const ownAt = (k: number) => (k >= at ? own * (CARDS[ice.cardCode]?.thresholdWorth?.(state, ice) ?? 0) : 0);
  const worth = scale(now, 0) + ownAt(n);
  if (!installed || n >= at || !isAdvanceable(ice)) return worth;
  const tempo = advanceTempo(turn, at - n); // the advances are the Corp's, from the board as it stands (its turn and clicks)
  // At the threshold the server's ice costs more in all, so what this ice protects is that much less of it (protects' delta)
  const then = breakCostAt(state, ice, at);
  const top = scale(then, then - now) + ownAt(at);
  const ahead = top - worth - tempo.price;
  return ahead > 0 ? worth + tempo.waited * ahead : worth;
}

/**
 * A step of the owner (counteredCost): what `count` more advancement counters on this installed ice add to the Corp's view
 * of its server's ice, V(n + count) - V(n) as the board sums it (corpBoardValue: each ice's iceWorth, whose protects share
 * the server's ice divide), on a copy of the board with the counters placed. Read where a price is asked about a placement
 * not yet made (placedCounterWorth's ice); 0 for ice not installed.
 */
export function iceCounterStep(state: GameState, ice: CardInstance, count = 1): number {
  const server = Object.values(state.corp.servers).find(s => s.ice.some(c => c.instanceId === ice.instanceId));
  if (!server || count === 0) return 0;
  const placed = server.ice.map(c => (c.instanceId === ice.instanceId ? { ...c, advancementCounters: c.advancementCounters + count } : c));
  const after: GameState = { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server.id]: { ...server, ice: placed } } } };
  const sum = (s: GameState, list: CardInstance[]) => list.reduce((n, c) => n + iceWorth(s, c, 'corp'), 0);
  return sum(after, placed) - sum(state, server.ice);
}

/**
 * An ice in R&D (handValues.ts deckPlayedWorth), as the Corp would value it installed unrezzed on `server` (null: a new
 * remote) for `install` credits: iceWorth's unrezzed Corp view on the same footing, its rez drawing on the budget beside
 * the installed unrezzed ice once the install is paid (rezBudget's `placed`), and what it would protect there with it
 * added (protectsIn), less the install. Read by handValues.ts placedIce, which picks the server.
 */
export function placedIceWorth(state: GameState, ice: CardInstance, server: ServerState | null, install: number): number {
  const at = { ...ice, isRezzed: false };
  return logValue('ice', 'placedIceWorth', state, guardLoop(state, `placed ice ${cardDef(ice).title} ${server?.id ?? 'new'}`, () => flatIceWorth(at), () => {
    const original = state;
    const limit = state.runner.handSizeLimit;
    state = laterTurns(state);
    if (state.runner.grip.length > limit) state = { ...state, runner: { ...state.runner, grip: state.runner.grip.slice(0, limit) } };
    const share = rezBudget(state, { ice: at, install }).get(at.instanceId) ?? 0;
    if (share <= 0) return P(K.ice) - install;
    const rezzed = asRezzed(state, at);
    const stop = Math.min(iceStop(state), iceCost(state, rezzed));
    return P(K.ice) + counteredCost(state, original, rezzed, stop, (x, d) => share * x * protectsAt(original, at, server, stop, d), share, true) - install;
  }), ice, 'corp');
}

/** protects for an ice not installed, on `server` or a new remote (the share a new remote's ice founds the scoring remote with, as protects' hand form). */
function protectsAt(state: GameState, ice: CardInstance, server: ServerState | null, stop: number, delta = 0): number {
  if (!plan().iceProtects) return 1;
  if (server) return protectsIn(state, server, ice, delta);
  const found = plannedRemote(state) ? 0 : Math.min(1, plannedStake(state) / Math.max(1e-9, stop + delta));
  return Math.max(P(K.iceUnguarded), found);
}

/*
 * plan.iceProtects: the share of its break cost an ice in a server holding nothing (and planned for nothing) keeps is the
 * entry iceUnguarded; the share of the average agenda's stake an empty scoring remote counts, as the place the next one
 * goes, is icePlanned.
 */

/**
 * plan.iceProtects (Corp view only): ice is worth what it
 * protects, not only what it costs the Runner. The break cost (above) stays the cap; this is the share of it the
 * server's stake supports: the stake over the summed break costs of the server's ice, at most 1, at least ICE_UNGUARDED
 * (else an ice on any server reads the same whatever sits behind it). Rules: a successful run breaches the attacked server and
 * accesses its cards (7.4.1a-d), so what ice holds back is what the breach would take.
 */
function protects(state: GameState, ice: CardInstance, viewer: SideCode, delta = 0): number {
  if (viewer !== 'corp' || !plan().iceProtects) return 1;
  const server = Object.values(state.corp.servers).find(s => s.ice.some(c => c.instanceId === ice.instanceId));
  if (server) return protectsIn(state, server, undefined, delta);
  // Ice not installed (in HQ, as handValues prices it): what it would protect on the best server it could join, so
  // holding it and installing it compare like with like. A new remote holds nothing, unless the Corp has no scoring
  // remote yet: then this ice would found one, the place the next agenda goes (as serverStake prices one; with an agenda
  // in HQ, an iced remote holding an asset is one, board.ts nextAgendaRemote's asset form: assetRootOpen)
  return memo(state, `iceProtects:hand:${ice.cardCode}:${unseenKey(state)}`, () => {
    const existing = Object.values(state.corp.servers).map(s => protectsIn(state, s, ice));
    const found = plannedRemote(state) ? 0 : Math.min(1, plannedStake(state) / Math.max(1e-9, Math.min(iceStop(state), iceCost(state, asRezzed(state, ice)))));
    return Math.max(P(K.iceUnguarded), found, ...existing);
  });
}

/**
 * The share for `server`'s ice (with `extra` added to it, for ice not yet installed); `delta` moves the summed break costs
 * (the ice counter owner's threshold read: this ice at its threshold, counteredCost).
 */
function protectsIn(state: GameState, server: ServerState, extra?: CardInstance, delta = 0): number {
  if (delta !== 0) return guardShare(state, server, iceBreaks(state, server, extra) + delta);
  return memo(state, `iceProtects:${server.id}:${extra?.cardCode ?? ''}:${unseenKey(state)}`, () => guardShare(state, server, iceBreaks(state, server, extra)));
}

/** The summed break costs of `server`'s ice (and `extra`), each at most the stop: protectsIn's divisor. */
function iceBreaks(state: GameState, server: ServerState, extra?: CardInstance): number {
  return memo(state, `iceBreaks:${server.id}:${extra?.cardCode ?? ''}:${unseenKey(state)}`, () => {
    const ice = extra ? [...server.ice, extra] : server.ice;
    return ice.reduce((n, c) => n + standingCost(state, asRezzed(state, c)), 0);
  });
}

/** The stake over the summed break costs, at most 1, at least ICE_UNGUARDED; 1 with nothing to break. */
function guardShare(state: GameState, server: ServerState, breaks: number): number {
  if (breaks <= 0) return 1;
  return Math.max(P(K.iceUnguarded), Math.min(1, serverStake(state, server) / breaks));
}

/** Whether `ice` is installed (ice in HQ, which iceWorth also prices, takes no counters there). */
const installedIn = (state: GameState, ice: CardInstance): boolean => Object.values(state.corp.servers).some(s => s.ice.some(c => c.instanceId === ice.instanceId));

/** What a breach of `server` would cost the Corp over the turns its ice stands, as the Corp sees it (plan.iceProtects). */
export function serverStake(state: GameState, server: ServerState): number {
  const turns = turnsLeft(state);
  if (server.id === 'hq' || server.id === 'rd') {
    // One access each run (7.4.1b-c), at the agenda loss centralAccess prices one access at (the Runner's points), on the
    // runs the Runner makes there over the turns left (PACE); HQ as it is on the next turn's runs (hqRunStake), the deck's average after
    const { density } = centralAccess(state, 'runner');
    const runs = runRate(server.id);
    return server.id === 'hq' ? hqRunStake(state, 'runner') + runs * density * Math.max(0, turns - 1) : runs * density * turns;
  }
  if (server.id === 'archives') {
    // An agenda there is found whatever the ice, so the ice protects no agenda stake; in the Runner's frames
    // (pricing.ts runnerFrame) its archivedAgendaLoss, as the frozen Runner reads it
    if (!runnerFrame()) return 0;
    return [...state.corp.archives.faceDown, ...state.corp.archives.faceUp].filter(c => cardDef(c).type_code === 'agenda').reduce((n, c) => n + archivedAgendaLoss(state, cardDef(c).agenda_points ?? 1), 0);
  }
  let stake = 0;
  let asset = 0;
  for (const card of server.root) {
    const def = cardDef(card);
    if (def.type_code === 'agenda') stake += stolenAgendaCost(state, def.agenda_points ?? 1, 'swing');
    // An asset or upgrade at its listed keep worth, not its priced worth: that reads the server's ice (Manegarm
    // Skunkworks' tax, an asset's trash risk behind ice), which reads this stake, a value loop
    else if (def.type_code === 'asset') asset += isTrap(card.cardCode) ? 0 : Math.max(0, corpKeepValue(card.cardCode));
    else if (!isTrap(card.cardCode)) stake += Math.max(0, corpKeepValue(card.cardCode));
  }
  // The scoring remote (board.ts nextAgendaRemote: most ice) holding no agenda, its root empty or upgrades only, is where the
  // next agenda goes (a remote root holds one agenda or asset and any number of upgrades, rules 4.6.6e, 3.6.2): the deck's
  // average agenda (HQ and R&D, as the Corp knows them), added to the upgrades' own stake. Scoring the agenda in it
  // doesn't make its ice idle. assetRootOpen (an agenda in HQ): a root holding an asset can be that remote too, the
  // agenda trashing the asset (8.5.6a), so its stake is the more of the two, never less than the remote emptied
  if (server.isRemote && !server.root.some(c => cardDef(c).type_code === 'agenda') && plannedRemote(state)?.id === server.id) return stake + Math.max(asset, plannedStake(state));
  return stake + asset;
}

/**
 * The remote the planned stake sits on: the scoring remote (board.ts nextAgendaRemote), in its asset form while
 * assetRootOpen holds. Read by serverStake and iceProtects.
 */
function plannedRemote(state: GameState): ServerState | null {
  return nextAgendaRemote(state, assetRootOpen(state));
}

/**
 * While an agenda waits in HQ (not in the Runner's frames: pricing.ts runnerFrame): an iced remote holding an asset counts as the scoring
 * remote (board.ts nextAgendaRemote's asset form), the agenda going there by trashing the asset (8.5.6a), at the price
 * handValues.ts playedWorth gives that install. With none in HQ the asset holds the root (3.3.1) and the planned stake
 * stays with an open root, so an asset placed in the scoring remote still gives that stake up.
 */
function assetRootOpen(state: GameState): boolean {
  return !runnerFrame() && state.corp.hq.some(c => cardDef(c).type_code === 'agenda');
}

/**
 * The planned stake of the scoring remote with no agenda in it: ICE_PLANNED of the swing of the deck's average agenda (HQ
 * and R&D, as the Corp knows them).
 */
function plannedStake(state: GameState): number {
  const agendas = [...state.corp.hq, ...state.corp.rd].filter(c => cardDef(c).type_code === 'agenda');
  if (!agendas.length) return 0;
  const points = agendas.reduce((n, c) => n + (cardDef(c).agenda_points ?? 1), 0) / agendas.length;
  return P(K.icePlanned) * stolenAgendaCost(state, points, 'swing');
}

/**
 * What HQ as it is stakes on one Runner turn's runs there, as the Corp sees it: PACE's runs a turn on HQ, one access each
 * (rule 7.3.5a), at centralAccess's one HQ access priced by `price` (the cards the Corp drew in a look-ahead at R&D's
 * density). serverStake's next turn on HQ.
 */
export function hqRunStake(state: GameState, price: StealPrice | 'held'): number {
  return runRate('hq') * centralAccess(state, price).hqNow;
}

/*
 * Share of an unrezzed ice's rezzed worth the Corp counts while it can pay for the rez now (the rest is the rez still to
 * pay): the entry rezNowShare; for ice the pool can't cover now but next turn's income would (one Runner turn
 * unprotected, not the whole game): rezNextShare.
 */

/**
 * The rez budget: the unrezzed ice draws its rez costs from one pool, best stop first (what it would cost the Runner once
 * rezzed, per credit of rez): the ice the pool covers gets the entry rezNowShare, the ice a turn's income more would cover
 * rezNextShare, the rest nothing (else 3 credits "protect" a 3-credit ice on a remote and another on HQ at once).
 * Ice a coming free rez pays for (Send a Message, Unleash) is covered
 * without drawing on the pool. Ice no money can rez on this board (iceCosts.ts rezzableAside: Bloop with no other rezzed
 * harmonic ice) gets no share.
 */
export function rezBudget(state: GameState, placed?: { ice: CardInstance; install: number }): Map<string, number> {
  // Keyed by what it reads that tests change in place (credits, the unrezzed ice, the free-rez switch). Every board works
  // out its own stops: a stop reads the rest of the board (Mycoweb borrows a rezzed sentry's subroutine), so a stop noted
  // once per decision would serve one board's answer to another
  const ice = Object.values(state.corp.servers).flatMap(s => s.ice.filter(c => !c.isRezzed).map(c => c.instanceId + c.cardCode)).join();
  const extra = placed ? `:+${placed.ice.instanceId}${placed.ice.cardCode}:${placed.install}` : '';
  return memo(state, `rezBudget:${state.corp.credits}:${ice}${extra}`, () => countRezBudget(state, placed));
}

/**
 * `placed`: an ice not installed, asked as if installed unrezzed for `install` credits (placedIceWorth): it waits with the
 * installed unrezzed ice, out of the owner's holding rezzes, and the pool is what is left once the install is paid.
 */
function countRezBudget(state: GameState, placed?: { ice: CardInstance; install: number }): Map<string, number> {
  const free = freeRezTargets(state);
  const shares = new Map<string, number>();
  const waiting: { ice: CardInstance; id: string; cost: number; back: number; stop: number }[] = [];
  let now = Math.max(0, state.corp.credits - (placed?.install ?? 0));
  // As the Corp prices it, a rez takes what its way to pay takes from the pool and pays back (rezPayment.ts through
  // corpPorts.rezPaid: Biawak's forfeit, Greenmail's 4, Mahkota's hosted credits), each agenda forfeited once; the Runner's
  // view (frozen) keeps the engine's rez cost
  const own = actingSide() === 'corp';
  const forfeited = new Set<string>();
  const wait = (ice: CardInstance) => {
    if (!own) return waiting.push({ ice, id: ice.instanceId, cost: rezCost(state, ice), back: 0, stop: 0 });
    const paid = corpPorts.rezPaid(state, ice, now);
    if (paid.forfeits.some(id => forfeited.has(id))) return waiting.push({ ice, id: ice.instanceId, cost: rezCost(state, ice), back: 0, stop: 0 });
    for (const id of paid.forfeits) forfeited.add(id);
    return waiting.push({ ice, id: ice.instanceId, cost: paid.pool, back: paid.back, stop: 0 });
  };
  for (const server of Object.values(state.corp.servers)) {
    for (const ice of server.ice) {
      if (ice.isRezzed) continue;
      // A free rez ignores every cost (1.16.5c); any other rez needs the card's own requirement met (rezzableAside)
      if (free.has(ice.instanceId)) {
        shares.set(ice.instanceId, P(K.rezNowShare));
        continue;
      }
      if (rezzableAside(state, ice)) wait(ice);
    }
  }
  if (placed && rezzableAside(state, placed.ice)) wait(placed.ice);
  let next = corpTurnIncome(state);
  // The order only matters when ice competes for the money: when the ice the credits cover now fits all at once and no
  // ice waits on next turn's income, the shares are the same in any order (the rest is out of reach either way), and
  // the stops (iceCost, the costly part) aren't needed
  const cheap = waiting.filter(w => w.cost <= now);
  if (cheap.reduce((sum, w) => sum + w.cost, 0) <= now && !waiting.some(w => w.cost > now && w.cost <= now + next)) {
    for (const w of cheap) shares.set(w.id, P(K.rezNowShare));
    return shares;
  }
  for (const w of waiting) {
    w.stop = standingCost(state, asRezzed(state, w.ice));
  }
  waiting.sort((a, b) => b.stop / Math.max(1, b.cost) - a.stop / Math.max(1, a.cost));
  // As the Corp prices it, the ice of the owner's holding rezzes (rez money's
  // rezIds, staked servers in order) draws on the pool first; the rest follows, best stop first. An unholdable server's
  // ice gets no priority. The Runner's view keeps the stop order (the owner reads HQ), and so does the rez budget asked
  // while a hold count is being worked out (its rez sets' prices reach here): the hold count never runs inside itself
  if (actingSide() === 'corp' && !pricing().countingHold) {
    const first = Object.values(corpPorts.holdingRezIds(state)).flat();
    const rank = (w: { id: string }) => (first.includes(w.id) ? first.indexOf(w.id) : first.length);
    waiting.sort((a, b) => rank(a) - rank(b));
  }
  for (const ice of waiting) {
    if (ice.cost <= now) {
      now -= ice.cost - ice.back;
      shares.set(ice.id, P(K.rezNowShare));
    } else if (ice.cost <= now + next) {
      next -= ice.cost - now;
      now = 0;
      shares.set(ice.id, P(K.rezNextShare));
    }
  }
  return shares;
}

/** The flat rate (iceWorth's loop-guard fallback): ice, and a share of its rez cost once rezzed. */
export const flatIceWorth = (ice: CardInstance): number =>
  logValue('ice', 'flatIceWorth', undefined, ice.isRezzed ? P(K.ice) + P(K.rezzedIceCostShare) * (cardDef(ice).cost ?? 0) : P(K.ice), ice);

const ICE_TYPES = ['barrier', 'code gate', 'sentry'] as const;
/**
 * Kept for the scripts that call it between games (scripts/cache-clears.ts aiCacheClears, read by every training game,
 * and about 30 measurement scripts; scripts/ is outside tsc): deckIceShare has no map left to empty.
 */
export const clearDeckShares = (): void => undefined;

/** deckIceShare's counts, by the Corp's state object: a board copied with its Corp untouched ({ ...state, runner }) shares it. */
const sharesByCorp = new WeakMap<object, Record<string, number>>();

/**
 * Share of each ice type in the Corp's decklist (public, so the Normal AI
 * stays fair): the Corp's cards on this board, counted once per Corp state (a map by game id let one board's
 * shares serve every later board with that id, such as every newGame() board of a test file, and two decklists with one
 * seed and identity). Keyed by the Corp object rather than the position: a per-position memo counted again on 44% of
 * asks (every runner-only copy), +1.4% decision time in the lockstep; the Corp object misses 8%. Exact while no code
 * writes to an asked board (freezeAsked, the tests' tripwire). Ice with two types counts for both.
 */
export function deckIceShare(state: GameState): Record<string, number> {
  let share = sharesByCorp.get(state.corp);
  if (!share) {
    share = countIceShare(state);
    sharesByCorp.set(state.corp, share);
    freezeAsked(state);
  }
  return share;
}
function countIceShare(state: GameState): Record<string, number> {
  const corp = state.corp;
  const cards = [
    ...corp.hq, ...corp.rd, ...corp.archives.faceUp, ...corp.archives.faceDown,
    ...Object.values(corp.servers).flatMap(s => s.ice),
  ];
  const count: Record<string, number> = { barrier: 0, 'code gate': 0, sentry: 0 };
  for (const card of cards) {
    const def = cardDef(card);
    if (def.type_code !== 'ice') continue;
    const keywords = (def.keywords ?? '').toLowerCase();
    for (const t of ICE_TYPES) if (keywords.includes(t)) count[t]++;
  }
  const total = ICE_TYPES.reduce((n, t) => n + count[t], 0);
  return Object.fromEntries(ICE_TYPES.map(t => [t, total > 0 ? count[t] / total : 1 / 3]));
}

/**
 * Worth of being able to break an ice type (step 5b): the full stops it
 * saves across the Corp's ice of that type, by the odds of meeting that
 * type (shown ice and the decklist), less as the game runs out of turns. Three even types give 8 each, as the
 * flat rate did. `odds`: iceTypeOdds(state), passed in by a caller that prices all three types on one board
 * (runnerRigValue).
 */
export function breakerTypeWorth(state: GameState, type: string, odds: Record<string, number> = iceTypeOdds(state)): number {
  const clock = Math.min(1, turnsLeft(state) / P(K.breakerClockTurns));
  return 3 * P(K.iceStop) * odds[type] * clock;
}

const typeFlags = new Map<string, boolean[]>();
/** Which of ICE_TYPES a card's printed keywords name (static card data, so kept by card code: iceTypeOdds is asked on every board). */
function iceTypeFlags(code: string): boolean[] {
  let flags = typeFlags.get(code);
  if (!flags) {
    const keywords = (getCardDefinition(code).keywords ?? '').toLowerCase();
    flags = ICE_TYPES.map(t => keywords.includes(t));
    typeFlags.set(code, flags);
  }
  return flags;
}

/* Weight of the decklist against the ice the Corp has actually shown, in pieces of ice: the entry deckPrior. */

/**
 * Pieces of ice of each type the Runner should expect to meet: the ice the Corp has shown (rezzed, or faceup in
 * Archives), with the decklist as a prior worth deckPrior pieces.
 */
export function iceTypeCounts(state: GameState): Record<string, number> {
  const deck = deckIceShare(state);
  const shown = [
    ...Object.values(state.corp.servers).flatMap(s => s.ice).filter(c => c.isRezzed),
    ...state.corp.archives.faceUp.filter(c => cardDef(c).type_code === 'ice'),
  ];
  const count: Record<string, number> = Object.fromEntries(ICE_TYPES.map(t => [t, P(K.deckPrior) * deck[t]]));
  for (const ice of shown) {
    const flags = iceTypeFlags(ice.cardCode);
    for (let i = 0; i < ICE_TYPES.length; i++) if (flags[i]) count[ICE_TYPES[i]]++;
  }
  return count;
}

/** Share of each ice type the Runner should expect to meet (iceTypeCounts). Sums to 1. */
export function iceTypeOdds(state: GameState): Record<string, number> {
  const count = iceTypeCounts(state);
  const total = ICE_TYPES.reduce((n, t) => n + count[t], 0);
  return Object.fromEntries(ICE_TYPES.map(t => [t, count[t] / total]));
}

/* An AI breaker covers every type, but costs more to use: the entry aiBreakerShare of each type it alone covers. */

