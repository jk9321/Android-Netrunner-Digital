import { CardInstance, GameState, RdKnownCard, activePrompt, cardDef, createRng, getCardDefinition, nextFloat, shuffleInPlace } from '../core';
import { certainInArchives, certainInHand, dealTripwire, hiddenFromRunner, isAdvanceable, runnerRootKinds } from '../core/engine/helpers';
import { certainRdMarks, knownToCorpInRd, runnerRdMarksForCorp } from '../core/engine/rdKnowledge';
import type { RunnerMemory } from './runs';
import { HeuristicCorpAI } from './corpAI';
import { GameRunner } from './playout';
import { HeuristicRunnerAI } from './runnerAI';
import { pointValue, pointsTerm, sampledEndWorth } from './valueModel';
import { turnSeed } from './threatModel';
import { inReply, note, tally } from './diagnostics';
import { noteSwallowed } from './stepCounts';
import { PLANNER, currentDecisionSeed, searchPiece } from './turnPlanner';
import { frameChecks, plan } from './pricing';
import { promptInPlaceIds, promptShownIds } from './runner/prompt';
import { corpKnowsRd, corpSeenGrip, replySamples, setOraclePlayout } from './oracle';

// plan.oracle.safestRemote's play-out: the batch Runner (HeuristicRunnerAI, its planner on) against the rule-based Corp
setOraclePlayout(start => new GameRunner(start, { corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({}) }, true));

/**
 * The Runner's reply (Jeff, 2026-10-28; plan.runnerReply): the Corp's
 * planner plays each candidate turn on through the Runner's next turn, with
 * the Runner AI standing in for the Runner, and scores the board it leaves.
 * Agenda safety and ice protection are then what the Runner's turn does to
 * them, not a guessed steal chance.
 *
 * No peeking: the Corp doesn't know the Runner's grip and stack, or the order
 * of its own R&D, so each sample redeals the Runner's grip from its unseen
 * cards (grip and stack shuffled together) and shuffles R&D, with a fresh
 * random seed for the rest of the turn.
 */
export const REPLY = {
  /** Runner turns played out per candidate. */
  samples: 2,
  /** Steps in one Runner turn (a safety net). */
  maxSteps: 300,
};

/** Which samples a reply plays: guessHidden deals `from` .. `from + count - 1`. */
export interface ReplyRange { from: number; count: number }

/**
 * A reply's samples (untangle U1d): their mean, each finished sample's value in deal order, and the engine steps they took
 * (`work`). Untangle U1w: `stopped` when the call's `stop` ended a sample (it has no value; no later sample was started).
 */
export interface ReplyResult { mean: number; values: number[]; work: number; stopped?: boolean }

/**
 * What one reply call plays (untangle U1d, the reply hook's input): its samples (the default range when left out), and
 * `redeal` (commit 3, F138): the line's unseen draws, which each sample deals again with R&D (guessHidden).
 * `stop` (untangle U1w, the work cap's inner check): asked before each sample and after every engine step; once true the
 * sample under way ends with no value and no further sample starts (a check at the step boundary, never a throw).
 */
export interface ReplyCall { range?: ReplyRange; redeal?: ReadonlySet<string>; stop?: () => boolean }

/** One line's reply so far, its bonus left out (added once at the end): the sum and count of its samples, their values, their work. */
export interface ReplyLine { sum: number; n: number; values: number[]; work: number }

/** One ask of a budget's round: `count` more samples for line `line` (its index in the lines), dealt from sample `from`. */
export interface ReplyAsk { line: number; from: number; count: number }

/**
 * The reply budget (untangle U1d; plan section 8's root allocation dial): the one owner of how many Runner-reply samples
 * the Corp planner's lines get. A policy, asked with every line's samples so far, the samples spent in the decision,
 * `open` (more lines may still come: it is asked as each line is played, then until it is done once all are in) and the
 * decision's work so far (untangle U1w: `meter`, turnPlanner.ts decisionWork's unit; 0 where no meter is open): it
 * returns the asks to play now, or null for none. A line it never gives a sample is scored by its leaf, without a reply
 * (turnPlanner.ts replyRounds; a reply is never called with 0 samples). A later policy may wait for `open` false and give
 * the leaders more from their `n` onward. `work` on a line counts engine steps, not the meter.
 * `over` (untangle U1w): the work cap, the policy's rule: once it is true for the decision's meter no further sample is
 * played, a sample under way stops at its next step, and the decision is capped (turnPlanner.ts planTurn). A policy
 * without it never caps.
 */
export interface ReplyBudget {
  next(lines: readonly ReplyLine[], spent: number, open: boolean, meter: number): ReplyAsk[] | null;
  over?(meter: number): boolean;
}

/**
 * Today's budget (untangle U1d commit 1, Jeff 2026-11-30 15:35Z: 2 a line until the level-ups): every line `perLine`
 * samples from sample 0. `perLine` is read when the budget is built, inside the planner's decision frame: REPLY.samples
 * (set at run time by head-to-head's REPLY_SAMPLES), THINK.samples under plan.oracle.think.
 * Untangle U1w: sample-major, so a cap starves no line: while lines come, each new line plays its sample 0; once all are
 * in, every line plays sample 1, then sample 2, and so on (a sample's deal is keyed by its index alone, dealFor, so the
 * order changes no value). The work cap `cap` (turnPlanner.ts PLANNER.workCap) is its `over`.
 */
export function replyBudget(perLine = replySamples(REPLY.samples), cap = PLANNER.workCap): ReplyBudget {
  return {
    next: (lines, _spent, open) => {
      const low = lines.reduce((m, l) => Math.min(m, l.n), Infinity);
      if (low >= perLine || (open && low > 0)) return null;
      return lines.flatMap((l, line) => (l.n === low ? [{ line, from: low, count: 1 }] : []));
    },
    over: meter => meter >= cap,
  };
}

/** Whether the Corp planner's reply is this sampled Runner turn (corpAI.ts plan: plan.runnerReply). auditSearch's noise probe re-samples only then. */
export function sampledReply(): boolean {
  return !!plan().runnerReply;
}

/**
 * R&D positions whose card the Runner knows exactly (plan.keepKnownRd; Gemini's second audit, 2026-11-05): the Runner's
 * deal keeps them. Not the Corp's (7.1.2: corpKnownRdSlots); the Hard AI's determinize still reads this (registry debt).
 */
export function knownRdSlots(state: GameState): Set<number> {
  const slots = new Set<number>();
  // B4a 7(e): an exact mark not open to doubt (certainRdMarks: no `left`) is where its card is (the engine's invariant); no id is read
  for (const e of certainRdMarks(state)) if (!e.n0 && e.lo === e.hi) slots.add(e.lo);
  return slots;
}

/** R&D positions whose card the Corp knows (rdKnownToCorp; 4.2.3, 10.2.2b): kept by the Corp's deal only (red team corp-rd-memory finding 7). */
export function corpKnownRdSlots(state: GameState): Set<number> {
  const slots = new Set<number>();
  for (const e of knownToCorpInRd(state)) if (state.corp.rd[e.at]?.instanceId === e.id) slots.add(e.at);
  return slots;
}

/**
 * The Runner's memory of R&D as the Corp can know it on its deal `rd` (red team corp-rd-memory finding 1): the Corp does
 * not see what the Runner accesses (7.1.2) or arranges (8.3.3a) there, so an entry for a card the Corp doesn't know
 * names the first dealt card in its range no other entry took (dropped if none): it never points at a moved card. A
 * share a shuffle left (B4a 7(e), red team b4 finding 6) names a dealt card at a random free place, not the top one.
 */
function runnerRdMemoryOnDeal(state: GameState, rd: CardInstance[], fixed: Set<number>, random: () => number): GameState['corp']['rdKnownToRunner'] {
  const marks = runnerRdMarksForCorp(state);
  if (!marks.length) return [];
  const taken = new Set([...fixed]);
  const out: RdKnownCard[] = [];
  const name = (e: RdKnownCard, at: number) => {
    taken.add(at);
    out.push({ ...e, id: rd[at].instanceId, code: rd[at].cardCode });
  };
  for (const { mark: e, corpAt } of marks) {
    if (corpAt !== undefined && fixed.has(corpAt)) out.push(e);
    else if (e.n0) {
      const open = rd.map((_, i) => i).filter(i => !taken.has(i));
      if (open.length) name(e, open[Math.floor(random() * open.length)]);
    } else {
      let at = e.lo;
      while (at <= Math.min(e.hi, rd.length - 1) && taken.has(at)) at++;
      if (at <= Math.min(e.hi, rd.length - 1)) name(e, at);
    }
  }
  return out;
}

/** R&D shuffled except at `fixed` positions (`canonical`: the loose cards put in instance-id order first, plannerSeed). */
function shuffleRdKeeping<T extends { instanceId: string }>(rng: Parameters<typeof shuffleInPlace>[0], rd: T[], fixed: Set<number>, canonical = false): T[] {
  const rest = rd.filter((_, i) => !fixed.has(i));
  const loose = shuffleInPlace(rng, canonical ? byId(rest) : rest);
  return rd.map((c, i) => (fixed.has(i) ? c : loose.shift()!));
}

const byId = <T extends { instanceId: string }>(cards: T[]): T[] => [...cards].sort((a, b) => (a.instanceId < b.instanceId ? -1 : a.instanceId > b.instanceId ? 1 : 0));

/** The deal's shuffler for sample `k` and the order the cards are dealt from (shared by both sides' guesses). */
function dealFor(state: GameState, k: number) {
  const common = searchPiece('plannerSeed');
  const rng = createRng(((common ? currentDecisionSeed() ?? turnSeed(state) : state.rng?.state ?? 1) ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0);
  const order = common ? byId : <T,>(cards: T[]) => cards;
  return { rng, order, common };
}

/**
 * `state` with the cards the Corp can't see dealt at random (sample `k`): the Corp's view.
 *
 * plan.plannerSearch plannerSeed (structural review item 4): the seed is the decision's (turnPlanner.ts
 * currentDecisionSeed: the game, turn and clicks left; outside a decision the threat's turnSeed), not the end state's rng, and the cards are dealt from a fixed order (by instance id). The
 * planner's candidates end in different rng states whenever one of them drew or shuffled, so each was compared on its
 * own deal as well as its own line; now all candidates of a decision see the same guessed grip, stack and R&D order. Nothing
 * new is read: the same cards are hidden, only which guess is drawn changes.
 */
export function guessHidden(state: GameState, k: number, redeal?: ReadonlySet<string>): GameState {
  const { rng, order, common } = dealFor(state, k);
  // plan.keepKnownHand (Gemini audit, 2026-11-01): grip cards the Corp has seen (MuslihaT, Mutual Favor) stay where they are
  const known = corpSeenGrip(state, 'reply'); // plan.oracle.grip: the whole grip
  const seen = state.runner.grip.filter(c => known.has(c.instanceId));
  const unseen = shuffleInPlace(rng, order([...state.runner.grip.filter(c => !known.has(c.instanceId)), ...state.runner.stack]));
  const grip = [...seen, ...unseen.slice(0, state.runner.grip.length - seen.length)];
  const stack = unseen.slice(state.runner.grip.length - seen.length);
  // plan.oracle.rd: the Corp knows its R&D order, so its guess keeps it; otherwise the places the Corp knows stay put
  if (corpKnowsRd()) return { ...state, rng: createRng(rng.state), runner: { ...state.runner, grip, stack }, corp: { ...state.corp, rd: [...state.corp.rd] } };
  const fixed = corpKnownRdSlots(state);
  // Untangle U1d commit 3 (F138; rules 10.2.2a, 4.2.3): a planner line's unseen draws (`redeal`, turnPlanner.ts redealOf)
  // go back on top of R&D before its one shuffle and are dealt from the top again, as a draw is: each sample sees a guess
  // of what the line drew, not the playout's one deal. No extra randomness: with plannerSeed, R&D is then the cards a
  // line that drew nothing shuffles, so the common deal holds. Only cards still in HQ are dealt again
  const back = redeal?.size ? state.corp.hq.filter(c => redeal.has(c.instanceId)) : [];
  const dealt = shuffleRdKeeping(rng, [...back, ...state.corp.rd], back.length ? new Set([...fixed].map(i => i + back.length)) : fixed, common);
  const drew = dealt.slice(0, back.length);
  const rd = dealt.slice(back.length);
  const hq = back.length ? state.corp.hq.map(c => (redeal!.has(c.instanceId) ? drew.shift()! : c)) : state.corp.hq;
  const rdKnownToRunner = runnerRdMemoryOnDeal(state, rd, fixed, () => nextFloat(rng));
  return { ...state, rng: createRng(rng.state), runner: { ...state.runner, grip, stack }, corp: { ...state.corp, hq, rd, rdKnownToRunner } };
}

/**
 * The Corp cards whose identity the Runner can't see, by the slot they fill (rule 10.2.2a): unrezzed ice it doesn't know
 * (B3 commit 0: an ice it saw rezzed stays known through a derez, runnerKnows; rule 1.12.5, "A card that is turned faceup
 * or facedown is still the same object"; the pool unrezzedDamageRisk reads already leaves it out); facedown root
 * cards it hasn't seen (accessed, `memory`; shown in place, runnerKnows; faceup); and the loose cards, HQ, R&D less the
 * places it knows exactly (knownRdSlots), and facedown Archives (what it knows of those is dealt back by code and count). One owner for "which Corp cards the Runner can't see": the deal below, the Hard AI's determinize
 * (search.ts) and the deciding Runner's prompt guard (runnerAI.ts promptAnswer) all read it.
 */
export function runnerUnknownSlots(state: GameState, memory?: RunnerMemory): { ice: CardInstance[]; root: CardInstance[]; loose: CardInstance[] } {
  const installed = Object.values(state.corp.servers);
  const ice = installed.flatMap(sv => sv.ice).filter(hiddenFromRunner);
  // plan.keepKnownRd: faceup installed cards (BANGUN, Sacrifice Zone Expansion) are public, and so are the cards it has accessed
  const root = installed.flatMap(sv => sv.root).filter(c => hiddenFromRunner(c) && !memory?.has(c.instanceId));
  // B4a 7(e): HQ and facedown Archives are loose whole; the cards the Runner surely knows there are dealt back by code
  // and count (dealRunnerUnknowns), not kept by instance (brief ruling 5)
  const fixedRd = knownRdSlots(state);
  const loose = [...state.corp.hq, ...state.corp.rd.filter((_, i) => !fixedRd.has(i)), ...state.corp.archives.faceDown];
  return { ice, root, loose };
}

/**
 * Re-deals, in place, every Corp card the Runner can't see (runnerUnknownSlots) at random from the cards it could be,
 * by giving the fixed instances other codes, so the board keeps its shape (instance ids, counters, runnerKnows): an
 * unrezzed ice gets an ice, a facedown root card a kind it can be (an advanced one an advanceable card; B4b), and
 * whatever is left goes back into HQ, R&D and Archives (sizes unchanged). `s` must be a copy whose slot cards may be
 * changed. `canonical` (plan.plannerSeed): the codes are dealt from a fixed order (sorted), so the deal depends only on
 * which cards are unseen, not on where they really are. The one owner of "the Runner's guess of the Corp's hidden cards"
 * (ai-honest-runner-view; red team 3): guessRunnerView and the Hard AI's determinize both call it.
 */
export function dealRunnerUnknowns(s: GameState, random: () => number, memory?: RunnerMemory, canonical = false, pins?: ReadonlySet<string>): void {
  const all = runnerUnknownSlots(s, memory);
  // B4d (c): a pinned card (one the Runner's prompt shows) keeps its identity and leaves the slots; the rest are dealt
  // around it (dealSlots counts it toward what the Runner surely knows). No pins: the slots, so the deal, as before
  const free = (cards: CardInstance[]) => (pins?.size ? cards.filter(c => !pins.has(c.instanceId)) : cards);
  const slots = { ice: free(all.ice), root: free(all.root), loose: free(all.loose) };
  const pinned = pins?.size ? [...all.ice, ...all.root, ...all.loose].filter(c => pins.has(c.instanceId)) : [];
  const cards = [...slots.ice, ...slots.root, ...slots.loose];
  const was = cards.map(c => c.cardCode);
  try {
    dealSlots(s, slots, random, canonical, true, pinned);
  } catch (e) {
    if (!(e instanceof Error && e.message.startsWith(NO_CODE))) throw e;
    // Recorded first, so a catch in a play-out can't hide it (B4c part 4); a throw under the tests and fuzzer (frameChecks)
    if (dealTripwire.failures.push(e.message) && frameChecks.on) throw e;
    // R-109 safety net: in play a knowledge bug must not end a game; dealt again without what the Runner knows (pre-B4a)
    dealFallbacks.count++;
    console.warn(`[deal-fallback] ${e.message}; this guess is dealt without the Runner's knowledge (${dealFallbacks.count} so far)`);
    cards.forEach((c, i) => (c.cardCode = was[i]));
    dealSlots(s, slots, random, canonical, false, pinned);
  }
}

const NO_CODE = 'dealRunnerUnknowns: a slot found no code';

/**
 * R-109: the deals that fell back to an unkept guess (dealRunnerUnknowns). In play only: with frameChecks on (the tests,
 * tests/setup.ts, and the engine fuzzer) a slot that finds no code stays a throw.
 */
export const dealFallbacks = { count: 0 };

/**
 * One deal of the slots (dealRunnerUnknowns); `keepKnown` deals what the Runner surely knows to its zone first.
 * `pinned` (B4d (c)): the Corp cards the prompt shows, which keep their codes outside the slots; they count toward the
 * certain counts and the R&D marks they meet (else the zone would get a phantom extra copy, red team RT12), and a pinned
 * agenda or asset holds its remote root's one (3.3.1).
 */
function dealSlots(s: GameState, { ice, root, loose }: ReturnType<typeof runnerUnknownSlots>, random: () => number, canonical: boolean, keepKnown: boolean, pinned: CardInstance[] = []): void {
  const codes = [...ice, ...root, ...loose].map(c => c.cardCode);
  if (canonical) codes.sort();
  for (let i = codes.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [codes[i], codes[j]] = [codes[j], codes[i]];
  }
  const take = (fits: (code: string) => boolean): string | undefined => {
    const i = codes.findIndex(fits);
    return i === -1 ? undefined : codes.splice(i, 1)[0];
  };
  const typeOf = (code: string) => getCardDefinition(code).type_code;
  const isRoot = (code: string) => ['agenda', 'asset', 'upgrade'].includes(typeOf(code));
  // Every slot's own code is in the pool, so each kind has at least as many codes as slots: an ice slot always finds an
  // ice, and a root slot a root card as long as the advanced slots (the constrained ones; advanced is public) are dealt
  // first and fall back to any root card (a card advanced by an effect need not be advanceable), not to their own code,
  // which an earlier slot may have taken (review R1)
  const dealt = (code: string | undefined): string => {
    if (code === undefined) throw new Error(`${NO_CODE} (the pool lost a slot card)`);
    return code;
  };
  // B4a 7(e): what the Runner surely knows of a hidden zone is dealt there first, by code and count, at least that many
  // copies (10.2.2b, 1.12.3): HQ and facedown Archives by the count rule, R&D by a mark not open to doubt (an interval
  // mark inside its places, a shuffle's share anywhere in R&D; exact places are not dealt)
  const kept = new Set<CardInstance>();
  const keep = (slots: CardInstance[], code: string) => {
    const open = slots.filter(c => !kept.has(c));
    const got = open.length ? take(c => c === code) : undefined;
    if (got === undefined) return;
    const card = open[Math.floor(random() * open.length)];
    card.cardCode = got;
    kept.add(card);
  };
  const looseOf = (zone: CardInstance[]) => loose.filter(c => zone.includes(c));
  if (keepKnown) {
    for (const [zone, certain] of [[s.corp.hq, certainInHand(s, 'corp')], [s.corp.archives.faceDown, certainInArchives(s)]] as const) {
      const slots = looseOf(zone);
      const pins = pinned.filter(c => zone.includes(c));
      for (const [code, n] of certain) for (let i = pins.filter(c => c.cardCode === code).length; i < n; i++) keep(slots, code);
    }
    const rdLoose = looseOf(s.corp.rd);
    const marks = certainRdMarks(s).filter(e => !(e.lo === e.hi && !e.n0));
    // A pinned R&D card is the card of one mark of its code that can hold its place (a share anywhere, an interval inside it)
    for (const card of pinned) {
      const at = s.corp.rd.indexOf(card);
      const met = at < 0 ? -1 : marks.findIndex(e => e.code === card.cardCode && (e.n0 !== undefined || (at >= e.lo && at <= e.hi)));
      if (met >= 0) marks.splice(met, 1);
    }
    for (const e of marks) keep(e.n0 ? rdLoose : rdLoose.filter(c => { const at = s.corp.rd.indexOf(c); return at >= e.lo && at <= e.hi; }), e.code);
  }
  for (const card of ice) card.cardCode = dealt(take(code => typeOf(code) === 'ice'));
  // B4b: a root slot gets a kind it can be (runnerRootKinds, from open information: 3.6.1, 3.2.1, 3.3.1, 4.6.6e): an
  // upgrade where only an upgrade can be, first (each such slot's own code is an upgrade, so the pool holds enough), and
  // at most one agenda or asset in a remote root (the rest of its slots then take upgrades); a slot falls back to any
  // root card only if the pool has no upgrade left
  const upgradeOnly = new Set(root.filter(c => runnerRootKinds(s, c)?.upgradeOnly));
  const serverOf = new Map(Object.values(s.corp.servers).flatMap(sv => sv.root.map(c => [c, sv.id] as const)));
  const holdsOne = new Set<string | undefined>();
  const isUpgrade = (code: string) => typeOf(code) === 'upgrade';
  const isOne = (code: string) => typeOf(code) === 'agenda' || typeOf(code) === 'asset';
  for (const card of pinned) if (serverOf.has(card) && isOne(card.cardCode)) holdsOne.add(serverOf.get(card));
  const deal = (card: CardInstance, fits: (code: string) => boolean) => {
    const server = serverOf.get(card);
    const code = dealt((holdsOne.has(server) ? take(code => isUpgrade(code) && fits(code)) ?? take(isUpgrade) : take(fits)) ?? take(isRoot));
    if (isOne(code)) holdsOne.add(server);
    card.cardCode = code;
  };
  for (const card of upgradeOnly) card.cardCode = dealt(take(isUpgrade) ?? take(isRoot));
  const advanced = root.filter(c => c.advancementCounters > 0 && !upgradeOnly.has(c));
  for (const card of advanced) deal(card, code => isRoot(code) && isAdvanceable({ cardCode: code } as CardInstance));
  for (const card of root.filter(c => c.advancementCounters <= 0 && !upgradeOnly.has(c))) deal(card, isRoot);
  loose.filter(c => !kept.has(c)).forEach((card, i) => (card.cardCode = codes[i]));
}

/** A copy of `state` whose Corp cards outside the identity are new objects (so a deal can recode them in place). */
function withCorpCardCopies(state: GameState): GameState {
  const copy = <T extends object>(cards: T[]): T[] => cards.map(c => ({ ...c }));
  const corp = state.corp;
  const servers = Object.fromEntries(Object.entries(corp.servers).map(([id, sv]) => [id, { ...sv, ice: copy(sv.ice), root: copy(sv.root) }]));
  return { ...state, corp: { ...corp, hq: copy(corp.hq), rd: copy(corp.rd), archives: { ...corp.archives, faceDown: copy(corp.archives.faceDown) }, servers } };
}

/**
 * `state` as the Runner can know it (sample `k`): the Runner's view, for the deciding Runner's ranking and its planner's
 * playouts (plan.hiddenDraws, Jeff 2026-11-14: "AI runner should not see its own draws"; rule 10.2.2a). The Runner
 * knows its grip; the order of its stack is hidden information, so the stack is shuffled, and the shuffler is reseeded
 * so a later shuffle can't be foreseen either. The engine records no stack position the Runner knows (a card put on top
 * of the stack, damage.ts uninstallRunnerCard 'stackTop', is not remembered), so no position is kept.
 *
 * The Corp's hidden cards are re-dealt too (ai-honest-runner-view, valuation audit VAL-OPP-DECK-AVERAGE): every Corp
 * card the Runner can't see gets a guessed identity (dealRunnerUnknowns), so "a card from the Corp's deck" (cardRate,
 * the Corp formulas' card input, the R&D counters) and the facedown cards the playouts meet read a guess, not where
 * the unseen cards really are. `memory`: the cards the deciding Runner has accessed, which keep their identity.
 */
export function guessRunnerView(state: GameState, k: number, memory?: RunnerMemory): GameState {
  const { rng, order, common } = dealFor(state, k);
  const stack = shuffleInPlace(rng, order([...state.runner.stack]));
  const view = withCorpCardCopies(state);
  dealRunnerUnknowns(view, () => nextFloat(rng), memory, common, promptPins(state));
  // The Corp's memory of R&D is not the Runner's to read (red team 2026-11-16 corp-rd-memory, finding 7; 4.2.2)
  return { ...view, rng: createRng(rng.state), runner: { ...state.runner, stack }, corp: { ...view.corp, rdKnownToCorp: undefined } };
}

/**
 * B4d (c), red team RT2: the Corp cards the Runner's active prompt shows by identity or in place (runner/prompt.ts
 * promptShownIds, promptInPlaceIds), which the deal keeps as pinned identities, so the honest prompt view needs no swap
 * and the deal's rules hold on it (3.3.1, 10.2.2b). Read from the state itself: runnerDecisionView keeps one view per
 * state, and promptShownIds freezes the state it reads (the tests' tripwire). Undefined outside a Runner prompt.
 */
function promptPins(state: GameState): ReadonlySet<string> | undefined {
  if (activePrompt(state)?.side !== 'runner') return undefined;
  const ids = new Set([...promptShownIds(state), ...promptInPlaceIds(state)]);
  return ids.size ? ids : undefined;
}

/** Remotes with an agenda and no ice (the open-steal loss; the diagnostics count the reply turns that began with one, and how many ran it). */
const nakedAgendaRemotes = (s: GameState) =>
  Object.values(s.corp.servers)
    .filter(v => v.isRemote && v.ice.length === 0 && v.root.some(c => cardDef(c).type_code === 'agenda'))
    .map(v => v.id);

/**
 * Agendas left in an open remote that the sampled Runner happened not to
 * run (Jeff, 2026-10-29; plan.openSteal): counted as stolen anyway, a swing
 * of their points from the Corp's clock to the Runner's.
 */
function openAgendaLoss(state: GameState, ids: string[]): number {
  let loss = 0;
  for (const server of Object.values(state.corp.servers)) {
    for (const card of server.root) {
      if (!ids.includes(card.instanceId)) continue;
      const points = cardDef(card).agenda_points ?? 1;
      loss += pointValue(state.runner.score + points) - pointValue(state.runner.score) + pointValue(state.corp.score + points) - pointValue(state.corp.score);
    }
  }
  return loss;
}

/** Plays the Runner's next turn from the end of a Corp turn; the average of `leaf` over the samples (replySampled's mean). */
export function runnerReply(end: GameState, synergy: boolean, leaf: (state: GameState) => number, range?: ReplyRange, redeal?: ReadonlySet<string>): number {
  return replySampled(end, synergy, leaf, { range, redeal }).mean;
}

/**
 * The Runner's next turn played from the end of a Corp turn, `call.range`'s samples (default: from 0, REPLY.samples a
 * line, THINK.samples under plan.oracle.think, read at call time), each scored by `leaf`: their mean and values.
 */
export function replySampled(end: GameState, synergy: boolean, leaf: (state: GameState) => number, call: ReplyCall = {}): ReplyResult {
  const range = call.range ?? { from: 0, count: replySamples(REPLY.samples) /* plan.oracle.think: more samples */ };
  let total = 0;
  let work = 0;
  const values: number[] = [];
  let rootBoard: number | undefined; // the reply root's board, read once, only when a sample ends the game
  // Untangle U1w: the work cap's inner check (call.stop), before each sample and after every engine step
  let stopped = false;
  const undoReply = inReply();
  try {
    for (let k = range.from; k < range.from + range.count; k++) {
      if (call.stop?.()) {
        stopped = true;
        break;
      }
      const gr = new GameRunner(
        guessHidden(end, k, call.redeal),
        { corp: new HeuristicCorpAI({ synergy, planner: false }), runner: new HeuristicRunnerAI({ synergy, planner: false }) },
        true,
      );
      let runnerTurn = false;
      const naked = nakedAgendaRemotes(gr.state);
      const nakedAgendas = naked.flatMap(id => gr.state.corp.servers[id].root.filter(c => cardDef(c).type_code === 'agenda').map(c => c.instanceId));
      const ran = new Set<string>();
      try {
        for (let i = 0; i < REPLY.maxSteps && !gr.state.winner; i++) {
          work++;
          const stepped = gr.step();
          if (call.stop?.()) {
            stopped = true;
            break;
          }
          if (!stepped) break;
          const s = gr.state;
          if (s.activeRun) ran.add(s.activeRun.server);
          if (s.activePlayer === 'runner') runnerTurn = true;
          else if (runnerTurn && !s.activeRun) break;
        }
      } catch (e) {
        // A reply that breaks the engine is scored where it stopped
        noteSwallowed(e, 'reply sample');
      }
      // A stopped sample has no value, and its tallies are left out (U1w, red team M2)
      if (stopped) break;
      tally('reply', 'nakedAgendaTurns', naked.length);
      tally('reply', 'nakedAgendaRuns', naked.filter(id => ran.has(id)).length);
      // (Jeff's bug report, 2026-10-31; plan.openStealUnrun) only agendas in remotes the Runner didn't run: one it ran and
      // was stopped from (The Red Room, LEO) survived the run it was counted stolen for
      const unrun = plan().openStealUnrun ? naked.filter(id => !ran.has(id)).flatMap(id => gr.state.corp.servers[id]?.root.map(c => c.instanceId) ?? []) : nakedAgendas;
      // Audit Step 1: a game end in this sample is one deal of hidden cards, a chance, not a certainty:
      // priced on the point clock from the reply root's board (valueModel sampledEndWorth, 1.7.2) instead of the leaf's ±1000
      const last = gr.state;
      const settle = !!last.winner;
      if (settle) rootBoard ??= leaf({ ...end, winner: null, winReason: null }) - pointsTerm(end);
      const value = settle
        ? sampledEndWorth(last.winner!, rootBoard!)
        : leaf(last) - (plan().openSteal ? openAgendaLoss(gr.state, nakedAgendas.filter(id => unrun.includes(id))) : 0);
      values.push(value);
      total += value;
    }
  } finally {
    undoReply();
  }
  note(d => d.onReplySamples?.(values));
  // Divided by the finished samples (every one of range.count when nothing stopped)
  return { mean: total / values.length, values, work, ...(stopped ? { stopped } : {}) };
}
