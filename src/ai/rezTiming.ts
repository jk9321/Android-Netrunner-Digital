import { CardInstance, GameAction, GameState, cardDef, getCardScript, getLegalActions } from '../core';
import { accessTrap } from './serverOdds';
import { rezCost, sameNameUniques } from '../core/engine/cardEffects';
import { rezzedWorth, runTimed } from './effectValues';
import { CARDS, agendaCountersOf, turnStartPlacesOf } from './cards';
import { reachablePoints, stakeServer } from './corp/pools';
import { stealWins } from './valueModel';
import { isAgenda, remotes } from './corp/kinds';
import { rootDefenceCost, serverHold, withRootRezzed } from './corp/hold';
import { rezSetCost } from './rezPayment';
import { digValue } from './evaluate';
import { simulate } from './promptOutcome';
import { CARD_PROFILES } from './cardProfiles';
import { isEconAsset } from './cardValues';

// Rez timing for the Corp (SimpleCorpAI and winNow read it): when a root card's rez is
// due on the Corp's own turn (its window by the card: turn-start payers, click money, click-only assets, Spin Doctor,
// La Costa Grid's counter, Clearinghouse's switch), what a rez at a run's window does to the Corp's stop (rezForRun) and
// to the hold on another remote's agenda (opensAgendaRemote), and whether Archives is worth ice.

const type = (card: CardInstance) => cardDef(card).type_code;

/** An asset whose whole worth is what it does when rezzed (Spin Doctor), not a money asset that pays out. */
export function onRezOnly(card: CardInstance): boolean {
  return type(card) === 'asset' && !CARD_PROFILES[card.cardCode] && /^When you rez this asset, draw/i.test(cardDef(card).stripped_text ?? '');
}

/**
 * What a rez at this window of a run (the approached ice, or an upgrade in the server's root) does to the Corp's stop, by
 * the hold owner's count of the run under way (serverHold 'thisRun'): with the card rezzed, and without it, over every set
 * of the unrezzed ice further in and of the root's defences (approach tolls, a run stopper: Manegarm Skunkworks, Anoetic
 * Void) the Corp can still pay for. It gets each of their windows (6.4.3, 6.9.2b, 6.9.4e).
 *
 * 'pass': some set stops the run without this rez, and none does once it is paid for: the rez would spend the stop.
 * Asked where the run can take agenda points (reachablePoints); of a root card, only when the money left after its rez
 * would not pay for everything still ahead.
 * 'rez': rezzing this ice stops the run, and no set without it does. Asked where the Corp knows the agendas the run can take
 * (HQ, Archives, a root); R&D's are a chance, so there only at match point (the points win the Runner the game, stealWins:
 * rules 1.7.2a, 10.3.1c). At match point also where another set stops the run for no less.
 * null: neither. The other rules decide (a rez that only tolls, or one of several stops).
 */
export function rezForRun(state: GameState, card: CardInstance): 'rez' | 'pass' | null {
  const run = state.activeRun;
  const server = run ? state.corp.servers[run.server] : undefined;
  if (!run || !server) return null;
  const points = reachablePoints(state);
  if (!points) return null;
  const ice = type(card) === 'ice';
  const wins = ice && stealWins(state, points);
  const paid = rezSetCost(state, [card]);
  const left = state.corp.credits - paid.pool + paid.back;
  const root = rootDefenceCost(state, run.server, card);
  if (!ice && left >= root) return null;
  const ask = { when: 'thisRun', further: true, rootDefences: root > 0 } as const;
  const withIt = ice ? serverHold(state, run.server, { ...ask, mustRez: [card.instanceId] }) : serverHold(withRootRezzed(state, run.server, [card.instanceId]), run.server, { ...ask, corpCredits: left });
  if (withIt.holds && !ice) return null;
  const without = serverHold(state, run.server, { ...ask, mustRez: [] });
  if (!withIt.holds) return without.holds ? 'pass' : null;
  if (!without.holds) return wins || stakeServer(run) !== 'rd' ? 'rez' : null;
  return wins && without.rezCost >= withIt.rezCost ? 'rez' : null;
}

/**
 * Whether this rez would spend the money that holds another remote with an agenda over the rest of the Runner's turn: it
 * holds (serverHold 'restOfTurn') with the Corp's credits now and no longer once the rez is paid. A remote that doesn't
 * hold now has no money to keep.
 */
export function opensAgendaRemote(state: GameState, card: CardInstance): boolean {
  const paid = rezSetCost(state, [card]);
  const holds = (id: string, corpCredits: number) => serverHold(state, id, { when: 'restOfTurn', corpCredits }).holds;
  return remotes(state).some(v => v.id !== state.activeRun?.server && v.root.some(isAgenda) && holds(v.id, state.corp.credits) && !holds(v.id, state.corp.credits - paid.pool + paid.back));
}

// ------------------------------------------------------------- A root card's rez on the Corp's own turn

/**
 * Only access traps skip the rez on the Corp's turn; a Hostile asset that fires on the Corp's own turn (Clearinghouse) is
 * inactive until rezzed (rule 8.5.2) and is rezzed in the window before the turn begins (5.6.1b-d).
 */
const springsOnAccess = (code: string): boolean => accessTrap(code);

/** A Corp asset that pays when the Corp's turn begins, with nothing at the end of the turn before it. */
export const turnStartOnly = (card: CardInstance): boolean => {
  const triggers = getCardScript(card.cardCode)?.triggers;
  return type(card) === 'asset' && !!triggers?.turn_begins && !triggers.discard_phase_ends;
};

/**
 * Clicks a click-only asset's ability takes (Humanoid Resources): an asset that does nothing on its own but through
 * a click ability, with nothing on rez, at the turn's start or while it sits rezzed. 0 for anything else.
 */
export function clickOnly(card: CardInstance): number {
  const def = cardDef(card);
  if (def.type_code !== 'asset') return 0;
  const text = def.stripped_text ?? '';
  const ability = /^((?:click,? ?)+)/i.exec(text);
  if (!ability || /when you rez|when your turn begins|whenever|each turn|while/i.test(text)) return 0;
  return (ability[1].match(/click/gi) ?? []).length;
}

/** Rez windows for a card in a server's root on the Corp's own turn: true while now is not its time (timing, not worth). */
export function rezTimingBlocked(state: GameState, card: CardInstance): boolean {
  const corp = state.corp;
  const start = state.turnStep?.kind === 'corp_turn_start';
  // A money asset that pays when the Corp's turn begins is rezzed in the window just before then (rules 5.6.1b-d):
  // it pays at once, and the Runner gets no turn to trash it full
  if (CARD_PROFILES[card.cardCode]?.every === 'turn' && !start) return true;
  // The same for any asset whose payoff is "when your turn begins"
  if (turnStartOnly(card) && !start) return true;
  // A root card that places a counter as the turn begins (La Costa Grid) is rezzed in that same window, just before it places
  if (turnStartPlacesOf(card.cardCode) && !start) return true;
  // Spin Doctor (Jeff's rule): left unrezzed it may draw a run; rezzed in the action phase only when the cards are needed now
  if (onRezOnly(card) && !start && corp.hq.length > 1 && digValue(state, 'corp') <= 0) return true;
  // A click-only asset is rezzed in the paid ability window just
  // before the action that uses it (rule 5.6.2a)
  if (clickOnly(card) && corp.clicks < clickOnly(card)) return true;
  // Jeff's rule: money taken with a click is rezzed when a click is left to take it, or in the
  // window just before the turn begins
  if (CARD_PROFILES[card.cardCode]?.every === 'click' && corp.clicks < 1 && !start) return true;
  return false;
}

/**
 * Whether a root card may be rezzed now on the Corp's own turn (its worth is the candidate's play value): not outside
 * its window (rezTimingBlocked); a click-only asset only when its use is legal right after the rez with the clicks it
 * needs (rezToUse); never an agenda or an access trap (it waits for the access), a card
 * timed to a run (runTimed: rezzed when the Runner comes; a card that fires on an ice approach is not, and is
 * rezzed here); an upgrade in a remote with no agenda only while
 * the rez leaves keep (Jeff's rule: set up in advance, never out of the ice's rez money); never a second copy of an
 * active unique card, whose rez trashes the first (rule 10.1.1).
 */
export function rezAllowed(state: GameState, card: CardInstance, keep: number): boolean {
  if (sameNameUniques(state, card).length) return false;
  // A card that trades agendas for counters (Moon Pool) is rezzed for that use alone, by the planner that plays the line
  if (agendaCountersOf(card.cardCode)) return false;
  if (rezTimingBlocked(state, card)) return false;
  if (clickOnly(card)) return rezToUse(state, card);
  if (isEconAsset(card.cardCode)) return true;
  if (type(card) === 'agenda' || springsOnAccess(card.cardCode) || runTimed(card)) return false;
  if (type(card) === 'upgrade') {
    const server = Object.values(state.corp.servers).find(s => s.root.some(c => c.instanceId === card.instanceId));
    if (server?.isRemote && !server.root.some(c => type(c) === 'agenda') && state.corp.credits - rezCost(state, card) < keep) return false;
  }
  // Worth once rezzed, less the rez cost, above zero;
  // Clearinghouse with no counters has nothing to fire
  return rezzedWorth(state, card, rezCost(state, card)) > 0;
}

/**
 * Rezzing a click-only asset: only when its use is legal right after the rez (its clicks are left: rezTimingBlocked).
 * The rez is worth its use; not in the window before the turn begins, where no click can follow.
 */
function rezToUse(state: GameState, card: CardInstance): boolean {
  if (state.turnStep?.kind === 'corp_turn_start') return false;
  const after = simulate(state, { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId });
  return !!after && !!useOf(after, card.instanceId);
}

/** A legal use of the installed card `id` on the Corp's turn (its click ability). */
const useOf = (state: GameState, id: string): GameAction | undefined =>
  getLegalActions(state, 'corp').find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === id);

/**
 * The Corp action an upgrade's own-turn trigger fires on, read from its script (Jeff's rule: an upgrade that works
 * outside runs is rezzed when the Corp wants its effect, just before it fires, and stays hidden until then):
 * 'install' (a card installed in its server's root: Tranquility Home Grid), 'score' (an agenda scored from its server:
 * Malapert Data Vault, Tucana), 'endAction' (the action phase ends: Mercia B4LL4RD). Undefined for an upgrade whose
 * triggers are a run's (Manegarm Skunkworks, Anoetic Void: rezzed when the Runner comes) and for any other card.
 */
export type OwnTurnTrigger = 'install' | 'score' | 'endAction';
export function ownTurnTrigger(card: CardInstance): OwnTurnTrigger | undefined {
  if (type(card) !== 'upgrade') return undefined;
  const triggers = getCardScript(card.cardCode)?.triggers;
  if (triggers?.installed) return 'install';
  if (triggers?.agenda_scored) return 'score';
  if (triggers?.action_phase_ends) return 'endAction';
  return undefined;
}

/** An upgrade with a click ability of its own (The Holo Man): rezzed on the score-this-turn line that uses it (winNow.ts steps). */
export function upgradeClickUse(card: CardInstance): boolean {
  return type(card) === 'upgrade' && !!getCardScript(card.cardCode)?.abilities?.some(a => (a.clicks ?? 0) > 0);
}

/**
 * Installed `card`, once rezzed, takes a click off playing an operation now in HQ (the script's playClickDiscount:
 * Synchrocyclotron, the first double each turn) that no active card takes off already: rezzed on the score-this-turn line
 * that plays one (winNow.ts steps). Not for an operation that takes cards from R&D (takesFromRd): that search cuts its lines. `card` may be rezzed already; then it is the active card itself.
 */
export function playDiscountUse(state: GameState, card: CardInstance): boolean {
  const off = getCardScript(card.cardCode)?.modifiers?.playClickDiscount;
  if (!off) return false;
  const others = Object.values(state.corp.servers).flatMap(s => s.root.filter(c => c.isRezzed && c.instanceId !== card.instanceId));
  return state.corp.hq.some(
    op => (getCardScript(op.cardCode)?.extraClicks ?? 0) > 0 && !CARDS[op.cardCode]?.takesFromRd && off(state, card, op) > 0 && !others.some(c => (getCardScript(c.cardCode)?.modifiers?.playClickDiscount?.(state, c, op) ?? 0) > 0),
  );
}
