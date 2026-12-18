import { CardInstance, GameAction, GameState, activePrompt, advancementRequirement, cardDef, sameNameUniques, getCardScript, getLegalActions } from '../../core';
import { allInstalledCards, counters, trashCost } from '../../core/engine/cardEffects';
import { evaluate, handValue, hqRunBreach, hqTrashCardsLoss, rootAssetKeep } from '../evaluate';
import { resourceTrashHqCost } from '../../core/engine/actions/basic';
import { plan } from '../pricing';
import { ScoredAction } from '../agent';
import { answerPrompt, promptAnswers, simulate } from '../prompts';
import { rezMoney } from './rezMoney';
import { HeldLine, isCorpMain, scoringRemote } from './lines';
import { GameplanGoal, Placement, corpAssetRoots, countedPlace, coverOf, gameplanGoal, iceCount, icePaidAt, place, placedInstall, placementAction, placementOf, runnerTurnHold, scoringShort } from './placement';
import { archivesWantsIce, rezAllowed } from './rez';
import { placedCounterWorth, runSuccess, stealOdds } from '../effectValues';
import { tally } from '../diagnostics';
import { allottedClicks, nextTurnClicks } from '../nextTurnMoney';
import { stealWins } from '../valueModel';
import { stake, stealPrice } from './pools';


/**
 * The Corp's ordinary move (Q7): the gameplan order. Every main-phase action the Corp can take, each complete, every
 * legal install at its own server (a counted line's step at the line's: placedInstalls), in sections fixed from evidence
 * (brief fixes/corp-gameplan-1217 rev 6, step 0's V1 order), with a counted tie-break inside each section. No hand-set
 * rank: inside a section a candidate is ordered by an owner's output (serverHold, stake, rootAssetKeep, rezMoney) or by
 * the valuation model's own play value (evaluate after the move, less before); the last key is always the instance id,
 * so the order is total and deterministic for a given state (it draws no rng of its own; a simulated play resolves on
 * the state's rng). The sections, in order (SECTIONS; the brief's numbers in brackets):
 *
 *   gone          [1] a play gone if not made now (a resource trash while the Runner is tagged, rule 5.2.6)
 *   score         [1] a score (it costs no click, rule 7.1.1)
 *   bareCentral   [4] with no agenda in HQ: ice on HQ or R&D with no ice that can stop a Runner (coverOf 0), or on
 *                 Archives while Archives is worth ice (archivesWantsIce), the larger stake first; always: ice that
 *                 changes the hold count of HQ or R&D while one run there takes the points that win the Runner the game
 *                 (stealWins)
 *   agenda        [3] an agenda installed or advanced where it is safe: its server holds, or (an install) the Runner's
 *                 chance to steal it there (stealOdds) is below an HQ agenda's chance to be taken on the Runner's next turn,
 *                 from HQ or after the hand-size discard from Archives (hqAgendaRisk), so the agenda leaves HQ before
 *                 more ice goes on the scoring remote (brief rev 7)
 *   scoringRemote [2] ice on the scoring remote while it does not hold (scoringShort), whatever the count says this
 *                 turn; with no scoring remote, ice into a new remote with an agenda or asset in HQ to go behind it.
 *                 While an agenda waits in HQ this is one rank for ice by what it protects (iceProtects: ice follows the
 *                 stake, Jeff 12-18): the bare centrals, the scoring remote (or the new one) and a bare asset remote whose
 *                 first ice takes away the Runner's paid trash (trashOpen)
 *   assetIce      [5] once the scoring remote holds: ice that makes a remote holding an asset come to hold, the
 *                 asset's keep first (rootAssetKeep)
 *   play          [6] every other play, by the model's play value; an asset into the scoring remote's root while an
 *                 agenda waits in HQ files behind
 *   purge         a purge (rule 5.2.6h)
 *   holdIce       [7] ice that changes a hold count (more entries stopped, or the server comes to hold)
 *   paidIce       [7b] ice that changes no count, paid for: a server that does not hold first
 *   money         [8] draw (while the Corp holds fewer cards it can use than clicks to use them) or credit (5.2.6a)
 *   openAgenda    [9] an agenda into a server that does not hold
 *   end           ending (or starting) the turn
 *
 * Behind all of them and ending the turn, in the same order among themselves: a move that leaves fewer credits than
 * rezMoney's keep (1.5), ice the Corp could not also rez (its install cost, rule 8.5.11a, and its rez cost leave less
 * than keep), and a play whose whole value is on the board (an operation, ability, trash or dead purge, or an asset or
 * upgrade install that trashes a root card, rule 8.5.6a) that the model values at or below the credits its clicks would
 * take instead (addendum 03:58Z, P3 b). These are order keys, not filters: the
 * look-ahead still sees them; with no look-ahead they are never played, since a credit is always there. Each candidate
 * keeps its intent line (1 to 9, 10 ending the turn) for the intake's caps, logs and tests.
 *
 * Reads only the state it is given (10.2.2a); the deciding Corp gives it its own view (turnPlanner.ts corpDecisionView:
 * R&D's order, the Runner's unseen grip and the rng a guess), the rollouts and the reply's Corp their playout's deal.
 */

/** The gameplan order's sections, in order (see the file comment). */
export const SECTIONS = ['gone', 'score', 'bareCentral', 'agenda', 'scoringRemote', 'assetIce', 'play', 'purge', 'holdIce', 'paidIce', 'money', 'openAgenda', 'end'] as const;
export type Section = (typeof SECTIONS)[number];
const sectionRank = (section: Section) => SECTIONS.indexOf(section);

export interface Candidate {
  action: GameAction;
  /** The intent line, 1 to 9 (10: ending the turn); kept for the intake's caps, logs and tests. */
  line: number;
  /** The candidate's section of the order (set at filing; sectionOf by default): the order sorts by it, then by `keys`. */
  section: Section;
  /** Fails a condition (below keep, ice not paid for, a play below a credit): sorts after every line and ending the turn. */
  behind: boolean;
  /** The tie-break inside the line, lowest first (owner outputs and play values only). */
  keys: number[];
  /** The card the move installs, plays or uses (the planner's "two placements of one card" cap). */
  card?: string;
  /** A support play, or an install that trades a root card, the credit test filed behind (plannerIntake's support slot; see supportPlay). */
  support?: boolean;
  /** A support play wherever the order files it (supportPlay): what turnPlanner.ts's RD1 compares. */
  effect?: boolean;
  /** A money play in the play section: an operation or ability that leaves more credits and does no more (plannerIntake's money slot). */
  econ?: boolean;
}

export interface CandidateOptions {
  /** The held two-turn line (place reads it). */
  held: HeldLine | null;
  /** The free-action guard has run out (loop safety): moves that spend no click are left out. */
  freeExhausted: boolean;
}

/** A candidate as a line files it: its section is the line's (sectionOf) unless it names one (ice, a score). */
type Filed = Omit<Candidate, 'section'> & { section?: Section };

/** The section of a play by its line: 1 gone now, 3 an agenda that holds, 4 a play, 5 a purge, 7 money, 9 an open agenda, 10 the turn's end. */
const LINE_SECTION: Record<number, Section> = { 1: 'gone', 3: 'agenda', 4: 'play', 5: 'purge', 7: 'money', 9: 'openAgenda', 10: 'end' };
const sectionOf = (c: Filed): Section => c.section ?? LINE_SECTION[c.line];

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

/** `f`'s value, asked on the first call only. */
function once<T>(f: () => T): () => T {
  let done = false;
  let v: T;
  return () => (done ? v : ((done = true), (v = f())));
}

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

/**
 * The installs of `card` the order offers: every legal install at its own server (the gameplan fold: the order's sections
 * rank where a card goes, no rule moves a proposal), but where a counted line places it (placement.ts countedPlace: a
 * two-turn line's step). A counted line that takes the click with another step, or place's veto (B2),
 * offers none of that install.
 */
function placedInstalls(state: GameState, card: CardInstance, installs: Install[], held: HeldLine | null): { action: Install; placement: Placement }[] {
  const seen = new Map<string, { action: Install; placement: Placement }>();
  const offer = (action: Install, placement: Placement) => {
    const key = JSON.stringify(placementAction(card, placement));
    if (!seen.has(key)) seen.set(key, { action, placement });
  };
  for (const from of installs) {
    const p = countedPlace(state, card, { from, held: held ? structuredClone(held) : null });
    if (!p) {
      offer(from, placementOf(from, 'pick'));
      continue;
    }
    if (!p.length) continue;
    offer(placedInstall(from, p[0]), p[0]);
  }
  return [...seen.values()];
}

/**
 * The servers an ice's install goes to by place's rules ('new' for a new remote), read by the price of an ice in R&D
 * (corpPorts.iceServers, handValues.ts placedIce). Kept as the order offered them before the gameplan fold (brief rev 6:
 * the price does not move in part A): a counted line's or the central-first rule's server alone; otherwise place's
 * destinations, then HQ, R&D and the scoring remote. A deck card is asked as if drawn into HQ; a board off the main phase
 * (a prompt or run open, the Runner's turn) as the main phase the Corp next acts in, with a click. Empty when no install
 * is offered (a counted line takes the click, or none is legal).
 */
export function offeredIceServers(state: GameState, card: CardInstance): string[] {
  const corp = state.corp;
  let view = corp.hq.some(c => c.instanceId === card.instanceId) ? state : { ...state, corp: { ...corp, hq: [...corp.hq, card], rd: corp.rd.filter(c => c.instanceId !== card.instanceId) } };
  if (!isCorpMain(view) || view.corp.clicks <= 0) {
    view = { ...view, activePlayer: 'corp', phase: 'corp_turn', activeRun: null, pendingPrompts: [], turnStep: null, priority: null, corp: { ...view.corp, clicks: Math.max(1, view.corp.clicks) } } as GameState;
  }
  const installs = getLegalActions(view, 'corp').filter((a): a is Install => isInstall(a) && a.cardInstanceId === card.instanceId);
  const placed = installs.flatMap(from => place(view, card, { from, held: null }).slice(0, 1));
  const counted = placed.find(p => p.reason === 'scoreLine' || p.reason === 'centralIce');
  if (counted) return [counted.server];
  const servers = new Set(placed.map(p => p.server));
  const scoring = scoringRemote(view)?.id;
  if (servers.size) for (const a of installs) if (!a.asNewRemote && a.targetServerId && (a.targetServerId === 'hq' || a.targetServerId === 'rd' || a.targetServerId === scoring)) servers.add(a.targetServerId);
  return [...servers];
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
   * An agenda install over an agenda in the root (rule 8.5.6a trashes it), not offered (B9: a rules-shaped exclusion, no switch).
   * Over an asset it is offered: the board prices that remote as open to the next agenda at the asset's worth (iceValues.ts
   * serverStake, handValues.ts playedWorth), so the order offers what the board counts on, and the look-ahead prices the trade.
   */
  const overRoot = (a: GameAction) => a.type === 'INSTALL_CARD' && !!a.targetServerId && !!corp.servers[a.targetServerId]?.root.some(c => typeOf(c) === 'agenda');
  const value = (a: GameAction) => {
    const after = resolved(state, a);
    return after ? { after, v: evaluate(after, 'corp') - before, clicks: corp.clicks - after.corp.clicks } : null;
  };
  const credit = legal.find(a => a.type === 'GAIN_CREDIT');
  const creditValue = credit ? value(credit)?.v ?? 0 : 0;
  const out: Candidate[] = [];
  const add = (c: Filed) => out.push({ ...c, section: sectionOf(c) });
  // An HQ agenda's chance to be taken on the Runner's next turn (the agenda section's bar), asked once
  const hqRisk = once(() => hqAgendaRisk(state));
  // The gameplan's goal (placement.ts gameplanGoal), asked only where an install's safety turns on it
  const goal = once(() => gameplanGoal(state));

  /**
   * A play: lines 1, 4, 5. Behind when it leaves less than keep, or (`creditTest`) its value is not above the credits its
   * clicks would take. The credit test is for plays whose whole value is on the board once played (operations,
   * abilities, trashes, a dead purge); an asset or upgrade install, or a rez, pays later and is ordered by its play value
   * without it. `creditTest` may ask the board the play leaves (an install that trades a root card, rootTraded): a trade
   * the test files behind is the planner's support slot's to play out, as a support play's (its worth can come after its
   * rez and use: Spin Doctor over an agenda, then its shuffle back into R&D), and the order's continuation skips it.
   */
  const play = (a: GameAction, line: number, creditTest: boolean | ((after: GameState) => boolean) = true, extra = 0, kept = false) => {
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
    const effect = supportPlay(state, a, r.after);
    // A money play (plannerIntake's money slot): an operation or ability that gains credits and is no support play
    const econ = line === 4 && !effect && (a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'USE_ABILITY') && r.after.corp.credits > corp.credits;
    add({ action: a, line, behind: byCredit || belowKeep || kept, keys: [-r.v, idNum(cardIdOf(a))], card: cardIdOf(a), ...(effect ? { effect } : {}), ...((effect || trade) && byCredit && !belowKeep ? { support: true } : {}), ...(econ ? { econ } : {}) });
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
        if (typeOf(card) === 'agenda') agendaMove(state, a, card, keep, add, afterOf, hqRisk, goal);
        else {
          // An advance on an asset (registry row "an advance on an unknown asset"): the board's value of the click and
          // credit, plus what the counter is worth by its owner, which the board does not price (placedCounterWorth).
          // On ice the board prices the counter itself (iceValues.ts counteredCost, registry row "advancement counters on
          // ice")
          const server = Object.values(corp.servers).find(v => v.root.some(c => c.instanceId === card.instanceId));
          if (typeOf(card) === 'asset' && server) play(a, 4, true, placedCounterWorth(state, card));
          // Any advanceable ice
          else if (typeOf(card) === 'ice') play(a, 4);
        }
        break;
      }
      case 'SCORE_AGENDA': {
        // The score section, line 3 (the look-ahead prices Dividends' counters)
        add({ action: a, line: 3, section: 'score', behind: false, keys: [idNum(a.cardInstanceId)], card: a.cardInstanceId });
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

  // The scoring remote and whether it holds (scoringShort), and the remote kept for an agenda (reservedForAgenda), each asked once
  const remote = once(() => {
    const scoring = scoringRemote(state, corpAssetRoots());
    const short = scoring ? scoringShort(state)?.id ?? null : null;
    return { scoring: scoring?.id ?? null, short, holds: !!scoring && !short };
  });
  // The scoring remote's root is kept for an agenda while one waits in HQ (rule 3.3.1: one agenda or asset per root)
  const reserved = once(() => (corp.hq.some(c => typeOf(c) === 'agenda') ? remote().scoring : null));
  for (const [id, installs] of installsByCard) {
    const card = corp.hq.find(c => c.instanceId === id);
    if (!card) continue;
    for (const { action } of placedInstalls(state, card, installs, opts.held)) {
      const t = typeOf(card);
      if (t === 'ice') iceMove(state, action, card, keep, add, afterOf, remote);
      // An agenda over an agenda in the root trashes it (rule 8.5.6a): not offered (B9). Over an asset it is offered (overRoot)
      else if (t === 'agenda') {
        if (!overRoot(action)) agendaMove(state, action, card, keep, add, afterOf, hqRisk, goal);
      }
      // An asset or upgrade install that trashes a card from its root (rule 8.5.6a: another asset or agenda, a region, or
      // a root card the Corp chose to trash first) is a trade whose both halves the board prices: it takes the credit
      // test, so a trade worth no more than a credit click files behind and the order's continuation takes the click
      // instead; the look-ahead still weighs it as a first action through the support slot
      // An asset into the scoring remote's root while an agenda waits in HQ files behind
      else play(action, 4, after => rootTraded(state, action, after), 0, t === 'asset' && !!action.targetServerId && action.targetServerId === reserved());
    }
  }

  for (const { a, card } of faceUp) if (!overRoot(a)) agendaMove(state, a, card, keep, add, afterOf, hqRisk, goal, 1);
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
    ...(c.econ ? { econ: true } : {}),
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
  econ?: boolean;
}

const isRankedCandidate = (r: ScoredAction): r is RankedCandidate => typeof (r as Partial<RankedCandidate>).line === 'number';

/** Which of the always-in-K slots a candidate fills. */
export type IntakeSlot = 'agenda' | 'support' | 'money';

/**
 * The planner's Corp intake: the first `k` of the full order, at most the first two placements of
 * one card and at most two candidates of one line (the next candidate in the order takes each freed slot); then the
 * candidates always in K, when they exist and are not in already, in its last places: the best agenda candidate (line 3,
 * else 9), the first support play the credit test filed behind, and money: the order's draw or credit (line 7) and its
 * best money play (econ, not behind). `open` is the order as the planner filtered it (no turn end, nothing
 * dominated). Each returned entry says which slot brought it in, if one did. `pass` (F136, corpAI.ts plan): the
 * pass that takes a dead purge's place, or null where the purge is live.
 */
export function plannerIntake(open: ScoredAction[], k: number, pass?: (purge: RankedCandidate) => RankedCandidate | null): { picked: ScoredAction[]; slots: Map<ScoredAction, IntakeSlot> } {
  const list = open.filter(isRankedCandidate);
  const perLine = new Map<number, number>();
  const perCard = new Map<string, number>();
  const picked: ScoredAction[] = [];
  // The card cap counts a card's placements only, so an ice offered at three servers leaves room for its own play from HQ
  // (Tree Line's trash for counters)
  const placement = (c: RankedCandidate) => c.action.type === 'INSTALL_CARD';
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
  const slots = new Map<ScoredAction, IntakeSlot>();
  const agenda = list.find(c => c.line === 3) ?? list.find(c => c.line === 9);
  // The first support play the credit test filed behind (supportPlay), which the first K never reach
  const support = list.find(c => c.support && !picked.includes(c));
  // Money (step 0: the sections push draw/credit and money plays out of K): the order's draw or credit and its best money play
  const draw = list.find(c => c.line === 7);
  const econ = list.find(c => c.econ && !c.behind);
  for (const [slot, c] of [['agenda', agenda], ['support', support], ['money', draw], ['money', econ]] as const) {
    if (!c || picked.includes(c)) continue;
    picked.push(c);
    slots.set(c, slot);
  }
  return { picked, slots };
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

/** The full order: the sections, ending the turn after them, then the behind group in the same order, then each section's keys. */
export function sortCandidates(list: Candidate[]): Candidate[] {
  const rank = (c: Candidate) => (c.behind && c.section !== 'end' ? SECTIONS.length : 0) + sectionRank(c.section);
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

/** The scoring remote (scoringRemote), the one that does not hold (scoringShort) and whether it holds, asked once a decision. */
type Remote = () => { scoring: string | null; short: string | null; holds: boolean };

/**
 * An ice install at its server, filed in its section (see the file comment): bareCentral, scoringRemote, assetIce,
 * holdIce or paidIce. Its line stays today's for the intake's caps: 2 where it improves the count on a staked server,
 * 8 a new remote with an agenda or asset in HQ to go behind it, 6 otherwise.
 */
function iceMove(state: GameState, a: Install, card: CardInstance, keep: number, add: (c: Filed) => void, afterOf: (a: GameAction) => GameState | null, remote: Remote) {
  const paid = icePaid(state, card, a, keep);
  const cost = (a.asNewRemote || !a.targetServerId ? 0 : state.corp.servers[a.targetServerId]?.ice.length ?? 0) + (cardDef(card).cost ?? 0);
  const after = afterOf(a);
  if (!after) return;
  const id = idNum(card.instanceId);
  if (a.asNewRemote || !a.targetServerId) {
    const server = serverOfCard(after, card.instanceId);
    const hold = server ? runnerTurnHold(state, server, state.corp.credits - after.corp.credits, after) : null;
    const margin = hold?.margin ?? 0;
    const root = state.corp.hq.some(c => c.instanceId !== card.instanceId && ['agenda', 'asset'].includes(typeOf(c) ?? ''));
    // A new remote is the scoring remote's section only while there is none
    const build = root && !remote().scoring;
    // With an agenda waiting, the new scoring remote's ice ranks by what it protects (iceProtects): a bare server's entries
    // are one a Runner click (nextTurnClicks)
    const protects = build && hold && waiting(state) ? carried(state) * gapClosed({ holds: false, margin: -hold.budget }, hold) : null;
    add({ action: a, line: root ? 8 : 6, section: build ? 'scoringRemote' : 'paidIce', behind: !paid, keys: build ? (protects !== null ? [-protects, 0, cost, id] : [-margin, cost, id]) : [hold?.holds ? 1 : 0, 0, -margin, cost, id], card: card.instanceId });
    return;
  }
  const count = iceCount(state, a, card, after);
  if (!count) return;
  const { loss, was, now } = count;
  const to = a.targetServerId;
  // R6 (countedRez): ice on Archives only while Archives is worth ice (the rez owner)
  const archives = to === 'archives' && archivesWantsIce(state);
  const bare = to === 'archives' && !archives;
  const line = count.staked ? 2 : 6;
  const root = state.corp.servers[to]?.root ?? [];
  // The hold margin's change (an unbreakable server's margin is infinite before and after: no change)
  const gain = now.margin === was.margin ? 0 : now.margin - was.margin;
  const file = (section: Section, keys: number[]) => add({ action: a, line, section, behind: !paid || bare, keys, card: card.instanceId });
  // A central whose one run takes the points that win the Runner the game (rule 1.7.2a; the stake owner's points on the
  // point clock) is protected first, bare or not, by ice that changes its hold count (more ice that changes nothing is not)
  const lethal = (to === 'hq' || to === 'rd') && count.improves && stealWins(state, stake(state, to, { leaving: card.instanceId }).points);
  const bareCentral = (to === 'hq' || to === 'rd' || archives) && coverOf(state, to) === 0;
  const agendaWaits = waiting(state);
  // Ice follows the stake (Jeff 12-18 17:54Z): while an agenda waits in HQ, ice on a bare central, on the short scoring
  // remote and on a bare asset remote competes in one rank by what it protects (iceProtects: the hold count's fall times
  // what a breach there takes); the lethal guard and, with no agenda waiting, the bare centrals stay first. Where what they
  // protect ties (none takes an entry away), the bare centrals rank by their stake first, as with no agenda waiting
  if (lethal || (bareCentral && !agendaWaits)) file('bareCentral', [-loss, cost, -now.margin, id]);
  else if (bareCentral || ((to === 'hq' || to === 'rd' || archives) && agendaWaits && count.improves)) file('scoringRemote', [-centralFall(state, to, was, now, loss), -loss, cost, id]);
  else if (to === remote().short) file('scoringRemote', agendaWaits ? [-carried(state) * gapClosed(was, now), 0, cost, id] : [-gain, cost, id]);
  // A bare asset remote (support remote, Jeff 20:46Z, 20:53Z): its first ice protects the root's assets (rootAssetKeep) when
  // it takes away the Runner's paid trash (trashOpen: getting in leaves the trash cost); other ice there falls to the hold sections
  else if (agendaWaits && !state.corp.servers[to]?.ice.length && rootAssetKeep(root, state) > 0 && trashOpen(state, to, was) && !trashOpen(state, to, now)) file('scoringRemote', [-rootAssetKeep(root, state), 0, cost, id]);
  else if (remote().holds && now.holds && !was.holds && rootAssetKeep(root, state) > 0) file('assetIce', [-rootAssetKeep(root, state), cost, id]);
  // The fall in what the Runner can take: stake times entries (a server that comes to hold falls by its entries + 1)
  else if (count.improves) file('holdIce', [-loss * (was.entries - now.entries + (now.holds && !was.holds ? 1 : 0)), cost, -now.margin, id]);
  // A server that does not hold first, where ice that changes no count this turn can count once the Corp can rez it
  else file('paidIce', [now.holds ? 1 : 0, -loss, -gain, cost, id]);
}

/** STEP 0b SCRATCH (measurement branch ai-corp-stake-step0b, never merges): A and B off restores beta's order and goal step. */
export const STAKE = { a: true, b: true };
const waiting = (state: GameState) => STAKE.a && state.corp.hq.some(c => typeOf(c) === 'agenda');

/**
 * What an ice protects (ice follows the stake): the Runner's entries it takes away on its next turn (the hold count,
 * runnerTurnHold: `wasEntries` before, `now` after; a server that comes to hold counts one more, as holdIce's key) times
 * what one breach there takes: a central's stake (pools.ts stake), the scoring remote's the costliest HQ agenda it would
 * carry (carried). The hold count prices the Corp's rez money (corpCreditsOnRunnerTurn), so ice it cannot rez protects
 * little. Known gap: the turns the agendas wait are not counted (no owner gives them).
 */
function iceProtects(wasEntries: number, now: { holds: boolean; entries: number }, wasHolds: boolean, perBreach: number): number {
  return Math.max(0, wasEntries - now.entries + (now.holds && !wasHolds ? 1 : 0)) * perBreach;
}

/**
 * A bare central's fall (scratch v3): the breaches' take, capped as a server gives up each card once: HQ by its agendas'
 * steals (a breach accesses a random card), R&D and Archives by one breach (the top card stays until taken).
 */
function centralFall(state: GameState, server: string, was: { holds: boolean; entries: number }, now: { holds: boolean; entries: number }, loss: number): number {
  const cap = server === 'hq' ? state.corp.hq.filter(c => typeOf(c) === 'agenda').reduce((k, c) => k + stealPrice(state, cardDef(c).agenda_points ?? 0), 0) : loss;
  const take = (h: { holds: boolean; entries: number }) => (h.holds ? 0 : Math.min(cap, h.entries * loss));
  return Math.max(0, take(was) - take(now));
}

/** v5 scratch: the share of the hold gap (the hold count's margin below 0) an ice closes; 1 where it comes to hold. */
function gapClosed(was: { holds: boolean; margin: number }, now: { holds: boolean; margin: number }): number {
  if (was.holds) return 0;
  if (now.holds) return 1;
  return was.margin < 0 && Number.isFinite(now.margin) ? Math.max(0, Math.min(1, (now.margin - was.margin) / -was.margin)) : 0;
}

/** What one breach of the scoring remote takes once an HQ agenda is in it: the costliest HQ agenda's steal (pools.ts stealPrice). */
const carried = (state: GameState): number => Math.max(0, ...state.corp.hq.filter(c => typeOf(c) === 'agenda').map(c => stealPrice(state, cardDef(c).agenda_points ?? 0)));

/**
 * Whether the Runner gets into `server` on its next turn with the trash cost of its cheapest asset left over (the hold
 * count `h`: not held, and the budget less the need covers the trash, trashCost). A support remote's ice is worth its
 * root when it takes that away.
 */
function trashOpen(state: GameState, server: string, h: { holds: boolean; budget: number; need: number }): boolean {
  const costs = (state.corp.servers[server]?.root ?? []).filter(c => typeOf(c) === 'asset').map(c => trashCost(state, c) ?? Infinity);
  return !h.holds && costs.length > 0 && h.budget - h.need >= Math.min(...costs);
}

/**
 * The chance an agenda left in HQ is taken on the Runner's next turn: a run there gets in times the share of HQ its
 * breach accesses (evaluate.ts hqRunBreach, the read hqAgendasExposure prices HQ's agendas with); plus, while the end-of-turn discard to hand size (4.3.6) must
 * send agendas to Archives (HQ over its limit by more than its other cards, counted on HQ as it is now), the chance a run
 * on Archives gets in (runSuccess): the agenda installed now is one of those. 0 with HQ empty.
 */
function hqAgendaRisk(state: GameState): number {
  const hq = state.corp.hq;
  if (!hq.length) return 0;
  const { success, accesses } = hqRunBreach(state);
  const taken = success * accesses / hq.length;
  const discarded = hq.length - state.corp.handSizeLimit - hq.filter(c => typeOf(c) !== 'agenda').length;
  return taken + (discarded > 0 ? runSuccess(state, 'archives') : 0);
}

/**
 * An agenda install or advance: the agenda section (line 3) where its server holds after the move (the gameplan's goal
 * met: placement.ts gameplanGoal); else an open agenda (line 9). An install that does not hold is a contest, safe only
 * while the goal is out of reach (no scoring remote that holds by the agenda's turn, even with HQ's ice or a likely draw):
 * where the Runner's chance to steal it there (stealOdds, the Runner's answer coming in it) is below an HQ agenda's
 * (hqAgendaRisk), which takes it out of HQ; or, with 3+ agendas in HQ (flooded), anywhere the Runner must get past ice to
 * take it; never an agenda whose steal wins the Runner the game (stealWins, rule 1.7.2a). While the goal can be reached the
 * agenda waits in HQ and the gap step builds (core.ts goalStep). Turns to score, then that chance, then the margin are
 * order keys, never vetoes.
 */
function agendaMove(state: GameState, a: GameAction, card: CardInstance, keep: number, add: (c: Filed) => void, afterOf: (a: GameAction) => GameState | null, hqRisk: () => number, goal: () => GameplanGoal | null, shown = 0) {
  const after = afterOf(a);
  if (!after) return;
  const server = serverOfCard(after, card.instanceId);
  const hold = server ? runnerTurnHold(state, server, state.corp.credits - after.corp.credits, after) : null;
  const steal = server ? stealOdds(after, server) : 1;
  // The contest is for an install only: it takes the agenda out of HQ; an advance leaves HQ's agendas where they are
  const contest = () => {
    if (a.type !== 'INSTALL_CARD' || goal()?.kind !== 'out' || stealWins(state, cardDef(card).agenda_points ?? 0)) return false;
    const flooded = state.corp.hq.filter(c => typeOf(c) === 'agenda').length >= 3 && !!server && (after.corp.servers[server]?.ice.length ?? 0) > 0;
    return flooded || steal < hqRisk();
  };
  const safe = !!hold?.holds || contest();
  if (!hold?.holds && a.type === 'INSTALL_CARD') tally('goal', safe ? 'contest' : goal()?.kind === 'out' ? 'contestRefused' : 'waits');
  const placed = findInstalled(after, card.instanceId) ?? card;
  const turns = turnsToScore(after, placed, 0);
  const below = after.corp.credits < keep && after.corp.credits < state.corp.credits;
  // An install over a root asset trashes it (rule 8.5.6a): the asset's keep is a cost against the
  // server's hold margin, so an overwrite ranks behind an open remote that holds about as well
  const trashed = a.type === 'INSTALL_CARD' && a.targetServerId ? rootAssetKeep(state.corp.servers[a.targetServerId]?.root ?? [], state) : 0;
  // The Runner's chance to steal it there before the hold margin: an iced remote the Runner gets into rarely ranks
  // above a bare one though neither holds (the margin reads both as short)
  add({ action: a, line: safe ? 3 : 9, behind: below, keys: [turns, steal, -(hold?.margin ?? 0) + trashed, -(cardDef(card).agenda_points ?? 0), shown, idNum(card.instanceId)], card: card.instanceId });
}

/**
 * Line 7's condition: draw while the Corp holds fewer cards it can use now than the clicks after this one to
 * use them, and HQ is under its hand size (4.3.6); otherwise a credit. A card it can use is a card in HQ with a
 * candidate in a section before money that is not in the behind group: one whose only move is an open agenda does not
 * count. Counts only.
 */
function drawFirst(state: GameState, out: Candidate[]): boolean {
  const hq = new Set(state.corp.hq.map(c => c.instanceId));
  const usable = new Set(out.filter(c => sectionRank(c.section) < sectionRank('money') && !c.behind && c.card && hq.has(c.card)).map(c => c.card)).size;
  return state.corp.hq.length < state.corp.handSizeLimit && usable < state.corp.clicks - 1;
}
