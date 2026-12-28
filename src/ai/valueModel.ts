/**
 * The AI's exchange rates, in credits: what a click, a card, a credit, a
 * counter, a point, a tag and the like are worth, in one place, so every
 * part of the AI prices them the same way.
 */
import { CardInstance, GameState, SideCode, cardDef, getCardScript, rezCostOf } from '../core';
import { openInstalled, pointsToWin, WINNING_SCORE } from '../core/engine/helpers';
import { actingSide, frameChecks, frameKeys, P, pricing as pricingFrame } from './pricing';
import { K } from './params';
import { corpPorts } from './corpPorts';
import { Diagnostics, note } from './diagnostics';
import { printedGain } from './printedGains';

/**
 * The rates that are not learnable settings. The learnable rates are entries of the settings table
 * (params.ts; read `P(K.<id>)`): handCore and drawnCard (a card in hand: each of the first handCoreCards, and one beyond
 * them up to the limit), tagAgainstRunner (the flat rate of a tag; tagsWorth prices tags on the tag clock), ice and
 * rezzedIceCostShare (installed ice: unrezzed, and rezzed plus a share of its rez cost), the counters by what they do on the card (Jeff's rule: never by counter type alone): hostedCreditCounter
 * (Regolith, Azimat...), virusCounter, scoredAgendaCounter (Dividends, Next Big Thing), identityPowerCounter (AU Co.),
 * cardDrawn (each card a card draws, added to its CARD_VALUES worth), and the defaults for cards with no CARD_VALUES
 * entry: defaultKeep (Corp asset or upgrade) and defaultRig (Runner rig card); an upgrade with no entry keeps its flat
 * [1, 0.5] in cardValues.ts upgradeValue (no reads). RATES has no click (the click entry owns it)
 * and no point.
 */
export const RATES = {
  /** How many cards in hand count as the core (structural: an int edge, not learned). */
  handCoreCards: 3,
  /** The multiplier on rig cards' CARD_VALUES worth (an anchor: it holds the scale). */
  rigCardScale: 2,
  /** An advancement counter on a card (Hearts and Minds moves them; per-card, not learned). */
  advancement: 1.5,
} as const;

/*
 * The curves: the click prices (clickRate, clickPrice), the credit slide
 * against a need (creditSlide), the point clock (pointValue) and the
 * hand-size filter (handFilter).
 */

/**
 * The click prices, one place for all of them:
 * - the entry `click` (P(K.click), placeholder 1.25): a click by default (Jeff's rule: never under a credit). clickRate() is this.
 * - clickWorth (handValues): a side's own click priced by the best plays in its hand, 1 to 3.
 *   clickPrice(state, side, viewer) picks between them.
 * - the entry `agendaClick` (evaluate.ts): a click spent advancing, priced as what it could have built instead.
 * - payoutClick(): the click a payout card takes (Fermenter, Smartware, profiles paid "every click"), at the click
 *   entry, so click-taken money is not cheaper than clicking for a credit.
 */
export const clickRate = (): number => logValue('click', 'clickRate', undefined, P(K.click));
export const payoutClick = (): number => logValue('click', 'payoutClick', undefined, P(K.click));

/**
 * Worth of `credits` against a need (Jeff's rule): each extra credit is worth 1 + slideBelow (1.8)
 * when broke, sliding to 1 at the need (the anchor), then fading toward slideOver (0.3), with a bank of up to
 * slideBank (3.5) over about slideBankSpan (5) credits past the need. The sum of those marginal values. Below
 * brokeCredits (4) a side is broke (the Corp can't rez a typical ice in the Runner's turn): `broke` more for the first
 * credit, sliding to nothing there.
 */
export function creditSlide(credits: number, need: number, broke = 0): number {
  const c = Math.max(credits, 0);
  const n = Math.max(need, 1);
  const brokeAt = P(K.brokeCredits);
  const slope = P(K.slideBelow);
  const low = (x: number) => broke * (Math.min(x, brokeAt) - Math.min(x, brokeAt) ** 2 / (2 * brokeAt));
  const below = (x: number) => x + slope * (x - (x * x) / (2 * n)) + low(x);
  if (c <= n) return below(c) + Math.min(credits, 0);
  const over = c - n;
  return below(n) + P(K.slideOver) * over + P(K.slideBank) * (1 - Math.exp(-over / P(K.slideBankSpan)));
}

/*
 * Worth of each agenda point by the score it takes a side to: the entries pointStep1..pointStep7 (score 1 to the win at
 * 7). The Corp's points scale by the entry corpPoints as the Corp counts them (scripts/human-agreement.ts sweeps it to
 * fit the Corp to a human's choices; play holds it at 1).
 */
/**
 * A side's progress to its win, its score read on the 7-point scale the point steps price (rules 1.17.2: a side wins at
 * its winning score, 7 changed by its identity; Issuaq Adaptics needs 1 less point per hosted power counter). Equal to the
 * score wherever no identity changes the target. The one owner every read of a score as nearness to the win goes through
 * (registry row "A side's progress to its win"; raw score reads stay only at the classed sites, tests/codeHealth.test.ts).
 */
export function progress(state: GameState, side: SideCode): number {
  // Fast path: only an identity with a pointsToWin modifier moves the target
  const score = state[side].score;
  return getCardScript(state[side].identity.cardCode)?.modifiers?.pointsToWin ? score + WINNING_SCORE - pointsToWin(state, side) : score;
}

/** Worth of a score of `score` points: the sum of its steps. */
export function pointValue(score: number, scale = 1): number {
  let value = 0;
  for (let s = 1; s <= score; s++) value += P(K.pointStep1 + Math.min(s, 7) - 1);
  return value * scale;
}

/**
 * What a position holds that the value helpers read: two calls with the same fingerprint on the same state agree.
 * Built by concatenation (memo builds it on every call). Only with frameChecks on: the memo hangs on the state object, so
 * this guards against a test editing a state in place, not an in-play key. It carries the inputs of the win
 * target and of an agenda's requirement (the Corp's pointsToWin, the Runner's core damage, the Corp's bad publicity) and
 * each card's advancement counters.
 */
export function fingerprint(state: GameState): string {
  const { corp, runner } = state;
  let servers = '';
  let first = true;
  for (const s of Object.values(corp.servers)) {
    servers += (first ? '' : ';') + s.id + ':' + printIds(s.ice) + '/' + printIds(s.root);
    first = false;
  }
  return state.turnNumber + '|' + state.activePlayer + '|' + corp.credits + '|' + corp.clicks + '|' + corp.score + '|' + pointsToWin(state, 'corp') + '|' + corp.badPublicity + '|' + corp.hq.length + '|' + corp.rd.length + '|' + corp.archives.faceUp.length + '|' + corp.archives.faceDown.length + '|' +
    runner.credits + '|' + runner.clicks + '|' + runner.score + '|' + runner.tags + '|' + runner.coreDamage + '|' + runner.grip.length + '|' + runner.stack.length + '|' + printIds(runner.rig.programs) + '|' + printIds(runner.rig.hardware) + '|' + printIds(runner.rig.resources) + '|' + servers;
}

/** fingerprint's list of cards: instance id, 'r' if rezzed, the count of hosted cards (when the card has a list), 'a' and its advancement counters (when any). */
function printIds(cards: CardInstance[]): string {
  let out = '';
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    out += (i ? ',' : '') + c.instanceId + (c.isRezzed ? 'r' : '') + (c.hostedCards?.length ?? '') + (c.advancementCounters ? 'a' + c.advancementCounters : '');
  }
  return out;
}

/** A position's memo entries; `print`, its board's fingerprint, only with frameChecks on; `made`, the context key each entry was made in, only while memoAudit is on; `lent`, another position's values for the names in `heads` (shareMemo). */
type MemoEntry = { print?: string; values: Map<string, unknown>; made?: Map<string, string>; lent?: { heads: ReadonlySet<string>; values: Map<string, unknown> } };
const memos = new WeakMap<GameState, MemoEntry>();

/**
 * A value worked out once per position: the AI prices the same board many
 * times over in one decision (each ice's subroutines price the rig, which
 * prices runs on each server...). Kept on the state object, read only once asked (askedFreeze): in play an entry
 * hangs on the object alone; with frameChecks on (tests, fuzzer) it is dropped if the fingerprint moved (a test edits with the freeze off).
 */
export function memo<T>(state: GameState, key: string, work: () => T): T {
  const entry = entryOf(state);
  const name = key;
  key = frameKeys().pricing + ':' + key; // values depend on the pricing context: the deciding side, its plan, the guards up (pricing.ts)
  const values = entry.lent?.heads.has(name.split(':')[0]) ? entry.lent.values : entry.values;
  if (values.has(key)) {
    const cached = values.get(key) as T;
    if (memoAudit.on) auditHit(entry, key, name, cached, work);
    return cached;
  }
  const value = work();
  values.set(key, value);
  if (memoAudit.on) (entry.made ??= new Map()).set(key, frameKeys().context);
  return value;
}

/** The position's entry, a new one where it has none (or its fingerprint moved). */
function entryOf(state: GameState): MemoEntry {
  const print = frameChecks.on ? fingerprint(state) : undefined;
  let entry = memos.get(state);
  if (!entry || entry.print !== print) {
    entry = { print, values: new Map() };
    memos.set(freezeAsked(state), entry);
  }
  return entry;
}

/** `state`, reading and keeping its memo values named in `heads` (a key up to its first ':') with `like`'s: for a board that differs from `like` only in what none of those values reads. */
export function shareMemo(state: GameState, like: GameState, heads: ReadonlySet<string>): GameState {
  if (state !== like) entryOf(state).lent = { heads, values: entryOf(like).values };
  return state;
}

/**
 * On-hit audit of memo (test-only, as threatsAudit is for damageThreat; off in play): with
 * `on`, every value served from a memo entry is worked out again on the asking board in the asking frame and compared
 * (numbers bit for bit, objects field by field). A mismatch is a hit the key let through: a value made in another frame
 * (`otherFrame`: the entry was made in a frame whose context key, frameKeys().context, differs from the asker's) or on
 * the same board before something it reads moved. Counts are by the entry's name up to its first ':' (`byName`).
 * One level: what the recomputation itself asks is served from the entries as in play, not audited again (each of those
 * entries is audited where it is asked outside an audit). Entries that are homes, not values (an object other entries
 * hang on: `HOMES`), are not worked out again. A hit counts `otherFrame` whether or not its value differs, and
 * `otherKnown` where the two frames' known hands differ (the part of the context the line frame's key is about).
 */
export const memoAudit = {
  on: false,
  checked: 0,
  mismatches: 0,
  otherFrame: 0,
  otherFrameMismatches: 0,
  otherKnown: 0,
  otherKnownMismatches: 0,
  byName: new Map<string, AuditRow>(),
  errors: [] as { name: string; otherFrame: boolean; otherKnown: boolean }[],
  /** Inside an audit's own recomputation (what it asks is not audited again). */
  auditing: 0,
  /** Clears the counts. */
  reset(): void {
    this.checked = this.mismatches = this.otherFrame = this.otherFrameMismatches = this.otherKnown = this.otherKnownMismatches = 0;
    this.byName.clear();
    this.errors.length = 0;
  },
};
type AuditRow = { checked: number; mismatches: number; otherFrame: number; otherFrameMismatches: number; otherKnown: number; otherKnownMismatches: number };
/** memo entries whose value is an object other caches hang on (its identity is the point), never worked out again by the audit. */
const HOMES = new Set(['walkPlans', 'nextTurnBoard', 'afterRun', 'openedBoard']);
function auditHit<T>(entry: MemoEntry, key: string, name: string, cached: T, work: () => T): void {
  if (memoAudit.auditing > 0) return;
  const head = name.split(':')[0];
  if (HOMES.has(head)) return;
  const made = entry.made?.get(key);
  // An entry made before the audit went on has no frame noted: counted as checked, never as another frame's
  const now = frameKeys().context;
  const other = made !== undefined && made !== now;
  // The known hands are the context key's second and third fields (pricing.ts buildKeys)
  const otherKnown = other && knownPart(made) !== knownPart(now);
  memoAudit.auditing++;
  let again: T;
  try {
    again = work();
  } finally {
    memoAudit.auditing--;
  }
  const differs = !sameValue(again, cached);
  let row = memoAudit.byName.get(head);
  if (!row) memoAudit.byName.set(head, (row = { checked: 0, mismatches: 0, otherFrame: 0, otherFrameMismatches: 0, otherKnown: 0, otherKnownMismatches: 0 }));
  memoAudit.checked++;
  row.checked++;
  if (other) {
    memoAudit.otherFrame++;
    row.otherFrame++;
  }
  if (otherKnown) {
    memoAudit.otherKnown++;
    row.otherKnown++;
  }
  if (differs) {
    memoAudit.mismatches++;
    row.mismatches++;
    if (other) {
      memoAudit.otherFrameMismatches++;
      row.otherFrameMismatches++;
    }
    if (otherKnown) {
      memoAudit.otherKnownMismatches++;
      row.otherKnownMismatches++;
    }
    if (memoAudit.errors.length < 200) memoAudit.errors.push({ name, otherFrame: other, otherKnown });
  }
}
const knownPart = (context: string) => context.split('|').slice(1, 3).join('|');
/** Equal as values: numbers bit for bit (NaN equal to NaN), arrays, Maps, Sets and plain objects field by field; functions alike. */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return typeof a === 'function' && typeof b === 'function';
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (a instanceof Map) {
    if (!(b instanceof Map) || a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !sameValue(v, b.get(k))) return false;
    return true;
  }
  if (a instanceof Set) return b instanceof Set && a.size === b.size && [...a].every(x => b.has(x));
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every(k => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}


/**
 * When the card is played: 'now', a card in the hand on
 * the board priced, or lost from it now; 'later', a card that arrives on a later turn and is paid with that turn's
 * money (handValues.ts drawMoney). Required at every call: each reader declares its class (tests/cardRateClass.test.ts).
 */
export type DrawWhen = 'now' | 'later';
/** The deck's average card (handValues.ts registers it; valueModel can't import it without a cycle). */
let deckCard: ((state: GameState, side: SideCode, when: DrawWhen) => number) | null = null;
export const setDeckCard = (fn: (state: GameState, side: SideCode, when: DrawWhen) => number) => (deckCard = fn);

/**
 * Worth of one card drawn from, or lost out of, `side`'s hand: the deck's
 * average card (no peeking: the deck, not the hand), or the flat rate with no
 * deck hook registered. Owner of a card drawn from a deck (docs/ai-priced-quantities.md, valuation table).
 */
export function cardRate(state: GameState | undefined, side: SideCode, when: DrawWhen): number {
  return logValue('cardDrawn', 'cardRate', state, state && deckCard ? deckCard(state, side, when) : P(K.drawnCard), side, when);
}

/** Worth of `points` more for a side on `score` (averaged decklist points can be fractional). */
export function pointGain(score: number, points: number): number {
  const whole = Math.floor(points);
  const base = pointValue(score + whole) - pointValue(score);
  return base + (points - whole) * (pointValue(score + whole + 1) - pointValue(score + whole));
}

/**
 * What a stolen agenda of `points` costs the Corp, by the convention a caller names (`StealPrice`, registry "Agenda odds"):
 * 'runner', the Runner's gain on the clock; 'swing', the Corp's lost gain (its own point scale) plus the Runner's, never
 * below 0. The leaf's pricers differ here today (installed agendas charge the Corp's half only); the registry row lists them.
 */
export type StealPrice = 'runner' | 'swing';
export function stolenAgendaCost(state: GameState, points: number, price: StealPrice): number {
  const runner = pointGain(progress(state, 'runner'), points);
  if (price === 'runner') return runner;
  const scale = corpPointScale();
  return Math.max(0, pointValue(progress(state, 'corp') + points, scale) - pointValue(progress(state, 'corp'), scale) + runner);
}

/** Worth of a flatline (the whole game, the Corp's points still to come and the Runner's lost). Owner of a game end (registry). */
export function flatlineWorth(state: GameState): number {
  return logValue('gameEnd', 'flatlineWorth', state, pointValue(7) - pointValue(progress(state, 'corp')) + pointValue(progress(state, 'runner')));
}

/**
 * A steal of `points` more ends the game: the Runner's progress reaches 7 from below (its winning score) (rules 10.3.1c, 1.17.1; a board whose
 * game is already over is priced on the clock). The fact the Runner's steal prices (accessPrices.ts) and the Corp's shares.
 */
export const stealWins = (state: GameState, points: number): boolean => pointsWin(state, 'runner', points);
/** `points` more take `side` to its winning score from below it (stealWins' test, for either side). */
export const pointsWin = (state: GameState, side: SideCode, points: number): boolean => {
  const at = progress(state, side);
  return at < WINNING_SCORE && at + points >= WINNING_SCORE;
};

/**
 * The Corp's R&D floor: R&D can't cover the Corp's next mandatory draw (rule 5.6.1e; drawing from an empty R&D loses the
 * game, 1.7.2c). `rd` is R&D's size on the board asked about (default now). Named approximation: on the Corp's own turn
 * after its draw an empty R&D is read as lost too, though a card that shuffles Archives back could still save it. Read by
 * evaluate (the board is the lost game), the Corp's mill answers (promptCards.ts sabotagePick), so a later card that
 * mills R&D is priced the same way, runnerReply (a sampled reply that decks the Corp is a game end, sampledEndWorth) and
 * selfDecks (the Corp's own steps that deck it).
 */
export const corpDecksOut = (state: GameState, rd = state.corp.rd.length): boolean => rd < RD_FLOOR;
const RD_FLOOR = 1;
/**
 * The Runner is flatlined at its next discard step: its maximum hand size is below 0 (rule 1.7.2b; core damage and the
 * cards that change it). The AI's one hand-size read is runner.handSizeLimit: the engine syncs it from maxHandSize after
 * every action, and the boards the AI builds set it beside coreDamage. Open information, so both sides read it alike.
 * Named approximation: a card the Runner could still install before that step to raise the limit is not read (no owner
 * of that today). Read by evaluate (the board is the lost game), beside corpDecksOut.
 */
export const runnerFlatlinesAtDiscard = (state: GameState): boolean => state.runner.handSizeLimit < 0;
/**
 * The most cards the Corp may draw on the Runner's turn and still cover its next mandatory draw (corpDecksOut's
 * floor; 5.6.1e, 1.7.2c): its "may" draws during a run take no more (the Corp AI's answer prices the decked board).
 */
export const corpDrawRoom = (state: GameState): number => Math.max(0, state.corp.rd.length - RD_FLOOR);

/**
 * A step of the Corp's own leaves it decked, `before` to `after`: the
 * Runner wins on it (the Corp had to draw from an empty R&D, rules 1.7.2c, 4.2.7b), or R&D falls below corpDecksOut's
 * floor (the next mandatory draw loses, 5.6.1d-e) where it was not, unless the step won the game first. R&D is read
 * after this turn's mandatory draw where that draw is still to come (rdAfterDraw), and a step that empties it further
 * from below the floor decks too (losing this turn is worse than at the next draw). The one test of the Corp's no-self-deck guard (corp/legal.ts keptActions
 * for its actions, prompts.ts keptAnswer for its answers).
 */
export const selfDecks = (before: GameState, after: GameState): boolean =>
  !before.winner && (after.winner === 'runner' || (after.winner !== 'corp' && corpDecksOut(after, rdAfterDraw(after)) && rdAfterDraw(after) < rdAfterDraw(before)));
/**
 * R&D's size once this turn's mandatory draw is taken where it is still to come (the window before the Corp's turn
 * begins and its "when your turn begins" step, 5.6.1a-e): below 0, the Corp loses at that draw (1.7.2c).
 */
export const rdAfterDraw = (state: GameState): number => state.corp.rd.length - (state.turnStep?.kind === 'corp_turn_start' || state.turnStep?.kind === 'corp_draw' ? 1 : 0);

/**
 * The Corp's points scale for `viewer` (default the frame's side): P(K.corpPoints) in the Corp's own view only, 1 in the
 * Runner's (the entry is Corp-only; 1 is its round-0 value).
 */
export const corpPointScale = (viewer: SideCode | null = actingSide()): number => (viewer === 'corp' ? P(K.corpPoints) : 1);

/**
 * Worth of the Runner winning on a steal: its points settle to 7 and the Corp's to 0, the mirror of flatlineWorth
 * and what sampledEndWorth settles a Runner win to. P(K.corpPoints) scales the Corp's points for the Corp's own view only
 * (as sideStrength). Read by stealWorth (accessPrices.ts, 'runner') and runLoss (corp/pools.ts, 'corp'). Owner of a game end (registry).
 */
export function stealWinWorth(state: GameState, viewer: SideCode): number {
  return logValue('gameEnd', 'stealWinWorth', state, pointValue(WINNING_SCORE) - pointValue(progress(state, 'runner')) + pointValue(progress(state, 'corp'), corpPointScale(viewer)), viewer);
}

/**
 * evaluate's points term for the Corp viewer: the Corp's points (scaled by P(K.corpPoints), as sideStrength's
 * `pointValue(corp.score, viewer === 'corp' ? P(K.corpPoints) : 1)`, evaluate.ts:680) less the Runner's
 * (`pointValue(runner.score)`, evaluate.ts:692).
 */
export function pointsTerm(state: GameState): number {
  return pointValue(progress(state, 'corp'), P(K.corpPoints)) - pointValue(progress(state, 'runner'));
}

/**
 * Who won a SAMPLED Runner reply that ended on `last` from the line's end `end` (sampledEndWorth prices it): the game's
 * winner, or the Runner where the sample left R&D below the Corp's floor (corpDecksOut: the Corp loses at its next draw,
 * 1.7.2c) and the line's own end did not. A line whose end is already decked is the Corp's certain loss, not a chance:
 * every sample of it keeps the leaf's price. Null: no game end. Read by runnerReply only.
 */
export function sampleWinner(last: GameState, end: GameState): SideCode | null {
  return last.winner ?? (corpDecksOut(last) && !corpDecksOut(end) ? 'runner' : null);
}

/**
 * A game end met inside a SAMPLED Runner reply (spec-step1-terminal-price.md), priced for the Corp on the
 * point clock instead of evaluate's ±1000: the points term settles to winner 7, loser 0 (1.7.2a: 7 agenda points win;
 * 1.7.2b flatline; 1.7.2c Corp decked), so ±pointValue(7), and the rest is `rootBoard`, the board before the Runner's
 * reply (the reply root's leaf less its points term). evaluate is not zero-centred (a quiet mid-game board reads ~100),
 * so a bare ±pointValue(7) would put a sampled Corp win below its ordinary sibling samples; the board the game ended
 * from is not read, the game is over, but the root's board is the baseline every sample of that line starts from.
 * Same winner, same line: same price. Read by runnerReply only.
 */
export function sampledEndWorth(winner: SideCode, rootBoard: number): number {
  // A Corp win settles the Corp's points term (scaled by P(K.corpPoints), as pointsTerm), a Runner win the Runner's
  return logValue('gameEnd', 'sampledEndWorth', undefined, (winner === 'corp' ? pointValue(7, P(K.corpPoints)) : -pointValue(7)) + rootBoard, winner, rootBoard);
}

/** Worth of the first card over the hand-size limit (Jeff's rule: you pick the worst card to discard). */
export const handFilter = (): number => P(K.handFilter);

/** Every card a side owns, wherever it is (for decklist averages). */
export function sideCards(state: GameState, side: SideCode): CardInstance[] {
  const corp = state.corp;
  const runner = state.runner;
  const installed = [
    ...Object.values(corp.servers).flatMap(s => [...s.root, ...s.ice]),
    ...runner.rig.programs,
    ...runner.rig.hardware,
    ...runner.rig.resources,
  ];
  const all = [
    ...corp.hq, ...corp.rd, ...corp.archives.faceUp, ...corp.archives.faceDown, ...corp.scoreArea,
    ...runner.grip, ...runner.stack, ...runner.heap, ...runner.scoreArea,
    ...installed, ...installed.flatMap(c => c.hostedCards ?? []),
  ];
  return all.filter(c => cardDef(c).side_code === side);
}

/** The average of `values`, or `fallback` for none. */
export const mean = (values: number[], fallback: number): number => (values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : fallback);
const buildTargets = new Map<string, number>();
const iceMeans = new Map<string, number>();
/** Empties buildTarget's map and corpIceMean's (test-only: scripts/cache-bisect.ts). */
export const clearBuildTargets = (): void => {
  buildTargets.clear();
  iceMeans.clear();
};

/**
 * The Corp's typical ice cost: the mean printed cost of the ice in its decklist (3 for none). Decklists are public, so
 * either side may read it. buildTarget's 2.5 layers and the Runner's guess of an unseen ice's rez cost (boardNeed) both
 * read this one number.
 */
export function corpIceMean(state: GameState): number {
  // The game id carries its seed, so this is worked out once per game (as buildTarget is)
  const key = `${state.id}:${state.corp.identity.cardCode}`;
  const cached = iceMeans.get(key);
  if (cached !== undefined) return cached;
  const value = mean(sideCards(state, 'corp').filter(c => cardDef(c).type_code === 'ice').map(c => cardDef(c).cost ?? 0), 3);
  iceMeans.set(key, value);
  return value;
}

/**
 * Credits a side should build toward from turn 1 (Jeff's rule), from decklist
 * averages: Corp, 2.5 layers of its typical ice plus an agenda's
 * advancement; Runner, 2.5 layers of the Corp's typical ice (its rez cost
 * stands in for the cost to break it) plus its own 3 most expensive cards.
 * Decklists are public, so the Normal AI stays fair.
 */
export function buildTarget(state: GameState, side: SideCode): number {
  // The game id carries its seed, so this is worked out once per game and table (the frame's: a Corp
  // frame's layers must not serve a Runner frame's)
  const key = `${side}:${pricingFrame().table.id}:${state.id}:${state.corp.identity.cardCode}:${state.runner.identity.cardCode}`;
  const cached = buildTargets.get(key);
  if (cached !== undefined && !buildAudit.on) return cached;
  const corpCards = sideCards(state, 'corp');
  const runnerCards = sideCards(state, 'runner');
  const ice = corpIceMean(state);
  let target: number;
  if (side === 'corp') {
    target = P(K.buildLayers) * ice + mean(corpCards.filter(c => cardDef(c).type_code === 'agenda').map(c => cardDef(c).advancement_cost ?? 3), 3);
  } else {
    const costs = runnerCards.map(c => cardDef(c).cost ?? 0).sort((a, b) => b - a);
    target = P(K.buildLayers) * ice + mean(costs.slice(0, 3), 3);
  }
  if (cached !== undefined) {
    // The audit (test-only): a value served from the map, worked out again in the asking frame
    buildAudit.checked++;
    if (target !== cached) buildAudit.mismatches++;
    return cached;
  }
  buildTargets.set(key, target);
  return target;
}
/** On-hit audit of buildTarget's map (test-only: scripts/learn/proofs), as drawAudit is for handValues. */
export const buildAudit = { on: false, checked: 0, mismatches: 0 };


/**
 * Credits a side needs on this board: the Corp, to rez its unrezzed ice on
 * the centrals and on remotes holding agendas; the Runner, to pay the rez
 * cost of the rezzed ice on the most expensive server (rez cost standing
 * in for break cost until step 5 prices ice by what it costs to break).
 */
export function boardNeed(state: GameState, side: SideCode, viewer: SideCode): number {
  const servers = Object.values(state.corp.servers);
  if (side === 'corp') {
    // The Corp prices rez money's keep (corp/rezMoney.ts, through corpPorts: unset throws) for its own view in its
    // own decision; every Runner view reads what the Runner can know below, a Runner-view price worked out in a Corp
    // frame (the imagined Runner, the tag clock's trash cost) included, and the Runner's frames never read the keep
    if (viewer === 'corp' && actingSide() === 'corp') return corpPorts.keep(state);
    // Rule 10.2.2a: the Runner reads only what it can know.
    // An unrezzed ice it can't see costs the decklist's typical ice (corpIceMean; public rez-cost modifiers such as
    // Tread Lightly can't be applied to an unknown card: a known gap, docs/ai-priced-quantities.md). A remote counts by
    // the chance it holds an agenda (where the agendas are: hiddenPool.ts rootAgendaBelief; several hidden root cards: one
    // minus the product of the misses), not by a look at the facedown card.
    let need = 0;
    for (const server of servers) {
      const guard = server.isRemote ? remoteAgendaChance(state, server) : 1;
      if (guard === 0) continue;
      for (const ice of server.ice) {
        if (ice.isRezzed) continue;
        // A known card's cost to rez now (Tread Lightly, Fransofia Ward), as the rule ranking's reserve counts it
        const cost = openInstalled(ice) ? rezCostOf(state, ice) : corpIceMean(state);
        need += guard * cost;
      }
    }
    return need;
  }
  return Math.max(0, ...servers.map(s => s.ice.filter(i => i.isRezzed).reduce((n, i) => n + (cardDef(i).cost ?? 0), 0)));
}

type Server = GameState['corp']['servers'][string];
/**
 * The Runner's belief that a facedown root card is an agenda: hiddenPool.ts rootAgendaBelief. Filled by evaluate.ts as it
 * loads (hiddenPool.ts imports this file, and a direct import puts it in a load cycle, tests/loadOrder.test.ts). Unset throws.
 */
let agendaOdds: ((state: GameState, server: Server, card: CardInstance) => number) | null = null;
export const setRunnerAgendaBelief = (fn: (state: GameState, server: Server, card: CardInstance) => number): void => void (agendaOdds = fn);

/** The Runner's chance that a remote holds an agenda: 1 for a public one, else from its facedown cards' odds (boardNeed). */
function remoteAgendaChance(state: GameState, server: Server): number {
  if (!agendaOdds) throw new Error('valueModel setRunnerAgendaBelief is not registered: src/ai/evaluate.ts has not loaded');
  let miss = 1;
  for (const card of server.root) {
    if (openInstalled(card)) {
      if (cardDef(card).type_code === 'agenda') return 1;
      continue;
    }
    miss *= 1 - agendaOdds(state, server, card);
  }
  return 1 - miss;
}

/** The need credits slide against: the build target or the board's need, whichever is more. */
export const creditNeed = (state: GameState, side: SideCode, viewer: SideCode): number => {
  return Math.max(buildTarget(state, side), boardNeed(state, side, viewer));
};

/**
 * Money the Corp's credits unlock: the best money
 * operation in HQ it can afford, by its net gain. Credits are lumpy: a broke Corp with Petty Cash
 * (3 credits before the turn's first action) and Hedge Fund (5) in HQ can play neither, and its
 * last credit spent on a 1-credit rez keeps it locked out. The Corp's own view only: the Runner
 * doesn't see HQ.
 */
export function moneyReach(state: GameState): number {
  const card = reachCard(state);
  // Less the credit the click that plays it could have taken instead, so holding it is never worth
  // as much as playing it (a held Petty Cash, +2 for a click, was worth the same as a click for a credit)
  return card ? P(K.moneyReach) * Math.max(0, moneyGain(card) - 1) : 0;
}

/** Net credits a money operation gains when played ("Gain N credits" less its cost), else 0. */
export function moneyGain(card: CardInstance): number {
  const def = cardDef(card);
  if (def.type_code !== 'operation' && def.type_code !== 'event') return 0;
  const gain = printedGain(card.cardCode);
  return gain !== undefined ? gain - (def.cost ?? 0) : 0;
}

/** The money operation in HQ that moneyReach counts: the best net gain the Corp can pay for. */
export function reachCard(state: GameState): CardInstance | undefined {
  const credits = state.corp.credits;
  let best: CardInstance | undefined;
  for (const card of state.corp.hq) {
    const def = cardDef(card);
    if (def.type_code !== 'operation' || (def.cost ?? 0) > credits) continue;
    if (moneyGain(card) > (best ? moneyGain(best) : 0)) best = card;
  }
  return best;
}

/** Worth of a side's credits on this board, as `viewer` (the deciding side) prices them. Owner of a credit (docs/ai-priced-quantities.md). */
export function sideCreditValue(state: GameState, side: SideCode, viewer: SideCode): number {
  const credits = side === 'corp' ? state.corp.credits : state.runner.credits;
  // The money it unlocks in HQ sits on the slide with the credits: worth most to a broke Corp
  const reach = side === 'corp' && viewer === 'corp' ? moneyReach(state) : 0;
  const need = creditNeed(state, side, viewer);
  // Jeff's rule: rez ice when needed, then build back up: the Corp's own first 4 credits are worth up to 2.8 each, not 1.8 (else a
  // broke Corp's credit click loses to advancing or installing almost anything, and it goes into the Runner's turn
  // unable to rez; a steeper slope all the way to the need would make a click for a credit beat installing Otto
  // Campaign at 6 credits)
  const broke = side === 'corp' && viewer === 'corp' ? P(K.brokeSlope) : 0;
  return logValue('credit', 'sideCreditValue', state, reach ? creditSlide(credits + reach, need, broke) + Math.min(credits, 0) : creditSlide(credits, need, broke), side, viewer);
}

/**
 * What `n` credits less cost `side`, as `viewer` prices them: sideCreditValue's
 * own difference between the credits now and `n` fewer, with the need read once. Exact: the need does not read the side's
 * credits (the Corp's keep asks its hold count with corpCredits Infinity, corp/rezMoney.ts; the Runner-view boardNeed and
 * buildTarget read none), so both reads of sideCreditValue would work it out on the same number. The money in reach is
 * read at both credit counts, as the owner does (a money operation the n credits put out of reach is charged: a stated
 * approximation, registry). The credit's owner's own marginal (docs/ai-priced-quantities.md).
 */
export function creditsLessCost(state: GameState, side: SideCode, viewer: SideCode, n: number): number {
  const credits = side === 'corp' ? state.corp.credits : state.runner.credits;
  const need = creditNeed(state, side, viewer);
  const own = side === 'corp' && viewer === 'corp';
  const broke = own ? P(K.brokeSlope) : 0;
  const worth = (c: number, reach: number) => (reach ? creditSlide(c + reach, need, broke) + Math.min(c, 0) : creditSlide(c, need, broke));
  const now = worth(credits, own ? moneyReach(state) : 0);
  const less = worth(credits - n, own ? moneyReach({ ...state, corp: { ...state.corp, credits: credits - n } }) : 0);
  return logValue('credit', 'creditsLessCost', state, now - less, side, viewer, n);
}

/**
 * Credits a card will still pay out sit on the same slide as the credits in hand (spent credits are priced on the slide,
 * so payouts at a flat 1 would leave a broke side never finding an econ card worth installing). The worth of each
 * credit to come, as a multiple of a flat credit. Runner cards only: on the Corp's Regolith it would make taking the
 * credits barely better than leaving them.
 */

export function payoutSlide(state: GameState, side: SideCode, amount: number): number {
  if (amount <= 0) return 1;
  const credits = side === 'corp' ? state.corp.credits : state.runner.credits;
  const need = creditNeed(state, side, side);
  // Credits still on a card can't be spent this turn. Priced from the pool in hand, every credit gained would make
  // Telework Contract's credits look less needed (Sure Gamble would score below drawing a card). They sit on the slide from half the need instead, whatever less is in hand, so cash
  // keeps the broke end of the slide to itself; a bank past the need still slides off.
  // A tenth on top while short (fading out from half the need to the need): credits on a card get spent while the
  // Runner is still short, so a broke Runner keeps installing Telework Contract and Fermenter (payoutSlide.test.ts)
  const pool = Math.max(credits, need / 2);
  const lift = 1 + (P(K.liquidityLift) - 1) * Math.min(1, Math.max(0, 2 - (2 * credits) / Math.max(need, 1)));
  return ((creditSlide(pool + amount, need) - creditSlide(pool, need)) / amount) * lift;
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

/** The risk each turn of losing a card that pays each turn (perTurn's `owner`: a number is a Corp card's ctx.risk). */
export const payoutRisk = (owner: 'corp' | 'runner' | number): number =>
  // A Runner card at the untagged rate, tagged or not: what a tag puts at risk is the tag clock's (tagsWorth)
  typeof owner === 'number' ? owner : owner === 'corp' ? P(K.payoutCorpBare) : P(K.payoutRunnerUntagged);

/** Worth of `x` each turn for the turns left, less the risk of losing the card each turn (a number: a Corp card's ctx.risk). */
export function perTurn(state: GameState, x: number, owner: 'corp' | 'runner' | number, minTurns = 0, maxTurns = Infinity, wait = 1, lock = 1): number {
  const risk = payoutRisk(owner);
  const turns = Math.min(maxTurns, Math.max(minTurns, turnsLeft(state)));
  let value = 0;
  for (let t = 1; t <= turns; t++) value += x * (wait * (1 - risk)) ** t * lock ** (t - 1);
  return logValue('effectOverTurns', 'perTurn', state, value, x, owner, minTurns, maxTurns, wait, lock, risk);
}

/** The lock-down per turn. */
export const lock = (): number => P(K.lockdown);

/**
 * Valuation V-A's disagreement log (docs/ai-priced-quantities.md, valuation table; scripts/value-owners/log.ts): an owner
 * or copy hands the value it priced, unchanged, to the diagnostics sink's onValue. The arguments wait in `logged` so a
 * call allocates nothing while no sink is installed (play); the last argument passed on is the depth of the guardLoop chain open at the call (`pricing`, below).
 */
const logged = { quantity: '', site: '', state: undefined as GameState | undefined, value: 0, a: undefined as unknown, b: undefined as unknown, c: undefined as unknown, d: undefined as unknown, e: undefined as unknown, f: undefined as unknown, g: undefined as unknown, h: undefined as unknown };
const sendLogged = (sink: Diagnostics) => {
  const l = logged;
  sink.onValue?.(l.quantity, l.site, l.state, l.value, [l.a, l.b, l.c, l.d, l.e, l.f, l.g, l.h, pricing.length]);
};
export function logValue(quantity: string, site: string, state: GameState | undefined, value: number, a?: unknown, b?: unknown, c?: unknown, d?: unknown, e?: unknown, f?: unknown, g?: unknown, h?: unknown): number {
  const l = logged;
  l.quantity = quantity;
  l.site = site;
  l.state = state;
  l.value = value;
  l.a = a; l.b = b; l.c = c; l.d = d; l.e = e; l.f = f; l.g = g; l.h = h;
  note(sendLogged);
  l.state = undefined;
  return value;
}

/*
 * Value loops (Jeff's rule): a card's worth can depend on another's,
 * which can depend on the first (ice with a tag subroutine prices tags, tags
 * price the rig, the rig prices that ice again). Each main lookup runs
 * through guardLoop: a lookup already in progress further up returns its
 * flat value instead of looping. Tests fail on a loop (so the valuation gets
 * fixed); batches count them (valueLoops, printed with the results); play
 * just carries on.
 */
const pricing: string[] = [];
/** Loops met since the last reset, by chain ("a > b > a"). */
export const valueLoops = new Map<string, number>();
const loopsFail = (): boolean => typeof process !== 'undefined' && !!process.env?.VITEST && !process.env?.VALUE_LOOPS_OK;

/**
 * Runs `work` as a lookup of its own, outside the lookups in progress (planner speed tier 2: a deck card priced once
 * for the whole decision is priced the same whoever asked first). Loops inside `work` are still guarded.
 */
export function pricingApart<T>(work: () => T): T {
  const outer = pricing.splice(0);
  try {
    return work();
  } finally {
    pricing.splice(0, pricing.length, ...outer);
  }
}

const stateIds = new WeakMap<GameState, number>();
let nextStateId = 0;

/** A number for this position object, the same each time it is asked (guardLoop's lookups). */
export function positionSerial(state: GameState): number {
  let id = stateIds.get(state);
  if (id === undefined) stateIds.set(state, (id = nextStateId++));
  return id;
}

/**
 * The entries of a value map keyed by the position itself:
 * the map hangs on the GameState object, so a value is only ever served for the board it was worked out on, and the
 * entries die with their state (no size cap, no game scope). The inner key holds only what is not in the state. Exact
 * only while no code writes to a state after a value was asked on it (askedFreeze checks that in the tests).
 * damageThreat, drawWorth and clickWorth use it.
 */
export function stateEntries<V>(maps: WeakMap<GameState, Map<string, V>>, state: GameState): Map<string, V> {
  const generation = generations.get(maps) ?? 0;
  let entries = maps.get(state);
  if (!entries || madeIn.get(entries) !== generation) {
    maps.set(state, (entries = new Map()));
    madeIn.set(entries, generation);
    freezeAsked(state);
  }
  return entries;
}
/**
 * The generation key of the stateEntries maps: a WeakMap can't be emptied, so its clear helper
 * (tests, scripts) moves the map to a new generation, and a board's entries from an older one are dropped as it is next
 * asked. The maps stay `const`; in play nothing clears them (generation 0 throughout).
 */
const generations = new WeakMap<object, number>();
const madeIn = new WeakMap<Map<string, unknown>, number>();
/** Empties a stateEntries map (its entries of every board are dropped as each is next asked). */
export function clearStateEntries<V>(maps: WeakMap<GameState, Map<string, V>>): void {
  generations.set(maps, (generations.get(maps) ?? 0) + 1);
}
/** The asked-state tripwire for a by-position map that is not a stateEntries one (handValues drawMoney's memo): `state`, frozen when askedFreeze is on. */
export function freezeAsked(state: GameState): GameState {
  if (askedFreeze.on) freezeDeep(state);
  return state;
}
/**
 * Test-only tripwire: an asked state is read only. With `on`, a state is frozen
 * through and through when its first stateEntries entry is made, so any later write to it throws (strict mode). On in
 * the test runs (tests/setup.ts), off in play.
 */
export const askedFreeze = { on: false, frozen: 0 };
function freezeDeep(root: object): void {
  const stack: object[] = [root];
  while (stack.length) {
    const x = stack.pop()!;
    if (Object.isFrozen(x)) continue;
    Object.freeze(x);
    askedFreeze.frozen++;
    for (const v of Object.values(x)) if (v && typeof v === 'object') stack.push(v);
  }
}

/** `key` names the lookup; the same lookup on another position (a rig with a card taken out) is not a loop. */
export function guardLoop<T>(state: GameState | undefined, key: string, flat: () => T, work: () => T): T {
  if (!state) return work();
  key = `${key} @${positionSerial(state)}`;
  const at = pricing.indexOf(key);
  if (at >= 0) {
    const chain = [...pricing.slice(at), key].join(' > ');
    valueLoops.set(chain, (valueLoops.get(chain) ?? 0) + 1);
    if (loopsFail()) throw new Error(`Value loop: ${chain}`);
    return flat();
  }
  pricing.push(key);
  try {
    return work();
  } finally {
    pricing.pop();
  }
}
