import { CardInstance, GameAction, GameState, SideCode, getCardDefinition, isLegalAction } from '../core';
import { Agent } from './agent';
import { HeuristicCorpAI } from './corpAI';
import { HeuristicRunnerAI } from './runnerAI';
import { evaluate } from './evaluate';
import { GameRunner } from './playout';
import { RunnerMemory } from './runs';
import { asSide } from './synergy';
import { dealRunnerUnknowns, knownRdSlots } from './runnerReply';
import { corpKnowsRd, corpSeenGrip } from './oracle';
import { ScoredAction } from './agent';
import { CorpMemory, corpDecide } from './corp/core';
import { countedRez } from './corp/rez';
import { RunnerPick, runnerDecide } from './runner/core';

/**
 * Hard AI: Monte Carlo look-ahead on top of the rule-based AI.
 *
 * For each decision that matters (a main-phase action, or the Corp's rez
 * choice when the Runner approaches), it takes the rule-based AI's few best
 * candidates and plays each one forward through the opponent's next turn,
 * many times, with both sides played by the rule-based AI. Before every
 * playout it re-deals what it can't see (the Runner's guesses at unrezzed
 * cards, HQ and R&D; the Corp's guesses at the Grip and Stack), so it never
 * peeks. The candidate with the best average outcome wins.
 */

export interface SearchOptions {
  /** Thinking time per decision, in milliseconds. */
  timeMs: number;
  /** Fixed number of guessed deals per decision instead of a time limit (tests). */
  samples?: number;
  /** How many of the rule-based AI's best candidates to compare. */
  candidates: number;
  /** Seed for the guesses (tests); random otherwise. */
  seed?: number;
  /** Deck-aware nudges and opponent reading, in the AI and in its look-ahead (default on). */
  synergy?: boolean;
  /** Log each move's synergy reasons to the console. */
  debug?: boolean;
  /** Stop thinking once the outcome is clear (default on; off to compare). */
  earlyStop?: boolean;
}

const DEFAULTS: SearchOptions = { timeMs: 1000, candidates: 4 };
/** How much better (in evaluation points) another move must do on average to replace the favourite. */
const MIN_GAIN = 1;
/** ...and by how many standard errors. */
const MIN_Z = 1.5;
/** The rule-based favourite is played without searching when it leads the next move by this much. */
const CLEAR_LEAD = 3;
/** Deals to play before the search may stop early because the outcome is clear. */
const MIN_SAMPLES = 6;
/** Upper bound on decisions in one playout (a safety net; turns end well before). */
const MAX_PLAYOUT_STEPS = 160;

type Random = () => number;

/** A move to compare, and the first step its playouts take. */
type Candidate<A> = { action: A; score: number; first: GameAction | 'pass-rez' };

function mulberry(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], random: Random): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** Gives the cards in `slots` the codes in `codes` (same length), in order. */
function assign(slots: CardInstance[], codes: string[]) {
  slots.forEach((card, i) => (card.cardCode = codes[i]));
}

/**
 * A copy of the game where everything `side` can't see is re-dealt at
 * random from the cards it could be, and the shuffler is reseeded.
 */
export function determinize(state: GameState, side: SideCode, random: Random, memory?: RunnerMemory): GameState {
  const s = structuredClone({ ...state, log: state.log.slice(-3) });
  s.rng = { seed: Math.floor(random() * 2 ** 32), state: Math.floor(random() * 2 ** 32) };

  if (side === 'corp') {
    // The Corp doesn't know the Grip or the order of either deck
    // plan.keepKnownHand: grip cards the Corp has seen stay as they are
    const known = corpSeenGrip(state, 'threat'); // plan.oracle.grip: the whole grip
    const hidden = [...s.runner.grip.filter(c => !known.has(c.instanceId)), ...s.runner.stack];
    assign(hidden, shuffle(hidden.map(c => c.cardCode), random));
    // plan.oracle.rd: the Corp knows its R&D order
    if (corpKnowsRd()) return s;
    // plan.keepKnownRd: R&D cards the Runner knows exactly, the Corp saw stay put too
    const fixedRd = knownRdSlots(state);
    const rdSlots = s.corp.rd.filter((_, i) => !fixedRd.has(i));
    assign(rdSlots, shuffle(rdSlots.map(c => c.cardCode), random));
    return s;
  }

  // The Runner doesn't know HQ, R&D, face-down Archives or unrezzed cards it hasn't accessed (the one deal: runnerReply.ts)
  dealRunnerUnknowns(s, random, memory);
  return s;
}

function heuristicFor(side: SideCode, synergy: boolean, memory?: RunnerMemory, searching: SideCode = side): Agent {
  if (side === 'corp') return new HeuristicCorpAI({ synergy, planner: false });
  // The caller kind by the searching side (runner/callers.ts): the Hard Corp's model of the Runner is a reply, the Hard
  // Runner's own playout a rollout
  const runner = new HeuristicRunnerAI({ synergy, planner: false, caller: searching === 'corp' ? 'reply' : 'rollout' });
  memory?.forEach((code, id) => runner.knownCards().set(id, code));
  return runner;
}

/**
 * Plays from `state` (already re-dealt) with the rule-based AI on both
 * sides until the end of the opponent's next turn, and scores the result
 * for `side`.
 */
function playout(state: GameState, side: SideCode, first: GameAction | 'pass-rez', synergy: boolean, memory?: RunnerMemory): number {
  const runner = new GameRunner(state, { corp: heuristicFor('corp', synergy), runner: heuristicFor('runner', synergy, memory, side) }, true);
  if (first === 'pass-rez') runner.passRezWindow();
  else runner.apply(first);

  // Stop once the turn has changed hands twice (our turn ends, then theirs)
  let handovers = 0;
  let lastActive = runner.state.activePlayer;
  for (let i = 0; i < MAX_PLAYOUT_STEPS && handovers < 2; i++) {
    if (!runner.step()) break;
    if (runner.state.activePlayer !== lastActive) {
      handovers++;
      lastActive = runner.state.activePlayer;
    }
    if (runner.state.log.length > 40) runner.state = { ...runner.state, log: runner.state.log.slice(-5) };
  }
  return evaluate(runner.state, side);
}

export class SearchAI implements Agent {
  readonly side: SideCode;
  private base: HeuristicCorpAI | HeuristicRunnerAI;
  private options: SearchOptions;
  private random: Random;

  constructor(side: SideCode, options: Partial<SearchOptions> = {}) {
    this.side = side;
    this.options = { ...DEFAULTS, ...options };
    const synergy = this.options.synergy ?? true;
    this.base = side === 'corp' ? new HeuristicCorpAI({ synergy, planner: false }) : new HeuristicRunnerAI({ synergy, planner: false, caller: 'deciding' });
    this.random = mulberry(this.options.seed ?? Math.floor(Math.random() * 2 ** 32));
  }

  private get memory(): RunnerMemory | undefined {
    return this.base instanceof HeuristicRunnerAI ? this.base.knownCards() : undefined;
  }

  chooseAction(state: GameState): GameAction {
    return asSide(this.side, () => (this.base instanceof HeuristicCorpAI ? this.decideCorp(state, this.base) : this.decide(state)));
  }

  /** What the Corp pipeline carries between decisions (corp/core.ts): the held two-turn score line. */
  private corpMemory: CorpMemory = { heldLine: null };

  /**
   * The Corp: the one pipeline (corp/core.ts corpDecide, Stage B1), the rule-based AI's ranking at Q7 and the search
   * over it as the look-ahead. Before Stage B1 this file kept its own copy of the pipeline's order.
   */
  private decideCorp(state: GameState, base: HeuristicCorpAI): GameAction {
    const synergy = this.options.synergy ?? true;
    return corpDecide(state, {
      synergy,
      counted: synergy,
      memory: this.corpMemory,
      rank: (s, legal) => base.rankMainActions(s, legal),
      lookahead: (s, ranked) => this.corpLookahead(s, ranked),
      note: action => base.notePlayed(action),
      debug: this.options.debug,
    });
  }

  /** Q7's look-ahead: the search over the rule-based AI's few best candidates; the steps of a run follow the ranking. */
  private corpLookahead(state: GameState, all: ScoredAction[]): GameAction | null {
    if (state.activeRun) return null;
    const ranked = all.filter(c => c.score > -Infinity);
    if (ranked.length === 0) return null;
    if (ranked[0].action.type === 'SCORE_AGENDA') return ranked[0].action;
    // Only one sensible move: no need to think it over. (No lead test: the order's scores are positions, Stage C
    // c0-rulings 16:00Z (9))
    if (ranked.length === 1) return ranked[0].action;
    // The look-ahead's own decisions made frames of their own, gone as they returned (B1b): this decision's is current again
    return this.search(state, ranked.slice(0, this.options.candidates).map(c => ({ ...c, first: c.action })), this.options.timeMs).action;
  }

  /**
   * The Runner (the Corp's pipeline is decideCorp): the one order (runner/core.ts runnerDecide, R-B B1) over the base
   * Runner's context with the Hard Runner's differences named. A prompt, a run under way and the Corp's turn-start step
   * follow the rule-based AI's judgement: the base answers those states whole (`base`), so the base context's `prompt`
   * and `run` are never reached here. `observe` is the extra memory call on the main path. A full Read-Write Share (a
   * rule, not a judgement: plan.readWriteFull) is returned without a note. The base's own look-ahead (none: its planner
   * is off) is replaced by the search, not merged with it.
   */
  private decide(state: GameState): GameAction {
    const base = this.base as HeuristicRunnerAI; // chooseAction sends the Corp to decideCorp
    return runnerDecide(state, {
      ...base.runnerContext(),
      base: s => base.chooseAction(s),
      remember: s => base.observe(s),
      noteCounted: false,
      lookahead: (s, ranked) => this.runnerLookahead(s, ranked, base),
      debug: !!this.options.debug,
    });
  }

  /** The Runner's look-ahead: the search over the rule-based AI's few best candidates, with what the order notes and logs. */
  private runnerLookahead(state: GameState, all: ScoredAction[], base: HeuristicRunnerAI): RunnerPick {
    const ranked = all.filter(c => c.score > -Infinity);
    if (ranked.length === 0) return { action: base.chooseAction(state), note: false, log: false };
    if (ranked[0].action.type === 'SCORE_AGENDA') return { action: ranked[0].action, note: false, log: false };
    // Only one sensible move, or the favourite is far ahead: no need to think it over
    if (ranked.length === 1 || ranked[0].score - ranked[1].score >= CLEAR_LEAD) return { action: ranked[0].action, note: true, log: false };
    const best = this.search(state, ranked.slice(0, this.options.candidates).map(c => ({ ...c, first: c.action })), this.options.timeMs).action;
    // noted: keeps the rule-based AI's loop guard in step
    return { action: best, note: true, log: true };
  }

  /** The Runner's abilities on the Corp's turn follow the rule-based AI's judgement. */
  chooseOffTurn(state: GameState): GameAction | null {
    return this.base instanceof HeuristicRunnerAI ? this.base.chooseOffTurn(state) : null;
  }

  chooseRez(state: GameState, cards: CardInstance[]): GameAction | null {
    return asSide(this.side, () => this.decideRez(state, cards));
  }

  private decideRez(state: GameState, cards: CardInstance[]): GameAction | null {
    if (!(this.base instanceof HeuristicCorpAI)) return null;
    // The counted rez (corp/rez.ts countedRez, the same owner as Normal's) is played, not searched over (16:00Z (9))
    const counted = state.activeRun?.phase === 'approach_ice' ? cards.find(c => getCardDefinition(c.cardCode).type_code === 'ice' && countedRez(state, c) === 'rez') : undefined;
    if (counted) return { type: 'REZ_CARD', player: 'corp', cardInstanceId: counted.instanceId };
    const suggested = this.base.chooseRez(state, cards);
    // action null: let the Runner carry on without rezzing
    const options: Candidate<GameAction | null>[] = [
      { action: null, score: suggested ? 0 : 1, first: 'pass-rez' },
      ...cards.flatMap(card => {
        const action: GameAction = { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId };
        // Cards the Corp can't afford to rez aren't worth playing out
        if (!isLegalAction(state, action)) return [];
        return [{ action, score: suggested && 'cardInstanceId' in suggested && suggested.cardInstanceId === card.instanceId ? 1 : 0, first: action }];
      }),
    ];
    if (suggested?.type === 'USE_ABILITY') options.push({ action: suggested, score: 1, first: suggested });
    options.sort((a, b) => b.score - a.score); // the rule-based AI's choice first
    return this.search(state, options, this.options.timeMs / 2).action;
  }

  /**
   * Compares candidates on the same guessed deals. The rule-based AI's
   * favourite (the first candidate) stands unless another candidate does
   * clearly better across the deals, so noise in a few playouts can't
   * talk the AI out of a sound move. It stops early once no other
   * candidate can still plausibly beat the favourite.
   */
  private search<C extends Candidate<GameAction | null>>(state: GameState, candidates: C[], timeMs: number): C {
    if (candidates.length === 1) return candidates[0];
    const values: number[][] = candidates.map(() => []);
    const deadline = Date.now() + timeMs;
    const wanted = this.options.samples;
    let samples = 0;
    while (wanted ? samples < wanted : samples < 3 || Date.now() < deadline) {
      const seed = Math.floor(this.random() * 2 ** 32);
      candidates.forEach((candidate, i) => {
        // The same guessed deal (and dice) for every candidate, so they're compared fairly
        const world = determinize(state, this.side, mulberry(seed), this.memory);
        values[i].push(playout(world, this.side, candidate.first, this.options.synergy ?? true, this.memory));
      });
      samples++;
      if (samples >= 200) break;
      if (this.options.earlyStop !== false && samples >= MIN_SAMPLES && settled(values)) break;
    }
    let best = 0;
    let bestGain = MIN_GAIN;
    for (let i = 1; i < candidates.length; i++) {
      const { mean, stderr } = gainOver(values, i);
      if (mean > bestGain && mean > MIN_Z * stderr) {
        best = i;
        bestGain = mean;
      }
    }
    return candidates[best];
  }
}

/**
 * How much candidate `i` beats the favourite (candidate 0) by on the same
 * deals: the mean difference, its standard error, and a generous upper
 * bound (mean + 2 standard errors) on what it could really be.
 */
function gainOver(values: number[][], i: number): { mean: number; stderr: number; upper: number } {
  const diffs = values[i].map((v, k) => v - values[0][k]);
  const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length;
  const variance = diffs.reduce((a, d) => a + (d - mean) ** 2, 0) / Math.max(1, diffs.length - 1);
  const stderr = Math.sqrt(variance / diffs.length);
  return { mean, stderr, upper: mean + 2 * stderr };
}

/**
 * True once more deals are unlikely to change the choice: either no
 * candidate could still beat the favourite by MIN_GAIN, or one already beats
 * it clearly and no other could catch up with it.
 */
function settled(values: number[][]): boolean {
  const gains = values.slice(1).map((_, i) => gainOver(values, i + 1));
  if (gains.every(g => g.upper < MIN_GAIN)) return true;
  const leader = gains.reduce((best, g) => (g.mean > best.mean ? g : best));
  const lower = leader.mean - 2 * leader.stderr;
  return lower > MIN_GAIN && gains.every(g => g === leader || g.upper < lower);
}
