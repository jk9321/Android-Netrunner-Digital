import { CardInstance, GameState, SideCode, getCardDefinition } from '../core';
import { certainInArchives, certainInHand, hiddenFromRunner, isAdvanceableCode, lossesFor, runnerRootKinds, seenInHand, sureInHand } from '../core/engine/helpers';
import { certainRdMarks } from '../core/engine/rdKnowledge';
import { memo, sideCards, stateEntries } from './valueModel';
import { corpSeenGrip } from './oracle';
import { holdEstimate } from './holdRate';

/**
 * Owner of the Corp's hidden-card pool, per viewer (registry row "The Corp's hidden-card
 * pool"). Every reader that asks "what could an
 * unseen Corp card be" (agenda odds and points, trap odds, the ice pool, the tag punisher share, a remote root card's
 * odds, the Corp's own R&D) reads this pool, so they count "unseen" one way.
 *
 * The pool, as a multiset of card codes:
 *  - Runner: the codes of HQ, R&D, facedown Archives, the facedown root cards and the facedown installed ice the Runner
 *    can't see (hiddenFromRunner), less what the engine's marks hold certain: the facedown Archives cards
 *    (certainInArchives), the HQ cards surely there (sureHqCodes), the R&D marks still certain (certainRdMarks). As a
 *    multiset that is the decklist less the public cards less the marks, so no hidden card is read (rule 10.2.2a; a card
 *    seen in a hidden zone is known while surely there, 10.2.2b, 1.12.3). Inside a reply sample it is the sample's own
 *    deal (built from the sample's zones, which the deal only permutes).
 *  - Corp: its R&D (the Corp knows HQ, its installed cards and Archives; as a multiset R&D is the decklist less every card
 *    the Corp knows is elsewhere; never R&D's order, 10.2.2a).
 * Out of every pool: a Corp card removed from the game (rules 4.9.4-4.9.6: inactive, open) and a facedown card hosted on
 * another card (4.1.7c: its location is its host, so no breach reaches it, 7.4.1a; 1.13.2b: it may be on a Runner card).
 *
 * The viewer is always passed by the reader: a Runner-view reader, and the Corp's models of the Runner
 * (boardNeed, the reply's Runner, the Runner's rig in the Corp's leaf, canTank), pass 'runner'; only the Corp's own card
 * formulas and Spin Doctor's `spent` pass 'corp' (tests/u5Pools.test.ts pins the list).
 */
export interface HiddenPool {
  /** The codes the viewer can't place. */
  codes: string[];
  /** Facedown installed ice in `codes`: ice by its position, so out of an unseen central card's odds. */
  hiddenIce: number;
  /** The codes the engine's marks took out (Runner: surely in facedown Archives, HQ or R&D; none for the Corp). */
  removed: string[];
  viewer: SideCode;
}

const pools = new WeakMap<GameState, Map<string, HiddenPool>>();
const typeOf = (code: string): string => getCardDefinition(code).type_code;
const isAgenda = (code: string): boolean => typeOf(code) === 'agenda';

/**
 * The pool for `viewer`, built once per board (a board is never changed after the AI reads it: RULE-NO-MUTATE-AFTER-LEGALITY;
 * through stateEntries, so the test runs freeze an asked board and a test that marks a board after reading it fails loudly).
 * A function of the board alone: no pricing frame in the key.
 */
export function onePool(state: GameState, viewer: SideCode): HiddenPool {
  const entries = stateEntries(pools, state);
  let p = entries.get(viewer);
  if (!p) entries.set(viewer, (p = build(state, viewer)));
  return p;
}

/**
 * The HQ cards the Runner surely knows are there, by code: the agendas and the rest, each class by its sure count
 * (sureInHand, I83), as hqKnown below counts them. Known approximation (step 0's note 2, kept): the count is by class,
 * so the code taken out can be a copy that left; it only removes a code present in a hidden zone, so it never adds a card.
 */
export function sureHqCodes(state: GameState): string[] {
  const seen = seenInHand(state, 'corp').map(e => e.code);
  const agendas = seen.filter(isAgenda).slice(0, sureInHand(state, 'corp', isAgenda));
  const rest = seen.filter(c => !isAgenda(c)).slice(0, sureInHand(state, 'corp', c => !isAgenda(c)));
  return [...agendas, ...rest];
}

/**
 * HQ's size and the HQ cards the Runner surely knows are there (sureInHand, I83; 10.2.2b, 1.12.3): the agendas, all of
 * them (agendas and the rest, at most HQ's size), and the cards it can't place (`unseen`). The one count of HQ's split
 * into sure and unseen cards: runs.ts's HQ access prices (hqAgendaOdds, hqAgendaWorth, the breach's win chance, the
 * trap price) and zoneAgendas read it.
 */
export function hqKnown(state: GameState): { size: number; agendas: number; known: number; unseen: number } {
  const size = state.corp.hq.length;
  const agendas = sureInHand(state, 'corp', isAgenda);
  const known = Math.min(size, agendas + sureInHand(state, 'corp', c => !isAgenda(c)));
  return { size, agendas, known, unseen: size - known };
}

/** The seen-but-not-sure HQ cards hqMaybe mixes over (2^n subsets), the likeliest first. */
const HQ_MAYBE_CAP = 8;

/** hqMaybe's answer: the entries with their chance to be there, the subsets of them that can be, and HQ's room for them. */
export interface HqMaybe {
  entries: { code: string; p: number }[];
  /** `there`: indices into `entries`, ascending; `w`: the subset's weight (they sum to 1). */
  masks: { there: number[]; w: number }[];
  /** The HQ cards the entries compete for: a reader's fresh cards in a subset are `room` less the subset's. */
  room: number;
}

/**
 * The HQ cards the Runner saw but no longer surely knows are there (seenInHand less certainInHand, by code and count:
 * the surest entries are the sure ones; rules 10.2.2b, 1.12.3), the one owner of their chance to still be there, read by
 * the damage clock (effectValues flatlineOdds, certainUsesOf) and the HQ belief. Each entry's own chance is p0 = h / (h + L):
 * L cards that could have been it (lossesFor) left a hand of h + L unseen since the sighting, h being HQ's size now
 * (exact for departures at random with no draws between; a Corp keeping its card makes it a lower bound). The entries
 * compete for HQ's cards less the ones sure by code (`room`), and at least hqKnown's count of sure cards less those are
 * among them (sureCount matches across codes: some of these entries are surely there, not which); so the subsets that
 * can be there hold from that many up to `room`, each weighted by its p0s and normalized, and an entry's `p` is the
 * weight of the subsets holding it. Named approximation: past the HQ_MAYBE_CAP likeliest, an entry is left out (a card
 * it surely accounts for stays out of `room`, the rest read as fresh cards).
 */
export function hqMaybe(state: GameState): HqMaybe {
  return memo(state, 'hqMaybe', () => {
    const size = state.corp.hq.length;
    const sure = new Map(certainInHand(state, 'corp'));
    const byCode = new Map<string, number[]>();
    for (const e of size > 0 ? seenInHand(state, 'corp') : []) byCode.set(e.code, [...(byCode.get(e.code) ?? []), lossesFor(e, getCardDefinition(e.code)?.type_code ?? '')]);
    const p0s: { code: string; p0: number }[] = [];
    for (const [code, ls] of byCode) {
      ls.sort((a, b) => a - b);
      for (const l of ls.slice(sure.get(code) ?? 0)) if (l > 0) p0s.push({ code, p0: size / (size + l) });
    }
    p0s.sort((a, b) => b.p0 - a.p0);
    p0s.length = Math.min(p0s.length, HQ_MAYBE_CAP);
    const byCodeSure = [...sure.values()].reduce((n, k) => n + k, 0);
    const surely = Math.max(0, hqKnown(state).known - byCodeSure);
    const cut = Math.max(0, surely - p0s.length);
    const room = Math.max(0, size - byCodeSure - cut);
    const lo = surely - cut;
    const masks: HqMaybe['masks'] = [];
    let total = 0;
    for (let m = 0; m < 1 << p0s.length; m++) {
      const there = p0s.flatMap((_, i) => (m & (1 << i) ? [i] : []));
      if (there.length < lo || there.length > room) continue;
      const w = p0s.reduce((x, e, i) => x * (m & (1 << i) ? e.p0 : 1 - e.p0), 1);
      masks.push({ there, w });
      total += w;
    }
    for (const k of masks) k.w /= total;
    const entries = p0s.map((e, i) => ({ code: e.code, p: masks.reduce((x, k) => x + (k.there.includes(i) ? k.w : 0), 0) }));
    return { entries, masks, room };
  });
}

function build(state: GameState, viewer: SideCode): HiddenPool {
  const corp = state.corp;
  if (viewer === 'corp') return { codes: corp.rd.map(c => c.cardCode), hiddenIce: 0, removed: [], viewer };
  const servers = Object.values(corp.servers);
  const ice = servers.flatMap(s => s.ice.filter(hiddenFromRunner));
  const codes = [...corp.hq, ...corp.rd, ...corp.archives.faceDown, ...servers.flatMap(s => s.root.filter(hiddenFromRunner)), ...ice].map(c => c.cardCode);
  const removed: string[] = [];
  const out = (code: string) => {
    const at = codes.indexOf(code);
    if (at >= 0) removed.push(...codes.splice(at, 1));
  };
  for (const [code, n] of certainInArchives(state)) for (let i = 0; i < n; i++) out(code);
  for (const code of sureHqCodes(state)) out(code);
  for (const e of certainRdMarks(state)) out(e.code);
  return { codes, hiddenIce: ice.length, removed, viewer };
}

/**
 * The Runner's cards hidden from the Corp, as the Corp's guesses deal them (runnerReply.ts guessHidden, the reply's and
 * the decision view's deal): `seen`, the grip cards the Corp surely knows are there (corpSeenGrip, rules 10.2.2b,
 * 1.12.3); `unseen`, the rest of the grip then the stack, each in its zone's order (as a multiset the Runner's deck list
 * less its public cards and the seen ones, 10.2.2a: one board's answer is its decision view's); `grip`, how many of
 * `unseen` are in the grip (a public count).
 */
export function runnerHidden(state: GameState, channel: 'threat' | 'reply' = 'reply'): { seen: CardInstance[]; unseen: CardInstance[]; grip: number } {
  const known = corpSeenGrip(state, channel);
  const seen = state.runner.grip.filter(c => known.has(c.instanceId));
  const unseen = [...state.runner.grip.filter(c => !known.has(c.instanceId)), ...state.runner.stack];
  return { seen, unseen, grip: state.runner.grip.length - seen.length };
}

// ------------------------------------------------------------------------------------------------ readings
/** The pool's agenda codes. */
export const poolAgendas = (p: HiddenPool): string[] => p.codes.filter(isAgenda);

/**
 * The unseen central cards (F177): the pool less its facedown installed ice. The hidden ice
 * are `hiddenIce` of the pool's ice codes (`iceIn`), and the Runner can't tell which, so a central card is ice with the
 * pool's ice share left over: `factor` = (iceIn - hiddenIce) / iceIn (0 with no ice code, or fewer than are hidden: a
 * sure-card removal took one). One denominator for both readings below.
 */
export function centralBase(p: HiddenPool): { unseen: number; factor: number } {
  const iceIn = p.codes.filter(c => typeOf(c) === 'ice').length;
  return { unseen: Math.max(0, p.codes.length - Math.min(p.hiddenIce, iceIn)), factor: iceIn > 0 ? Math.max(0, iceIn - p.hiddenIce) / iceIn : 0 };
}
const share = (x: number, n: number): number => (n > 0 ? Math.min(1, Math.max(0, x / n)) : 0);

/** An unseen central card (HQ, R&D, facedown Archives): the chance it is an agenda (never ice), and the count that divides. */
export function centralOdds(p: HiddenPool): { odds: number; unseen: number } {
  const { unseen } = centralBase(p);
  return { odds: share(poolAgendas(p).length, unseen), unseen };
}

/** An unseen HQ card's and an unseen R&D card's agenda odds, Runner view (zoneAgendaOdds). */
export interface ZoneOdds {
  hq: number;
  rd: number;
}

/**
 * The one owner of the Runner view's agenda odds by central zone (registry row "Agenda odds, Runner view"): the chance an
 * HQ card the Runner can't place is an agenda, and the same for an R&D card. Every Runner-view reader of an HQ or R&D
 * card's odds (runs.ts serverWorth, hqAgendaOdds' unseen part, bestOfRdWorth; effectValues.ts accessWorth by zone) and the
 * Runner's dealt view (runnerReply.ts guessRunnerView) read it; the sure cards (hqKnown, certainRdMarks) stay their
 * readers' own. Kept per board (memo), a function of the board's public facts alone (zoneAgendas).
 */
export function zoneAgendaOdds(state: GameState): ZoneOdds {
  return memo(state, 'zoneAgendaOdds', () => {
    const z = zoneAgendas(state);
    // a zone the count prices at the pool's odds (the opening board: the cards out of R&D are a fair share) reads the
    // pool's own number, so float noise from the count never splits an HQ/R&D tie the pooled odds left even
    const near = (x: number): number => (Math.abs(x - z.pooled) < 1e-9 ? z.pooled : x);
    return { hq: near(z.hqUnseen > 0 ? z.hq / z.hqUnseen : z.pooled), rd: near(z.rdUnseen > 0 ? Math.min(1, z.rd / z.rdUnseen) : z.pooled) };
  });
}

/**
 * The agendas the Runner expects among the cards it can't place, by zone (R-308; step 0 r-d/r308/step0.md), from open
 * facts only: the Corp's decklist (N cards, A agendas; both lists are known, RULE-HIDDEN-INFO), R&D's size (rule 4.2.4,
 * so K = N - |R&D| cards are out of R&D, whatever moved them), HQ's size (4.3.4), and the pool (onePool: the decklist less
 * the public cards and the marks). The one assumption is the rules' own: R&D is shuffled (a random subset of the deck), so
 * the K cards out of it hold a ~ HG(N, A, K) agendas, bounded by what is public: at least the agendas known out of R&D
 * (A less the pool's and the seen cards' agendas: scored, stolen, faceup in Archives, known facedown, removed),
 * at most those plus the hidden places out of R&D that can hold one (HQ's unseen cards, facedown roots that need not be an
 * upgrade, facedown Archives cards not known). The cards the Runner saw in place by access (HQ's sure cards, R&D's
 * marks) are a random sample, so they leave the count as themselves (10.2.2b, 1.12.3); a card it saw in HQ but is no longer
 * sure of does so at its chance to still be there (hqMaybe's subsets, each read as if its cards were sure, the other
 * unseen HQ cards fresh), not as a fresh card. The cards the Corp made public
 * itself (played, installed, scored) were chosen, not sampled: they count at PLAYED_CARDS_WEIGHT of a random sample's
 * evidence (drawnAgendas' `shown`), since the Corp plays its ice and operations and can hold its agendas.
 * The hidden agendas out of R&D go to the facedown roots at their belief (rootAgendaBelief) and to facedown
 * Archives at the Archives price (archivesAgendaShare: the pool's odds times the measured share); HQ takes the
 * rest, within its unseen cards, count by count; R&D's unseen cards take the pool's agendas left. The zones sum to the
 * pool's agendas.
 * Named approximations: a search that pulls a card from R&D (8.7) and a shuffle of hidden HQ cards into R&D break the
 * random subset; the root odds read here are the belief's (rootAgendaBelief).
 */
export function zoneAgendas(state: GameState): ZoneAgendas {
  return memo(state, 'zoneAgendas', () => zoneAgendasOf(state));
}

/** zoneAgendas' counts; `baseRoots`, the roots' summed base belief (rootBaseBelief) that rootAgendaBelief scales to `roots`. */
export interface ZoneAgendas { hq: number; hqUnseen: number; rd: number; rdUnseen: number; roots: number; archives: number; pooled: number; baseRoots: number }

function zoneAgendasOf(state: GameState): ZoneAgendas {
  const corp = state.corp;
  const p = onePool(state, 'runner');
  const pooled = centralOdds(p).odds;
  const { all, agendas } = corpDeckCounts(state);
  const marks = certainRdMarks(state);
  const sure = sureHqCodes(state);
  const hidden = poolAgendas(p).length;
  // The cards the Runner saw where they are (HQ's sure cards, R&D's certain marks) were shown by a random access, not
  // chosen by the Corp, so they condition as themselves: out of the deck the count draws from (and HQ's out of the draw)
  const seenAgendas = sure.filter(isAgenda).length + marks.filter(e => isAgenda(e.code)).length;
  const deckLeft = all - sure.length - marks.length;
  const agendasLeft = agendas - seenAgendas;
  const known = Math.max(0, agendasLeft - hidden);
  const hqUnseen = hqKnown(state).unseen;
  const roots = Object.values(corp.servers).flatMap(s => s.root.filter(c => hiddenFromRunner(c) && !runnerRootKinds(state, c)?.upgradeOnly));
  const archives = Math.max(0, corp.archives.faceDown.length - certainInArchives(state).reduce((n, [, k]) => n + k, 0));
  const baseRoots = roots.reduce((n, c) => n + rootBaseBelief(state, p, c), 0);
  const inArchives = archives * archivesAgendaShare(state);
  // HQ's share of each possible count, within its unseen cards, averaged over the counts (not the share of the mean)
  // The drawn cards the Corp made public (everything out of R&D but the hidden places; facedown ice counts by its place)
  const drawn = all - corp.rd.length - sure.length;
  const shown = { cards: drawn - (corp.hq.length - sure.length) - roots.length - archives, agendas: known };
  // The seen-not-sure HQ cards (hqMaybe), mixed over which of them are still there: those there condition as the sure
  // ones do (out of the deck and the draw, each an agenda or not by its seen code), the rest of hqMaybe's room is fresh.
  // HQ's count is its agendas in all (the sure by code, the subset's, the fresh cards') less those hqKnown already holds sure
  // The unplaced agendas (drawn, not public) split by this Corp's holding rate θ (holdEstimate, mixed over its grid): each
  // is in HQ at θ_eff (θ while a facedown root could hold one, else 1); the rest go to facedown Archives (their share,
  // off the top) and the facedown roots (one agenda a card), and what the roots can't take is in HQ after all
  // (unplacedSplit). The roots' total is what rootAgendaBelief shares out. The played cards' weight moves with θ (holdWeight)
  const maybe = hqMaybe(state);
  const sureAgendas = sure.filter(isAgenda).length;
  const hold = holdEstimate(state, { all, agendas });
  const byCount = new Map<string, { hq: number; roots: number }>();
  let inHq = 0;
  let inRoots = 0;
  hold.posterior.forEach((p, i) => {
    if (p < 1e-9) return;
    const theta = roots.length > 0 ? hold.read[i] : 1;
    const weight = holdWeight(hold.read[i]);
    for (const { there, w } of maybe.masks) {
      const n = there.length;
      const a = there.filter(j => isAgenda(maybe.entries[j].code)).length;
      const key = `${theta}:${weight}:${n}:${a}`;
      let v = byCount.get(key);
      if (v === undefined) {
        const fresh = maybe.room - n;
        const mean = (part: 'hq' | 'roots') =>
          drawnAgendas(deckLeft - n, agendasLeft - a, drawn - n, known, known + fresh + roots.length + archives, x => unplacedSplit(x - known, theta, fresh, roots.length, inArchives)[part], shown, weight);
        v = { hq: sureAgendas + a + mean('hq'), roots: mean('roots') };
        byCount.set(key, v);
      }
      inHq += p * w * v.hq;
      inRoots += p * w * v.roots;
    }
  });
  const hq = Math.max(0, inHq - hqKnown(state).agendas);
  return { hq, hqUnseen, rd: Math.max(0, hidden - hq - inRoots - inArchives), rdUnseen: Math.max(0, corp.rd.length - marks.length), roots: inRoots, archives: inArchives, pooled, baseRoots };
}

/**
 * How far the cards the Corp has made public out of its draws count as a random sample of them (R-333). 0: not at all
 * (the Corp chose them, so they say nothing); 1: fully (L(x) as plain sampling odds). Measured on the hidden HQ cards'
 * real agendas at the Runner's turn starts (450 self-play games, 5,655 rows; r-d/r333/fit-report.md): the least
 * log-loss weight is 0.5 overall, 0.30 against a Corp that holds an agenda in HQ (an agenda seen there at 3+ turn
 * starts), 1.0 against one that does not, and about 0.8 on Jeff's 45 games. 0.4 keeps the holding Corp's HQ read
 * (0.330 v real 0.347; 0.5 reads 0.309) and cuts the overall over-read from +0.092 to +0.033.
 */
export const PLAYED_CARDS_WEIGHT = 0.4;

/**
 * The played cards' weight (PLAYED_CARDS_WEIGHT's role) by the Corp's holding rate θ: W(θ) = install + (hold - install) θ,
 * fitted jointly with the split (R-337 step 0 section 5). Both at the R-333 weight until that fit.
 */
export const HOLD_WEIGHTS = { hold: PLAYED_CARDS_WEIGHT, install: PLAYED_CARDS_WEIGHT };
export const holdWeight = (theta: number): number => HOLD_WEIGHTS.install + (HOLD_WEIGHTS.hold - HOLD_WEIGHTS.install) * theta;

/**
 * Where `v` drawn agendas not public are, by the Corp's holding rate: each is in HQ at `theta` (B ~ Bin(v, θ)); each
 * agenda's facedown-Archives share (inArchives / v) comes off the top; the rest fill the facedown roots up to `rootRoom`
 * (one agenda a facedown root card), and any left over is in HQ after all. HQ capped by its `fresh` cards.
 */
export function unplacedSplit(v: number, theta: number, fresh: number, rootRoom: number, inArchives: number): { hq: number; roots: number } {
  if (v <= 0) return { hq: 0, roots: 0 };
  const s = Math.max(0, v - inArchives) / v;
  const at = (b: number) => {
    const roots = Math.min(rootRoom, (v - b) * s);
    return { hq: Math.min(fresh, b * s + (v - b) * s - roots), roots };
  };
  if (theta <= 0) return at(0);
  if (theta >= 1) return at(v);
  const out = { hq: 0, roots: 0 };
  let choose = 1; // C(v, b)
  for (let b = 0; b <= v; b++) {
    if (b > 0) choose = (choose * (v - b + 1)) / b;
    const w = choose * Math.pow(theta, b) * Math.pow(1 - theta, v - b);
    const x = at(b);
    out.hq += w * x.hq;
    out.roots += w * x.roots;
  }
  return out;
}

/** The Corp's decklist (with its cards removed from the game): its size and agendas (both lists are known, RULE-HIDDEN-INFO). */
export function corpDeckCounts(state: GameState): { all: number; agendas: number } {
  const deck = [...sideCards(state, 'corp'), ...state.removedFromGame.filter(c => getCardDefinition(c.cardCode).side_code === 'corp')];
  return { all: deck.length, agendas: deck.filter(c => isAgenda(c.cardCode)).length };
}

/**
 * The mean of `f(x)` over x ~ HG(n, a, k) (agendas among k cards drawn from n holding a) given lo <= x <= hi; `f` at the
 * bound nearest the plain mean if no count fits. `shown`: the drawn cards the Corp made public and the agendas among
 * them, each count weighted by L(x)^weight (PLAYED_CARDS_WEIGHT unless given), L(x) = C(x, agendas) C(k - x, cards - agendas) / C(k, cards), the
 * odds that a random `cards`-card subset of the draw holds exactly those agendas; the plain HG weights if no count fits it.
 */
export function drawnAgendas(n: number, a: number, k: number, lo: number, hi: number, f: (x: number) => number, shown?: { cards: number; agendas: number }, weight = PLAYED_CARDS_WEIGHT): number {
  const lnC = (x: number, y: number) => {
    if (y < 0 || y > x) return -Infinity;
    let v = 0;
    for (let i = 0; i < y; i++) v += Math.log(x - i) - Math.log(i + 1);
    return v;
  };
  const mean = (beta: number): number | null => {
    let weight = 0;
    let sum = 0;
    for (let x = Math.max(lo, 0, k - (n - a)); x <= Math.min(hi, a, k); x++) {
      const lnL = beta > 0 && shown ? beta * (lnC(x, shown.agendas) + lnC(k - x, shown.cards - shown.agendas)) : 0;
      const w = Math.exp(lnC(a, x) + lnC(n - a, k - x) - lnC(n, k) + lnL);
      weight += w;
      sum += w * f(x);
    }
    return weight > 0 ? sum / weight : null;
  };
  return mean(weight) ?? mean(0) ?? f(Math.round(Math.min(hi, Math.max(lo, n > 0 ? (a * k) / n : 0))));
}

/**
 * The share of the pool's agenda odds a facedown Archives card keeps (the Corp chose to discard it, so rarely an agenda):
 * open Archives and Archives behind ice. Measured in the odds re-count (scripts/odds-recount.ts): open 1.0% agendas of 23,411
 * card-turns, where pool odds x 0.05 forecast 1.0%; iced 5.7% of 1,025, where x 0.10 forecast 2.0% (so 0.28).
 */
export const ARCHIVES_CHOSEN_SHARE = { open: 0.05, iced: 0.28 };

/** archivesChosenShare for the board's Archives (iced or not). */
export const archivesChosenShare = (state: GameState): number => (state.corp.servers.archives.ice.length === 0 ? ARCHIVES_CHOSEN_SHARE.open : ARCHIVES_CHOSEN_SHARE.iced);

/**
 * The chance an unseen facedown Archives card is an agenda, Runner view: the pool's central odds times the share the Corp's
 * choice keeps (archivesChosenShare). Read by runs.ts serverWorth's Archives breach and zoneAgendas.
 */
export const archivesAgendaShare = (state: GameState): number => centralOdds(onePool(state, 'runner')).odds * archivesChosenShare(state);

/**
 * How often a facedown unadvanced card in a remote with no ice is an agenda, against the pool's share: measured 3.3% of
 * 2,901 such card-turns in 900 Standard-pool self-play games against a pool share of 37.6% (scripts/odds-recount.ts,
 * /mnt/project-files/netrunner-ai/ideas/odds-recount/report.md); Jeff's own Corp games 0 of 35. Read by the BELIEF only
 * (rootAgendaBelief: where the Corp's agendas are), never as the price of checking a card the Corp could score next turn
 * (runs.ts remoteAgendaOdds, bareLiveThreat): the share is the Corp's answer to a Runner that checks (red team
 * /mnt/project-files/adversarial/2026-12-14-bare-remote/findings.md F1, F2).
 */
export const BARE_REMOTE_AGENDA_SHARE = 0.09;

/** A card in the root of a remote with no ice in front of it. */
export const inBareRemote = (state: GameState, card: CardInstance): boolean =>
  Object.values(state.corp.servers).some(s => s.isRemote && s.ice.length === 0 && s.root.some(c => c.instanceId === card.instanceId));

/**
 * Whether a card places advancement counters on any installed card (CardAI placesOn 'any'). Filled by evaluate.ts as it
 * loads (hiddenPool.ts reads no card table directly: cards/ imports the files that import this one, and a direct import
 * grows their load cycle, tests/codeHealth.test.ts). Unset throws.
 */
let placesOnAny: ((code: string) => boolean) | null = null;
export const setPlacesOnAny = (fn: (code: string) => boolean): void => void (placesOnAny = fn);

/**
 * Whether the Runner has seen a Corp card that places advancement counters on any installed card (CardAI placesOn 'any':
 * Seamless Launch, Mitosis, La Costa Grid, Akhet; rule 1.18.2) in use this game: faceup in Archives, removed from the
 * game, rezzed or faceup installed, or in the Corp's score area. Public cards only (RULE-HIDDEN-INFO). Where one is, the
 * counters on an advanced facedown card need not come from an advance (rule 1.18.3), so the belief reads that card at
 * the root kinds' share. A placer still unseen (in HQ or R&D) has not been used, so it placed none. Named
 * approximation: a use before the card was installed counts too. Owner of the read of public any-card placer uses.
 */
export function anyPlacerSeen(state: GameState): boolean {
  if (!placesOnAny) throw new Error('hiddenPool setPlacesOnAny is not registered: src/ai/evaluate.ts has not loaded');
  const any = placesOnAny;
  return memo(state, 'anyPlacerSeen', () => {
    const installed = Object.values(state.corp.servers).flatMap(s => [...s.ice, ...s.root]).filter(c => c.isRezzed || c.faceUp);
    return [...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.removedFromGame, ...installed].some(c => any(c.cardCode));
  });
}

/**
 * The Runner's hidden-card pool by root kind (agendas, assets, upgrades; the assets and upgrades that can be advanced,
 * the engine's isAdvanceableCode, rule 1.18.3), and an advanced facedown root card's agenda share in both views: `check`
 * (the price of checking it, runs.ts remoteAgendaOdds) the agendas over the agendas and the advanceable assets and
 * upgrades, never ice; `belief` the same, or over every root kind while an any-card placer is seen (anyPlacerSeen). The
 * kinds an unadvanced root reads are the pool's less what the advanced roots are expected to hold (S4): each takes its
 * agenda share of an agenda and the rest of a non-agenda, split as the kinds it can be (the advanceable ones, or every
 * asset and upgrade while an any-card placer is seen), so the roots never hold more agendas than the pool. Memoised per
 * position and viewer; `p` must be the pool onePool returns for p.viewer.
 */
export interface RootCounts {
  /** An advanced card's agenda share, as checked and as believed. */
  advanced: { belief: number; check: number };
  /** The kinds an unadvanced root reads (the pool less the advanced roots' expected cards). */
  agendas: number;
  assets: number;
  upgrades: number;
  /** The pool's own assets and upgrades, all and those that can be advanced (the trap split's denominators, runs.ts rootTrapShare). */
  pool: { assets: number; upgrades: number; advAssets: number; advUpgrades: number };
}
export function rootCounts(state: GameState, p: HiddenPool): RootCounts {
  // Keyed by the viewer: `p` is that viewer's onePool for this board, so one entry per side
  return memo(state, `rootCounts:${p.viewer}`, () => {
    let agendas = 0, assets = 0, upgrades = 0, advAssets = 0, advUpgrades = 0;
    for (const code of p.codes) {
      const t = typeOf(code);
      if (t === 'agenda') agendas++;
      else if (t === 'asset') {
        assets++;
        if (isAdvanceableCode(code)) advAssets++;
      } else if (t === 'upgrade') {
        upgrades++;
        if (isAdvanceableCode(code)) advUpgrades++;
      }
    }
    const any = anyPlacerSeen(state);
    const [s, u] = any ? [assets, upgrades] : [advAssets, advUpgrades];
    const share = (n: number) => (agendas + n > 0 ? agendas / (agendas + n) : 1);
    const advanced = share(s + u);
    const roots = Object.values(state.corp.servers).flatMap(sv => sv.root).filter(c => c.advancementCounters > 0 && hiddenFromRunner(c) && !runnerRootKinds(state, c)?.upgradeOnly).length;
    const rest = roots * (1 - advanced);
    return {
      advanced: { belief: advanced, check: share(advAssets + advUpgrades) },
      agendas: Math.max(0, agendas - roots * advanced),
      assets: Math.max(0, assets - (s + u > 0 ? (rest * s) / (s + u) : 0)),
      upgrades: Math.max(0, upgrades - (s + u > 0 ? (rest * u) / (s + u) : 0)),
      pool: { assets, upgrades, advAssets, advUpgrades },
    };
  });
}

/**
 * Where the Corp's agendas are, for a facedown remote root card (the BELIEF; boardNeed and rootCardAccess read it): the
 * roots' share of this Corp's unplaced agendas (zoneAgendas' roots, by its holding rate θ), shared out over the facedown
 * roots in proportion to rootBaseBelief, at most 1 a card. The price of checking a card (runs.ts remoteAgendaOdds) is the
 * CHECK view of the same counts, and θ does not reach it.
 */
export function rootAgendaBelief(state: GameState, p: HiddenPool, card: CardInstance): number {
  const base = rootBaseBelief(state, p, card);
  if (base <= 0) return 0;
  const z = zoneAgendas(state);
  return z.baseRoots > 0 ? Math.min(1, (base * z.roots) / z.baseRoots) : base;
}

/**
 * A facedown remote root card's agenda chance by its kind alone, before the Corp's holding rate (rootAgendaBelief's
 * weights): rootAgendaBelief shares the roots' total (zoneAgendas) out in these proportions. Also the bare-remote run
 * price's belief (runs.ts remoteAgendaOdds), which θ never reaches (R-337 step 0 M1: θ moves belief views only).
 */
export function rootBaseBelief(state: GameState, p: HiddenPool, card: CardInstance): number {
  if (runnerRootKinds(state, card)?.upgradeOnly) return 0;
  if (card.advancementCounters > 0) return rootCounts(state, p).advanced.belief;
  return rootAgendaOdds(state, p, card) * (inBareRemote(state, card) ? BARE_REMOTE_AGENDA_SHARE : 1);
}

/**
 * An unadvanced facedown remote root card: the chance it is an agenda, A / (U + k (A + S)) over the pool less the
 * advanced roots' expected cards (rootCounts; k facedown cards of one root share its one agenda or asset, 4.6.6e;
 * runnerRootKinds: none where the root allows only an upgrade, 3.6.1, 3.2.1, 3.3.1).
 */
export function rootAgendaOdds(state: GameState, p: HiddenPool, card: CardInstance): number {
  const fact = runnerRootKinds(state, card);
  if (fact?.upgradeOnly) return 0;
  const { agendas, assets, upgrades } = rootCounts(state, p);
  const k = 1 + (fact?.joint.length ?? 0);
  const share = upgrades + k * (agendas + assets);
  return share > 0 ? agendas / share : 0;
}

/** What a facedown installed root card could be: the agenda share of the pool's root kinds, those agendas' typical cost and points, and the rest's mean `keep`. */
export function rootCardOdds(p: HiddenPool, keep: (code: string) => number): { agenda: number; agendaCost: number; agendaPoints: number; other: number } {
  const defs = p.codes.map(c => getCardDefinition(c)).filter(d => d.type_code === 'agenda' || d.type_code === 'asset' || d.type_code === 'upgrade');
  const agendas = defs.filter(d => d.type_code === 'agenda');
  const others = defs.filter(d => d.type_code !== 'agenda');
  const mean = (xs: number[], fallback: number) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : fallback);
  return {
    agenda: defs.length > 0 ? agendas.length / defs.length : 0,
    agendaCost: Math.round(mean(agendas.map(d => d.advancement_cost ?? 3), 3)),
    agendaPoints: mean(agendas.map(d => d.agenda_points ?? 2), 2),
    other: mean(others.map(d => keep(d.code)), 1),
  };
}

/** The pool's traps (codes, by `isTrap`: runs.ts owns what a trap is) and its agendas (count). */
export function poolTraps(p: HiddenPool, isTrap: (code: string) => boolean): { traps: string[]; agendas: number } {
  return { traps: p.codes.filter(isTrap), agendas: poolAgendas(p).length };
}

/** The pool's ice cards, by code (their readers read cardCode only). */
export function poolIce(p: HiddenPool): CardInstance[] {
  return p.codes.filter(c => typeOf(c) === 'ice').map(c => ({ instanceId: '', cardCode: c }) as CardInstance);
}

/**
 * The share of an unseen central card that `which` keeps (the tag punisher share of an HQ card): its non-ice codes, and its
 * ice codes at the central share of the pool's ice (centralBase, F177), over the unseen central cards; in [0, 1].
 */
export function centralShare(p: HiddenPool, which: (code: string) => boolean): number {
  const { unseen, factor } = centralBase(p);
  const hits = p.codes.filter(which);
  const ice = hits.filter(c => typeOf(c) === 'ice').length;
  return share(hits.length - ice + ice * factor, unseen);
}

/** The Corp's own R&D: the chance a card of it is an agenda, those agendas' mean points (0 with none), and how many. */
export function corpRd(state: GameState): { odds: number; points: number; agendas: string[] } {
  const p = onePool(state, 'corp');
  const agendas = poolAgendas(p);
  const points = agendas.length ? agendas.reduce((n, c) => n + (getCardDefinition(c).agenda_points ?? 0), 0) / agendas.length : 0;
  return { odds: p.codes.length > 0 ? Math.min(1, agendas.length / p.codes.length) : 0, points, agendas };
}

/** The chance the first `k` cards of a random order of `n` hold none of `marked` given ones (hypergeometric; `marked` may be an expected count). Read by breakerOdds and the damage clock (effectValues handThreatOdds). */
export function noneFound(n: number, marked: number, k: number): number {
  let p = 1;
  for (let i = 0; i < k && p > 0; i++) p *= Math.max(0, n - marked - i) / (n - i);
  return p;
}
