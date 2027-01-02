import { CardInstance, GameState, SideCode, cardDef, getCardDefinition } from '../core';
import { certainHandCards, openInstalled } from '../core/engine/helpers';
import { TurnFlag, threatLevel, turnFlag } from '../core/engine/cardEffects';
import { ranSuccessfullyLastTurn } from '../core/scripts/cardHelpers';
import { knownIncome, nextClicks } from './nextTurnMoney';
import { CARDS } from './cards';
import { actingSide } from './synergy';
import { cardSynergy } from './synergyTags';
import { cardRate, flatlineWorth, logValue, memo, sideCards, stateEntries, clearStateEntries, turnsLeft, payoutRisk, perTurn } from './valueModel';
import { handValue } from './evaluate';
import { requirementAt } from './serverOdds';
import { nextHandCounts, scorable, scoreOdds } from './scoreChance';
import { P, pricing, withPricing } from './pricing';
import { runnerPorts } from './runnerPorts';
import { K } from './params';

/**
 * The Runner's damage clock: what damage costs the Runner and how close the Corp's damage is to flatlining it.
 * The Corp's damage threats (installed cards, the cards its hand can hold, what tags open up), the hits it can surely
 * pay for next turn, the chance they flatline the grip that stands against them (flatlineOdds, with flatlineWorth the
 * owner of the Runner's standing flatline exposure), a card's damage each turn or once, and core damage's price
 * (coreStep, coreSlotWorth).
 */

/**
 * `n` damage a card does each turn for the turns left, landing with `share` a turn (a chance or a share of the turns), on a
 * card at perTurn's risk (`owner`). A damage that would flatline the Runner (damageWorth at flatlineWorth) ends the game
 * once: the chance it lands on one of those turns, at perTurn's weights, times flatlineWorth, never summed turn by turn.
 * Any other damage is perTurn of its damageWorth.
 */
export function damageEachTurn(state: GameState, n: number, share: number, owner: 'corp' | 'runner' | number): number {
  const hit = damageWorth(state, n);
  const end = flatlineWorth(state);
  if (hit < end) return perTurn(state, share * hit, owner);
  const risk = payoutRisk(owner);
  let miss = 1;
  for (let t = 1; t <= turnsLeft(state); t++) miss *= 1 - Math.min(1, Math.max(0, share * (1 - risk) ** t));
  return logValue('effectOverTurns', 'damageEachTurn', state, end * (1 - miss), n, share, owner, risk);
}

/**
 * damageEachTurn for an installed card the damage clock reads (CorpEffectContext.clockReads): only what the clock does not
 * price. The clock prices the next Corp turn's flatline step of the card's hits (certainHit); it never prices the cards a
 * hit takes or the turns after the next. So this is the cards each hit takes (n x cardRate, damageWorth's card part) over
 * the turns it lands, and the flatline steps from the second turn on (perTurn's weights), all only if the Runner lives
 * through the next Corp turn (survivesClock). A hit that would flatline the Runner takes no cards: the game once, on a
 * turn after the next. `once`: a card trashed to fire (Reaper Function, Clearinghouse) fires on one turn, so only that
 * hit's cards.
 */
export function damageAfterClock(state: GameState, n: number, share: number, owner: 'corp' | 'runner' | number, once = false): number {
  const hit = damageWorth(state, n);
  const end = flatlineWorth(state);
  const risk = payoutRisk(owner);
  const land = (t: number) => Math.min(1, Math.max(0, share * (1 - risk) ** t));
  let worth: number;
  if (hit >= end) {
    let miss = 1;
    for (let t = 2; t <= turnsLeft(state); t++) miss *= 1 - land(t);
    worth = once ? 0 : end * (1 - miss);
  } else {
    const cards = Math.min(hit, n * cardRate(state, 'runner', 'now'));
    const step = share * (hit - cards);
    worth = once ? share * cards : perTurn(state, share * cards, owner) + Math.max(0, perTurn(state, step, owner) - step * (1 - risk));
  }
  return logValue('effectOverTurns', 'damageAfterClock', state, survivesClock(state) * worth, n, share, owner, once);
}

/** The cards `n` damage takes (damageWorth's card part), if the Runner lives through the next Corp turn: a hosted damage counter's worth beside the clock. */
export const damageCardsAfterClock = (state: GameState, n: number): number => survivesClock(state) * Math.min(damageWorth(state, n), n * cardRate(state, 'runner', 'now'));

/**
 * `n` damage that lands as an agenda is scored, beside the clock, if the Runner lives through the Corp's next turn: the
 * clock reads its flatline step at the chance the Corp scores on that turn (scoreOdds), so at that chance only the cards
 * the hit takes, else the whole hit on a later turn.
 */
export function scoreHitAfterClock(state: GameState, n: number): number {
  const odds = scoreOdds(state, lifeGrip(state));
  return odds * damageCardsAfterClock(state, n) + (1 - odds) * survivesClock(state) * damageWorth(state, n);
}

/** The chance the Runner lives through the Corp's next turn, as the damage clock reads it (evaluate.ts damageClock's odds). */
export const survivesClock = (state: GameState): number => memo(state, 'survivesClock', () => 1 - flatlineOdds(state, lifeGrip(state), true));

/**
 * Worth of n net or meat damage to the Runner: the cards lost, or the game if it flatlines. `drawBack`: damage the Runner
 * chooses to take in its own run (subroutineCosts.ts subroutineCost, read by the Runner on its own turn, during the run or choosing
 * it), which leaves it the clicks after the run to draw cards back (drawBackClicks); every other reader (the Corp's
 * board, a known trap, the clock at a leaf) leaves it off. `certain`: the clock reads the Corp's certain hits next turn
 * (certainHit), for damage taken now on the Runner's turn (the run prices in runs.ts and the walk). A card's worth over
 * turns leaves it off: its own hit is already among the certain hits (Prāna's counters), so reading them again
 * would price one more counter as the game. Owner of damage, both views (registry, valuation table).
 */
export function damageWorth(state: GameState, n: number, drawBack = false, grip = state.runner.grip.length, certain = false): number {
  // `grip`: the cards the Runner will hold when the damage lands (a steal at the end of a run, after the ice's damage).
  // With no click left the cards over the hand size are discarded at the end of the turn (rule 1.7.2b). Damage that lands
  // later (the Corp's turn: a leaf's clock) meets only the hand size, so it can flatline from there. Damage that lands this
  // turn (in a run, or a run being chosen: drawBack) with no click left after it takes those cards first, for nothing; only
  // the `lost` cards past them count
  const later = state.activePlayer === 'runner' && !drawBack && !state.activeRun && state.runner.clicks === 0;
  const thisTurn = state.activePlayer === 'runner' && (drawBack || !!state.activeRun) && drawBackClicks(state, drawBack) === 0;
  const held = later || thisTurn ? Math.min(state.runner.handSizeLimit ?? 5, grip) : grip;
  if (n > (thisTurn ? grip : held)) return logValue('damage', 'damageWorth', state, flatlineWorth(state), n, drawBack, grip, certain);
  const lost = thisTurn ? Math.max(0, n - (grip - held)) : n;
  const card = cardRate(state, 'runner', 'now');
  // The damage clock: the cards, and the step closer to a flatline the smaller grip leaves
  // Cards over the hand limit are discarded before the Corp's turn: they are no life against its damage
  const life = (g: number) => flatlineOdds(state, lifeGrip(state, g, false), false, { certain });
  const now = life(held);
  // Draw-back: damage taken in the Runner's own run leaves it the clicks after the
  // run to draw cards back before the Corp's turn (rule 5.2.7c: a click draws a card). Drawing k of the n back costs k
  // clicks (P(K.click) each) and gives the k cards back; the clock is read at the grip it then holds. It draws back as many as
  // is cheapest, so a full grip does not make damage free (the clicks are paid)
  const back = drawBack ? drawBackClicks(state, true) : 0;
  let best = Infinity;
  for (let k = 0; k <= Math.min(lost, back); k++) best = Math.min(best, (lost - k) * card + k * P(K.click) + flatlineWorth(state) * (life(held - lost + k) - now));
  return logValue('damage', 'damageWorth', state, best, n, drawBack, grip, certain);
}

/**
 * The asked board as the end board's prices read it once the line is played (one copy per board, on its memo).
 * The draw-back (5.2.7c: a click draws a card) reads the clicks the line leaves, at most one a card the stack holds;
 * a counter kept is priced without this encounter's and run's boosts, which expire with them (3.9.5b and c, 10.3.1b:
 * else Botulus's counter reads the breaker as boosted). A line that lands on `landed` carries its successful run in
 * runsThisTurn, as the end board's record does (read.ts), so the Corp's "successful run during their last turn" cards
 * (ranSuccessfully) read open on its prices and closed on a line that doesn't land.
 */
export function drawBackBoard(state: GameState, clicks: number, landed?: string): GameState {
  const at = Math.max(0, Math.min(clicks, state.runner.stack.length)) + (state.activeRun ? 0 : 1);
  const record = landed !== undefined && !state.runsThisTurn.some(r => r.successful);
  if (at === state.runner.clicks && !record) return state;
  return memo(state, `walkDrawBack:${at}${record ? `|${landed}` : ''}`, () => ({
    ...state,
    ...(record ? { runsThisTurn: [...(state.activeRun ? state.runsThisTurn.slice(0, -1) : state.runsThisTurn), { server: landed, successful: true }] } : {}),
    runner: { ...state.runner, clicks: at },
  }));
}
/**
 * The walk's damage mark, the one owner of a grip card lost to damage or by chance in the run under way:
 * `cards` lost on the line and `lost` before it (promptOutcome.ts walkDamage; still counted in the grip the damage lands on),
 * drawn back with the clicks the line leaves (`clicks`, drawBackBoard).
 */
export function damageMark(state: GameState, cards: number, clicks: number, lost = 0, landed?: string): number {
  const n = cards + lost;
  return n > 0 ? damageWorth(drawBackBoard(state, clicks, landed), n, state.activePlayer === 'runner', state.runner.grip.length + lost, true) : 0;
}

/**
 * The grip that will stand against the Corp's damage on its turn: at most the hand size limit (the rest is discarded
 * first). On the Runner's own turn, outside a run,
 * each click left can draw a card back, so a card played now isn't a card less against the next Corp turn yet.
 * Not for damage taken in a run: that is damageWorth's draw-back, which pays for the clicks (drawBackClicks is the one
 * count of them; free draws there would make every click spent cost life).
 */
export function lifeGrip(state: GameState, grip = state.runner.grip.length, drawBack = true): number {
  const limit = state.runner.handSizeLimit ?? 5;
  const back = drawBack && !state.activeRun ? drawBackClicks(state) : 0;
  return Math.min(limit, grip + back);
}

/**
 * The clicks the Runner has left on its own turn to draw cards back before the Corp's turn (rule 5.2.7c: a click draws
 * a card), the one count both draw-backs read: lifeGrip's free draws outside a run, and damageWorth's
 * paid ones (P(K.click) each) for damage taken in a run. `runClick`: a run not yet started still takes its own click.
 */
export function drawBackClicks(state: GameState, runClick = false): number {
  if (state.activePlayer !== 'runner') return 0;
  return Math.max(0, state.runner.clicks - (runClick && !state.activeRun ? 1 : 0));
}

/** Damage a Corp card can deal in one go (its entry's damageAtOnce fact). */
function cardDamage(code: string): number {
  return CARDS[code]?.damageAtOnce ?? 0;
}

/**
 * damageThreat's values by position (valueModel stateEntries): the map hangs on the GameState object, the inner key is
 * what is not in the state (skipIce, own), so which cards are out of the pool is never left to a key of counts.
 */
const threats = new WeakMap<GameState, Map<string, DamageThreat>>();
/** damageThreat's on-hit audit (test-only): with `on`, every value served from the map is worked out again and compared. */
export const threatsAudit = { on: false, checked: 0, mismatches: 0, errors: [] as number[], burstErrors: 0 };
/** Empties damageThreat's map (test-only: scripts/cache-bisect.ts): a WeakMap can't be cleared, so a new generation (valueModel clearStateEntries). */
export const clearDamageThreats = (): void => {
  clearStateEntries(threats);
  clearStateEntries(handThreats);
};

/** The part of a by-position key threatReach reads from the decision's root and not from the board (ownStealOpen). */
const stealKey = (state: GameState): string => (state.activePlayer !== 'runner' ? '' : !ownStealOpen(state) ? ':shut' : pricing().ownSteal === null ? '' : `:own${pricing().ownSteal}`);

/** One hit of the damage clock: its damage, and what the Runner can pay to stop it (CardAI unlessPays), if anything. */
export interface Hit {
  damage: number;
  pays?: number;
  /** Of the damage, the core damage (CardAI corpTurnCore): each also lowers the maximum hand size (rule 10.4.2c). */
  core?: number;
}

/** damageThreat's result: the biggest hit, the share of damage cards, and the two biggest live hits (a second copy or the next card). */
export interface DamageThreat {
  burst: number;
  share: number;
  top: Hit[];
  /** The parts a read with more tags held starts from (taggedThreat): the live cards, the two biggest hits and the hit count of the cards with no tag use, and the cards with one. */
  live: number;
  untagged: { top: LiveHit[]; hits: number };
  tagUses: { code: string; at: number }[];
}

/** A live card's hit and its place among the live cards (a tie keeps the scan's order). */
type LiveHit = Hit & { at: number };

/**
 * The Corp's damage threat (the damage clock, Jeff's rule): the biggest
 * hit one of its cards can still deal, and the share of its cards that deal
 * damage, from the decklist less what is scored or trashed faceup; and the two biggest live hits with their pay-offs
 * (the clock's two-card term, flatlineOdds). Owner of the Corp's damage threat (registry V20). `tags`: the count held for
 * the damage read (ClockAt.tags; only threatDamage's damage reads it), kept apart in the board's map. `scored`: the points
 * the Corp's turn has scored before the hit (scoredRead), likewise.
 */
export function damageThreat(state: GameState, corpTurn = false, tags?: number, scored = 0): DamageThreat {
  if (tags !== undefined && tags !== state.runner.tags) return taggedThreat(state, corpTurn, tags, scored);
  const key = `${corpTurn}:${corpTurn}${scored ? `:s${scored}` : ''}${stealKey(state)}`;
  const entries = stateEntries(threats, state);
  const cached = entries.get(key);
  if (cached && !threatsAudit.on) return cached;
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const live = sideCards(state, 'corp').filter(c => !gone.has(c.instanceId));
  const tagUses = live.flatMap((c, at) => (CARDS[c.cardCode]?.tagUse ? [{ code: c.cardCode, at }] : []));
  const untagged = live.flatMap((c, at) => (CARDS[c.cardCode]?.tagUse ? [] : [hitOf(state, c.cardCode, corpTurn, at, undefined, scored)])).filter(h => h.damage > 0);
  const threat = threatOf(live.length, { top: topTwo(untagged), hits: untagged.length }, tagUses, tagUses.map(u => hitOf(state, u.code, corpTurn, u.at, undefined, scored)));
  if (cached) {
    // The audit (test-only, tests/handCacheAudit.test.ts): a value served from the map, worked out again on the asking board
    threatsAudit.checked++;
    if (cached.burst !== threat.burst || cached.share !== threat.share) {
      threatsAudit.mismatches++;
      threatsAudit.errors.push(Math.abs(cached.share - threat.share));
      if (cached.burst !== threat.burst) threatsAudit.burstErrors++;
    }
    return cached;
  }
  entries.set(key, threat);
  return threat;
}

/** A live card's hit (threatDamage with `held` tags, its entry's pay-off) at its place `at`. */
const hitOf = (state: GameState, code: string, corpTurn: boolean, at: number, held?: number, scored = 0): LiveHit => ({
  damage: threatDamage(state, code, corpTurn, held, scored),
  pays: CARDS[code]?.unlessPays,
  at,
});

/** The two biggest hits, a tie in the live cards' order. */
const topTwo = (hits: readonly LiveHit[]): LiveHit[] => [...hits].sort((a, b) => b.damage - a.damage || a.at - b.at).slice(0, 2);

/** A threat from the cards with no tag use (their two biggest hits and their count) and the tag-use cards' hits. */
function threatOf(live: number, untagged: { top: LiveHit[]; hits: number }, tagUses: { code: string; at: number }[], tagHits: readonly LiveHit[]): DamageThreat {
  const landed = tagHits.filter(h => h.damage > 0);
  const top = topTwo([...untagged.top, ...landed]).map(({ damage, pays }) => ({ damage, pays }));
  return { burst: top[0]?.damage ?? 0, share: live ? (untagged.hits + landed.length) / live : 0, top, live, untagged, tagUses };
}

/**
 * Whether `tags` tags held move the Corp's-turn damage clock on this board (ClockAt.tags): some live tag-use card's hit
 * changes (threatDamage's damage read; damageThreat and the hand chance read only those, taggedThreat), an agenda the Corp
 * may score deals other damage of its own (Orbital Superiority, scoreKinds), or the certain uses do. False: the clock reads the same with the tags held, so its step is 0 without the read.
 */
export function tagsMoveClock(state: GameState, tags: number, ownHand = false): boolean {
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  const codes = new Set(sideCards(state, 'corp').filter(c => !gone.has(c.instanceId) && CARDS[c.cardCode]?.tagUse).map(c => c.cardCode));
  if ([...codes].some(code => threatDamage(state, code, true, tags) !== threatDamage(state, code, true))) return true;
  const own = (code: string) => ownTurnDamage(taggedRead(state, tags), code) !== ownTurnDamage(state, code);
  const agendas = [...codes].filter(code => getCardDefinition(code).type_code === 'agenda' && own(code));
  if (agendas.length && scoreOdds(state, lifeGrip(state), { codes: agendas }) > 0) return true;
  const key = (uses: CertainUse[]) => uses.map(u => `${u.damage}:${u.clicks}:${u.credits}:${u.pays}`).join();
  return key(certainUsesOf(state, tags, ownHand)) !== key(certainUsesOf(state, undefined, ownHand));
}

/**
 * damageThreat with `tags` tags held (ClockAt.tags): the board's own read (cached), with the cards whose entry states a
 * tag use read again with the tags held. Only those cards' damage reads tags (threatDamage's damage read), so the rest of
 * the board's hits stand; the pair and the share are worked out again over both.
 */
function taggedThreat(state: GameState, corpTurn: boolean, tags: number, scored = 0): DamageThreat {
  const entries = stateEntries(threats, state);
  const key = `${corpTurn}:t${tags}${scored ? `:s${scored}` : ''}${stealKey(state)}`;
  const cached = entries.get(key);
  if (cached) return cached;
  const base = damageThreat(state, corpTurn, undefined, scored);
  const threat = threatOf(base.live, base.untagged, base.tagUses, base.tagUses.map(u => hitOf(state, u.code, corpTurn, u.at, tags, scored)));
  entries.set(key, threat);
  return threat;
}

/**
 * The damage clock's card test (the one owner of which Corp cards are its threats: damageThreat and the hand chance read
 * it): the damage `code` can deal. On the Corp's turn (`corpTurn`) ice deals none (it hits only in the Runner's own
 * runs, rule 6.9, which damageWorth prices when they happen, else the Runner holds Sure Gamble against a damage threat
 * the ice cannot deal on the Corp's turn), and only the damage the Corp deals itself counts (ownTurnDamage); otherwise
 * the card's text (cardDamage). 0: not a threat. `tags`: the count held for the damage read (ClockAt.tags); `scored`:
 * the points the Corp's turn has scored before it (scoredRead).
 */
export function threatDamage(state: GameState, code: string, corpTurn: boolean, tags?: number, scored = 0): number {
  if (!corpTurn) return cardDamage(code);
  const type = getCardDefinition(code).type_code;
  if (type === 'ice') return 0;
  // An agenda deals its damage as it is scored (Orbital Superiority, Fujii Asset Retrieval), which flatlineOdds prices with the
  // score's other hits (scoreKinds): no hit of its own from the hand. A card whose damage comes when an agenda is scored
  // (Djupstad Grid, Phật Gioan Baotixita: CardAI synergy 'onScore') is one on a turn that can score any of the Corp's agendas, unless an open copy is installed: flatlineOdds prices that
  // one's hit itself (openScoreHits), and a copy in hand adds none. The gate reads the synergy tag: a tagged card whose
  // damage fires at another time reads where its damage entry fires instead
  if (type === 'agenda' || (onScoreCard(code) && (!anyAgendaScorable(state) || openScoreHits(state).some(c => c.card.cardCode === code)))) return 0;
  // With `tags` held (ClockAt.tags) only the damage reads them; whether an agenda can be scored is the board's
  return ownTurnDamage(scoredRead(taggedRead(state, tags), scored), code);
}

const onScoreCard = (code: string): boolean => !!cardSynergy(getCardDefinition(code)).when?.includes('onScore');

/**
 * Whether the Corp's turn the clock reads can score any agenda still in its decklist (agendaScorable on each): the gate of
 * a card that deals damage as an agenda is scored. Which server the agenda is scored from is not read (a Djupstad Grid's
 * root may be hidden from the Runner), so it errs toward a threat; with `serverId`, only an agenda scored from that
 * server's root (agendaScorable's), the certain read of a card that fires only there (CardAI onScoreOwnServer). `sure`:
 * with no held card or trade counted (scoreChance.ts scorable), for a hit counted as certain.
 */
export function anyAgendaScorable(state: GameState, serverId?: string, sure = false): boolean {
  return memo(state, `anyAgendaScorable:${serverId ?? ''}:${sure}`, () => {
    const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
    const codes = new Set(sideCards(state, 'corp').filter(c => !gone.has(c.instanceId) && cardDef(c).type_code === 'agenda').map(c => c.cardCode));
    return [...codes].some(code => agendaScorable(state, code, { serverId, sure }));
  });
}

/**
 * Whether an agenda of `code` could be scored on the Corp's turn the clock reads (rule 1.17.3a: advanced to its requirement,
 * then scored as a free action): on its next turn, or on the Corp's own turn the clicks and credits it has left
 * (scoreChance.ts scorable, the reach scoreOdds reads: advances, a counter-placing card or a second agenda to trade the
 * Corp might hold). By the engine's requirement at the grip that will stand (requirementAt, lifeGrip) and public counters
 * only, so both views read the same and nothing hidden is used (RULE-HIDDEN-INFO): an advanced facedown card counts as a
 * possible copy, which errs toward a threat. With `card`, an installed root card: only whether that very card, if it is
 * `code`, could be scored, from its own counters.
 */
export function agendaScorable(state: GameState, code: string, at: Parameters<typeof scorable>[3] = {}): boolean {
  return memo(state, `agendaScorable:${code}:${at.serverId ?? ''}:${at.card?.instanceId ?? ''}:${!!at.sure}`, () => scorable(state, code, requirementAt(state, code, lifeGrip(state)), at));
}

/** handThreatCounts' values by position (as damageThreat's map: the inner key is corpTurn). */
const handThreats = new WeakMap<GameState, Map<string, { one: number; two: number }>>();

/**
 * The chance the Corp's hand on its next turn holds at least one of the clock's threats (threatDamage), as the Runner
 * sees it (rules 10.2.2a, b; 1.12.3): HQ's cards the Runner does not surely know (hqKnown's unseen), and on the Runner's
 * turn the Corp's mandatory draw, the top card of R&D (rules 5.3.2, 5.6.1; on the Corp's turn it is drawn already).
 * The unseen cards are drawn without replacement (noneFound) from the central cards the Runner cannot place (onePool,
 * centralBase), whose share of threats is centralShare's. The drawn card is R&D's top place read against the Runner's
 * marks (eachRdPlace): a known threat on top is a sure one, a known other card none, an unknown top one more pool card.
 * Named approximations: only the mandatory draw is counted (a click draw or a draw operation errs low); an HQ card seen
 * but no longer sure is a pool card; the pool counts the facedown remote root cards among the cards it draws from
 * (centralBase's convention).
 */
export function handThreatOdds(state: GameState, corpTurn = false, tags?: number, ownHand = false, scored = 0): number {
  return handThreatCounts(state, corpTurn, tags, ownHand, scored).one;
}

/**
 * handThreatOdds' counts: the chance the Corp's next-turn hand holds at least one (`one`) and at least two (`two`) of the
 * clock's threats, on the same pool, draws and R&D top as handThreatOdds says (foundAtMost over the unseen cards; a known
 * threat on top is one sure threat, so the hand holds two when the unseen cards hold one more). `ownHand` (ClockAt.ownHand):
 * the HQ operations the certain hits already count are out of the unseen cards and of the cards drawn from them.
 */
export function handThreatCounts(state: GameState, corpTurn = false, tags?: number, ownHand = false, scored = 0): { one: number; two: number } {
  const entries = stateEntries(handThreats, state);
  const counted = ownHand ? ownCounted(state, tags, scored) : 0;
  const key = `${corpTurn}${tags === undefined || tags === state.runner.tags ? '' : `:t${tags}`}${counted ? `:own${counted}` : ''}${scored ? `:s${scored}` : ''}${stealKey(state)}`;
  const cached = entries.get(key);
  if (cached !== undefined) return cached;
  const counts = nextHandCounts(state, code => threatDamage(state, code, corpTurn, tags, scored) > 0, counted);
  entries.set(key, counts);
  return counts;
}

/**
 * "The Runner made a successful run (on `server`, if given) during their last turn" as the Corp's next turn will read
 * it: on the Runner's turn, a successful run made this turn (runsThisTurn, which the hand-over makes runnerLastTurnRuns),
 * else the last turn's. The one read of that gate for the AI (Measured Response, Complete Image, Daily Quest's income).
 */
export const ranSuccessfully = (state: GameState, server?: string): boolean => {
  if (server === undefined) return state.activePlayer === 'runner' ? state.runsThisTurn.some(r => r.successful) : ranSuccessfullyLastTurn(state);
  return (state.activePlayer === 'runner' ? state.runsThisTurn : state.runnerLastTurnRuns).some(r => r.successful && r.server === server);
};

/**
 * The damage a card can deal on the Corp's
 * own turn, from its card entry (CardAI corpTurnDamage: 0 for damage on access, rules 7.1.3 and 7.2.1, or during the
 * Runner's runs; Orbital Superiority's 4 meat only while the Runner is tagged), else from its text. `card`: that installed
 * copy's own (its counters), where the entry reads them.
 */
export function ownTurnDamage(state: GameState, code: string, card?: CardInstance): number {
  const own = CARDS[code]?.corpTurnDamage;
  if (own === undefined) return cardDamage(code);
  return typeof own === 'function' ? own(state, card) : own;
}

/**
 * The open installed cards whose own-turn damage comes as the Corp scores an agenda (synergy 'onScore': Phật Gioan
 * Baotixita, Djupstad Grid), each with the server the score must come from, if its trigger says so (onScoreOwnServer).
 */
function openScoreHits(state: GameState): { card: CardInstance; from?: string }[] {
  return memo(state, 'openScoreHits', () =>
    Object.values(state.corp.servers).flatMap(sv =>
      sv.root.filter(c => openInstalled(c) && cardDef(c).type_code !== 'agenda' && onScoreCard(c.cardCode) && !CARDS[c.cardCode]?.boardDamage && ownTurnDamage(state, c.cardCode, c) > 0).map(card => ({ card, from: CARDS[card.cardCode]?.onScoreOwnServer ? sv.id : undefined }))
    )
  );
}

/** Whether the damage clock reads this installed card's hit as the Corp scores (openScoreHits). */
export const isOpenScoreHit = (state: GameState, card: CardInstance): boolean => openScoreHits(state).some(h => h.card.instanceId === card.instanceId);

/**
 * Chance the Corp flatlines a Runner holding `grip` cards before it can
 * draw back up: near 1 once the grip is below the Corp's biggest hit,
 * falling off over a card or two above it, and only as likely as the Corp
 * is to hold a damage card on its next turn (handThreatOdds) and land it (rule 10.4.4: flatlined on damage beyond the grip).
 * On the Corp's turn (`corpTurn`, the board clock) two drawn hits count together as likely as the hand holds two threats
 * (handThreatCounts' `two`: two Measured Responses kill a grip of 5 that one does not); in both frames a hit the Runner
 * can pay off (unlessPays) lands only when its credits can't
 * (payOff). What one score sets off comes off the grip together at the chance the Corp scores on that turn (scoreOdds): the open
 * installed cards that hit as it scores (openScoreHits) and the scored agenda's own damage (scoreKinds, an unknown agenda by its kind's share); the
 * drawn hits are read on what each case leaves. A score and a certain click use share the turn's clicks and credits.
 * Off the Corp's-turn frame the drawn threats still count an agenda's printed damage (a named approximation).
 */
/* Share of damage threats the Corp gets to land: the entry flatlineLands. */

export function flatlineOdds(state: GameState, grip: number, corpTurn = false, at: ClockAt = {}): number { // Owner, with flatlineWorth, of the Runner's standing flatline exposure (registry V18)
  const key = `flatline:${grip}:${corpTurn}:${at.credits ?? ''}:${at.certain ?? ''}:${tagKey(state, at.tags)}${ownKey(state, at.ownHand)}${stealKey(state)}`;
  const steals = stealCases(state);
  if (!steals) return memo(state, key, () => workFlatline(state, grip, corpTurn, at));
  return memo(state, `${key}:${steals.map(s => `${s.points}x${s.chance}`).join()}`, () => {
    const taken = (ownSteal: number) => withPricing({ ownSteal }, () => flatlineOdds(state, grip, corpTurn, at));
    const none = taken(0);
    let odds = none, before = none;
    for (const { points, chance } of steals) {
      const now = taken(points);
      odds += chance * (now - before);
      before = now;
    }
    return odds;
  });
}

/** Whether a Corp card still live deals damage on its own turn only from a threat level up (its entry reads threatReach). */
const threatHits = (state: GameState): boolean =>
  memo(state, 'threatHits', () => liveCorpCards(state).some(c => typeof CARDS[c.cardCode]?.corpTurnDamage === 'function' && cardSynergy(cardDef(c)).when?.includes('threat')));

/**
 * The Runner's own steal this turn, by the points it takes (ascending, each with the chance of that many or more), where
 * the clock has to weigh one (threatReach counts it as sure otherwise): the chance the breach's owner gives it on the
 * decision's root (breachWorth.ts stealChance), over the servers of the run under way at the root and of the successful
 * runs the line added. None added: the run that steals carries its own danger, so the chance is 0. Undefined where no
 * such steal counts, no live card reads the threat, a case is being read, or the board has no root to read the run on.
 */
function stealCases(state: GameState): { points: number; chance: number }[] | undefined {
  const { ownSteal, anchor } = pricing();
  const root = anchor?.root;
  if (ownSteal !== null || !root || state.activePlayer !== 'runner' || !ownStealOpen(state) || !threatHits(state)) return undefined;
  const sameTurn = root.activePlayer === 'runner' && root.turnNumber === state.turnNumber;
  const landed = (s: GameState) => s.runsThisTurn.filter(r => r.successful).map(r => r.server);
  const added = landed(state).slice(sameTurn ? landed(root).length : 0);
  const servers = [...new Set([...(root.activeRun ? [root.activeRun.server] : []), ...(state.activeRun ? [state.activeRun.server] : []), ...added])];
  const from = sameTurn ? root : memo(root, 'rootBeforeRuns', () => ({ ...root, runsThisTurn: [] }));
  const points = [...new Set(liveCorpCards(state).map(c => cardDef(c)).filter(d => d.type_code === 'agenda').map(d => d.agenda_points ?? 0))].filter(n => n > 0).sort((a, b) => a - b);
  return points.map(n => ({ points: n, chance: 1 - servers.reduce((miss, id) => miss * (1 - withPricing({ ownSteal: 0 }, () => runnerPorts.stealChance(from, id, n))), 1) }));
}

function workFlatline(state: GameState, grip: number, corpTurn: boolean, at: ClockAt): number {
  // The Corp's certain hits on its next turn (certainHit: public board cards and the HQ cards the Runner surely knows,
  // less what the Runner can pay off) come off the grip first; the deck's chance of a drawn hit is read on what is left.
  // `grip` can be below 0 (lifeGrip less damage to come)
  const credits = at.credits ?? state.runner.credits + drawBackClicks(state);
  const certainAfter = (scored: number) => (at.certain === false ? { hit: 0, left: credits, core: 0 } : certainHit(state, credits, at.tags, at.ownHand, scored));
  // More damage than the grip (10.4.4), or core damage that takes the hand size below 0 (1.7.2b; coreLosesGame, coreStep's test)
  const kills = (hit: number, core: number) => hit > 0 && (hit > grip || coreLosesGame(state, core));
  const certain = certainAfter(0);
  if (kills(certain.hit, certain.core)) return 1;
  const noScore = drawnOdds(state, grip - certain.hit, corpTurn, at, certain.left);
  if (at.certain === false) return noScore;
  const hits = openScoreHits(state);
  const kinds = scoreKinds(state, corpTurn, at.tags);
  if (!hits.length && !kinds.some(k => k.own + k.points > 0)) return noScore;

  // One score, one sum: every hit that any score sets off lands together with the scored agenda's own; one that needs a
  // score from its own server joins them on that server's share of the chance, the biggest first (no share twice)
  const read = taggedRead(state, at.tags);
  const damage = (from?: string) => hits.filter(h => h.from === from).reduce((n, h) => n + ownTurnDamage(read, h.card.cardCode, h.card), 0);
  const always = damage();
  const free = Math.max(0, certain.hit - certainClicks(state, at, 0).hit);
  const zero = { clicks: 0, credits: 0 };
  /** What each kind's share of the chance to score (from `serverId`'s root) adds to the risk, `more` damage beside its own, after `skip` of the chance is taken. */
  const over = (more: number, skip: number, serverId?: string): { risk: number; share: number } => {
    const out = { risk: 0, share: 0 };
    kinds.forEach((kind, k) => {
      const sum = more + kind.own;
      if (sum + kind.points <= 0) return; // the risk without a score
      const chance = (upTo: number, spare: { clicks: number; credits: number }) =>
        upTo ? scoreOdds(state, grip - certain.hit, { serverId, codes: upTo < kinds.length || serverId ? kinds.slice(0, upTo).flatMap(x => x.codes) : undefined, spare }) : 0;
      const share = (spare: { clicks: number; credits: number }) => chance(k + 1, spare) - chance(k, spare);
      const before = chance(k, zero);
      const any = share(zero);
      const mine = Math.max(0, any - Math.max(0, skip - before));
      if (mine <= 0) return;
      out.share += mine;
      const sure = kind.points > 0 ? certainAfter(kind.points) : certain;
      const cost = certainClicks(state, at, kind.points);
      // The score and the certain click hits together, a drawn hit after them on a turn with one more click; a turn that
      // can't pay for both is the worse of the two
      const noDraw = kills(sure.hit + sum, sure.core) ? 1 : noScore;
      const both = noDraw === 1 ? 1 : Math.max(noScore, drawnOdds(state, grip - sure.hit - sum, corpTurn, at, sure.left, kind.points));
      const alone = kills(free + sum, 0) ? 1 : noScore;
      const part = (spare: { clicks: number; credits: number }) => Math.min(1, Math.max(0, share(spare) / any));
      const withHits = noDraw === alone || cost.clicks + cost.credits === 0 ? 1 : part(cost);
      const withDraw = both === noDraw ? withHits : Math.min(withHits, part({ clicks: cost.clicks + 1, credits: cost.credits }));
      out.risk += mine * (withDraw * both + (withHits - withDraw) * noDraw + (1 - withHits) * alone - noScore);
    });
    return out;
  };
  const own = [...new Set(hits.flatMap(h => h.from ?? []))].map(from => ({ from, more: damage(from) })).sort((a, b) => b.more - a.more);
  let risk = noScore;
  let used = 0;
  for (const { from, more } of own) {
    const part = over(always + more, 0, from);
    const share = Math.min(1 - used, part.share);
    if (part.share > 0) risk += (share / part.share) * part.risk;
    used += share;
  }
  return Math.max(noScore, risk + over(always, used).risk);
}

/** One kind of score: the agendas whose score deals the same (`own` damage), worth the same `points` to a card that reads the points scored this turn (0 with none in the deck). */
interface ScoreKind {
  codes: string[];
  own: number;
  points: number;
}

/**
 * The kinds of agenda the Corp still has to score, the most damaging first (ScoreKind). `points` only on the Corp's-turn
 * frame, where the drawn hits are the ones its hand plays after the score (synergy 'scoredThisTurn': Neurospike).
 */
function scoreKinds(state: GameState, corpTurn: boolean, tags?: number): ScoreKind[] {
  return memo(state, `scoreKinds:${corpTurn}:${tags ?? ''}`, () => {
    const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
    const live = [...new Set(sideCards(state, 'corp').filter(c => !gone.has(c.instanceId)).map(c => c.cardCode))];
    const reads = corpTurn && live.some(code => CARDS[code]?.corpTurnDamage !== undefined && cardSynergy(getCardDefinition(code)).when?.includes('scoredThisTurn'));
    const read = taggedRead(state, tags);
    const kinds: ScoreKind[] = [];
    for (const code of live) {
      const def = getCardDefinition(code);
      if (def.type_code !== 'agenda') continue;
      const own = ownTurnDamage(read, code);
      const points = reads ? (def.agenda_points ?? 0) : 0;
      const same = kinds.find(k => k.own === own && k.points === points);
      if (same) same.codes.push(code);
      else kinds.push({ codes: [code], own, points });
    }
    return kinds.sort((a, b) => b.own + b.points - a.own - a.points || b.own - a.own);
  });
}

/** The board as a damage read sees it once the Corp's turn has scored `scored` more points (the flag Neurospike's entry reads). */
const scoredRead = (state: GameState, scored: number): GameState =>
  scored ? { ...state, turnFlags: { ...state.turnFlags, [TurnFlag.agendaPointsScored]: turnFlag(state, TurnFlag.agendaPointsScored) + scored } } : state;

/** The clicks and credits of the certain click uses (certainUsesOf), and the damage they deal. */
function certainClicks(state: GameState, at: ClockAt, scored: number): { clicks: number; credits: number; hit: number } {
  const uses = certainUsesOf(state, at.tags, at.ownHand, scored).filter(u => u.clicks > 0);
  return { clicks: uses.reduce((n, u) => n + u.clicks, 0), credits: uses.reduce((n, u) => n + u.credits, 0), hit: damageOf(uses) };
}

/** flatlineOdds' part for the hits the Corp must hold: the chance they flatline a grip of `grip` cards, the Runner's pay-offs from `credits`. */
function drawnOdds(state: GameState, grip: number, corpTurn: boolean, at: ClockAt, credits: number, scored = 0): number {
  const { top } = damageThreat(state, corpTurn, at.tags, scored);
  if (top.length === 0) return 0;
  // The drawn hits: the biggest alone, and the two biggest together (a second copy or the next card), each after the
  // Runner pays off what it can from the credits the certain hits left (payOff, the same rule as theirs)
  const one = payOff(top.slice(0, 1), credits).hit;
  const two = payOff(paidFirst(top), credits).hit;
  const lands = (burst: number) => (burst > 0 ? 1 / (1 + Math.exp((grip + 0.5 - burst) / P(K.flatlineSpread))) : 0);
  // The Corp has to hold the threats (handThreatOdds: one; handThreatCounts: two) and land them (the entry flatlineLands: the clicks, the
  // credits, its choice). Two in one hand only in the Corp's-turn frame: off it the threats are every card's printed
  // damage (threatDamage), traps and ice among them, which the Corp's next-turn hand does not play
  const both = corpTurn ? handThreatCounts(state, corpTurn, at.tags, at.ownHand, scored).two : 0;
  return P(K.flatlineLands) * (handThreatOdds(state, corpTurn, at.tags, at.ownHand, scored) * lands(one) + both * Math.max(0, lands(two) - lands(one)));
}

/**
 * The Runner pays off the hits it can (unlessPays, a nested cost: 1.16.11b) in the order given, each from what the earlier
 * pay-offs left; the rest is the hit. The one pay-off rule of the damage clock: the certain hits (certainHit) and the
 * drawn ones (flatlineOdds) read it.
 */
export function payOff(hits: readonly Hit[], credits: number): { hit: number; left: number; core: number } {
  let left = credits;
  let hit = 0;
  let core = 0;
  for (const u of hits) {
    if (u.pays !== undefined && left >= u.pays) left -= u.pays;
    else {
      hit += u.damage;
      core += u.core ?? 0;
    }
  }
  return { hit, left, core };
}

/** Hits in pay-off order: the biggest payable first (the Runner stops the most it can), the rest after. */
const paidFirst = <T extends Hit>(hits: readonly T[]): T[] => [...hits].sort((a, b) => (b.pays !== undefined ? b.damage : -1) - (a.pays !== undefined ? a.damage : -1));

/**
 * What a flatlineOdds read takes besides the grip. `credits`: the Runner's credits for the pay-offs (default: its credits
 * and the clicks it has left to take credits with, drawBackClicks; the same clicks also count as draws in lifeGrip, a
 * named approximation). `certain: false`: the deck's chance alone (damageWorth's reads for a counter or a held card).
 */
export interface ClockAt {
  credits?: number;
  certain?: boolean;
  /**
   * The Runner's tags as the Corp's own-turn damage reads them (evaluate.ts tagDamage: the clock with a given tag held).
   * Only the threats' damage reads them (threatDamage, boardDamage); the pool, HQ and the money read the board as it is.
   */
  tags?: number;
  /**
   * The Corp reads its own HQ: every damage operation it holds is a certain use, not only the ones the Runner surely
   * knows (ownHandUses). Only the Corp's own board reads pass it (ownHandRead): a Runner's decision, the sampled Runner
   * inside a Corp decision included, must never see it (RULE-HIDDEN-INFO).
   */
  ownHand?: boolean;
}

/**
 * Whether a board read may see the Corp's own hand (ClockAt.ownHand): the Corp's own decision with no Runner frame around
 * it (Pricing.ownHand), in the Corp's own view. Read by the board clock and a tag's part of it (evaluate.ts damageClock,
 * tagDamage) alone: what predicts the Runner (damageWorth, survivesClock, trashClockStep) reads what the Runner can know.
 */
export const ownHandRead = (viewer: SideCode = 'corp'): boolean => viewer === 'corp' && pricing().ownHand;

/** The board as a damage read sees it with `tags` tags held (ClockAt.tags); the board itself when not given. */
const taggedRead = (state: GameState, tags?: number): GameState =>
  tags === undefined || tags === state.runner.tags ? state : { ...state, runner: { ...state.runner, tags } };

/** One use of a certain hit on the Corp's next turn: its damage, the clicks and credits it takes, the Runner's pay-off. */
interface CertainUse extends Hit {
  clicks: number;
  credits: number;
  /** An operation in HQ: its instance, and the tags playing it needs and removes (TagUse). */
  hand?: { id: string; needs: number; spends: number };
}

/**
 * The certain uses on a board, by position (valueModel stateEntries, as damageThreat's map): they read only the state,
 * so only the pay-off against the Runner's credits is worked out per call.
 */
const certainUses = new WeakMap<GameState, Map<string, CertainUse[]>>();

/**
 * The Corp's damage on its next turn that needs no draw, as the Runner sees it (rules 1.7.2b, 10.4.4):
 * - installed cards whose entry has boardDamage, rezzed or known to the Runner with the rez cost payable (5.6.1b: the
 *   Corp rezzes non-ice before its "turn begins" abilities, 5.6.1d);
 * - while the Corp's next turn is the one that follows (the Runner's turn), the HQ cards the Runner surely knows are
 *   there (certainHandCards, the marks: rules 10.2.2b, 1.12.3) that are operations whose entry's own-turn damage
 *   (corpTurnDamage) is live.
 * Turn-begin uses come first (no click); click uses after, most damage a click first, within the Corp's next-turn clicks
 * and its credits with the most turn-begin income it can take (nextClicks, knownIncome 'most': a payment the Corp may
 * decline counts, 9.2.8e, since any cost it asks is worth a kill; spare clicks take a credit each, 5.2.6a). So "certain"
 * is "the Corp can surely do it if it chooses". Then the
 * Runner pays off the biggest payable hits it can (unlessPays, a nested cost: 1.16.11b), each from what the earlier
 * pay-offs left; the rest is the hit, and `left` the credits the pay-offs leave (payOff). Named approximations: the
 * paid credits are not charged here; the known copy stays
 * in damageThreat's share; an operation's printed cost is its credits; two uses that each remove a tag are not held to
 * the tags there are.
 * With `ownHand` (ClockAt.ownHand) the HQ operations are the Corp's own (ownHandUses), on either side's turn, held to the
 * tags they remove; on the Corp's own turn the hits its clicks and credits left still allow this turn are read too, and
 * the turn that deals more counts.
 */
export function certainHit(state: GameState, credits: number, tags?: number, ownHand = false, scored = 0): { hit: number; left: number; core: number } {
  return payOff(certainUsesOf(state, tags, ownHand, scored), credits);
}

/** Whether a certain use on the board can be paid off (unlessPays): only then do the Runner's credits move the clock. */
export const payableHit = (state: GameState): boolean => certainUsesOf(state).some(u => u.pays !== undefined);

/** How many HQ operations the own-hand read counts as certain that the Runner does not surely know (the pool still holds those). */
function ownCounted(state: GameState, tags?: number, scored = 0): number {
  const known = new Set(certainHandCards(state, 'corp').map(c => c.instanceId));
  return certainUsesOf(state, tags, true, scored).filter(u => u.hand && !known.has(u.hand.id)).length;
}

/** Whether the Corp's own read of the clock already counts this HQ card's damage (its plan then leaves the damage out). */
export const clockCountsCard = (state: GameState, card: CardInstance): boolean =>
  ownHandRead() && certainUsesOf(state, undefined, true).some(u => u.hand?.id === card.instanceId);

/**
 * `cards`' uses on `read`: only an operation whose entry states its own-turn damage. A text read (cardDamage) counts ice
 * subroutines and access damage, and an installable card's damage is its board entry's once installed.
 */
function handUses(read: GameState, cards: readonly CardInstance[]): CertainUse[] {
  return cards.flatMap(c => {
    const def = getCardDefinition(c.cardCode);
    const entry = CARDS[c.cardCode];
    if (def.type_code !== 'operation' || entry?.corpTurnDamage === undefined) return [];
    const damage = ownTurnDamage(read, c.cardCode);
    if (damage <= 0) return [];
    const use = entry.tagUse;
    const hand = { id: c.instanceId, needs: use?.needs ?? 0, spends: use?.spends(read, read.runner.tags) ?? 0 };
    return [{ damage, clicks: 1, credits: def.cost ?? 0, pays: entry.unlessPays, core: coreOf(c.cardCode, damage), hand }];
  });
}

/** The HQ cards the Corp knows in its own decision: not one an imagined line drew (the frame's known hand, as ownHandValue). */
function ownHandCards(state: GameState): CardInstance[] {
  const seen = pricing().known.corp;
  return state.corp.hq.filter(c => !seen || seen.has(c.instanceId));
}

/**
 * The board as the Corp's next turn finds it, read on the Corp's own turn: what this turn and the Runner's last one did
 * (points scored, runs made) no longer opens a card (Neurospike, Measured Response). On the Runner's turn, the board itself.
 */
const nextTurnRead = (state: GameState): GameState => (state.activePlayer === 'corp' ? { ...state, turnFlags: {}, runnerLastTurnRuns: [] } : state);

/** The uses the Corp can pay for in one turn: the turn-begin ones first, then the click uses, most damage a click first; `tags` holds the uses to the tags they remove. */
function affordable(free: readonly CertainUse[], clicked: readonly CertainUse[], clicks: number, money: number, tags = Infinity): CertainUse[] {
  const picked: CertainUse[] = [];
  for (const u of free) {
    if (u.credits > money) continue;
    money -= u.credits;
    picked.push(u);
  }
  for (const u of [...clicked].sort((a, b) => b.damage / Math.max(1, b.clicks) - a.damage / Math.max(1, a.clicks))) {
    if (u.clicks > clicks || u.credits > money + (clicks - u.clicks) || (u.hand && u.hand.needs > tags)) continue;
    const short = Math.max(0, u.credits - money);
    clicks -= u.clicks + short;
    money += short - u.credits;
    tags -= u.hand?.spends ?? 0;
    picked.push(u);
  }
  return picked;
}

/** Key parts of the clock's reads: the tags held where they aren't the board's; the hand the frame lets the Corp read (ownHandCards). */
const tagKey = (state: GameState, tags?: number): string => (tags === undefined || tags === state.runner.tags ? '' : `t${tags}`);
function ownKey(state: GameState, ownHand = false): string {
  if (!ownHand) return '';
  const own = ownHandCards(state);
  return `:own:${own.length === state.corp.hq.length ? '' : own.map(c => c.instanceId).join()}`;
}

const damageOf = (uses: readonly CertainUse[]): number => uses.reduce((n, u) => n + u.damage, 0);

function certainUsesOf(state: GameState, tags?: number, ownHand = false, scored = 0): CertainUse[] {
  const entries = stateEntries(certainUses, state);
  // The cards drawn in an imagined line are not the Corp's to read, and which they are is the frame's, not the board's
  const own = ownHand ? ownHandCards(state) : [];
  const key = `${tagKey(state, tags)}${ownKey(state, ownHand)}${scored ? `:s${scored}` : ''}${stealKey(state)}`;
  const cached = entries.get(key);
  if (cached) return cached;
  const read = taggedRead(state, tags);
  const free: CertainUse[] = [];
  const clicked: CertainUse[] = [];
  for (const sv of Object.values(state.corp.servers)) {
    for (const c of sv.root) {
      const uses = CARDS[c.cardCode]?.boardDamage;
      if (!uses || !openInstalled(c)) continue;
      const rez = c.isRezzed ? 0 : (getCardDefinition(c.cardCode).cost ?? 0);
      for (const u of uses(read, c)) if (u.damage > 0) (u.clicks === 0 ? free : clicked).push({ damage: u.damage, clicks: u.clicks, credits: rez });
    }
  }
  // An installed card whose own-turn core damage comes as the Corp scores an agenda (synergy 'onScore', corpTurnCore:
  // Djupstad Grid) and takes the hand size below 0 (coreLosesGame), on a Corp turn that can score one where it fires
  // (anyAgendaScorable: from its own server's root for a card whose trigger says so, onScoreOwnServer): the next score
  // is the game, a hit with no click of its own. Short of that, an on-score hit lands at the chance the Corp scores (flatlineOdds, scoreOdds):
  // "can score" is not "will score", too loose a gate for a certain hit (the scorable test last: the costliest read, and
  // most boards hold no such card)
  for (const sv of Object.values(state.corp.servers)) {
    for (const c of sv.root) {
      if (!CARDS[c.cardCode]?.corpTurnCore || !openInstalled(c) || !onScoreCard(c.cardCode) || CARDS[c.cardCode]?.boardDamage) continue;
      const damage = ownTurnDamage(read, c.cardCode);
      const scorable = anyAgendaScorable(state, CARDS[c.cardCode]?.onScoreOwnServer ? sv.id : undefined, true);
      if (coreLosesGame(state, damage) && scorable) free.push({ damage, clicks: 0, credits: c.isRezzed ? 0 : (getCardDefinition(c.cardCode).cost ?? 0), core: damage });
    }
  }
  const held = tags ?? state.runner.tags;
  const money = state.corp.credits + knownIncome(state, 'most');
  const hand = ownHand ? handUses(scoredRead(nextTurnRead(read), scored), own) : state.activePlayer === 'runner' ? handUses(scoredRead(read, scored), certainHandCards(state, 'corp')) : [];
  let picked = affordable(free, [...clicked, ...hand], nextClicks(state), money, ownHand ? held : undefined);
  if (ownHand && state.activePlayer === 'corp' && state.corp.clicks > 0) {
    const now = affordable([], [...clicked, ...handUses(scoredRead(read, scored), own)], state.corp.clicks, state.corp.credits, held);
    if (damageOf(now) > damageOf(picked)) picked = now;
  }
  // The Runner pays off the biggest payable hits first
  const ordered = paidFirst(picked);
  entries.set(key, ordered);
  return ordered;
}

/** The core damage among a card's own-turn `damage` (CardAI corpTurnCore): all of it, or none. */
const coreOf = (code: string, damage: number): number | undefined => (CARDS[code]?.corpTurnCore ? damage : undefined);

/**
 * Whether `k` more core damage loses the Runner the game: its maximum hand size goes below 0, a flatline at its discard
 * step (rule 1.7.2b; valueModel runnerFlatlinesAtDiscard on the board after). The one test of it: coreStep prices the
 * step as the game, flatlineOdds a certain core hit on the Corp's next turn as a sure flatline.
 */
export const coreLosesGame = (state: GameState, k: number): boolean => k > 0 && state.runner.handSizeLimit - k < 0;

/**
 * Whether a steal of the Runner's on its own turn can still come, or may have come without being on this board: a click
 * left or a run under way (5.2.7f), or a successful run the line added since the decision's root (runOutcome's board
 * carries the run's record, not what it stole; a run already under way at the root may end the same way). With none, every
 * run of the turn was really played and what it stole is in the score. Outside a decision (no root) the board can't tell,
 * so it counts as open.
 */
function ownStealOpen(state: GameState): boolean {
  if (state.activePlayer !== 'runner') return false;
  if (state.runner.clicks > 0 || state.activeRun) return true;
  const root = pricing().anchor?.root;
  if (!root || root.activeRun) return true;
  const landed = (s: GameState) => s.runsThisTurn.filter(r => r.successful).length;
  return landed(state) > (root.activePlayer === 'runner' && root.turnNumber === state.turnNumber ? landed(root) : 0);
}

/** The Corp's cards not yet scored, stolen or trashed faceup. */
function liveCorpCards(state: GameState): CardInstance[] {
  const gone = new Set([...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.runner.scoreArea].map(c => c.instanceId));
  return sideCards(state, 'corp').filter(c => !gone.has(c.instanceId));
}

/**
 * The most the threat level (1.17.1a) can be when the Corp's next turn plays a threat card, from public cards and the
 * Corp's decklist (RULE-HIDDEN-INFO): the threat now; the Corp scoring first (free in its paid-ability windows, 5.6.1b,
 * 5.6.2a) an installed card it can advance to an agenda's requirement with all but one of its next-turn clicks, worth
 * the most such an agenda is; and, on the Runner's turn, its own steal this turn of the deck's biggest agenda still live,
 * (or of the points flatlineOdds is weighing: pricing ownSteal), while one can still come or may be missing from the board (ownStealOpen). An upper bound on purpose: the score, and the
 * steal of a run the line added, are not on the boards the Runner prices (the walk's, runOutcome's).
 */
export function threatReach(state: GameState): number {
  const now = threatLevel(state);
  const agendas = liveCorpCards(state).map(c => cardDef(c)).filter(d => d.type_code === 'agenda');
  if (agendas.length === 0) return now;
  let reach = now;
  const advance = Math.max(0, nextClicks(state) - 1);
  for (const sv of Object.values(state.corp.servers)) {
    if (!sv.isRemote) continue;
    for (const c of sv.root) {
      const known = openInstalled(c) ? cardDef(c) : undefined;
      if (known && known.type_code !== 'agenda') continue;
      const can = (c.advancementCounters ?? 0) + advance;
      const points = Math.max(0, ...agendas.filter(a => (a.advancement_cost ?? 0) <= can).map(a => a.agenda_points ?? 0));
      reach = Math.max(reach, state.corp.score + points);
    }
  }
  if (ownStealOpen(state)) reach = Math.max(reach, state.runner.score + (pricing().ownSteal ?? Math.max(0, ...agendas.map(a => a.agenda_points ?? 0))));
  return reach;
}

/* Share of turns a hand slot lost to core damage holds a card the Runner would have kept (a named guess): the entry coreSlotUse. */

/** Worth of one of the Runner's hand slots for one turn. */
export const handSlotTurn = (state: GameState): number => P(K.coreSlotUse) * cardRate(state, 'runner', 'now');

/**
 * Worth of a hand slot lost to core damage for the rest of the game (rule 5.5.3b): its worth a turn over the turns left. The
 * damage clock reads the lower limit for the Corp's next turn only. Not at an effect's risk (perTurn): no card holds the
 * loss, so nothing can end it. The turns are the decision's: read on each board, a score inside the line would reprice
 * the core damage already taken. A price for good, once: a reader that counts turns itself reads handSlotTurn. Owner of
 * registry V19.
 */
export function coreSlotWorth(state: GameState): number {
  return handSlotTurn(state) * turnsLeft(pricing().anchor?.root ?? state);
}

/**
 * The maximum hand size the Runner starts at (rule 5.5.3a). handSlots and handSlotGain ask which slots are the starting
 * hand's, less core damage: not runner.handSizeLimit (valueModel.ts), which holds the slots cards add too, the priced
 * card's own among them once it is installed.
 */
const START_HAND = 5;

/**
 * Worth of the Runner's hand slots above a maximum hand size of `low` up to one of `high`: a slot of the starting hand is
 * worth its turns (coreSlotWorth), as the Corp's damage kills through it; a slot above it holds one card more, once.
 */
export function handSlots(state: GameState, low: number, high: number): number {
  const above = Math.max(0, high - Math.max(low, START_HAND));
  return (high - low - above) * coreSlotWorth(state) + above * handSlotTurn(state);
}

/**
 * Worth of a card's `n` hand slots more, over the hand size the core damage taken leaves: the first ones win back the slots
 * the board charges for core damage (evaluate: coreSlotWorth each), so the two add up to the hand size's own worth. A second
 * such card counts the same slots (named approximation).
 */
export function handSlotGain(state: GameState, n: number): number {
  const size = START_HAND - state.runner.coreDamage;
  return handSlots(state, size, size + n);
}

/** What the core damage taken adds to a card's `n` hand slots more: 0 with none taken, for a card that prices those slots itself. */
export const slotsWonBack = (state: GameState, n: number): number => handSlotGain(state, n) - n * handSlotTurn(state);

/**
 * What `k` more core damage costs the Runner beyond the cards it discards (damageWorth's), as its board prices the step
 * (rule 5.5.3b: each lowers the hand size for the rest of the game): the lost hand slots (handSlots, as evaluate
 * reads coreDamage and the cards that add hand size), the grip of `grip` cards (after the damage's own discards) at the lower hand size (handValue, the
 * board's count of a hand: a card over the limit is a filter or nothing), and the damage clock (evaluate's damageClock)
 * with the grip that stands against the Corp's damage (lifeGrip) capped at the lower hand size. Named approximation:
 * the grip by count in every frame and the clicks' price left out (the board's card-by-card hand and click price price
 * the plays, whose own core prices would ask this step again). A hand size below 0 is the lost game at the discard step
 * (rule 1.7.2b; runnerFlatlinesAtDiscard), a flatline here. `state` is the board as the damage leaves it (its clicks;
 * the walk passes its end's). Owner of core damage's price (registry V19).
 */
export function coreStep(state: GameState, k: number, grip = state.runner.grip.length): number {
  if (k <= 0) return 0;
  const limit = state.runner.handSizeLimit;
  if (coreLosesGame(state, k)) return logValue('damage', 'coreStep flatline', state, flatlineWorth(state), k, grip);
  const hand = handValue(grip, limit, actingSide() ?? 'runner') - handValue(grip, limit - k, actingSide() ?? 'runner');
  const life = lifeGrip(state, grip);
  const clock = flatlineWorth(state) * (flatlineOdds(state, Math.min(limit - k, life), true) - flatlineOdds(state, life, true));
  return logValue('damage', 'coreStep', state, handSlots(state, limit - k, limit) + hand + clock, k, grip);
}
