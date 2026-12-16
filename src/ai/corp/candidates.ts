import { CardInstance, GameAction, GameState, activePrompt, advancementRequirement, cardDef, sameNameUniques, getCardScript, getLegalActions, isLegalAction } from '../../core';
import { allInstalledCards, counters } from '../../core/engine/cardEffects';
import { evaluate, handValue, hqTrashCardsLoss } from '../evaluate';
import { resourceTrashHqCost } from '../../core/engine/actions/basic';
import { plan } from '../pricing';
import { ScoredAction } from '../agent';
import { type Intake, type Redecide, appendSlots, playKey, sameAction as samePlay } from '../plannerIntake';
import { answerPrompt, promptAnswers, simulate } from '../prompts';
import { serverHold } from './hold';
import { rezMoney } from './rezMoney';
import { HeldLine, isCorpMain, scoringRemote } from './lines';
import { Placement, PlacementReason, iceCount, icePaidAt, place, placedInstall, placementAction, placementOf, scoringShort } from './placement';
import { archivesWantsIce, rezAllowed } from './rez';
import { iceAdvanceValue } from './cardRules';
import { placedCounterWorth } from '../effectValues';
import { tally } from '../diagnostics';
import { allottedClicks } from '../nextTurnMoney';
import { rootAssetKeep } from '../cardValues';


/**
 * The Corp's ordinary move (Q7). Every main-phase action the Corp can take, each complete and at the server `place` gives it, in
 * an order of nine intent lines fixed from evidence, with a counted tie-break inside each line. No hand-set rank: inside
 * a line a candidate is ordered by an owner's output (serverHold, stake, rezMoney) or by the valuation model's own play
 * value (evaluate after the move, less before); the last key is always the instance id, so the order is total and
 * deterministic for a given state (it draws no rng of its own; a simulated play resolves on the state's rng).
 *
 *   1 a play gone if not made now (a resource trash while the Runner is tagged, rule 5.2.6)
 *   2 ice that improves the hold count on a server at stake (a stake loss, or the scoring remote while it does not hold:
 *     the ice redirect's question), paid for
 *   3 an agenda installed or advanced behind a server that holds (and a score)
 *   4 every other play, by the model's play value
 *   5 a purge (rule 5.2.6h)
 *   6 ice that changes no count, paid for (plan.iceOffers: on a server that does not hold first)
 *   7 draw (while the Corp holds fewer cards it can use than clicks to use them) or credit (rule 5.2.6a)
 *   8 a build pair: ice into a new remote with an agenda or asset in HQ to go behind it, paid for
 *   9 an agenda into a server that does not hold
 *
 * Behind all nine and ending the turn, in the same order among themselves: a move that leaves fewer credits than
 * rezMoney's keep (1.5), ice the Corp could not also rez (its install cost, rule 8.5.11a, and its rez cost leave less
 * than keep), and a play whose whole value is on the board (an operation, ability, trash or dead purge, or an asset or
 * upgrade install that trashes a root card, rule 8.5.6a) that the model values at or below the credits its clicks would
 * take instead (addendum 03:58Z, P3 b). These are order keys, not filters: the
 * look-ahead still sees them; with no look-ahead they are never played, since a credit is always there.
 *
 * Reads only the state it is given (10.2.2a); the deciding Corp gives it its own view (turnPlanner.ts corpDecisionView:
 * R&D's order, the Runner's unseen grip and the rng a guess), the rollouts and the reply's Corp their playout's deal.
 */

export interface Candidate {
  action: GameAction;
  /** The intent line, 1 to 9. */
  line: number;
  /** Fails a condition (below keep, ice not paid for, a play below a credit): sorts after every line and ending the turn. */
  behind: boolean;
  /** The tie-break inside the line, lowest first (owner outputs and play values only). */
  keys: number[];
  /** The card the move installs, plays or uses (the planner's "two placements of one card" cap). */
  card?: string;
  /** A support play, or an install that trades a root card, the credit test filed behind (plannerIntake's support slot; see supportPlay). */
  support?: boolean;
  /** A support play wherever the order files it (supportPlay; plan.supportSlot): what turnPlanner.ts's RD1 compares. */
  effect?: boolean;
  /** Ice at the scoring remote while it does not hold (placement.ts scoringShort): plannerIntake's 'remote' slot (plan.iceOffers). */
  scoringIce?: boolean;
}

export interface CandidateOptions {
  /** The held two-turn line (place reads it). */
  held: HeldLine | null;
  /** The free-action guard has run out (loop safety): moves that spend no click are left out. */
  freeExhausted: boolean;
}

const typeOf = (c: CardInstance | undefined) => (c ? cardDef(c).type_code : undefined);
const idNum = (id: string | undefined) => Number((id ?? '').replace(/\D/g, '')) || 0;
const cardIdOf = (a: GameAction): string | undefined => ('cardInstanceId' in a ? (a.cardInstanceId as string | undefined) : undefined);
type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string; asNewRemote?: boolean; faceUp?: boolean; trashFirst?: string[] };
const isInstall = (a: GameAction): a is Install => a.type === 'INSTALL_CARD';

/**
 * A support play: an operation, an ability or an advance on a card other than an agenda, other than money the Corp
 * already plays by its own rules (Q6's moneyPick, F136's moneyClick): a play whose one step (`after`, its prompts
 * answered) changes nothing on this board but the played card itself and gains credits, with no click gained. Judged by what
 * the play does here, not by its econ tag, so an econ-tagged card with another mode in use (Key Performance
 * Indicators' install, Humanoid Resources' draw) is support. Its worth is often past the one step the order values
 * (counters, clicks, a card fetched, an asset's use after its rez), so the credit test files it behind and the planner's
 * support slot plays it out.
 */
export function supportPlay(state: GameState, a: GameAction, after: GameState): boolean {
  if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY' && a.type !== 'ADVANCE_CARD') return false;
  // A scored agenda's ability too (Next Big Thing, Oracle Thinktank)
  const card = state.corp.hq.find(c => c.instanceId === a.cardInstanceId) ?? findInstalled(state, a.cardInstanceId) ?? state.corp.scoreArea.find(c => c.instanceId === a.cardInstanceId);
  if (!card || (a.type === 'ADVANCE_CARD' && typeOf(card) === 'agenda')) return false;
  if (a.type === 'ADVANCE_CARD' || boardBesidesMoney(state, card.instanceId) !== boardBesidesMoney(after, card.instanceId)) return true;
  // The board is unchanged: support only if it gave clicks (Nanomanagement) or waits on a choice; otherwise money, or a
  // play that does nothing here (Neurospike before a score), which stays out of the slot until it does something
  return after.corp.clicks > state.corp.clicks || !!activePrompt(after);
}

/**
 * A play that does nothing here: an operation or ability whose one step (`after`, its prompts answered) gains no credits
 * or clicks and changes nothing on this board but advancement counters (boardBesidesMoney without them), and those
 * counters are worth nothing where they land by their owner (placedCounterWorth on the board before: ice whose counters
 * change no break cost or threshold, a card whose counters do nothing). Not offered in the order, as a second copy of an
 * active unique is not: it spends a click, its cost and the card for nothing, so only reply noise or the line after it
 * could pick it (Seamless Launch on ice with agendas waiting in HQ). Agendas, counter ice and a facedown root card (a
 * bluff) keep a price above 0 and stay. Every placer at once: Seamless Launch, Flood the Market, Key Performance
 * Indicators, The Holo Man's ability, ...
 */
export function placesNothing(state: GameState, a: GameAction, after: GameState): boolean {
  if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY') return false;
  if (activePrompt(after) || after.corp.credits > state.corp.credits || after.corp.clicks > state.corp.clicks) return false;
  if (boardBesidesMoney(state, a.cardInstanceId, false) !== boardBesidesMoney(after, a.cardInstanceId, false)) return false;
  let placed = false;
  let worth = 0;
  for (const card of allInstalledCards(state)) {
    if (card.instanceId === a.cardInstanceId) continue;
    const now = findInstalled(after, card.instanceId);
    const added = (now?.advancementCounters ?? 0) - card.advancementCounters;
    if (added <= 0) continue;
    placed = true;
    worth += placedCounterWorth(state, card, added);
  }
  return placed && worth <= 0;
}

/**
 * The board as a support play can change it, leaving out the Corp's credits and clicks and the played card (where it
 * went, its hosted credits): installed cards with their rez state and counters, HQ, R&D, Archives, the score areas,
 * bad publicity, and the Runner's credits, tags, grip, rig and damage. `advancement` false: advancement counters left out.
 */
function boardBesidesMoney(state: GameState, played: string, advancement = true): string {
  const ids = (cards: CardInstance[]) => cards.filter(c => c.instanceId !== played).map(c => c.instanceId).join();
  const installed = Object.values(state.corp.servers).map(v => `${v.id}:${[...v.root, ...v.ice].filter(c => c.instanceId !== played).map(c => `${c.instanceId}${c.isRezzed ? 'r' : ''}${advancement ? c.advancementCounters : ''}${JSON.stringify(c.tokens)}`).join(',')}`);
  const { corp, runner } = state;
  const rig = Object.values(runner.rig ?? {}).flat() as CardInstance[];
  return [installed.join('|'), ids(corp.hq), ids(corp.rd), ids([...corp.archives.faceUp, ...corp.archives.faceDown]), ids(corp.scoreArea), corp.badPublicity, runner.credits, runner.tags, runner.grip.length, ids(rig), runner.coreDamage, runner.scoreArea.length].join('#');
}

/** How many of the Corp's own prompts a valued play follows (as the old playScore did; carried number, registry). */
const RESOLVE_STEPS = 3;

/** The board after the Corp's move with its own prompts answered (Predictive Planogram, Seamless Launch), or null. */
function resolved(state: GameState, action: GameAction): GameState | null {
  let after = simulate(state, action);
  for (let i = 0; after && i < RESOLVE_STEPS && activePrompt(after)?.side === 'corp'; i++) {
    // The last step is not answered when it is a pick that only opens the picked card's install question (Top-Down
    // Solutions' and Humanoid Resources' second pick): its install falls past the three steps, and the pick alone
    // leaves the card in HQ, so no answer moves what the order reads (play value, credits, clicks)
    if (i === RESOLVE_STEPS - 1 && opensInstallOnly(after)) break;
    const next = simulate(after, answerPrompt(after, 'corp'));
    if (!next) break;
    after = next;
  }
  return after;
}

/**
 * Whether `board`'s Corp prompt is a card pick whose answer only asks where to install the picked card (askCorpInstall:
 * the same source's install question naming that card), read on its first answer that names a card.
 */
function opensInstallOnly(board: GameState): boolean {
  const p = activePrompt(board);
  if (p?.kind !== 'effect_cards') return false;
  const pick = promptAnswers(board, 'corp').find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds.length === 1);
  if (pick?.type !== 'RESOLVE_PROMPT' || pick.choice.kind !== 'effect_cards') return false;
  const next = activePrompt(simulate(board, pick) ?? board);
  return !!next && next.id !== p.id && next.side === 'corp' && next.kind === 'effect_choice' && !!next.source.data?.install && next.source.data.cardId === pick.choice.cardInstanceIds[0] && next.source.instanceId === p.source.instanceId;
}

/** Ice the Corp can install and still rez within keep (rule 8.5.11a: 1 credit per ice already protecting the server). */
function icePaid(state: GameState, card: CardInstance, a: Install, keep: number): boolean {
  const server = a.asNewRemote || !a.targetServerId ? null : state.corp.servers[a.targetServerId];
  return icePaidAt(state, card, server ? server.ice.length : 0, keep);
}

/** The server a just-installed card sits in after `after`. */
const serverOfCard = (s: GameState, id: string) => Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === id) || v.ice.some(c => c.instanceId === id))?.id;

/** Corp turns until an agenda can be scored (advancements short against this turn's clicks and credits, then full turns). */
function turnsToScore(state: GameState, agenda: CardInstance, clicksUsed: number): number {
  const short = Math.max(0, advancementRequirement(state, agenda) - agenda.advancementCounters);
  const now = Math.max(0, Math.min(state.corp.clicks - clicksUsed, state.corp.credits));
  if (short <= now) return 0;
  return Math.ceil((short - now) / Math.max(1, allottedClicks(state, 'corp')));
}

const legalOr = (state: GameState, a: Install, otherwise: Install): Install => (isLegalAction(state, a) ? a : otherwise);

/** The rules of place that move a proposal elsewhere; each is a proposer: the proposal stays offered. */
const MOVERS: readonly PlacementReason[] = ['centralIce', 'iceRedirect', 'assetPartner', 'fallback'];

/**
 * The destinations `place` gives a card's installs, each offered (a rule that picks over the look-ahead is deleted or
 * listed as a debt). A rule that moved the proposal (MOVERS) offers its
 * destination beside the unmoved proposal; the look-ahead judges between them, within the intake's 2-a-card cap
 * (plannerIntake, by the order's play value).
 */
function placedInstalls(state: GameState, card: CardInstance, installs: Install[], held: HeldLine | null): { action: Install; placement: Placement }[] {
  const seen = new Map<string, { action: Install; placement: Placement }>();
  const offer = (action: Install, placement: Placement) => {
    const key = JSON.stringify(placementAction(card, placement));
    if (!seen.has(key)) seen.set(key, { action, placement });
  };
  // plan.corpDebts.placementRules (B0/B4, an L-48 debt): the counted rule's destination alone, and no unmoved proposal;
  // off: every proposal offered. Under plan.iceOffers ice is out of the debt (F279) but for centralIce: a counted line's
  // step and the central-first rule stand alone
  const rules = plan().corpDebts.placementRules;
  const ice = plan().iceOffers && typeOf(card) === 'ice';
  const LINES: readonly PlacementReason[] = ['scoreLine', 'assetCover'];
  let counted: { action: Install; placement: Placement } | undefined;
  for (const from of installs) {
    const p = place(state, card, { from, held: held ? structuredClone(held) : null });
    if (!p.length) continue;
    const placement = p[0];
    // An asset line (assetCover) is begun from the asset's own install. The ice pair: Q5 (scoreInTwoPick) plays its ice
    // first, so the candidate stays the asset's own install. The waiting form (no pairWith: the asset at the iced remote
    // that waits, or a held asset line's next step, the same move) is one install, so the candidate is that install, the
    // move the Corp makes; Q5 begins no line from it (its target is iced). A placed install the engine refuses keeps the
    // asset's own install (bundle P fix 2, AI-ASSET-COVER-PLANNER-MISMATCH)
    const clean = placement.reason !== 'assetCover' ? placedInstall(from, placement) : placement.pairWith ? from : legalOr(state, placedInstall(from, placement), from);
    offer(clean, placement);
    // Central ice before remote ice (Jeff's rule, placement.ts centralIce) stays the card's one offer under the debt
    if (ice && (LINES.includes(placement.reason) || (rules && placement.reason === 'centralIce'))) counted ??= { action: clean, placement };
    else if (rules && !ice) counted ??= placement.reason !== 'pick' && placement.reason !== 'fallback' ? { action: clean, placement } : undefined;
    else if (!rules && MOVERS.includes(placement.reason)) offer(from, placementOf(from, 'pick'));
  }
  if (counted) return [counted];
  // plan.iceOffers (F279, #107: five ice on the scoring remote, HQ and R&D at one each): HQ, R&D and the scoring remote
  // are always offered beside place's destinations, and the look-ahead weighs them (plannerIntake keeps the scoring remote's)
  if (ice && seen.size) {
    const scoring = scoringRemote(state)?.id;
    for (const a of installs) if (!a.asNewRemote && (a.targetServerId === 'hq' || a.targetServerId === 'rd' || a.targetServerId === scoring)) offer(a, placementOf(a, 'pick'));
  }
  return [...seen.values()];
}

/**
 * The servers the order offers an install of the ice `card` at (placedInstalls over its legal installs; 'new' for a new
 * remote), read by the price of an ice in R&D (corpPorts.iceServers, handValues.ts placedIce). A deck card is
 * asked as if drawn into HQ; a board off the main phase (a prompt or run open, the Runner's turn) as the main phase the
 * Corp next acts in, with a click. Empty when no install is offered (a counted line takes the click, or none is legal).
 */
export function offeredIceServers(state: GameState, card: CardInstance): string[] {
  const corp = state.corp;
  let view = corp.hq.some(c => c.instanceId === card.instanceId) ? state : { ...state, corp: { ...corp, hq: [...corp.hq, card], rd: corp.rd.filter(c => c.instanceId !== card.instanceId) } };
  if (!isCorpMain(view) || view.corp.clicks <= 0) {
    view = { ...view, activePlayer: 'corp', phase: 'corp_turn', activeRun: null, pendingPrompts: [], turnStep: null, priority: null, corp: { ...view.corp, clicks: Math.max(1, view.corp.clicks) } } as GameState;
  }
  const installs = getLegalActions(view, 'corp').filter((a): a is Install => isInstall(a) && a.cardInstanceId === card.instanceId);
  return [...new Set(placedInstalls(view, card, installs, null).map(p => p.placement.server))];
}

/**
 * The candidate moves at a Corp main-phase decision, in order (see the file comment). `legal` is the engine's list.
 */
export function corpCandidates(state: GameState, legal: GameAction[], opts: CandidateOptions): Candidate[] {
  const corp = state.corp;
  const keep = rezMoney(state).keep;
  const before = evaluate(state, 'corp');
  const afterOf = (a: GameAction) => simulate(state, a);
  /**
   * An agenda install over an agenda or asset in the root (rule 8.5.6a trashes it), not offered under
   * plan.corpDebts.placementRules. Over an asset it is offered under plan.assetRootOpen, which prices that remote as open
   * to the next agenda at the asset's worth (iceValues.ts serverStake, handValues.ts playedWorth): the order offers what
   * the board counts on, and the look-ahead prices the trade.
   */
  const closed = plan().assetRootOpen ? ['agenda'] : ['agenda', 'asset'];
  const overRoot = (a: GameAction) => plan().corpDebts.placementRules && a.type === 'INSTALL_CARD' && !!a.targetServerId && !!corp.servers[a.targetServerId]?.root.some(c => closed.includes(typeOf(c) ?? ''));
  const value = (a: GameAction) => {
    const after = resolved(state, a);
    return after ? { after, v: evaluate(after, 'corp') - before, clicks: corp.clicks - after.corp.clicks } : null;
  };
  const credit = legal.find(a => a.type === 'GAIN_CREDIT');
  const creditValue = credit ? value(credit)?.v ?? 0 : 0;
  const out: Candidate[] = [];
  const add = (c: Candidate) => out.push(c);

  /**
   * A play: lines 1, 4, 5. Behind when it leaves less than keep, or (`creditTest`) its value is not above the credits its
   * clicks would take. The credit test is for plays whose whole value is on the board once played (operations,
   * abilities, trashes, a dead purge); an asset or upgrade install, or a rez, pays later and is ordered by its play value
   * without it. `creditTest` may ask the board the play leaves (an install that trades a root card, rootTraded): a trade
   * the test files behind is the planner's support slot's to play out, as a support play's (its worth can come after its
   * rez and use: Spin Doctor over an agenda, then its shuffle back into R&D), and the order's continuation skips it.
   */
  const play = (a: GameAction, line: number, creditTest: boolean | ((after: GameState) => boolean) = true, extra = 0) => {
    const r0 = value(a);
    if (!r0) return;
    // A play whose whole effect is advancement counters worth nothing where they land is not offered (placesNothing)
    if (placesNothing(state, a, r0.after)) return;
    const r = { ...r0, v: r0.v + extra };
    if (r.clicks <= 0 && opts.freeExhausted) return;
    const tested = typeof creditTest === 'function' ? creditTest(r.after) : creditTest;
    const trade = typeof creditTest === 'function' && tested;
    const byCredit = tested && r.v <= Math.max(0, r.clicks) * creditValue;
    const belowKeep = r.after.corp.credits < keep && r.after.corp.credits < corp.credits;
    const effect = plan().supportSlot && supportPlay(state, a, r.after);
    add({ action: a, line, behind: byCredit || belowKeep, keys: [-r.v, idNum(cardIdOf(a))], card: cardIdOf(a), ...(effect ? { effect } : {}), ...((effect || trade) && byCredit && !belowKeep ? { support: true } : {}) });
  };

  // Installs, grouped by card so each card gets place's destinations
  const installsByCard = new Map<string, Install[]>();
  const faceUp: { a: Install; card: CardInstance }[] = [];
  for (const a of legal) {
    if (!isInstall(a)) continue;
    // BANGUN's faceup agenda installs: an agenda candidate like the facedown one at the same server, ordered just
    // after it (the look-ahead prices the tag and damage).
    // Any other faceup install (Sacrifice Zone Expansion's only form, rule 3.2.3a) is a play the look-ahead prices
    if (a.faceUp) {
      const card = corp.hq.find(c => c.instanceId === a.cardInstanceId);
      if (card && typeOf(card) === 'agenda') faceUp.push({ a, card });
      else if (card) play(a, 4, false);
      continue;
    }
    (installsByCard.get(a.cardInstanceId) ?? installsByCard.set(a.cardInstanceId, []).get(a.cardInstanceId)!).push(a);
  }

  for (const a of legal) {
    switch (a.type) {
      case 'END_TURN':
      case 'START_TURN':
        // After the nine lines and before the group behind them: a move that fails its condition is never played over
        // ending the turn (or starting it, after the turn-start rezzes worth making, rule 5.6.1b)
        add({ action: a, line: 10, behind: false, keys: [], card: undefined });
        break;
      case 'INSTALL_CARD':
        break;
      case 'TRASH_RESOURCE': {
        // plan.hqTrashCost (moved from the ranking's trashScore): the board took the HQ cards a resource's trash cost
        // (Sebastião Souza Pessoa, Manuel Lattes de Moura) off at the flat worth of a card in hand; they are the Corp's
        // least useful cards, priced by hqTrashCardsLoss
        const resource = state.runner.rig.resources.find(c => c.instanceId === a.cardInstanceId);
        const k = resource ? resourceTrashHqCost(state, resource) : 0;
        const size = corp.hq.length;
        const extra = resource && k > 0 && plan().hqTrashCost ? handValue(size, corp.handSizeLimit, 'corp') - handValue(size - k, corp.handSizeLimit, 'corp') - hqTrashCardsLoss(state, resource) : 0;
        play(a, 1, true, extra);
        break;
      }
      case 'PLAY_OPERATION_OR_EVENT':
        // Petty Cash's first-click-only rule is the engine's, its worth the order's
        play(a, 4);
        break;
      case 'USE_ABILITY':
        play(a, 4);
        break;
      case 'PURGE_VIRUS':
        // A purge a card reacts to (purgeTriggered: the Entangler's trash) pays off past this step, so it is ordered by its
        // play value without the credit test; a purge of counters alone (rule 10.1.2) or a dead purge keeps it: the
        // counters' worth is on the board the step leaves, the Runner's next turn's counters counted (runs.ts botulusBreaks)
        play(a, 5, !purgeTriggered(state));
        break;
      case 'REZ_CARD': {
        if (state.activeRun) break;
        const card = Object.values(corp.servers).flatMap(v => v.root).find(c => c.instanceId === a.cardInstanceId);
        // Ice waits for a run (6.9.2b); a root card only in its window and while it is worth rezzing at all
        if (!card) break;
        // A second copy of an active unique card trashes the first (rule 10.1.1): not offered, not even behind
        if (sameNameUniques(state, card).length) break;
        const allowed = rezAllowed(state, card, keep);
        // In the window before the turn begins a no joins the group behind; elsewhere it is not offered
        if (!allowed && state.turnStep?.kind !== 'corp_turn_start') break;
        if (allowed) play(a, 4, false);
        else add({ action: a, line: 4, behind: true, keys: [0, idNum(a.cardInstanceId)], card: a.cardInstanceId });
        break;
      }
      case 'ADVANCE_CARD': {
        const card = findInstalled(state, a.cardInstanceId);
        if (!card) break;
        if (typeOf(card) === 'agenda') agendaMove(state, a, card, keep, add, afterOf);
        else {
          // An advance on an asset (registry row "an advance on an unknown asset"): the board's value of the click and
          // credit, plus what the counter is worth by its owner, which the board does not price (placedCounterWorth).
          // On ice the board prices the counter itself (iceValues.ts counteredCost, registry row "advancement counters on
          // ice"); plan.iceCounters off: the old extra (iceAdvanceValue)
          const server = Object.values(corp.servers).find(v => v.root.some(c => c.instanceId === card.instanceId));
          if (typeOf(card) === 'asset' && server) play(a, 4, true, placedCounterWorth(state, card));
          // Any advanceable ice
          else if (typeOf(card) === 'ice') play(a, 4, true, plan().iceCounters ? 0 : iceAdvanceValue(state, card));
        }
        break;
      }
      case 'SCORE_AGENDA': {
        // Scored first in line 3 (the look-ahead prices Dividends' counters)
        add({ action: a, line: 3, behind: false, keys: [-2, idNum(a.cardInstanceId)], card: a.cardInstanceId });
        break;
      }
      case 'DRAW_CARD':
      case 'GAIN_CREDIT':
        // Line 7 is added after the rest: its draw half counts the cards the other lines can use (below)
        break;
      default:
        play(a, 4);
    }
  }

  // plan.iceOffers: the scoring remote while it does not hold, asked once (plannerIntake's 'remote' slot)
  let short: string | null | undefined;
  const shortId = () => (short === undefined ? (short = plan().iceOffers ? scoringShort(state)?.id ?? null : null) : short);
  for (const [id, installs] of installsByCard) {
    const card = corp.hq.find(c => c.instanceId === id);
    if (!card) continue;
    for (const { action } of placedInstalls(state, card, installs, opts.held)) {
      const t = typeOf(card);
      if (t === 'ice') iceMove(state, action, card, keep, add, afterOf, shortId);
      // An agenda over an agenda or asset in the root trashes it (rule 8.5.6a): not offered while plan.corpDebts.placementRules
      // is on (B9, an L-48 debt); off: the look-ahead prices the loss
      else if (t === 'agenda') {
        if (!overRoot(action)) agendaMove(state, action, card, keep, add, afterOf);
      }
      // An asset or upgrade install that trashes a card from its root (rule 8.5.6a: another asset or agenda, a region, or
      // a root card the Corp chose to trash first) is a trade whose both halves the board prices: it takes the credit
      // test, so a trade worth no more than a credit click files behind and the order's continuation takes the click
      // instead; the look-ahead still weighs it as a first action through the support slot (plan.rootTrades)
      else play(action, 4, after => plan().rootTrades && rootTraded(state, action, after));
    }
  }

  for (const { a, card } of faceUp) if (!overRoot(a)) agendaMove(state, a, card, keep, add, afterOf, 1);
  // Line 7: draw while the Corp holds fewer cards it can use than clicks to use them, else a credit
  const draw = drawFirst(state, out);
  for (const a of legal) if (a.type === 'DRAW_CARD' || a.type === 'GAIN_CREDIT') add({ action: a, line: 7, behind: false, keys: [draw === (a.type === 'DRAW_CARD') ? 0 : 1], card: undefined });
  return sortCandidates(out);
}

/**
 * The order as the look-ahead's interface takes it: each candidate's score is its position (count down from the
 * length), which nothing reads as a value. A first candidate that is a resource trash while tagged keeps the planner's
 * tagFirst mark (plan.corpDebts.tagFirst, corp/core.ts; an L-48 debt).
 */
export function asRanked(state: GameState, list: Candidate[]): RankedCandidate[] {
  return list.map((c, i) => ({
    action: c.action,
    score: list.length - i,
    line: c.line,
    behind: c.behind,
    card: c.card,
    ...(c.support ? { support: true } : {}),
    ...(c.effect ? { effect: true } : {}),
    ...(c.scoringIce ? { scoringIce: true } : {}),
    ...(i === 0 && c.line === 1 && !c.behind && c.action.type === 'TRASH_RESOURCE' && state.runner.tags > 0 ? { tagFirst: true } : {}),
  }));
}

/** A candidate as the look-ahead takes it: the shared interface's action and position, with its line kept for the caps. */
export interface RankedCandidate extends ScoredAction {
  line: number;
  behind: boolean;
  card?: string;
  support?: boolean;
  effect?: boolean;
  scoringIce?: boolean;
}

const isRankedCandidate = (r: ScoredAction): r is RankedCandidate => typeof (r as Partial<RankedCandidate>).line === 'number';

/**
 * The planner's Corp intake: the first `k` of the full order, at most the first two placements of
 * one card and at most two candidates of one line (the next candidate in the order takes each freed slot); then the
 * candidates always in K, when they exist and are not in already, in its last places: the best agenda candidate (line 3,
 * else 9), the best build pair (line 8), (plan.supportSlot) the first support play the credit test filed behind and
 * (plan.iceOffers) the first ice at the scoring remote while it does not hold. `open` is the order as the planner filtered it (no turn end, nothing
 * dominated). Each returned entry says which slot brought it in, if one did. `pass` (F136, corpAI.ts plan): the
 * pass that takes a dead purge's place, or null where the purge is live.
 */
export function plannerIntake(open: ScoredAction[], k: number, pass?: (purge: RankedCandidate) => RankedCandidate | null): Intake {
  const list = open.filter(isRankedCandidate);
  const perLine = new Map<number, number>();
  const perCard = new Map<string, number>();
  const picked: ScoredAction[] = [];
  // plan.iceOffers: the card cap counts a card's placements only, so an ice offered at three servers leaves room for its
  // own play from HQ (Tree Line's trash for counters); off: every candidate of the card
  const placement = (c: RankedCandidate) => !plan().iceOffers || c.action.type === 'INSTALL_CARD';
  for (const c of list) {
    if (picked.length >= k) break;
    if ((perLine.get(c.line) ?? 0) >= 2) continue;
    if (c.card && placement(c) && (perCard.get(c.card) ?? 0) >= 2) continue;
    picked.push(c);
    perLine.set(c.line, (perLine.get(c.line) ?? 0) + 1);
    if (c.card && placement(c)) perCard.set(c.card, (perCard.get(c.card) ?? 0) + 1);
  }
  // F136: a purge the planner took in that would do nothing (`pass` gives null for a live one,
  // purgeLive) gives its place to the pass, after the caps, so no other candidate moves and no playout is added
  const at = picked.findIndex(c => c.action.type === 'PURGE_VIRUS');
  const swap = pass && at >= 0 ? pass(picked[at] as RankedCandidate) : null;
  if (swap) picked[at] = swap;
  const agenda = list.find(c => c.line === 3) ?? list.find(c => c.line === 9);
  const build = list.find(c => c.line === 8);
  // plan.supportSlot: the first support play the credit test filed behind (supportPlay), which the first K never reach
  const support = plan().supportSlot ? list.find(c => c.support && !picked.includes(c)) : undefined;
  // plan.iceOffers (F279): the first ice at the scoring remote while it does not hold, which the redirect used to make the only offer
  const remote = plan().iceOffers ? list.find(c => c.scoringIce) : undefined;
  return appendSlots(picked, [['agenda', agenda], ['build', build], ['support', support], ['remote', remote]]);
}

/** F136: a purge does something: an installed card holds a virus counter (rule 10.1.2, the cards cardEffects.ts
 * purgeVirusCounters clears) or reacts to it (a `virus_purged` trigger: Physarum Entangler, Heliamphora). */
export function purgeLive(state: GameState): boolean {
  return allInstalledCards(state).some(c => counters(c, 'virus') > 0) || purgeTriggered(state);
}

/** An installed card reacts to a purge (a `virus_purged` trigger: Physarum Entangler, Heliamphora). */
export function purgeTriggered(state: GameState): boolean {
  return allInstalledCards(state).some(c => !!getCardScript(c.cardCode)?.triggers?.virus_purged);
}

/**
 * F136: the pass, money clicks to the end of the turn, for one Corp decision (corpAI.ts plan).
 * `swap` is plannerIntake's `pass`: for a dead purge, the pass in its place, its own action object (recognised by identity,
 * never a mark on the action). `line` wraps a playout's Corp (corp/core.ts playoutLine): when the playout's first action is
 * the pass, its order is the money click and any score, and first and step stay the line's, so Q4/Q5 act on each pass
 * click as on any candidate's step. `picked` counts the pass picked. Each click is `moneyClick`'s.
 */
export function purgePass(state: GameState, ranked: ScoredAction[], dominated: Dominated) {
  let pass: GameAction | null = null;
  return {
    swap: (purge: RankedCandidate): RankedCandidate | null => {
      const money = purgeLive(state) ? null : moneyClick(state, ranked, dominated);
      if (money) tally('planner', 'passIn');
      return money ? { ...purge, action: (pass = { ...money }), card: undefined } : null;
    },
    line: <T extends { rank: (s: GameState) => ScoredAction[]; first: (s: GameState, a: GameAction) => void }>(held: T): T => {
      let passing = false;
      const first = (s: GameState, a: GameAction) => {
        passing = pass !== null && a === pass;
        held.first(s, a);
      };
      return { ...held, first, rank: (s: GameState) => (passing ? passRank(s, held.rank(s), dominated) : held.rank(s)) };
    },
    picked: (a: GameAction | null): GameAction | null => {
      if (pass !== null && a === pass) tally('planner', 'passPicked');
      return a;
    },
  };
}
type Dominated = (state: GameState, action: GameAction, ranked: ScoredAction[]) => boolean;

/** F136: the pass's click: the click-money ability that makes the basic credit the same click for fewer credits (the
 * planner's own test, turnPlanner.ts dominated, asked of each ability alone), else the basic credit; null without one. */
function moneyClick(state: GameState, ranked: ScoredAction[], dominated: Dominated): GameAction | null {
  const credit = ranked.find(r => r.score > -Infinity && r.action.type === 'GAIN_CREDIT');
  const ability = credit && ranked.find(r => r.score > -Infinity && r.action.type === 'USE_ABILITY' && dominated(state, credit.action, [r]));
  return (ability ?? credit)?.action ?? null;
}

/** F136: the order as the pass's playout reads it: a score (it costs no click, rule 7.1.1), then its money click. */
function passRank(state: GameState, ranked: ScoredAction[], dominated: Dominated): ScoredAction[] {
  const money = moneyClick(state, ranked, dominated);
  return ranked.filter(r => r.action.type === 'SCORE_AGENDA' || r.action === money);
}

/** The full order: the nine lines, then ending the turn, then the behind group in the same order, then each line's keys. */
export function sortCandidates(list: Candidate[]): Candidate[] {
  const rank = (c: Candidate) => (c.line === 10 ? 99 : c.behind ? 100 + c.line : c.line <= 7 ? c.line : 50 + c.line);
  return [...list].sort((a, b) => {
    const d = rank(a) - rank(b);
    if (d) return d;
    for (let i = 0; i < Math.max(a.keys.length, b.keys.length); i++) {
      const k = (a.keys[i] ?? 0) - (b.keys[i] ?? 0);
      if (k) return k;
    }
    return JSON.stringify(a.action) < JSON.stringify(b.action) ? -1 : JSON.stringify(a.action) > JSON.stringify(b.action) ? 1 : 0;
  });
}


/** Whether the install `a` took a card out of its server's root (rule 8.5.6a), `after` the board it leaves. */
function rootTraded(state: GameState, a: Install, after: GameState): boolean {
  const id = a.targetServerId;
  if (!id) return false;
  const left = new Set((after.corp.servers[id]?.root ?? []).map(c => c.instanceId));
  return (state.corp.servers[id]?.root ?? []).some(c => !left.has(c.instanceId));
}

const findInstalled = (state: GameState, id: string) => Object.values(state.corp.servers).flatMap(v => [...v.root, ...v.ice]).find(c => c.instanceId === id);

/** Lines 2, 6, 8: an ice install at its placement (see the file comment and the tie-break contract, spec 1.3). */
function iceMove(state: GameState, a: Install, card: CardInstance, keep: number, add: (c: Candidate) => void, afterOf: (a: GameAction) => GameState | null, short: () => string | null) {
  const paid = icePaid(state, card, a, keep);
  const cost = (a.asNewRemote || !a.targetServerId ? 0 : state.corp.servers[a.targetServerId]?.ice.length ?? 0) + (cardDef(card).cost ?? 0);
  const after = afterOf(a);
  if (!after) return;
  const id = idNum(card.instanceId);
  if (a.asNewRemote || !a.targetServerId) {
    const server = serverOfCard(after, card.instanceId);
    const margin = server ? serverHold(after, server, { when: 'runnerTurn', corpCredits: after.corp.credits }).margin : 0;
    const root = state.corp.hq.some(c => c.instanceId !== card.instanceId && ['agenda', 'asset'].includes(typeOf(c) ?? ''));
    add({ action: a, line: root ? 8 : 6, behind: !paid, keys: root ? [-margin, cost, id] : [0, -margin, cost, id], card: card.instanceId });
    return;
  }
  const count = iceCount(state, a, card, after);
  if (!count) return;
  const { loss, was, now } = count;
  const scoringIce = a.targetServerId === short() ? { scoringIce: true } : {};
  // R6 (countedRez): ice on Archives only while Archives is worth ice (the rez owner)
  const bare = a.targetServerId === 'archives' && !archivesWantsIce(state);
  if (count.staked) {
    // The fall in what the Runner can take: stake times entries (a server that comes to hold falls by its entries + 1)
    const fall = loss * (was.entries - now.entries + (now.holds && !was.holds ? 1 : 0));
    add({ action: a, line: 2, behind: !paid || bare, keys: [-fall, cost, -now.margin, id], card: card.instanceId, ...scoringIce });
  } else {
    // plan.iceOffers (F279): a server that does not hold first, where ice that changes no count this turn can count
    // once the Corp can rez it (the redirect's purpose, as an order key: the look-ahead and its rollouts still see the rest)
    const held = plan().iceOffers && now.holds ? 1 : 0;
    add({ action: a, line: 6, behind: !paid || bare, keys: [held, -loss, -(now.margin - was.margin), cost, id], card: card.instanceId, ...scoringIce });
  }
}

/** Lines 3 and 9: an agenda install or advance, by whether its server holds after the move (margin as an order key, never a veto). */
function agendaMove(state: GameState, a: GameAction, card: CardInstance, keep: number, add: (c: Candidate) => void, afterOf: (a: GameAction) => GameState | null, shown = 0) {
  const after = afterOf(a);
  if (!after) return;
  const server = serverOfCard(after, card.instanceId);
  const hold = server ? serverHold(after, server, { when: 'runnerTurn', corpCredits: after.corp.credits }) : null;
  const placed = findInstalled(after, card.instanceId) ?? card;
  const turns = turnsToScore(after, placed, 0);
  const below = after.corp.credits < keep && after.corp.credits < state.corp.credits;
  // An install over a root asset (plan.assetRootOpen) trashes it (rule 8.5.6a): the asset's keep is a cost against the
  // server's hold margin, so an overwrite ranks behind an open remote that holds about as well
  const trashed = a.type === 'INSTALL_CARD' && a.targetServerId ? rootAssetKeep(state.corp.servers[a.targetServerId]?.root ?? []) : 0;
  add({ action: a, line: hold?.holds ? 3 : 9, behind: below, keys: [turns, -(hold?.margin ?? 0) + trashed, -(cardDef(card).agenda_points ?? 0), shown, idNum(card.instanceId)], card: card.instanceId });
}

/**
 * Line 7's condition: draw while the Corp holds fewer cards it can use now than the clicks after this one to
 * use them, and HQ is under its hand size (4.3.6); otherwise a credit. A card it can use is a card in HQ with a
 * candidate in lines 1 to 6 that is not in the behind group: one whose only moves are
 * a build (8) or an open agenda (9) does not count. Counts only.
 */
function drawFirst(state: GameState, out: Candidate[]): boolean {
  const hq = new Set(state.corp.hq.map(c => c.instanceId));
  const usable = new Set(out.filter(c => c.line <= 6 && !c.behind && c.card && hq.has(c.card)).map(c => c.card)).size;
  return state.corp.hq.length < state.corp.handSizeLimit && usable < state.corp.clicks - 1;
}

/**
 * The Corp's re-decide of a remembered step (build 1, plan.supportSlot; RD1), read by turnPlanner.ts planTurn: a remembered
 * step is decided afresh where the order marks a support play (`effect`, supportPlay) that was none at the decision that
 * made the plan (a score, an install or a draw since made it one: Neurospike after a score, Flood after an install, an op
 * drawn mid-turn). The fresh pick replaces the step only when it is a support play; otherwise the remembered step and the
 * rest of its line stand, and the play counts as seen. A capped search's support pick is taken too.
 */
export function corpRedecide(ranked: ScoredAction[]): Redecide {
  const effect = (r: ScoredAction) => !!(r as { effect?: boolean }).effect;
  return {
    open: seen => plan().supportSlot && !!seen && ranked.some(r => effect(r) && !seen.has(playKey(r.action))),
    take: best => ranked.some(r => effect(r) && samePlay(r.action, best)),
    seen: () => new Set(ranked.filter(effect).map(r => playKey(r.action))),
    tally: { open: 'supportEnabled', taken: 'supportEnabledTaken' },
    standsOffered: true,
  };
}
