import { CardInstance, GameState, RdKnownCard, SideCode, activePrompt, cardDef, copyBoard, createRng, getCardDefinition, nextFloat, shuffleInPlace } from '../core';
import { certainInArchives, certainInHand, checkAgendaVictory, dealTripwire, hiddenFromRunner, isAdvanceable, removeCard, runnerRootKinds } from '../core/engine/helpers';
import { agendaPoints } from '../core/engine/cardEffects';
import { certainRdMarks, knownToCorpInRd, runnerRdMarksForCorp } from '../core/engine/rdKnowledge';
import type { RunnerMemory } from './runs';
import type { HeldLine } from './corp/lines';
import type { Agent } from './agent';
import { HeuristicCorpAI } from './corpAI';
import { GameRunner } from './playout';
import { HeuristicRunnerAI } from './runnerAI';
import { pointValue, pointsTerm, sampleWinner, sampledEndWorth, progress } from './valueModel';
import { centralOdds, onePool, runnerHidden, zoneAgendaOdds } from './hiddenPool';
import { turnSeed } from './threatModel';
import { inReply, note, tally } from './diagnostics';
import { noteSwallowed } from './stepCounts';
import { PLANNER, currentDecisionSeed, imaginedSalt, overWorkCap } from './turnPlanner';
import { frameChecks, imaginedDecision, plan } from './pricing';
import { promptInPlaceIds, promptShownIds } from './runner/prompt';
import { corpKnowsRd, replySamples, setOraclePlayout, thinking } from './oracle';

// plan.oracle.safestRemote's play-out: the batch Runner (HeuristicRunnerAI, its planner on) against the rule-based Corp
setOraclePlayout(start => new GameRunner(start, { corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({}) }, true));

/**
 * The Runner's reply (Jeff's rule; plan.runnerReply): the Corp's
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
  /**
   * Runner turns a line plays where the decision's budget is uniform (replyBudget: a batch's REPLY_SAMPLES, which sets
   * `top` null) and where a caller asks a reply with no range.
   */
  samples: 2,
  /** Steps in one Runner turn (a safety net). */
  maxSteps: 300,
  /**
   * The Corp decision's reply budget (topBudget): 1 sample on every replied line, then `extra` more on the `k` best by
   * that sample, the pick among those k (Jeff 12-11, level-up 4a: top 3 + 3 measured +2.8 ± 1.2 Corp win points for
   * +28% Corp think time against 2 a line; netrunner-ai/levelup-step1/reply-alloc/results.md). Null: uniform `samples`
   * a line. Batches set it from REPLY_POLICY / REPLY_SAMPLES (scripts/reply-env.ts).
   */
  top: { k: 3, extra: 3 } as ReplyPolicy | null,
};

/** topBudget's shape: 1 sample on every replied line, then `extra` more on the `k` best by that sample. */
export interface ReplyPolicy { k: number; extra: number }

/** Which samples a reply plays: guessHidden deals `from` .. `from + count - 1`. */
export interface ReplyRange { from: number; count: number }

/**
 * A reply's samples: their mean, each finished sample's value in deal order, and the engine steps they took (`work`).
 * `stopped` when the call's `stop` ended a sample (it has no value; no later sample was started).
 */
export interface ReplyResult { mean: number; values: number[]; work: number; stopped?: boolean }

/**
 * What one reply call plays (the reply hook's input): its samples (the default range when left out), and `redeal`
 * (F138): the line's unseen draws, which each sample deals again with R&D (guessHidden).
 * `stop` (the work cap's inner check): asked before each sample and after every engine step; once true the
 * sample under way ends with no value and no further sample starts (a check at the step boundary, never a throw).
 */
/**
 * `arm` (stage 0 arms O and D, measurement): the sample is the arm's kind (CORP_REPLY_DEEP for D), not today's; `held`:
 * the line's playout's held two-turn score line, for arm D's turn-2 Corp and its counters.
 */
export interface ReplyCall { range?: ReplyRange; redeal?: ReadonlySet<string>; stop?: () => boolean; arm?: boolean; held?: HeldLine | null }

/**
 * One line's reply so far: the sum and count of its samples, their values, their work, and `bonus`, the line's own worth
 * outside the reply (playLine's run worth), which planTurn adds once to the samples' mean; `sum` and `values` leave it out.
 * `leaf`: the line's end board by its leaf, without the reply or the bonus (turnPlanner.ts replyRounds: read on the first
 * ask and kept; a policy that never asks it costs nothing).
 */
export interface ReplyLine { sum: number; n: number; values: number[]; work: number; bonus: number; leaf?: () => number }

/** One ask of a budget's round: `count` more samples for line `line` (its index in the lines), dealt from sample `from`. */
export interface ReplyAsk { line: number; from: number; count: number; arm?: boolean }

/**
 * The reply budget (the root allocation dial): the one owner of how many Runner-reply samples
 * the Corp planner's lines get. A policy, asked with every line's samples so far, the samples spent in the decision,
 * `open` (more lines may still come: it is asked as each line is played, then until it is done once all are in) and the
 * decision's work so far (`meter`, turnPlanner.ts decisionWork's unit; 0 where no meter is open): it
 * returns the asks to play now, or null for none. A line it never gives a sample is scored by its leaf, without a reply
 * (turnPlanner.ts replyRounds; a reply is never called with 0 samples). A later policy may wait for `open` false and give
 * the leaders more from their `n` onward. `work` on a line counts engine steps, not the meter.
 * `over`: the work cap, the policy's rule: once it is true for the decision's meter no further sample is
 * played, a sample under way stops at its next step, and the decision is capped (turnPlanner.ts planTurn). A policy
 * without it never caps.
 * `pickable`: asked once every line is in and the budget is done, with every line's samples: the lines (indices) the
 * planner's pick may come from among the replied lines, or null for all of them. A policy that gives some lines more
 * samples names them, so a line on fewer samples cannot win by a lucky draw (winner's curse). A policy without it
 * leaves every line pickable. Lines with no reply (a game end, a failed first action) are not the budget's.
 * Lines that reach one end board are one budget line (F275, turnPlanner.ts replyRounds `key`): the budget sees distinct boards.
 */
export interface ReplyBudget {
  next(lines: readonly ReplyLine[], spent: number, open: boolean, meter: number, arm?: readonly ReplyLine[]): ReplyAsk[] | null;
  over?(meter: number): boolean;
  pickable?(lines: readonly ReplyLine[]): readonly number[] | null;
  /** Stage 0 arms O and D: which samples the decision scores, phase 1's or the arm's (asks marked `arm`); default phase 1's. */
  scored?(phase1: ReplyLine[], arm: ReplyLine[]): ReplyLine[];
}

/**
 * The uniform budget (the Corp's default until 12-11; now plan.oracle.think's and a batch's REPLY_SAMPLES): every line
 * `perLine` samples from sample 0. `perLine` is read when the budget is built, inside the planner's decision frame:
 * REPLY.samples, THINK.samples under plan.oracle.think.
 * Sample-major, so a cap starves no line: while lines come, each new line plays its sample 0; once all are
 * in, every line plays sample 1, then sample 2, and so on (a sample's deal is keyed by its index alone, dealFor, so the
 * order changes no value). The work cap `cap` (turnPlanner.ts PLANNER.workCap.corp) is its `over`.
 */
export function replyBudget(perLine = replySamples(REPLY.samples), cap = PLANNER.workCap.corp): ReplyBudget {
  return {
    next: (lines, _spent, open) => {
      const low = lines.reduce((m, l) => Math.min(m, l.n), Infinity);
      if (low >= perLine || (open && low > 0)) return null;
      return lines.flatMap((l, line) => (l.n === low ? [{ line, from: low, count: 1 }] : []));
    },
    over: meter => overWorkCap('corp', meter, cap),
  };
}

/**
 * The `k` lines ranked best by their first sample plus their bonus (the value planTurn picks on), ties by line order;
 * every line when there are k or fewer. Each line's sample 0 is the same deal (guessHidden 0), so the values compare.
 */
export function topLines(lines: readonly ReplyLine[], k: number): number[] {
  const first = (i: number) => lines[i].values[0] + lines[i].bonus;
  return lines
    .map((_, i) => i)
    .sort((a, b) => first(b) - first(a) || a - b)
    .slice(0, k);
}

/**
 * The top(k, extra) budget (4a; paper check corp-value-net/overnight-results.md "Run 3 follow-up": top 3 +1 matched
 * today's picks at 82% of the samples, top 3 +3 came near 4 a line at 147%). Every line plays sample 0 as it comes;
 * once all are in, the k best by that sample (topLines) play samples 1 .. extra, sample-major so a cap starves none of
 * them, and the pick is among those k only (`pickable`): a line left on 1 sample would otherwise win on a lucky draw.
 * With k or fewer lines every line gets 1 + extra and all are pickable (uniform). `pinned` lines (by index, filled as
 * the lines come) join the k for the extras and the pick (plan.supportPickable). Under plan.oracle.think the
 * decision plays THINK.samples a line (decisionBudget). The work cap `cap` is its `over`, as replyBudget's.
 */
export function topBudget(k: number, extra: number, cap = PLANNER.workCap.corp, pinned: ReadonlySet<number> = new Set()): ReplyBudget {
  // The k best by first sample, then the pinned lines (plan.supportPickable: the support slot's line) not among them
  const topOf = (lines: readonly ReplyLine[]) => {
    const top = topLines(lines, k);
    return [...top, ...[...pinned].filter(i => i < lines.length && !top.includes(i)).sort((a, b) => a - b)];
  };
  return {
    next: (lines, _spent, open) => {
      const fresh = lines.flatMap((l, line) => (l.n ? [] : [{ line, from: 0, count: 1 }]));
      if (fresh.length || open) return fresh.length ? fresh : null;
      const top = topOf(lines);
      const low = Math.min(...top.map(i => lines[i].n));
      if (low >= 1 + extra) return null;
      return top.filter(i => lines[i].n === low).map(line => ({ line, from: low, count: 1 }));
    },
    // Not decided while a line has no sample (a cap in the first pass): every line, as today's capped rule
    pickable: lines => (lines.length <= k || lines.some(l => !l.n) ? null : topOf(lines)),
    over: meter => overWorkCap('corp', meter, cap),
  };
}

/** The budget a Corp planner decision builds (in its frame): topBudget on REPLY.top with the decision's `pinned` lines; uniform when it is null or under plan.oracle.think (THINK.samples a line). */
export function decisionBudget(pinned?: ReadonlySet<number>): ReplyBudget {
  const p = REPLY.top;
  return withStage0(p && !thinking() ? topBudget(p.k, p.extra, undefined, pinned) : replyBudget());
}

/** Whether the Corp planner's reply is this sampled Runner turn (corpAI.ts plan: plan.runnerReply). auditSearch's noise probe re-samples only then. */
export function sampledReply(): boolean {
  return !!plan().runnerReply;
}

/**
 * R&D positions whose card the Runner knows exactly: the Runner's
 * deal keeps them. Not the Corp's (7.1.2: corpKnownRdSlots); the Hard AI's determinize still reads this (registry debt).
 */
export function knownRdSlots(state: GameState): Set<number> {
  const slots = new Set<number>();
  // An exact mark not open to doubt (certainRdMarks: no `left`) is where its card is (the engine's invariant); no id is read
  for (const e of certainRdMarks(state)) if (!e.n0 && e.lo === e.hi) slots.add(e.lo);
  return slots;
}

/** R&D positions whose card the Corp knows (rdKnownToCorp; 4.2.3, 10.2.2b): kept by the Corp's deal only. */
export function corpKnownRdSlots(state: GameState): Set<number> {
  const slots = new Set<number>();
  for (const e of knownToCorpInRd(state)) if (state.corp.rd[e.at]?.instanceId === e.id) slots.add(e.at);
  return slots;
}

/**
 * The Runner's memory of R&D as the Corp can know it on its deal `rd`: the Corp does
 * not see what the Runner accesses (7.1.2) or arranges (8.3.3a) there, so an entry for a card the Corp doesn't know
 * names the first dealt card in its range no other entry took (dropped if none): it never points at a moved card. A
 * share a shuffle left names a dealt card at a random free place, not the top one.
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

/** R&D shuffled except at `fixed` positions (the loose cards put in instance-id order first: the decision's common deal). */
function shuffleRdKeeping<T extends { instanceId: string }>(rng: Parameters<typeof shuffleInPlace>[0], rd: T[], fixed: Set<number>): T[] {
  const rest = rd.filter((_, i) => !fixed.has(i));
  const loose = shuffleInPlace(rng, byId(rest));
  return rd.map((c, i) => (fixed.has(i) ? c : loose.shift()!));
}

const byId = <T extends { instanceId: string }>(cards: T[]): T[] => [...cards].sort((a, b) => (a.instanceId < b.instanceId ? -1 : a.instanceId > b.instanceId ? 1 : 0));

/** The deal's shuffler for sample `k` and the order the cards are dealt from (shared by both sides' guesses). */
function dealFor(state: GameState, k: number) {
  const rng = createRng(((currentDecisionSeed() ?? imaginedSalt(turnSeed(state))) ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0);
  return { rng, order: byId };
}

/**
 * `state` with the cards the Corp can't see dealt at random (sample `k`): the Corp's view.
 *
 * The common deal: the seed is the decision's (turnPlanner.ts
 * currentDecisionSeed: the game, turn and clicks left; outside a decision the threat's turnSeed), not the end state's rng, and the cards are dealt from a fixed order (by instance id). The
 * planner's candidates end in different rng states whenever one of them drew or shuffled; with the common deal all
 * candidates of a decision see the same guessed grip, stack and R&D order, so each is compared on its own line alone.
 */
export function guessHidden(state: GameState, k: number, redeal?: ReadonlySet<string>): GameState {
  const { rng, order } = dealFor(state, k);
  // Grip cards the Corp has seen (MuslihaT, Mutual Favor) stay where they are (runnerHidden; plan.oracle.grip: the whole grip)
  const hidden = runnerHidden(state, 'reply');
  const seen = hidden.seen;
  const unseen = shuffleInPlace(rng, order(hidden.unseen));
  const grip = [...seen, ...unseen.slice(0, state.runner.grip.length - seen.length)];
  const stack = unseen.slice(state.runner.grip.length - seen.length);
  // plan.oracle.rd: the Corp knows its R&D order, so its guess keeps it; otherwise the places the Corp knows stay put
  if (corpKnowsRd()) return { ...state, rng: createRng(rng.state), runner: { ...state.runner, grip, stack }, corp: { ...state.corp, rd: [...state.corp.rd] } };
  const fixed = corpKnownRdSlots(state);
  // F138 (rules 10.2.2a, 4.2.3): a planner line's unseen draws (`redeal`, turnPlanner.ts redealOf)
  // go back on top of R&D before its one shuffle and are dealt from the top again, as a draw is: each sample sees a guess
  // of what the line drew, not the playout's one deal. No extra randomness: R&D is then the cards a
  // line that drew nothing shuffles, so the common deal holds. Only cards still in HQ are dealt again
  const back = redeal?.size ? state.corp.hq.filter(c => redeal.has(c.instanceId)) : [];
  const dealt = shuffleRdKeeping(rng, [...back, ...state.corp.rd], back.length ? new Set([...fixed].map(i => i + back.length)) : fixed);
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
  // Faceup installed cards (BANGUN, Sacrifice Zone Expansion) are public, and so are the cards it has accessed
  const root = installed.flatMap(sv => sv.root).filter(c => hiddenFromRunner(c) && !memory?.has(c.instanceId));
  // HQ and facedown Archives are loose whole; the cards the Runner surely knows there are dealt back by code and count
  // (dealRunnerUnknowns), not kept by instance
  const fixedRd = knownRdSlots(state);
  const loose = [...state.corp.hq, ...state.corp.rd.filter((_, i) => !fixedRd.has(i)), ...state.corp.archives.faceDown];
  return { ice, root, loose };
}

/**
 * Re-deals, in place, every Corp card the Runner can't see (runnerUnknownSlots) at random from the cards it could be,
 * by giving the fixed instances other codes, so the board keeps its shape (instance ids, counters, runnerKnows): an
 * unrezzed ice gets an ice, a facedown root card a kind it can be (an advanced one an advanceable card), and
 * whatever is left goes back into HQ, R&D and Archives (sizes unchanged). `s` must be a copy whose slot cards may be
 * changed. `canonical` (the decision's common deal; Hard's search deals without it): the codes are dealt from a fixed order (sorted), so the deal depends only on
 * which cards are unseen, not on where they really are. The one owner of "the Runner's guess of the Corp's hidden cards"
 * (ai-honest-runner-view): guessRunnerView and the Hard AI's determinize both call it.
 */
export function dealRunnerUnknowns(s: GameState, random: () => number, memory?: RunnerMemory, canonical = false, pins?: ReadonlySet<string>, hqOdds?: number): void {
  const all = runnerUnknownSlots(s, memory);
  // A pinned card (one the Runner's prompt shows) keeps its identity and leaves the slots; the rest are dealt
  // around it (dealSlots counts it toward what the Runner surely knows). No pins: the slots, so the deal, unchanged
  const free = (cards: CardInstance[]) => (pins?.size ? cards.filter(c => !pins.has(c.instanceId)) : cards);
  const slots = { ice: free(all.ice), root: free(all.root), loose: free(all.loose) };
  const pinned = pins?.size ? [...all.ice, ...all.root, ...all.loose].filter(c => pins.has(c.instanceId)) : [];
  const cards = [...slots.ice, ...slots.root, ...slots.loose];
  const was = cards.map(c => c.cardCode);
  try {
    dealSlots(s, slots, random, canonical, true, pinned, hqOdds);
  } catch (e) {
    if (!(e instanceof Error && e.message.startsWith(NO_CODE))) throw e;
    // Recorded first, so a catch in a play-out can't hide it; a throw under the tests and fuzzer (frameChecks)
    if (dealTripwire.failures.push(e.message) && frameChecks.on) throw e;
    // R-109 safety net: in play a knowledge bug must not end a game; dealt again without what the Runner knows
    dealFallbacks.count++;
    console.warn(`[deal-fallback] ${e.message}; this guess is dealt without the Runner's knowledge (${dealFallbacks.count} so far)`);
    cards.forEach((c, i) => (c.cardCode = was[i]));
    dealSlots(s, slots, random, canonical, false, pinned, hqOdds);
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
 * `pinned`: the Corp cards the prompt shows, which keep their codes outside the slots; they count toward the
 * certain counts and the R&D marks they meet (else the zone would get a phantom extra copy), and a pinned
 * agenda or asset holds its remote root's one (3.3.1).
 */
function dealSlots(s: GameState, { ice, root, loose }: ReturnType<typeof runnerUnknownSlots>, random: () => number, canonical: boolean, keepKnown: boolean, pinned: CardInstance[] = [], hqOdds?: number): void {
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
  // A uniform pick among the fitting codes, for the constrained (advanced) root slots: a first-fit take there would leave
  // the codes ahead of it all unfitting, so the next first-fit slot would lean to them
  const takeAny = (fits: (code: string) => boolean): string | undefined => {
    const at = codes.flatMap((code, i) => (fits(code) ? [i] : []));
    return at.length ? codes.splice(at[Math.floor(random() * at.length)], 1)[0] : undefined;
  };
  const typeOf = (code: string) => getCardDefinition(code).type_code;
  const isRoot = (code: string) => ['agenda', 'asset', 'upgrade'].includes(typeOf(code));
  // Every slot's own code is in the pool, so each kind has at least as many codes as slots: an ice slot always finds an
  // ice, and a root slot a root card as long as the advanced slots (the constrained ones; advanced is public) are dealt
  // first and fall back to any root card (a card advanced by an effect need not be advanceable), not to their own code,
  // which an earlier slot may have taken
  const dealt = (code: string | undefined): string => {
    if (code === undefined) throw new Error(`${NO_CODE} (the pool lost a slot card)`);
    return code;
  };
  // What the Runner surely knows of a hidden zone is dealt there first, by code and count, at least that many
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
  // A root slot gets a kind it can be (runnerRootKinds, from open information: 3.6.1, 3.2.1, 3.3.1, 4.6.6e): an
  // upgrade where only an upgrade can be, first (each such slot's own code is an upgrade, so the pool holds enough), and
  // at most one agenda or asset in a remote root (the rest of its slots then take upgrades); a slot falls back to any
  // root card only if the pool has no upgrade left
  const upgradeOnly = new Set(root.filter(c => runnerRootKinds(s, c)?.upgradeOnly));
  const serverOf = new Map(Object.values(s.corp.servers).flatMap(sv => sv.root.map(c => [c, sv.id] as const)));
  const holdsOne = new Set<string | undefined>();
  const isUpgrade = (code: string) => typeOf(code) === 'upgrade';
  const isOne = (code: string) => typeOf(code) === 'agenda' || typeOf(code) === 'asset';
  for (const card of pinned) if (serverOf.has(card) && isOne(card.cardCode)) holdsOne.add(serverOf.get(card));
  const deal = (card: CardInstance, fits: (code: string) => boolean, pick = take) => {
    const server = serverOf.get(card);
    const code = dealt((holdsOne.has(server) ? take(code => isUpgrade(code) && fits(code)) ?? take(isUpgrade) : pick(fits)) ?? take(isRoot));
    if (isOne(code)) holdsOne.add(server);
    card.cardCode = code;
  };
  for (const card of upgradeOnly) card.cardCode = dealt(take(isUpgrade) ?? take(isRoot));
  const advanced = root.filter(c => c.advancementCounters > 0 && !upgradeOnly.has(c));
  for (const card of advanced) deal(card, code => isRoot(code) && isAdvanceable({ cardCode: code } as CardInstance), takeAny);
  for (const card of root.filter(c => c.advancementCounters <= 0 && !upgradeOnly.has(c))) deal(card, isRoot);
  const rest = loose.filter(c => !kept.has(c));
  // R-308: `hqOdds` (guessRunnerView: an unseen HQ card's agenda odds, hiddenPool.ts zoneAgendaOdds, where above the
  // pool's spread): each unseen HQ card is an agenda at those odds while one is left, so a playout's HQ breach steals what
  // the price expects; R&D and facedown Archives take the codes left in their shuffled order. Without it every loose card
  // takes the next code (a type-blind deal)
  if (hqOdds !== undefined) {
    const isAgenda = (code: string) => typeOf(code) === 'agenda';
    for (const card of rest.filter(c => s.corp.hq.includes(c))) {
      const agenda = random() < hqOdds;
      card.cardCode = dealt(take(code => isAgenda(code) === agenda) ?? take(() => true));
    }
    rest.filter(c => !s.corp.hq.includes(c)).forEach((card, i) => (card.cardCode = codes[i]));
    return;
  }
  rest.forEach((card, i) => (card.cardCode = codes[i]));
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
 * playouts (plan.hiddenDraws, Jeff's rule: the Runner does not see its own draws; rule 10.2.2a). The Runner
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
  const { rng, order } = dealFor(state, k);
  const stack = shuffleInPlace(rng, order([...state.runner.stack]));
  const view = withCorpCardCopies(state);
  // R-308: HQ dealt by its zone odds where they are above the pool's spread (read on the real board, before the deal)
  const hq = zoneAgendaOdds(state).hq;
  dealRunnerUnknowns(view, () => nextFloat(rng), memory, true, promptPins(state), hq > centralOdds(onePool(state, 'runner')).odds ? hq : undefined);
  // The Corp's memory of R&D is not the Runner's to read (4.2.2)
  return { ...view, rng: createRng(rng.state), runner: { ...state.runner, stack }, corp: { ...view.corp, rdKnownToCorp: undefined } };
}

/**
 * The Corp cards the Runner's active prompt shows by identity or in place (runner/prompt.ts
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
 * run (Jeff's rule): counted as stolen anyway, a swing
 * of their points from the Corp's clock to the Runner's.
 */
function openAgendaLoss(state: GameState, ids: string[]): number {
  let loss = 0;
  for (const server of Object.values(state.corp.servers)) {
    for (const card of server.root) {
      if (!ids.includes(card.instanceId)) continue;
      const points = cardDef(card).agenda_points ?? 1;
      loss += pointValue(progress(state, 'runner') + points) - pointValue(progress(state, 'runner')) + pointValue(progress(state, 'corp') + points) - pointValue(progress(state, 'corp'));
    }
  }
  return loss;
}

/**
 * The parts of a sampled reply that depend on whose decision it is (replySampled; one sampler for both sides, so the
 * level-up tree reuses it). `mover`: the side whose turn the sample plays (the deciding side's opponent). `deal`: sample
 * k's board from the line's end, the deciding side's guess of what it can't see (the common deal: the same k is the same
 * deal for every line of a decision). `players`: the AIs that play the sample (planner off). `watch`: read before the
 * sample, told every board it steps to, and asked at its end for a term taken off the sample's value (the Corp's open
 * agenda loss, read only when no game ended); not asked for a stopped sample. `rootBoard`: the reply root's board without its points term, read once,
 * only when a sample ends the game; `endWorth`: that game end priced for the deciding side on the point clock.
 */
export interface ReplySide {
  mover: SideCode;
  deal(end: GameState, k: number, redeal?: ReadonlySet<string>): GameState;
  players(call?: ReplyCall, k?: number): { corp: Agent; runner: Agent };
  watch?(start: GameState, call?: ReplyCall): { saw(s: GameState): void; done(last: GameState): () => number; between?(s: GameState): GameState };
  /** Stage 0 arm D: the mover's turns a sample plays (default 1); at the end of each but the last, the watch's `between` makes the next board. */
  turns?: number;
  rootBoard(end: GameState, leaf: (state: GameState) => number): number;
  endWorth(winner: SideCode, rootBoard: number): number;
}

/**
 * The Corp's sampled Runner reply (plan.runnerReply): the Runner's next turn on the Corp's guess (guessHidden), played by
 * the rule Corp and the rule Runner; agendas left in an open remote the sample didn't run are counted as stolen
 * (openAgendaLoss); a game end is sampledEndWorth from the root's board.
 */
export const CORP_REPLY: ReplySide = {
  mover: 'runner',
  deal: (end, k, redeal) => guessHidden(end, k, redeal),
  players: () => ({ corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({ planner: false }) }),
  watch: start => {
    const naked = nakedAgendaRemotes(start);
    const hqAgenda = start.corp.hq.some(c => cardDef(c).type_code === 'agenda');
    const nakedAgendas = naked.flatMap(id => start.corp.servers[id].root.filter(c => cardDef(c).type_code === 'agenda').map(c => c.instanceId));
    const ran = new Set<string>();
    return {
      saw: s => {
        if (s.activeRun) ran.add(s.activeRun.server);
      },
      done: last => {
        tally('reply', 'nakedAgendaTurns', naked.length);
        tally('reply', 'nakedAgendaRuns', naked.filter(id => ran.has(id)).length);
        // Reply turns that began with an agenda in HQ, and how many ran HQ (the HQ-exposure count's reading of the sampled Runner)
        tally('reply', 'hqAgendaTurns', hqAgenda ? 1 : 0);
        tally('reply', 'hqAgendaRuns', hqAgenda && ran.has('hq') ? 1 : 0);
        // Only agendas in remotes the Runner didn't run: one it ran and was stopped from (The Red Room, LEO) survived the run
        const unrun = naked.filter(id => !ran.has(id)).flatMap(id => last.corp.servers[id]?.root.map(c => c.instanceId) ?? []);
        return () => openAgendaLoss(last, nakedAgendas.filter(id => unrun.includes(id)));
      },
    };
  },
  rootBoard: (end, leaf) => leaf({ ...end, winner: null, winReason: null }) - pointsTerm(end),
  endWorth: (winner, rootBoard) => sampledEndWorth(winner, rootBoard),
};

/**
 * Stage 0 arm D (measurement, ai-tree-stage0; brief rev 1.2): the Corp's reply sample two turns deep. Runner turn 1,
 * then Jeff's open-agenda rule as a steal in the board (the Corp coordinator's revised ruling): each agenda naked when
 * the reply began, in a remote turn 1 did not run, moves to the Runner's score area with its points, without steal
 * triggers (openAgendaLoss's approximation), on a copy of the board; if that wins the game, the sample ends there,
 * priced by sampledEndWorth. Else the Corp's turn 2 (the rule Corp with its counted questions, planner off) and Runner
 * turn 2; the leaf is read when play returns to the Corp, less openAgendaLoss for the agendas naked when Runner turn 2
 * began that turn 2 did not run. Draws on turn 2 come from the sample's own dealt R&D (guessHidden), so each sample's
 * draws are its own deal.
 */
export const CORP_REPLY_DEEP: ReplySide = {
  ...CORP_REPLY,
  turns: 2,
  players: call => ({ corp: new HeuristicCorpAI({ planner: false, counted: true, heldLine: STAGE0.handHeld ? call?.held : null }), runner: new HeuristicRunnerAI({ planner: false }) }),
  watch: (start, call) => {
    const nakedAt = (s: GameState) => {
      const naked = nakedAgendaRemotes(s);
      return { naked, agendas: naked.flatMap(id => s.corp.servers[id].root.filter(c => cardDef(c).type_code === 'agenda').map(c => c.instanceId)) };
    };
    const unrunOf = (at: { naked: string[]; agendas: string[] }, ran: Set<string>, last: GameState) => {
      const unrun = at.naked.filter(id => !ran.has(id)).flatMap(id => last.corp.servers[id]?.root.map(c => c.instanceId) ?? []);
      return at.agendas.filter(id => unrun.includes(id));
    };
    const one = nakedAt(start);
    let two: { naked: string[]; agendas: string[] } | null = null;
    let phase = 1;
    let corpScoreAtTurn2 = 0;
    const ran = new Set<string>();
    const ran2 = new Set<string>();
    stage0Stats.deepSamples++;
    if (call?.held) stage0Stats.deepHeld++;
    return {
      saw: s => {
        if (phase === 1) {
          if (s.activeRun) ran.add(s.activeRun.server);
          return;
        }
        if (s.activePlayer === 'runner' && !two) {
          two = nakedAt(s);
          if (progress(s, 'corp') > corpScoreAtTurn2) stage0Stats.deepCorpScored++;
          if (two.agendas.length) stage0Stats.deepNaked2++;
        }
        if (two && s.activeRun) ran2.add(s.activeRun.server);
      },
      between: s => {
        phase = 2;
        const moved = unrunOf(one, ran, s);
        if (!moved.length) {
          corpScoreAtTurn2 = progress(s, 'corp');
          return s;
        }
        stage0Stats.deepMoved++;
        const board = copyBoard(s);
        for (const id of moved) {
          for (const server of Object.values(board.corp.servers)) {
            const card = server.root.find(c => c.instanceId === id);
            if (!card) continue;
            removeCard(server.root, card);
            card.isRezzed = true;
            delete card.faceUp;
            card.advancementCounters = 0;
            board.runner.scoreArea.push(card);
            board.runner.score += agendaPoints(card);
          }
        }
        checkAgendaVictory(board);
        if (board.winner) stage0Stats.deepMoveEnded++;
        corpScoreAtTurn2 = progress(board, 'corp');
        return board;
      },
      done: last => {
        if (phase === 1) {
          // The sample ended in Runner turn 1 (a game end, or no turn 2): today's open-agenda loss
          const lost = unrunOf(one, ran, last);
          return () => openAgendaLoss(last, lost);
        }
        if (call?.held && last.corp.scoreArea.some(c => c.instanceId === call.held!.line.agendaId)) stage0Stats.deepHeldDone++;
        if (!two) return () => 0;
        const lost = unrunOf(two, ran2, last);
        if (two.agendas.length) stage0Stats[lost.length ? 'deepNaked2Penalised' : 'deepNaked2Run']++;
        return () => openAgendaLoss(last, lost);
      },
    };
  },
};

/**
 * Stage 0 arm O's imagined Runner (measurement, ai-tree-stage0): `runner`'s decisions, each in a top-level decision's
 * frame (pricing.ts imaginedDecision; imagined = the sample's index), so the Corp's frozen look-ahead frame does not
 * reach them and their deals are salted (imaginedSalt). Only the Runner's
 * entry points that GameRunner calls are wrapped; the sample's rule Corp keeps answering on the Corp's frame.
 */
export function imaginedRunner(runner: Agent, k: number): Agent {
  const own = <T>(fn: () => T): T => {
    stage0Stats.oRunnerDecisions++;
    return imaginedDecision(k, fn);
  };
  return {
    side: runner.side,
    chooseAction: s => own(() => runner.chooseAction(s)),
    ...(runner.chooseOffTurn && { chooseOffTurn: (s: GameState) => own(() => runner.chooseOffTurn!(s)) }),
  };
}

/** Stage 0 arm O: the Corp's reply sample with the imagined Runner's planner on, in its own frame (imaginedRunner). */
export const CORP_REPLY_O: ReplySide = {
  ...CORP_REPLY,
  players: (_call, k = 0) => ({ corp: new HeuristicCorpAI({ planner: false }), runner: imaginedRunner(new HeuristicRunnerAI({ planner: true }), k) }),
};

/** Stage 0 check arm O0: arm O's frame and salt with the Runner's planner off (what of O is the frame and the seeds). */
export const CORP_REPLY_O0: ReplySide = {
  ...CORP_REPLY,
  players: (_call, k = 0) => ({ corp: new HeuristicCorpAI({ planner: false }), runner: imaginedRunner(new HeuristicRunnerAI({ planner: false }), k) }),
};

/** Stage 0: the reply side an arm sample plays (arm D, O, O0); today's otherwise. */
export const armReplySide = (arm: boolean | undefined): ReplySide =>
  !arm ? CORP_REPLY : STAGE0.arm === 'D' || STAGE0.arm === 'R' ? CORP_REPLY_DEEP : STAGE0.arm === 'O' ? CORP_REPLY_O : STAGE0.arm === 'O0' ? CORP_REPLY_O0 : CORP_REPLY;

/** Plays the Runner's next turn from the end of a Corp turn; the average of `leaf` over the samples (replySampled's mean). */
export function runnerReply(end: GameState, leaf: (state: GameState) => number, range?: ReplyRange, redeal?: ReadonlySet<string>): number {
  return replySampled(end, leaf, { range, redeal }).mean;
}

/**
 * The opponent's next turn played from the end of the deciding side's turn (`side`'s parts; the Corp's Runner reply by
 * default), `call.range`'s samples (default: from 0, REPLY.samples a line, THINK.samples under plan.oracle.think, read at
 * call time), each scored by `leaf`: their mean and values.
 */
export function replySampled(end: GameState, leaf: (state: GameState) => number, call: ReplyCall = {}, side: ReplySide = CORP_REPLY): ReplyResult {
  const range = call.range ?? { from: 0, count: replySamples(REPLY.samples) /* plan.oracle.think: more samples */ };
  let total = 0;
  let work = 0;
  const values: number[] = [];
  let rootBoard: number | undefined; // the reply root's board, read once, only when a sample ends the game
  // The work cap's inner check (call.stop), before each sample and after every engine step
  let stopped = false;
  const undoReply = inReply();
  try {
    for (let k = range.from; k < range.from + range.count; k++) {
      if (call.stop?.()) {
        stopped = true;
        break;
      }
      const gr = new GameRunner(side.deal(end, k, call.redeal), side.players(call, k), true);
      let moved = false;
      let turn = 1;
      const turns = side.turns ?? 1;
      const watch = side.watch?.(gr.state, call);
      try {
        let i = 0;
        for (; i < REPLY.maxSteps * turns && !gr.state.winner; i++) {
          work++;
          const stepped = gr.step();
          if (call.stop?.()) {
            stopped = true;
            break;
          }
          if (!stepped) break;
          const s = gr.state;
          watch?.saw(s);
          if (s.activePlayer === side.mover) moved = true;
          else if (moved && !s.activeRun) {
            if (turn >= turns || !watch?.between) break;
            // Arm D: the next board, then the deciding side's turn and the mover's next
            gr.state = watch.between(s);
            turn++;
            moved = false;
          }
        }
        if (turns > 1 && i >= REPLY.maxSteps * turns) stage0Stats.deepMaxSteps++;
      } catch (e) {
        // A reply that breaks the engine is scored where it stopped
        noteSwallowed(e, 'reply sample');
      }
      // A stopped sample has no value, and its tallies are left out
      if (stopped) break;
      const less = watch?.done(gr.state);
      // A game end in this sample is one deal of hidden cards, a chance, not a certainty:
      // priced on the point clock from the reply root's board (valueModel sampledEndWorth, 1.7.2) instead of the leaf's ±1000
      const last = gr.state;
      const winner = sampleWinner(last, end);
      if (winner) rootBoard ??= side.rootBoard(end, leaf);
      const value = winner ? side.endWorth(winner, rootBoard!) : leaf(last) - (less?.() ?? 0);
      values.push(value);
      total += value;
    }
  } finally {
    undoReply();
  }
  note(d => d.onReplySamples?.(values, side.mover === 'runner' ? 'corp' : 'runner'));
  // Divided by the finished samples (every one of range.count when nothing stopped)
  return { mean: total / values.length, values, work, ...(stopped ? { stopped } : {}) };
}

/**
 * Tree search stage 0's arms (netrunner-ai/tree-search/stage0-brief.md): what a Corp look-ahead decision spends its
 * longer think on. S: more of today's samples. The others come in later commits of the branch.
 */
export type Stage0Arm = 'S' | 'W' | 'T' | 'O' | 'O0' | 'D' | 'R';

/**
 * The teacher data logger (stage 2, branch ai-tree-teacher; turnPlanner.ts teacherRecord): `r0`, the common deep deals
 * an off-shortlist negative is scored on (deals 0 .. r0 - 1, the first of every line's teacher samples); `negatives`, how
 * many it plays a decision. Arm R (Route 4) shares `r0` as its round 0 and races its `top` lines. Placeholders from the
 * teacher-run plan (path-1215 items 4 and 5: "2-3"), batch-only, die with the branch.
 */
const TEACHER_R0 = 3;
const TEACHER_NEGATIVES = 2;
const ROUTE4_TOP = 3;

/**
 * Tree search stage 0's switches (batch-only; they die with the branch ai-tree-stage0, which never merges): `mult`, a
 * Corp look-ahead decision's work target as a multiple of W0, today's look-ahead on its board (stage0Budget); 1 is
 * today. `arm`: what the work beyond W0 buys. Set by scripts/reply-env.ts (STAGE0_MULT, STAGE0_ARM); play keeps 1.
 */
export const STAGE0 = { mult: 1, arm: 'S' as Stage0Arm, handHeld: false, r0: TEACHER_R0, negatives: TEACHER_NEGATIVES, top: ROUTE4_TOP };

/** A decision the teacher logger records: a Corp look-ahead under a two-turn stage 0 arm at mult > 1 (arm D or R). */
export const teacherArm = (): boolean => STAGE0.mult > 1 && (STAGE0.arm === 'D' || STAGE0.arm === 'R');

/**
 * Stage 0's tallies (measurement, read by the stage 0 lockstep; die with the branch): Corp look-ahead decisions under
 * stage0Budget, those whose phase 1 finished (`measured`) and the sum of their W0, the phase 2 samples, the decisions
 * that reached their target, the decisions whose phase 1 the scaled cap stopped, arm W's and T's lines opened after
 * phase 1 (`opened`) over the decisions that opened any (`openedDecisions`), the first moves arm T tried to vary, and
 * the opened lines that reached the pick level by the end (`openedPickable`), arm T's varied steps by type, arm D's
 * sample counts (brief: the turn-1 move fired / ended the game, a naked agenda when Runner turn 2 began and whether
 * turn 2 ran it, the turn-2 Corp scored, lines holding a two-turn score line and those completed, samples at the step
 * limit), and the decisions an arm's samples could not cover every line, which fell back to phase 1 (`armFallback`); arm R's
 * decisions, those that finished round 0 and the samples played on the raced lines after it.
 */
export const stage0Stats = { decisions: 0, measured: 0, w0: 0, phase2: 0, reached: 0, phase1Capped: 0, opened: 0, openedDecisions: 0, variantTried: 0, openedPickable: 0, variantInstall: 0, variantCredit: 0, variantDraw: 0, variantAdvance: 0, variantOperation: 0, variantOther: 0, deepSamples: 0, deepMoved: 0, deepMoveEnded: 0, deepNaked2: 0, deepNaked2Run: 0, deepNaked2Penalised: 0, deepCorpScored: 0, deepHeld: 0, deepHeldDone: 0, deepMaxSteps: 0, armFallback: 0, oRunnerDecisions: 0, econSlot: 0, econSlotWins: 0, raceDecisions: 0, raceRound0: 0, raceTopSamples: 0 };

/** A decision's budget under STAGE0 (decisionBudget): `today` at mult 1, else stage0Budget over it. */
const withStage0 = (today: ReplyBudget): ReplyBudget => (STAGE0.mult > 1 ? stage0Budget(today, STAGE0.mult) : today);

/**
 * Stage 0's work-target budget (`mult` > 1). Phase 1 is `today`, the decision's own budget (decisionBudget: today's
 * lines, schedule and reply), played until it is done; the meter then reads W0. Phase 2 plays one more sample at a
 * time on the first line with the fewest (levelled, sample-major as replyBudget), each from its next deal, until the
 * decision's meter reaches `mult` x W0: the meter counts from the decision's start, so the lines' playouts and phase
 * 1 are in the total and every arm spends the same on a decision. The cap is today's scaled by `mult`. Pickable: the
 * lines that reached phase 1's top level (with top 3 + 3, every line once phase 2 has levelled them to 4; before
 * that, the same top lines as today); while phase 1 is unfinished (capped), today's rule.
 */
export function stage0Budget(today: ReplyBudget, mult: number, cap = PLANNER.workCap.corp): Stage0Budget {
  let w0: number | null = null;
  let level = 0;
  let todays = 0;
  let reached = false;
  // Arm D: phase 2 plays the arm's own samples from deal 0 on every line, scored apart from phase 1's (scored)
  const race = STAGE0.arm === 'R';
  const deep = STAGE0.arm === 'D' || STAGE0.arm === 'O' || STAGE0.arm === 'O0' || race;
  let usedArm = false;
  // Arm R (Route 4): once every line has its round 0 (STAGE0.r0 deep samples, the common deals 0 .. r0 - 1), the
  // STAGE0.top lines best by their round-0 mean plus bonus (raceTop, fixed then) race on to the target; the rest stop
  let top: number[] | null = null;
  if (race) stage0Stats.raceDecisions++;
  stage0Stats.decisions++;
  const budget: Stage0Budget = {
    hold: false,
    next: (lines, spent, open, meter, arm) => {
      if (w0 === null) {
        const asks = today.next(lines, spent, open, meter);
        if (asks || open) return asks;
        w0 = meter;
        todays = lines.length;
        level = lines.reduce((m, l) => Math.max(m, l.n), 0);
        stage0Stats.measured++;
        stage0Stats.w0 += w0;
      }
      // Lines still coming (arm W's, opened once phase 1 is done): phase 2 waits for them all
      if (open || budget.hold) return null;
      if (!lines.length || meter >= mult * w0) {
        if (!reached && lines.length) stage0Stats.reached++;
        reached = true;
        return null;
      }
      const pool = deep ? (arm ?? []) : lines;
      if (race && !top && pool.length && pool.every(l => l.n >= STAGE0.r0)) {
        top = raceTop(pool, STAGE0.r0, STAGE0.top);
        stage0Stats.raceRound0++;
      }
      // Arm R after round 0: the lowest of the top lines; before it (and every other arm): the lowest line
      const among = top ? top : pool.map((_, i) => i);
      const low = among.reduce((m, i) => Math.min(m, pool[i].n), Infinity);
      const line = among.find(i => pool[i].n === low)!;
      stage0Stats.phase2++;
      if (top) stage0Stats.raceTopSamples++;
      return [{ line, from: low, count: 1, ...(deep && { arm: true }) }];
    },
    over: meter => {
      const over = overWorkCap('corp', meter, mult * cap);
      if (over && w0 === null) stage0Stats.phase1Capped++;
      return over;
    },
    scored: (phase1, arm) => {
      if (!deep || w0 === null) return phase1;
      // A decision the cap stopped before every line had an arm sample falls back to phase 1's samples and pick
      if (arm.length && arm.every(l => l.n >= 1)) {
        usedArm = true;
        return arm;
      }
      stage0Stats.armFallback++;
      return phase1;
    },
    armUsed: () => usedArm,
    pickable: lines => {
      if (w0 === null || (deep && !usedArm)) return today.pickable?.(lines) ?? null;
      // Arm R: the raced lines once round 0 is done (the rest stopped at r0 samples); else as arm D
      if (usedArm && top) return top;
      // Arm D: every line has its arm samples from deal 0, levelled sample-major
      if (usedArm) return lines.map((_, i) => i);
      const out = lines.flatMap((l, i) => (l.n >= level ? [i] : []));
      stage0Stats.openedPickable += out.filter(i => i >= todays).length;
      return out;
    },
  };
  return budget;
}

/**
 * Arm R's raced lines: the `k` lines best by the mean of their first `r0` samples plus their bonus (the common deals,
 * so the means compare), ties by line order; every line when there are k or fewer. As topLines, on r0 samples.
 */
export function raceTop(lines: readonly ReplyLine[], r0: number, k: number): number[] {
  const round0 = (i: number) => lines[i].values.slice(0, r0).reduce((a, v) => a + v, 0) / Math.min(r0, lines[i].values.length) + lines[i].bonus;
  return lines
    .map((_, i) => i)
    .sort((a, b) => round0(b) - round0(a) || a - b)
    .slice(0, k)
    .sort((a, b) => a - b);
}

/** stage0Budget's own: `hold` set, phase 1 ends without phase 2, so lines can still be added (arm W, planTurn). */
export interface Stage0Budget extends ReplyBudget {
  hold: boolean;
  /** Arms O and D: the decision was scored on the arm's own samples (no fallback to phase 1's). */
  armUsed(): boolean;
}

/** Arm W's intake K: the Corp's intake at this K, minus today's lines, is opened after phase 1 (planTurn). */
export const STAGE0_WIDE_K = 8;

/** The decision's budget opens more lines after phase 1 (a stage0Budget, arm W or T). */
export const stage0Opens = (budget: ReplyBudget | null): budget is Stage0Budget => !!budget && (STAGE0.arm === 'W' || STAGE0.arm === 'T') && 'hold' in budget;
