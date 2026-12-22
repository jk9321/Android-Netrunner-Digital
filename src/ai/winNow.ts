import { CardInstance, GameAction, GameState, HIDDEN_CORP, Prompt, isHidden, activePrompt, advancementRequirement, cardDef, getCardScript, executeAction, findCardAnywhere, findLegalAction, getLegalActions, legalActionsWhere } from '../core';
import { playDiscountUse, upgradeClickUse } from './rezTiming';
import { agendaPoints, TurnFlag, turnFlag } from '../core/engine/cardEffects';
import { certainHandCards, pointsToWin, turnKey } from '../core/engine/helpers';
import { plan } from './pricing';
import { tally } from './diagnostics';
import { noteSwallowed } from './stepCounts';
import { CARDS, agendaCountersOf, asAgendaPointsOf, clicksGivenOf, dividendsOf, installsFromHqOf, noScoreInstallTurnOf, placesCountersOf, scoredPointsOf, scoresArchivedAgendaOf, scoresHqAgendaOf, stolenPointsOf } from './cards';
import { ownTurnDamage } from './damageClock';
import { stealWins } from './valueModel';
import { serverHold } from './corp/hold';

/**
 * Win now (plan.winNow): an exact search of the Corp's own turn for
 * a line that wins the game, played before any judgement.
 *
 * At 6-6 with Above the Law and Slash and Burn Agriculture in HQ and 18 credits, the Corp could install Above the Law,
 * use Slash and Burn ("[click], 1[credit], reveal and trash this agenda from HQ: place 2 advancement counters on 1
 * installed card that you can advance") on it, advance it once and score it: 8 points. Neither Normal nor the old Hard level found it:
 * the planner plays each candidate on with the rule ranking, which never chains an HQ ability onto the agenda it just
 * installed, and Hard's look-ahead takes the rule ranking's top four.
 *
 * Rules: an agenda whose advancement counters reach its requirement may be scored, which is not an action and costs no
 * click (1.17.3a-c); a player with 7 or more points wins at the next checkpoint (1.17.2).
 *
 * The search: depth first over the Corp's legal actions that can bring an agenda to scoring this turn: score, advance an
 * agenda, install an agenda in a new remote, play an operation, use an ability, a click for a credit, and the answers
 * to the prompts these raise. A branch that changes R&D (a draw, a shuffle, a mill) is cut, or in the 'rd'
 * search goes on without the cards themselves (goesOn), so a line never depends on a card the Corp can't see. The order tried (scores, advances, agenda installs, abilities of cards in HQ, operations,
 * other abilities, credit clicks last) finds the direct line first, so one-shot money (a Petty Cash from Archives) is
 * not spent on the way. Bounded by WIN_NOW.nodes; cheap when no win is possible (canStillWin bounds each position). Returns the first action of a winning line, or null.
 */
export const WIN_NOW = {
  /** Positions expanded at most per decision. */
  nodes: 4000,
  /** Actions in a line at most (a 4-click turn, the free scores and the prompt answers between them). */
  depth: 14,
};

/** Positions several questions of one decision share (nextTurnWin.ts): each search takes its own from `left` and stops at 0, as if nothing more were found. */
export interface SearchBudget {
  left: number;
}

/**
 * How far a search reaches: 'base' is every turn's; 'wide' (wideTurn), 'beside' (besideTurn), 'rd' (rdTurn) and 'answers' (the
 * win search alone: lines through a question the Runner answers, tried when the base search met one) are searches of their own
 * after it, so their extra branches never use up the positions (WIN_NOW.nodes) of a line that does without them.
 */
type Reach = 'base' | 'wide' | 'beside' | 'rd' | 'answers';

/** Test-only (tests/winNowReach.test.ts, the soundness sweep): `uncut` switches canStillWin off, so every line is searched. */
export const winNowBound = { uncut: false };

const typeOf = (state: GameState, id: string | undefined) => {
  const card = id ? findCardAnywhere(state, id) : undefined;
  return card ? cardDef(card).type_code : undefined;
};

/** Advancement counters one use of a card can place at most (its entry's placesCounters fact), 0 when the entry has none. */
function places(code: string, state: GameState): number {
  // A text that counts the board (Flood the Market) is a fact of the card entry, read on this board: never cached by code.
  // It can grow inside the search: steps() installs an agenda into an empty iced remote while such a card is usable
  // (row 26), and each such install adds one to every later use. The bound, re-derived for that (n: the fact now; k:
  // such installs before a use; F: uses, each a Double of 2 clicks): the budget counts every click as a counter and
  // adds n - 1 for each copy, so F uses are counted as F(n + 1); they place at most F(n + k). An install's click is
  // charged once, by the agenda's cost when that agenda is scored (an agenda in HQ costs a click more) or by the budget
  // where it places no counter (an install that only fills a root), so it pays for nothing else. With k = 1 the
  // Double's second click covers the one more counter (exactly tight: install, Flood the Market, score); with k >= 2 each
  // use can place k - 1 more than counted (two installs, then two copies: 2n + 4 against 2n + 2). So each copy adds
  // k - 1 more, k at most the empty iced remotes and at most the agendas in HQ (the search installs only agendas).
  // Limit: a no-click effect that fills a root.
  const fact = placesCountersOf(code);
  return fact ? fact(state) + Math.max(0, icedInstalls(state) - 1) : 0;
}
/** Agenda installs this turn can make into an empty iced remote (steps(), row 26): the fewer of those remotes and agendas in HQ. */
function icedInstalls(state: GameState): number {
  const empty = Object.values(state.corp.servers).filter(s => s.isRemote && s.root.length === 0 && s.ice.length > 0).length;
  return Math.min(empty, state.corp.hq.filter(c => cardDef(c).type_code === 'agenda').length);
}

/**
 * What can be used this turn: operations in HQ and cards with an ability from HQ, installed cards other than ice, and
 * cards with an ability from Archives (Petty Cash).
 */
function usableSources(state: GameState): CardInstance[] {
  const corp = state.corp;
  const usable = (zone: 'HQ' | 'Archives') => (card: CardInstance) =>
    (zone === 'HQ' && cardDef(card).type_code === 'operation') || !!CARDS[card.cardCode]?.usableFrom?.includes(zone);
  const installed = Object.values(corp.servers).flatMap(s => s.root);
  return [...corp.hq.filter(usable('HQ')), ...installed.filter(c => cardDef(c).type_code !== 'ice'), ...[...corp.archives.faceUp, ...corp.archives.faceDown].filter(usable('Archives'))];
}

/**
 * Whether the Corp could still win the game this turn (no `need`: 7 points, or a kill, canStillKill), or score a set of
 * its agendas worth `need` points (score-now's question; a kill is not a score): an upper bound, so a line that
 * wins is never cut. Every click (with the clicks the Corp's cards can give) places one counter, and each card that can
 * place counters (an operation or ability in HQ, an installed non-ice card) adds what one use places beyond the click
 * it costs; an agenda in HQ takes a click to install. The cheapest set of agendas worth the points still needed must
 * fit (rule 1.17.3a: scored at its advancement requirement).
 *
 * #2: the target is the Corp's winning score (pointsToWin, rules 1.17.2), and an agenda
 * whose score now would also lower it (the identity's scoreProgress fact: Issuaq Adaptics' counter) counts that progress
 * too. Each requirement is read on a board with the inputs the Corp's turn can raise at their most (the Runner's tags and
 * core damage, the Corp's bad publicity: Freedom of Information, Ontological Dependence, Regulatory Capture), as
 * canStillKill reads its facts, since a requirement is the one when the agenda is scored (2.4) and can drop later in the turn.
 */
function canStillWin(state: GameState, need?: number, reach: Reach = 'base'): boolean {
  if (winNowBound.uncut) return true;
  const corp = state.corp;
  const target = need ?? pointsToWin(state, 'corp') - corp.score;
  if (target <= 0) return true;
  // A prompt of the Corp's own open (Seamless Launch's target): the card resolving has left HQ and what it places is
  // not on the board yet, so neither side of the count sees it. Not cut there: the bound stays an upper bound (stage 0b,
  // spec-stage0b.md; rules 1.17.2, 1.17.3a), and the line is judged again once the prompt is answered.
  // The same for the Runner's answer to a Corp card (Measured Response's 8 credits)
  const open = activePrompt(state);
  if (open?.side === 'corp' || (open && reach === 'answers')) return true;
  const installed = Object.values(corp.servers).flatMap(s => s.root);
  const sources = usableSources(state);
  let budget = corp.clicks;
  const own = new Map<string, number>();
  for (const card of sources) {
    // Clicks from the card entry (the stripped text spells "[click]" as "click", so a text match would miss Nanomanagement)
    const gives = clicksGivenOf(card.cardCode) + Math.max(0, places(card.cardCode, state) - 1) + Math.max(0, installsFromHqOf(card.cardCode) - 1);
    budget += gives;
    own.set(card.instanceId, gives);
  }
  // Nebula flipped: the turn's first operation gives a click back
  if (corp.identity.flipped && turnFlag(state, TurnFlag.operationsPlayed) === 0 && corp.hq.some(c => cardDef(c).type_code === 'operation')) budget += clicksGivenOf(corp.identity.cardCode);
  // The 'wide' search: a Double played for one click (Synchrocyclotron, rezzed or rezzed on the line) has no second click to
  // cover the one more counter an agenda installed into an iced remote gives it (places): one more, once, as only the first
  // double is discounted
  const cheapDouble = (c: CardInstance) => !!placesCountersOf(c.cardCode) && (getCardScript(c.cardCode)?.extraClicks ?? 0) > 0;
  if (reach === 'wide' && icedInstalls(state) > 0 && installed.some(c => playDiscountUse(state, c)) && corp.hq.some(cheapDouble)) budget++;
  // And no click covers the first counter of a card whose use takes none (freeCounterCards): one more for each
  if (reach !== 'base') budget += freeCounterCards(state).length;
  if (reach === 'rd') budget += Math.min(tradable(state), installed.filter(isTrade).length);
  const hq = new Set(corp.hq.map(c => c.instanceId));
  // Only an agenda with a requirement modifier reads the raised inputs (review S1: built only then)
  const lowered = [...corp.hq, ...installed].some(c => cardDef(c).type_code === 'agenda' && !!getCardScript(c.cardCode)?.advancementRequirement);
  const atMost: GameState = lowered
    ? { ...state, corp: { ...corp, badPublicity: Infinity }, runner: { ...state.runner, tags: Infinity, coreDamage: Infinity } }
    : state;
  // An agenda scored can't also be spent as a source (Slash and Burn Agriculture trashes itself): its own share comes off
  // Not scorable this turn: one installed this turn that says so (the engine's cannotScoreTurn), or an HQ copy of one
  // that cannot be scored the turn it is installed (CardAI noScoreInstallTurn: Vulnerability Audit)
  const turn = turnKey(state);
  // Regenesis: the best facedown agenda in Archives rides along while no Corp card went to Archives this turn (an upper
  // bound: the score itself may archive a card first)
  const archived = turnFlag(state, TurnFlag.corpCardsArchived) ? 0 : Math.max(0, ...corp.archives.faceDown.filter(c => cardDef(c).type_code === 'agenda').map(c => cardDef(c).agenda_points ?? 0));
  // Kingmaking: an agenda in HQ rides along, up to the points it names
  const fromHq = (scored: CardInstance) => {
    const most = scoresHqAgendaOf(scored.cardCode);
    return most === undefined ? 0 : Math.max(0, ...corp.hq.filter(c => c !== scored && cardDef(c).type_code === 'agenda').map(c => cardDef(c).agenda_points ?? 0).filter(n => n <= most));
  };
  const agendas = [...corp.hq, ...installed]
    .filter(c => cardDef(c).type_code === 'agenda' && c.cannotScoreTurn !== turn && !(hq.has(c.instanceId) && noScoreInstallTurnOf(c.cardCode)))
    .map(c => ({
      card: c,
      points: scoredPointsOf(state, c) + (scoresArchivedAgendaOf(c.cardCode) ? archived : 0) + fromHq(c) + (need === undefined && !hq.has(c.instanceId) ? scoreProgress(state, c) : 0),
      cost: Math.max(0, advancementRequirement(atMost, c) - (c.advancementCounters ?? 0)) + (hq.has(c.instanceId) ? 1 : 0) + (own.get(c.instanceId) ?? 0),
    }))
    // An operation that goes to the score area as an agenda (CardAI asAgenda: Myōshu, Backroom Machinations): its points
    // for the click that plays it (its play condition and cost are the search's)
    .concat(corp.hq.filter(c => asAgendaPointsOf(c.cardCode) > 0).map(c => ({ card: c, points: asAgendaPointsOf(c.cardCode), cost: 1 + (own.get(c.instanceId) ?? 0) })));
  // Smallest total cost reaching the points needed (a handful of agendas: every subset); and the most points a set
  // that fits can score (the kill side's Neurospike)
  let best = Infinity;
  let most = 0;
  const n = Math.min(agendas.length, 12);
  for (let mask = 1; mask < 1 << n; mask++) {
    let points = 0;
    let cost = 0;
    for (let i = 0; i < n; i++)
      if (mask & (1 << i)) {
        points += agendas[i].points;
        cost += agendas[i].cost;
      }
    if (points >= target && cost < best) best = cost;
    if (cost <= budget && points > most) most = points;
  }
  if (best <= budget) return true;
  return need === undefined && canStillKill(state, sources, agendas, budget, most);
}

/**
 * The kill side of the win bound (found-list row 24: Measured Response flatlined a Runner on 2
 * cards while win-now answered null, since the bound counted agenda points only and cut the search before any move):
 * whether the damage the Corp's cards could still deal this turn is more than the Runner's grip. Rules 1.7.2b and
 * 10.4.4: the Runner is flatlined when it suffers more damage than it has cards in its grip (the grip's size is public);
 * the hits of one turn add up, since each trashes what it can (10.4.2), so their sum is what counts. An upper bound like
 * the points side: costs, play conditions and the Runner's choices (Measured Response's 8 credits) are the search's.
 *
 * A card's damage on the Corp's own turn is ownTurnDamage's (registry V20: the corpTurnDamage fact, else the text),
 * read at its most over the turn: the facts that read the board read it with the inputs the Corp's turn can raise at
 * their most, the Runner's tags (Orbital Superiority, Mindscaping: any number, the Corp's cards can give tags) and the
 * points scored this turn (Neurospike: those scored so far and the most the points side lets the rest of the turn
 * score). Every other own-turn damage fact is a number. Core damage is read as the owner reads it (See How They Run,
 * Salvo Testing when scored): it trashes a card like the rest (10.4.2b).
 *
 * Which cards: the usable sources the points side counts, each copy once (an operation is played once; every other
 * card in the sets with damage on the Corp's turn deals it once a turn at most: Angelique Garza Correa trashes itself,
 * Phật Gioan Baotixita's is the first score each turn, counted without asking whether the turn can score (an upper
 * bound; its fact reads its counters); a card that could deal it more often needs its uses counted
 * here), and the agendas the turn could still score (their cost within the budget), whose damage comes at the score
 * (Orbital Superiority, Fujii Asset Retrieval, See How They Run, Salvo Testing). tests/winNowReach.test.ts lists every
 * Corp card with own-turn damage, so a new one is checked against this. Not counted (limits): damage in the Runner's
 * runs (ice, access, Shackleton Grid: their facts are 0 on the Corp's turn), a scored agenda's damage on later scores
 * (Salvo Testing in the score area), and cards taken from the grip without damage (Touch-ups shuffles up to 2 into the
 * stack). Score-now does not read this side: it asks for a score.
 */
function canStillKill(state: GameState, sources: CardInstance[], agendas: { card: CardInstance; cost: number }[], budget: number, points: number): boolean {
  const most = mostDamaging(state, points, turnFlag(state, TurnFlag.agendaPointsScored));
  let damage = 0;
  // Before the turn's draw a card that fires as the turn begins deals its counters' damage (Clearinghouse), not its text's 1
  const start = turnBegins(state);
  for (const card of sources) if (cardDef(card).type_code !== 'agenda') damage += Math.max(ownTurnDamage(most, card.cardCode), start ? (turnStartDamage(most, card) ?? 0) : 0);
  for (const { card, cost } of agendas) if (cost <= budget) damage += ownTurnDamage(most, card.cardCode);
  return damage > state.runner.grip.length;
}

/** The board with what damage reads at its most: any number of tags, and `points` more scored in a turn that has scored `scored`. */
function mostDamaging(state: GameState, points: number, scored: number): GameState {
  return {
    ...state,
    // The score at its most too: a threat card (Measured Response, Angelique) reads the threat level the turn can reach
    corp: { ...state.corp, score: state.corp.score + points },
    runner: { ...state.runner, tags: Infinity },
    turnFlags: { ...state.turnFlags, [TurnFlag.agendaPointsScored]: scored + points },
  };
}

/** The agendas in HQ and the remotes, and the board with what damage reads at its most in a coming turn that scores the biggest of them. */
export function nextTurnAtMost(state: GameState): { agendas: CardInstance[]; most: GameState } {
  const roots = Object.values(state.corp.servers).flatMap(s => s.root);
  const agendas = [...state.corp.hq, ...roots].filter(c => cardDef(c).type_code === 'agenda');
  return { agendas, most: mostDamaging(state, Math.max(0, ...agendas.map(c => scoredPointsOf(state, c))), 0) };
}

/**
 * Whether a kill on the Corp's next turn is worth asking about (nextTurnWin.ts): canStillKill's count for a turn not begun, over
 * a grip of `grip` cards: what the cards in HQ and the roots could deal, a card in HQ that fires as a turn begins
 * counted as installed, the agendas scored, and Neurospike's points those of the biggest. Not counted: a second score in that turn.
 */
export function couldKillNextTurn(state: GameState, grip: number): boolean {
  if (!plan().winNow) return false;
  const roots = Object.values(state.corp.servers).flatMap(s => s.root);
  const { agendas, most } = nextTurnAtMost(state);
  const cards = new Set([...usableSources(state), ...roots, ...agendas, ...state.corp.hq.filter(c => turnStartDamage(state, c) !== null)]);
  let damage = 0;
  for (const card of cards) damage += Math.max(ownTurnDamage(most, card.cardCode), turnStartDamage(most, card) ?? 0);
  return damage > grip;
}

/** A root agenda's part of the search key: its requirement left and its scoreProgress (red team #6). */
const agendaKey = (state: GameState, card: CardInstance): string =>
  cardDef(card).type_code === 'agenda' ? `:r${advancementRequirement(state, card) - (card.advancementCounters ?? 0)}:e${scoreProgress(state, card)}` : '';

/** The progress a score of the installed `agenda` now adds beyond its points (the Corp identity's scoreProgress fact). */
const scoreProgress = (state: GameState, agenda: CardInstance): number => CARDS[state.corp.identity.cardCode]?.scoreProgress?.(state, agenda) ?? 0;

/**
 * Whether a card's count can still read remotes with a root and ice (the placesCounters fact; row 26): a usable card's, or that of
 * the card whose own prompt is open, which has left HQ but counts when its target is chosen (Flood the Market).
 */
const countsIced = (state: GameState): boolean => {
  const prompt = activePrompt(state);
  return [...usableSources(state).map(c => c.cardCode), ...(prompt && 'source' in prompt ? [prompt.source.cardCode] : [])].some(code => !!placesCountersOf(code));
};

/**
 * Cards that place counters by an ability that takes no click: Hype Machine and Vladisibirsk City Grid installed, Remastered Edition
 * scored with its counter left, or still to score. Not a trade card (isTrade), which only the search that uses it counts.
 */
function freeCounterCards(state: GameState): CardInstance[] {
  const { hq, scoreArea, servers } = state.corp;
  const free = (card: CardInstance) => !!placesCountersOf(card.cardCode) && !isTrade(card) && !!getCardScript(card.cardCode)?.abilities?.some(a => !a.clicks);
  return [...Object.values(servers).flatMap(s => s.root), ...hq.filter(c => cardDef(c).type_code === 'agenda'), ...scoreArea.filter(c => (c.tokens?.agenda ?? 0) > 0)].filter(free);
}

/**
 * Whether the turn is worth the 'wide' search: an installed card takes, or would take once rezzed, a click off a double in HQ
 * (playDiscountUse), or a card places counters for no click (freeCounterCards). It tries that rez and counts that click and those
 * counters (canStillWin); in the base search the wider bound would use up the positions of a line that does without them.
 */
const wideTurn = (state: GameState): boolean =>
  Object.values(state.corp.servers).some(s => s.root.some(c => playDiscountUse(state, c) && (!c.isRezzed || icedInstalls(state) > 0))) || freeCounterCards(state).length > 0;

/** An upgrade that places counters on cards in its server (CardAI placesCounters: The Holo Man, Hype Machine, Vladisibirsk City Grid). */
const placesBeside = (card: CardInstance): boolean => cardDef(card).type_code === 'upgrade' && !!placesCountersOf(card.cardCode);

/** Whether `server` is a remote whose root holds upgrades alone, one of them such an upgrade. */
const helpsRoot = (server: { isRemote: boolean; root: CardInstance[] }): boolean =>
  server.isRemote && server.root.some(placesBeside) && server.root.every(c => cardDef(c).type_code === 'upgrade');

/** Whether the turn is worth the 'beside' search: an agenda in HQ could be installed beside such an upgrade. */
const besideTurn = (state: GameState): boolean =>
  state.corp.hq.some(c => cardDef(c).type_code === 'agenda') && Object.values(state.corp.servers).some(helpsRoot);

/** A card whose use trades agendas for advancement counters (CardAI agendaCounters: Moon Pool). */
const isTrade = (card: CardInstance): boolean => !!agendaCountersOf(card.cardCode);

/** Agendas a trade can take now: those in HQ and those facedown in Archives. */
const tradable = (state: GameState): number => [...state.corp.hq, ...state.corp.archives.faceDown].filter(c => cardDef(c).type_code === 'agenda').length;

/** Whether the turn is worth the 'rd' search: a trade's own prompt is open, or a trade card is in HQ or installed with an agenda to trade beside one to score. */
function tradeTurn(state: GameState): boolean {
  const prompt = activePrompt(state);
  if (prompt?.kind === 'effect_cards' && agendaCountersOf(prompt.source.cardCode)) return true;
  const installed = Object.values(state.corp.servers).flatMap(s => s.root);
  const agendas = tradable(state);
  return agendas > 0 && agendas + installed.filter(c => cardDef(c).type_code === 'agenda').length > 1 && [...state.corp.hq, ...installed].some(isTrade);
}

/** `state` with every R&D card the engine's placeholder: nothing read from it can tell what R&D holds or in which order. */
function blankRd(state: GameState): GameState {
  if (state.corp.rd.every(isHidden)) return state;
  const rd = state.corp.rd.map(c => (isHidden(c) ? c : { instanceId: c.instanceId, cardCode: HIDDEN_CORP, isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] }));
  return { ...state, corp: { ...state.corp, rd } };
}

/** An operation that draws cards and also saves or gives a click, or installs cards (Top-Down Solutions, Sudden Commandment). */
const drawsAndGives = (code: string): boolean => !!CARDS[code]?.takesFromRd && (installsFromHqOf(code) > 0 || clicksGivenOf(code) > 0);

/** Whether a draw made by `action` can serve a line: such an operation's, or one an agenda makes as it is scored. */
function drawServes(state: GameState, action: GameAction): boolean {
  if (action.type === 'SCORE_AGENDA') return true;
  const prompt = activePrompt(state);
  const code = action.type === 'PLAY_OPERATION_OR_EVENT' ? findCardAnywhere(state, action.cardInstanceId)?.cardCode : prompt && 'source' in prompt ? prompt.source.cardCode : undefined;
  return !!code && drawsAndGives(code);
}

/** Whether the turn is worth the 'rd' search: tradeTurn, or an operation that draws and gives in HQ with an agenda to score. */
const rdTurn = (state: GameState): boolean =>
  tradeTurn(state) || (state.corp.hq.some(c => cardDef(c).type_code === 'operation' && drawsAndGives(c.cardCode)) && [...state.corp.hq, ...Object.values(state.corp.servers).flatMap(s => s.root)].some(c => cardDef(c).type_code === 'agenda'));

/**
 * The board a line goes on from after `action` took `from` to `to`, or null where it is cut: nothing hidden is read. The 'rd'
 * search (whose boards all have a blank R&D) lets cards go into R&D, blanked at once, and lets a draw that serves the line
 * (drawServes) bring blanks to HQ, which no later action or answer names (rdSteps); it is cut when a card leaves R&D any
 * other way. The others are cut by any change of R&D (a draw, a shuffle, a mill).
 */
function goesOn(from: GameState, action: GameAction, to: GameState, reach: Reach): GameState | null {
  const before = from.corp.rd;
  const now = to.corp.rd;
  if (reach !== 'rd') return now.length === before.length && now.every((c, i) => c.instanceId === before[i].instanceId) ? to : null;
  const ids = new Set(now.map(c => c.instanceId));
  const left = before.filter(c => !ids.has(c.instanceId));
  if (left.length === 0) return blankRd(to);
  const hq = new Set(to.corp.hq.map(c => c.instanceId));
  return drawServes(from, action) && left.every(c => hq.has(c.instanceId)) ? to : null;
}

/**
 * The answers worth trying at a trade card's own prompts (CardAI agendaCounters steps), agendas alone: from HQ any it can
 * trash, or none while Archives holds one facedown; to reveal, as many as it can (each is a counter, and it is out of HQ
 * either way); a counter on an installed one short of its requirement. None of these when there is no such card: the empty answer.
 */
function tradeAnswers(state: GameState, prompt: Extract<Prompt, { kind: 'effect_cards' }>, names: { trash: string; place: string }): CardInstance[][] {
  const cards = prompt.candidateIds
    .map(id => findCardAnywhere(state, id))
    .filter((c): c is CardInstance => !!c && cardDef(c).type_code === 'agenda' && (prompt.source.step !== names.place || advancementRequirement(state, c) > c.advancementCounters));
  const sets = (n: number, from = 0): CardInstance[][] => (n === 0 ? [[]] : cards.slice(from).flatMap((c, i) => sets(n - 1, from + i + 1).map(rest => [c, ...rest])));
  const most = Math.min(prompt.max, cards.length);
  if (prompt.source.step !== names.trash) return sets(most);
  const none = most === 0 || state.corp.archives.faceDown.some(c => cardDef(c).type_code === 'agenda');
  return Array.from({ length: most + (none ? 1 : 0) }, (_, i) => most - i).flatMap(n => sets(n));
}

/**
 * The 'rd' search's actions: the base ones, a trade card's install in a new remote and its rez (rezTiming.ts rezAllowed never
 * rezzes it on its own), and at its prompts agendas alone. Cards alike (code and counters) are one choice, so the
 * wider search stays within WIN_NOW.nodes.
 */
function rdSteps(state: GameState): GameAction[] {
  const prompt = activePrompt(state);
  const seen = new Set<string>();
  const first = (k: string) => !seen.has(k) && !!seen.add(k);
  const alike = (c: CardInstance) => `${c.cardCode}:${c.advancementCounters}:${c.isRezzed}`;
  const fact = prompt?.kind === 'effect_cards' ? agendaCountersOf(prompt.source.cardCode) : undefined;
  if (prompt?.kind === 'effect_cards' && fact) return tradeAnswers(state, prompt, fact.steps).filter(cards => first(cards.map(alike).sort().join())).map(cards => ({
    type: 'RESOLVE_PROMPT', player: 'corp', promptId: prompt.id, choice: { kind: 'effect_cards', cardInstanceIds: cards.map(c => c.instanceId) },
  }));
  const cardOf = (a: GameAction) => {
    const id = (a as { cardInstanceId?: string }).cardInstanceId;
    return id ? findCardAnywhere(state, id) : undefined;
  };
  if (prompt)
    return getLegalActions(state, 'corp').filter(a => {
      const ids = (a as { choice?: { cardInstanceIds?: string[] } }).choice?.cardInstanceIds;
      if (!ids) return true;
      const cards = ids.map(id => findCardAnywhere(state, id));
      return cards.every(c => !!c && !isHidden(c)) && first(cards.map(c => alike(c!)).sort().join());
    });
  const trades = legalActionsWhere(state, 'corp', a => {
    if (a.type !== 'REZ_CARD' && !(a.type === 'INSTALL_CARD' && a.asNewRemote && !a.faceUp && !a.trashFirst?.length)) return false;
    const card = cardOf(a);
    return !!card && isTrade(card);
  });
  // One trade card rezzed as soon as it can be paid, before anything else: it takes no click, and a line without it is the base search's
  const rez = trades.find(a => a.type === 'REZ_CARD');
  if (rez && !Object.values(state.corp.servers).some(s => s.root.some(c => c.isRezzed && isTrade(c)))) return [rez];
  // A trade takes no click, so it can always come last: used once the trades left could finish an installed agenda. Not a use
  // that only moves cards from or to R&D (Spin Doctor)
  const roots = Object.values(state.corp.servers).flatMap(s => s.root);
  const reachable = Math.min(tradable(state), roots.filter(isTrade).reduce((n, c) => n + places(c.cardCode, state), 0));
  const finishes = roots.some(c => cardDef(c).type_code === 'agenda' && advancementRequirement(state, c) > c.advancementCounters && advancementRequirement(state, c) - c.advancementCounters <= reachable);
  const idle = (a: GameAction, card: CardInstance) =>
    a.type === 'USE_ABILITY' && (isTrade(card) ? !finishes : !!CARDS[card.cardCode]?.takesFromRd && !placesCountersOf(card.cardCode) && !drawsAndGives(card.cardCode));
  const worth = [...steps(state, 'base'), ...trades].filter(a => {
    const card = cardOf(a);
    return !card || (!idle(a, card) && first(`${alike(card)}|${JSON.stringify({ ...a, cardInstanceId: '' })}`));
  });
  // The agendas worth most installed first: the best line found early cuts the rest
  const points = (a: GameAction) => (a.type === 'INSTALL_CARD' && !isTrade(cardOf(a)!) ? scoredPointsOf(state, cardOf(a)!) : -1);
  const installs = worth.filter(a => points(a) >= 0).sort((a, b) => points(b) - points(a));
  return worth.map(a => (points(a) >= 0 ? installs.shift()! : a));
}

/** What an action takes of WIN_NOW.depth: 1, but nothing for an answer in the 'rd' search, where each trade asks up to four. */
const stepOf = (action: GameAction, reach: Reach): number => (reach === 'rd' && action.type === 'RESOLVE_PROMPT' ? 0 : 1);

/** The actions worth trying, most direct first; `reach` adds the rez of wideTurn or rdSteps', `first` marks the line's first action (exported for tests/winNowReach.test.ts). */
export function steps(state: GameState, reach: Reach = 'base', first = false): GameAction[] {
  if (reach === 'rd') return rdSteps(state);
  if (activePrompt(state)) return getLegalActions(state, 'corp');
  if (reach === 'wide') {
    // The rez as soon as it can be paid, before anything else: it takes no click, and a line without it is the base search's
    const rez = findLegalAction(state, 'corp', a => a.type === 'REZ_CARD' && playDiscountUse(state, findCardAnywhere(state, a.cardInstanceId)!));
    if (rez) return [rez];
  }
  // Only the kinds the search tries are checked for legality: each check builds a board
  const keep = legalActionsWhere(state, 'corp', a => {
    const id = (a as { cardInstanceId?: string }).cardInstanceId;
    switch (a.type) {
      case 'SCORE_AGENDA':
      case 'PLAY_OPERATION_OR_EVENT':
      case 'USE_ABILITY':
      case 'GAIN_CREDIT':
        return true;
      case 'ADVANCE_CARD':
        return typeOf(state, id) === 'agenda';
      // An upgrade with a click ability of its own (The Holo Man's counters): rezzed on the line that uses it, so a score
      // it makes possible is found, and it stays unrezzed on any other (rezTiming.ts upgradeClickUse)
      case 'REZ_CARD': {
        const card = id ? findCardAnywhere(state, id) : undefined;
        return !!card && (upgradeClickUse(card) || (reach === 'beside' && placesBeside(card)));
      }
      case 'INSTALL_CARD': {
        // A new remote: an agenda scored this turn needs no ice, and an existing remote's agenda or asset would be trashed
        if (typeOf(state, id) !== 'agenda') return false;
        const install = a as { asNewRemote?: boolean; targetServerId?: string };
        if (install.asNewRemote) return true;
        // Found-list row 26: an existing remote with an empty root and ice is not like a new
        // one while a usable card counts remotes with a root and ice (the placesCounters fact, Flood the Market): the
        // install raises that count. Offered only then, so elsewhere the search stays small
        const server = install.targetServerId ? state.corp.servers[install.targetServerId] : undefined;
        if (reach === 'beside' && server && helpsRoot(server)) return !(a as { faceUp?: boolean; trashFirst?: string[] }).faceUp && !(a as { trashFirst?: string[] }).trashFirst?.length;
        return !!server?.isRemote && server.root.length === 0 && server.ice.length > 0 && countsIced(state);
      }
      default:
        return false;
    }
  });
  /** The server of an install beside a helping upgrade (the 'beside' search), else ''. */
  const besideId = (a: GameAction) => {
    const server = state.corp.servers[(a as { targetServerId?: string }).targetServerId ?? ''];
    return reach === 'beside' && server && helpsRoot(server) ? `:${server.id}` : '';
  };
  const inHq = new Set(state.corp.hq.map(c => c.instanceId));
  const rank = (a: GameAction): number => {
    const id = (a as { cardInstanceId?: string }).cardInstanceId ?? '';
    switch (a.type) {
      case 'SCORE_AGENDA':
        return 0;
      case 'ADVANCE_CARD':
        return 1;
      case 'INSTALL_CARD': {
        // The agenda nearest its requirement first; the 'beside' search starts from the one worth most
        const card = findCardAnywhere(state, id);
        if (card && first && reach === 'beside') return -scoredPointsOf(state, card);
        return 2 + (card ? advancementRequirement(state, card) / 100 : 0);
      }
      case 'USE_ABILITY':
        return inHq.has(id) ? 3 : 5;
      case 'PLAY_OPERATION_OR_EVENT':
        return 4;
      case 'REZ_CARD':
        return 5;
      default:
        return 6;
    }
  };
  // One agenda install per card into a new remote is enough (every new remote is alike), and one into an empty iced
  // remote (alike for the count, and no run is made this turn); beside an upgrade, one into each such remote
  const seen = new Set<string>();
  return keep
    .filter(a => {
      // The 'beside' search starts with that install: it takes a click and nothing else, and a line without it is the base search's
      if (first && reach === 'beside' && !besideId(a)) return false;
      if (a.type !== 'INSTALL_CARD') return true;
      const k = `${(a as { cardInstanceId?: string }).cardInstanceId ?? ''}:${!!(a as { asNewRemote?: boolean }).asNewRemote}${besideId(a)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => rank(a) - rank(b));
}

/**
 * A position as the search tells them apart. `runner`: the win search also tells the Runner's grip and tags apart, so a
 * line that dealt damage or gave a tag is not cut as seen when a line without it reached the same Corp board first
 * (Phật Gioan Baotixita's counters removed or not, which the key does not hold; row 24). F201/F202 (red team #6): the
 * Corp's winning score (pointsToWin: Issuaq's counters), and for each root agenda its requirement left (the requirement now
 * less its counters: tags, core damage and bad publicity as they bear on it) and whether its score now earns progress
 * (scoreProgress), so an advanced agenda and one placed on by an effect are not the same position. Exported for tests.
 */
export function key(state: GameState, runner = false, reach: Reach = 'base'): string {
  const corp = state.corp;
  // While steps() can install into an empty iced remote (row 26), a card in an iced root is told apart from the same card
  // in a new remote; otherwise not
  const iced = countsIced(state);
  const roots = Object.values(corp.servers)
    .flatMap(s => s.root.map(c => `${c.cardCode}:${c.advancementCounters ?? 0}${agendaKey(state, c)}${iced && s.ice.length ? ':iced' : ''}${reach === 'beside' && s.root.some(placesBeside) ? `:${s.id}` : ''}${reach === 'rd' && isTrade(c) && c.isRezzed ? ':rezzed' : ''}${c.isRezzed && getCardScript(c.cardCode)?.modifiers?.playClickDiscount ? ':off' : ''}`))
    .sort()
    .join(',');
  // With the card an open install question places: the same question about another card is another position
  const prompt = activePrompt(state);
  return `${corp.clicks}|${corp.credits}|${corp.score}/${pointsToWin(state, 'corp')}|${corp.hq
    .map(c => c.cardCode)
    .sort()
    .join(',')}|${roots}|${prompt ? `${prompt.id}${'source' in prompt ? `:${prompt.source.data?.cardId ?? ''}` : ''}` : ''}${reach === 'rd' ? `|${turnFlag(state, TurnFlag.operationsPlayed) > 0}|${turnFlag(state, TurnFlag.mandatesPlayed) > 0}|${state.corp.archives.faceDown.map(c => c.cardCode).sort().join(',')}` : ''}${runner ? `|${state.runner.grip.length}|${state.runner.tags}` : ''}${reach === 'answers' ? `|${state.runner.credits}|${state.runner.stack.length}` : ''}`;
}

/**
 * The first action of a line that wins the game this turn for the Corp, or null. Only on the Corp's own turn, outside a
 * run, with plan.winNow on.
 * `near`: without the 'beside' and 'rd' searches, for the look-ahead's playouts. The turn's own decision has
 * asked them, and a win they had found would have been played instead of looking ahead.
 */
export function winNowAction(state: GameState, near = false, budget?: SearchBudget): GameAction | null {
  if (!plan().winNow || state.winner || state.activePlayer !== 'corp' || state.activeRun) return null;
  const prompt = activePrompt(state);
  if (prompt && prompt.side !== 'corp') return null;
  if (state.turnStep?.kind === 'corp_turn_start') return null;
  const met = { runnerPrompt: false };
  const line = (reach: Reach, from = state) => winLine(from, reach, met, budget);
  return line('base') ?? (wideTurn(state) ? line('wide') : null) ?? (!near && besideTurn(state) ? line('beside') : null) ?? (!near && rdTurn(state) ? line('rd', blankRd(state)) : null) ?? (!near && met.runnerPrompt ? line('answers') : null);
}

/**
 * winNowAction's search. A line stops at a question the Runner answers, noted in `met`; the 'answers' search goes on through it,
 * and the line wins only when it wins after every answer the Runner may give.
 */
function winLine(state: GameState, reach: Reach, met: { runnerPrompt: boolean }, budget?: SearchBudget): GameAction | null {
  if (!canStillWin(state, undefined, reach)) return null;
  // Nothing hidden on the Runner's side either (found-list row 27): a
  // kill counts only on a line that took no grip card the Corp has not seen other than by damage. Touch-ups reveals the
  // grip and shuffles cards of a type the Corp names into the stack; the search plays it in the real engine, so it
  // would name the type knowing the grip and count the kill on the smaller grip. Damage picks its cards at random and
  // only their number matters (rule 10.4.2), so a card gone to the heap is no leak. A win by points does not read the
  // grip, and score-now never does, so neither is cut: Touch-ups still places its counters on those lines.
  // Per code, no more grip cards than the Corp surely knows are there (certainHandCards; 10.2.2b, 1.12.3)
  const sure = new Set(certainHandCards(state, 'runner').map(c => c.instanceId));
  const hidden = state.runner.grip.filter(c => !sure.has(c.instanceId)).map(c => c.instanceId);
  const blind = (s: GameState) => hidden.every(id => s.runner.grip.some(c => c.instanceId === id) || s.runner.heap.some(c => c.instanceId === id));
  // Each position's result: a won one can come up again after another of the Runner's answers
  const seen = new Map<string, boolean>();
  let nodes = 0;
  const cap = Math.min(WIN_NOW.nodes, budget?.left ?? Infinity);
  const search = (s: GameState, depth: number): boolean => {
    if (s.winner === 'corp') return s.corp.score >= pointsToWin(s, 'corp') || blind(s);
    if (s.winner || s.activePlayer !== 'corp' || s.activeRun || depth >= WIN_NOW.depth || nodes >= cap) return false;
    const asksRunner = activePrompt(s)?.side === 'runner';
    if (asksRunner && reach !== 'answers') {
      met.runnerPrompt = true;
      return false;
    }
    if (!canStillWin(s, undefined, reach)) return false;
    const k = key(s, true, reach);
    const known = seen.get(k);
    if (known !== undefined) return known;
    seen.set(k, false);
    if (asksRunner) {
      const answers = getLegalActions(s, 'runner').filter(a => a.type === 'RESOLVE_PROMPT');
      const wins = answers.length > 0 && answers.every(answer => {
        nodes++;
        try {
          const next = goesOn(s, answer, executeAction(s, answer), reach);
          return !!next && search(next, depth);
        } catch (e) {
          noteSwallowed(e, 'winNow');
          return false;
        }
      });
      seen.set(k, wins);
      return wins;
    }
    for (const action of steps(s, reach)) {
      nodes++;
      let next: GameState;
      try {
        next = executeAction(s, action);
      } catch (e) {
        noteSwallowed(e, 'winNow');
        continue;
      }
      const kept = goesOn(s, action, next, reach);
      if (!kept) continue;
      next = kept;
      if (search(next, depth + stepOf(action, reach))) {
        seen.set(k, true);
        return true;
      }
      if (nodes >= cap) return false;
    }
    return false;
  };
  let first: GameAction | null = null;
  for (const action of steps(state, reach, true)) {
    if (nodes >= cap) break;
    nodes++;
    let next: GameState;
    try {
      next = executeAction(state, action);
    } catch (e) {
      noteSwallowed(e, 'winNow');
      continue;
    }
    const kept = goesOn(state, action, next, reach);
    if (!kept) continue;
    next = kept;
    if (search(next, 1)) {
      first = action;
      break;
    }
  }
  if (budget) budget.left -= Math.min(nodes, budget.left);
  return first;
}

/**
 * Whether a server leaves out an agenda (not one of `but`) whose steal wins the Runner the game (stealWins, 10.3.1c) where the
 * ice does not hold over its next turn (serverHold): no line that takes a turn more is worth it (Jeff's match-point rule).
 */
export const risksTheGame = (state: GameState, but?: ReadonlySet<string>): boolean =>
  Object.values(state.corp.servers).some(
    v => v.root.some(c => cardDef(c).type_code === 'agenda' && !but?.has(c.instanceId) && stealWins(state, stolenPointsOf(c.cardCode, v.id))) && !serverHold(state, v.id, { when: 'runnerTurn' }).holds,
  );

/** What an installed card's "when your turn begins" ability deals (5.6.1d): its entry's boardDamage uses that take no click, or null for a card with none. */
export function turnStartDamage(state: GameState, card: CardInstance): number | null {
  const uses = CARDS[card.cardCode]?.boardDamage?.(state, card).filter(u => u.clicks === 0) ?? [];
  return uses.length ? uses.reduce((n, u) => n + u.damage, 0) : null;
}

/** Between the Corp's turn handed over and its mandatory draw: the paid ability window (5.6.1b) and what fires as the turn begins (5.6.1d). */
const turnBegins = (state: GameState): boolean => state.turnStep?.kind === 'corp_turn_start' || state.turnStep?.kind === 'corp_draw';

/**
 * winNowAction asked before the Corp's turn has begun: the first action of a line that wins this turn from the window at
 * its start (5.6.1b), or null. The root cards that deal damage as the turn begins are rezzed and fired, the
 * mandatory draw is taken, and winNowAction goes on from there; the drawn card is not in the line, as the Corp can't
 * know it (10.2.2b). On the Corp's own turn after the draw it is winNowAction. A question the Runner answers before the draw ends a line.
 */
export function winFromStartAction(state: GameState, near = false, budget?: SearchBudget): GameAction | null {
  if (!turnBegins(state)) return winNowAction(state, near, budget);
  if (!plan().winNow || state.winner || state.activePlayer !== 'corp' || state.activeRun || !canStillWin(state)) return null;
  const drawn = state.corp.rd[0]?.instanceId;
  const rest = state.corp.rd.slice(1).map(c => c.instanceId).join();
  const all = state.corp.rd.map(c => c.instanceId).join();
  const seen = new Set<string>();
  // The searches after each way to begin the turn take their positions together, as one question
  const pool = budget ?? { left: WIN_NOW.nodes };
  const roots = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.root);
  const moves = (s: GameState): GameAction[] => {
    const legal = getLegalActions(s, 'corp');
    if (activePrompt(s)) return legal;
    const fires = new Set(roots(s).filter(c => turnStartDamage(s, c) !== null).map(c => c.instanceId));
    return [...legal.filter(a => a.type === 'REZ_CARD' && fires.has(a.cardInstanceId)), ...legal.filter(a => a.type === 'START_TURN')];
  };
  const wins = (s: GameState): boolean => {
    if (s.winner) return s.winner === 'corp';
    if (s.activePlayer !== 'corp' || pool.left <= 0) return false;
    const rd = s.corp.rd.map(c => c.instanceId).join();
    if (rd !== all && rd !== rest) return false;
    const prompt = activePrompt(s);
    if (prompt && prompt.side !== 'corp') return false;
    if (!turnBegins(s) && !prompt) return !!winNowAction({ ...s, corp: { ...s.corp, hq: s.corp.hq.filter(c => c.instanceId !== drawn) } }, near, pool);
    const k = `${s.turnStep?.kind}|${s.corp.credits}|${s.runner.grip.length}|${s.runner.tags}|${prompt?.id ?? ''}|${roots(s).map(c => `${c.instanceId}${c.isRezzed}`).join()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return moves(s).some(a => after(s, a));
  };
  const after = (s: GameState, a: GameAction): boolean => {
    pool.left--;
    try {
      return wins(executeAction(s, a));
    } catch (e) {
      noteSwallowed(e, 'winNow');
      return false;
    }
  };
  return moves(state).find(a => after(state, a)) ?? null;
}

/**
 * plan.scoreNow: the first action of the best line that scores an agenda this turn, or null. The same exact search as winNowAction
 * over the Corp's own turn (the same moves, the same rule for lines that change R&D), with the target passed in:
 * a line succeeds when an agenda is scored (1.17.3a: once its advancement counters reach its requirement; 1.17.3c not
 * an action, no click), on the real state, so cards that read the Corp's score see it as it is.
 *
 * Which line, when several score: the most points scored this turn, then the most credits left at the last score (a
 * free or click-neutral money action the turn still affords before the score, Petty Cash first, makes the richer line),
 * then the fewest steps (no free ability used for nothing, Spin Doctor removed with no card to shuffle). The search
 * keeps going past a score for a second one and keeps the best line found within WIN_NOW.nodes. An agenda that can be
 * scored now is scored first: scoring costs nothing (1.17.3c), so it never takes a point from the rest of the turn,
 * and nothing played before it can be undone. Not a Dividends agenda already at its requirement: over-advancing it
 * is the Corp's choice (its excess counters become agenda counters), so that one is left to its judgement.
 */
export function scoreNowAction(state: GameState): GameAction | null {
  return plan().scoreNow ? scoreNowLine(state) : null;
}

/** A score this turn: the line's first action, and the points it scores. */
export interface ScoreLine {
  first: GameAction;
  points: number;
}

/** plan.scoreNow's line with its points (SimpleCorpAI's hook), or null. */
export function scoreNowPlan(state: GameState, near = false): ScoreLine | null {
  return plan().scoreNow ? bestScoreLine(state, true, near) : null;
}

/** scoreNowAction's search whatever the switch (the stage 0 measurement scripts read it through countedScore.ts scoreThisTurn). */
export function scoreNowLine(state: GameState): GameAction | null {
  return bestScoreLine(state, true)?.first ?? null;
}

/**
 * A score this turn by an agenda installed beside an upgrade that places counters there (placesBeside), where no other line scores: a
 * candidate for the look-ahead, not a reflex, since its price (The Holo Man: a click and 4 credits a use) can be more than a
 * small agenda is worth. winNowAction takes such a line when it wins.
 */
export function scoreBesidePlan(state: GameState): ScoreLine | null {
  if (!plan().scoreNow || state.winner || state.activePlayer !== 'corp' || state.activeRun || activePrompt(state) || !besideTurn(state)) return null;
  return scoreLine(state, true, 'beside');
}

function bestScoreLine(state: GameState, count: boolean, near = false): ScoreLine | null {
  if (state.winner || state.activePlayer !== 'corp' || state.activeRun) return null;
  const prompt = activePrompt(state);
  if (prompt && prompt.side !== 'corp') return null;
  if (state.turnStep?.kind === 'corp_turn_start') return null;
  const line = scoreLine(state, count, 'base') ?? (wideTurn(state) ? scoreLine(state, count, 'wide') : null);
  // A trade line is taken for more points only: two agendas go back into R&D for it
  return (!near && rdTurn(state) ? scoreLine(blankRd(state), count, 'rd', line?.points) : null) ?? line;
}

/** bestScoreLine's search: a line that scores more than `floor` points. The 'rd' search looks on for more points or fewer agendas lost to HQ, not for the same with more credits. */
function scoreLine(state: GameState, count: boolean, reach: Reach, floor = 0): ScoreLine | null {
  if (!canStillWin(state, floor + 1, reach)) return null;
  if (count) tally('scoreNow', 'searches');
  const points = (a: GameAction) => {
    const id = (a as { cardInstanceId?: string }).cardInstanceId;
    const card = id ? findCardAnywhere(state, id) : undefined;
    return card ? scoredPointsOf(state, card) : 0;
  };
  // A Dividends agenda already at its requirement is the Corp's to over-advance (its excess counters become agenda
  // counters when scored): left to its judgement, here and in the search
  const dividends = new Set(
    getLegalActions(state, 'corp')
      .filter(a => a.type === 'SCORE_AGENDA')
      .map(a => (a as { cardInstanceId: string }).cardInstanceId)
      .filter(id => dividendsOf(findCardAnywhere(state, id)!.cardCode) > 0),
  );
  const scoreable = getLegalActions(state, 'corp').filter(a => a.type === 'SCORE_AGENDA' && !dividends.has((a as { cardInstanceId: string }).cardInstanceId));
  if (scoreable.length && reach !== 'rd') {
    if (count) {
      tally('scoreNow', 'found');
      if (scoreable.length > 1) tally('scoreNow', 'choices');
    }
    return { first: scoreable.reduce((a, b) => (points(b) > points(a) ? b : a)), points: scoreable.reduce((n, a) => n + points(a), 0) };
  }
  const scoredAt = (s: GameState) => s.corp.scoreArea.filter(c => cardDef(c).type_code === 'agenda' && !dividends.has(c.instanceId) && !state.corp.scoreArea.some(x => x.instanceId === c.instanceId));
  // A line that leaves a newly installed agenda (installed on the score node's
  // board, not at the line's start) whose steal wins the game (stealWins, 10.3.1c) in a server that does not hold for the
  // Runner's next turn (serverHold runnerTurn, corp/hold.ts) is not a score line (c827 T11: Sacrifice Zone Expansion naked)
  const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
  const start = new Set(Object.values(state.corp.servers).flatMap(v => v.root.filter(isAgenda).map(c => c.instanceId)));
  const leavesNaked = (s: GameState) => risksTheGame(s, start);
  // Of two lines of the 'rd' search with the same points, the one that costs HQ fewer agendas: those traded away (into R&D or on
  // their way there, in Archives) and those left installed unscored
  const held = new Set(state.corp.hq.filter(isAgenda).map(c => c.instanceId));
  // With no draw to play, every line of the 'rd' search's own trades at least one
  const fewest = state.corp.hq.some(c => drawsAndGives(c.cardCode)) ? 0 : 1;
  const traded = (s: GameState) => (reach === 'rd' ? [...s.corp.rd, ...s.corp.archives.faceDown].filter(c => held.has(c.instanceId)).length : 0);
  const lost = (s: GameState) => traded(s) + (reach === 'rd' ? Object.values(s.corp.servers).flatMap(v => v.root).filter(c => held.has(c.instanceId)).length : 0);
  const best = { points: floor, lost: floor ? 0 : Infinity, traded: 0, credits: floor ? Infinity : -Infinity, steps: Infinity, first: null as GameAction | null, agendas: new Set<string>() };
  const better = (now: number, cost: number, credits: number, steps: number) =>
    now > best.points ||
    (now === best.points && (cost < best.lost || (cost === best.lost && (credits > best.credits || (credits === best.credits && steps < best.steps)))));
  const seen = new Set<string>();
  let nodes = 0;
  const search = (s: GameState, depth: number, first: GameAction, points: number) => {
    if (s.winner || s.activePlayer !== 'corp' || s.activeRun || depth >= WIN_NOW.depth || nodes >= WIN_NOW.nodes) return;
    // Only lines that can still match the best found go on (an upper bound, as for the win)
    // (for the 'rd' search a match must cost HQ fewer agendas)
    const match = reach !== 'rd' || Math.max(fewest, traded(s)) < best.lost;
    if (!canStillWin(s, Math.max(1, best.points + (match ? 0 : 1) - points), reach)) return;
    const k = key(s, false, reach);
    if (seen.has(k)) return;
    seen.add(k);
    for (const action of steps(s, reach)) {
      nodes++;
      let next: GameState;
      try {
        next = executeAction(s, action);
      } catch (e) {
        noteSwallowed(e, 'winNow');
        continue;
      }
      const kept = goesOn(s, action, next, reach);
      if (!kept) continue;
      next = kept;
      const scored = scoredAt(next);
      const now = scored.reduce((sum, c) => sum + agendaPoints(c), 0);
      if (scored.length && now > points && !leavesNaked(next)) {
        for (const c of scored) best.agendas.add(c.instanceId);
        if (better(now, lost(next), next.corp.credits, depth + 1)) Object.assign(best, { points: now, lost: lost(next), traded: traded(next), credits: next.corp.credits, steps: depth + 1, first });
      }
      if (next.winner) continue;
      search(next, depth + stepOf(action, reach), first, scored.length ? now : points);
      if (nodes >= WIN_NOW.nodes) return;
    }
  };
  for (const action of steps(state, reach, true)) {
    nodes++;
    let next: GameState;
    try {
      next = executeAction(state, action);
    } catch (e) {
      noteSwallowed(e, 'winNow');
      continue;
    }
    const kept = goesOn(state, action, next, reach);
    if (!kept) continue;
    next = kept;
    const scored = scoredAt(next);
    const now = scored.reduce((sum, c) => sum + agendaPoints(c), 0);
    if (scored.length && !leavesNaked(next)) {
      for (const c of scored) best.agendas.add(c.instanceId);
      if (better(now, lost(next), next.corp.credits, 1)) Object.assign(best, { points: now, lost: lost(next), traded: traded(next), credits: next.corp.credits, steps: 1, first: action });
    }
    if (!next.winner) search(next, 1, action, now);
    if (nodes >= WIN_NOW.nodes) break;
  }
  if (count) tally('scoreNow', 'nodes', nodes);
  // One point more for one agenda put back into R&D is not worth the card, the money and the clicks it takes: the search has
  // looked for a line with fewer agendas traded, so there is none, and the turn is left to its other lines
  if (!best.first || (reach === 'rd' && best.points - floor === 1 && best.traded === 1)) return null;
  if (count) {
    tally('scoreNow', 'found');
    if (best.agendas.size > 1) tally('scoreNow', 'choices');
  }
  return { first: best.first, points: best.points };
}
