import { GameAction, GameState, activePrompt, getLegalActions } from '../../core';
import { abilityOrderAnswer, runEventOptions } from '../prompts';
import { simulate, walkStepTerms } from '../promptOutcome';
import { runRestWorth, type RunOptions, type RunnerMemory } from '../runs';
import { CARDS } from '../cards';
import { runLine as walkLine } from './runLine';
import { GOT_IN, carried, thereFirst } from './burnerFirst';
import { approachAhead, beginCard } from './walkView';
import { damageMark } from '../damageClock';
import { translate, type LineAt } from './walkTranslate';
import { type HeldInstall, heldInstallAnswer, plannedFetch, runInstall } from './runInstall';
import { gripInstaller, gripUseSpent, keptCards } from '../keptInstall';

/** The access board's purse (runner/walkWorth.ts accessPurse), read by the access decision through runnerPorts. */
export { accessPurse } from './walkWorth';

/**
 * Readers 2 and 3: the Runner's decisions inside a run read the walk, for every Runner (deciding, rollout and the Corp's
 * reply). Where the walk refuses or its step has no legal action, runner/run.ts runAction answers (both
 * Runners' fallback, counted).
 *
 *   walkRunAction  reader 2: at a decision of the run with no prompt, the walk asked from where the run stands, and its
 *                  line's first step through the translator (runner/walkTranslate.ts); undefined (runAction answers) when
 *                  the question is refused or the step has no legal action (a fact gap, counted). Before the walk,
 *                  at an encounter, a program to install there (runner/runInstall.ts)
 *   runRest        reader 3's run term: what the rest of the run is worth from the board a prompt's answer leaves.
 *                  The walk's worth where it asks; at a position it does not ask (a prompt open, a resolution under way),
 *                  each answer of that prompt simulated, the engine resolving the rest, and the walk asked from the
 *                  board each leaves (the Runner's best, the Corp's worst for the Runner), to DEPTH prompts deep; the
 *                  breach begun is the breach's term (runs.ts runRestWorth with no ice ahead, at full weight)
 *
 * The prompt's answer itself is prompts.ts's generic chain (scoredAnswer) with this term (scoreOutcome): each answer's
 * board priced by the walk from the board it leaves, its hand terms kept, corpBoardValue's ice terms not added (S4a).
 */

/** MEASUREMENT: runLine, and in the deciding Runner's own Burner run the line that gets there first, where one does. */
const runLine: typeof walkLine = (state, server, options, opts) => {
  if (carried(state)) {
    const a = walkLine(state, server, options, { worth: thereFirst, budget: 3000 });
    if (!a.refused && a.reaches) return a;
  }
  return walkLine(state, server, options, opts);
};

/** The prompts deep the run term follows before it takes the breach's term (a bound on work: the subroutine count). */
const DEPTH = 4;
/** The answers a prompt deep in the run term may have before it takes the breach's term (a bound on work). */
const MAX_ANSWERS = 12;

/** What the in-run readers did (a measurement turns it on; play never reads it). */
export const inRunStats = { on: false, asked: 0, refused: 0, gaps: 0, deep: 0, serverContinue: 0, installs: 0, held: 0, heldMissed: 0 };
const note = (k: Exclude<keyof typeof inRunStats, 'on'>) => {
  if (inRunStats.on) inRunStats[k]++;
};
const deep = (v: number) => (note('deep'), v); // a value the run term takes past its bound, counted

/**
 * The run under way's riders for the walk, with the Runner's own reads, read from the run
 * itself, so every agent (the deciding one, a reply's, a game
 * reloaded mid-run) prices one state the same. The source card is the run event (`eventCode`) or the card whose ability
 * began the run (`runEffects`, the engine's record of it: actions/run.ts newRunState); its run entry gives the riders the
 * ranking priced the run with (runEventOptions: the success riders, Tailgate's and Jailbreak's extra accesses, the success
 * credits and bonus). Per field the engine's record and the entry's, the larger: the extra accesses (an event adds its own
 * only as the run succeeds, Beatriz's at the start, so the larger counts it once), the breach's server (`breachInstead`:
 * Beatriz's and Eru's R&D; 'none', no breach). The run's own credits (`bonusCredits`) are the engine's already (the walk's
 * fund, walkView.ts; runBudget), never the entry's again (R2-4).
 */
export function inRunOptions(state: GameState, memory: RunnerMemory | undefined): RunOptions {
  const run = state.activeRun!;
  // A card's redirect is a run fact too (Baker's ability run: its runEffects source)
  const source = run.eventCode ?? run.runEffects.find(e => CARDS[e.cardCode]?.run || CARDS[e.cardCode]?.runFacts?.redirect)?.cardCode ?? '';
  const entry = runEventOptions(source, state, run.server);
  const instead = run.breachInstead;
  return {
    ...entry,
    extraAccesses: Math.max(run.extraAccesses, entry.extraAccesses ?? 0),
    ...(instead && instead !== 'none' ? { breachAs: instead } : {}),
    ...(instead === 'none' ? { noBreach: true } : {}),
    memory,
  };
}

/**
 * The line last asked in a run, per Runner agent (its RunnerContext's holder): a prompt where the walk is not asked (a
 * subroutine's prompt, a bypass offer) is answered by that line's step for it, as the walk's judge plays a line (the step
 * then off the line). Keyed by the run (turn, run count, server), so a later run never reads it.
 */
export interface LineHolder {
  last?: { key: string; at: LineAt };
  /** The install started in the run (runner/runInstall.ts), its prompts answered as it was priced. */
  install?: HeldInstall;
}
const runKey = (state: GameState) => `${state.turnNumber}|${state.runsThisTurn.length}|${state.activeRun?.server}`;

/** The board without the installed card `id`. */
function withoutCard(state: GameState, id: string): GameState {
  const { rig } = state.runner;
  const stays = (c: { instanceId: string }) => c.instanceId !== id;
  return { ...state, runner: { ...state.runner, rig: { ...rig, programs: rig.programs.filter(stays), hardware: rig.hardware.filter(stays) } } };
}

/** Reader 2: the walk's next action in the run under way (no prompt open), or undefined where the walk refuses or has no step (runAction answers). */
export function walkRunAction(state: GameState, legal: GameAction[], memory: RunnerMemory | undefined, holder?: LineHolder): GameAction | undefined {
  const run = state.activeRun;
  if (!run || activePrompt(state)) return undefined;
  // At 6.9.4e with no toll left the Runner has nothing to choose (translate gives CONTINUE whatever the line,
  // 6.9.4c's jack-out behind): continue unasked, as before the walk owned that point (its rest is reader 3's)
  if (approachAhead(state, true)) {
    note('serverContinue');
    return translate(state, legal, { line: [], rig: [], plans: {} })?.action;
  }
  // The line's step here is a kept card's fetch: played as planned where the run doesn't get in without the card, else
  // weighed as any other install, the card left out of what going on is worth
  const met = run.encounter?.iceId;
  const options = inRunOptions(state, memory);
  const fetches = (l: ReturnType<typeof runLine>) => (l.refused ? undefined : l.line.find(x => x.kind === 'fetch' && x.ice === met));
  const installer = gripInstaller(state);
  const line = met && (installer || keptCards(state).length) ? runLine(state, run.server, options) : undefined;
  const step = line && fetches(line);
  const fetch = line && step?.kind === 'fetch' ? { card: step.card === null ? installer?.instanceId ?? '' : line.rig[step.card], program: step.program, trash: step.trash === undefined ? undefined : line.rig[step.trash] } : undefined;
  const unspent = (b: GameState) => (installer ? gripUseSpent(b, installer) : b);
  const without = !fetch ? state : fetch.card === installer?.instanceId ? unspent(state) : withoutCard(state, fetch.card);
  const other = fetch && runLine(without, run.server, options);
  // Another kept card in its place here is no way in without one
  const spare = other && !other.refused && other.reaches && !fetches(other) ? other : undefined;
  const put = (fetch && !spare && plannedFetch(state, legal, met!, fetch)) || runInstall(state, legal, memory, board => runRest(board, memory), without);
  if (put) {
    note('installs');
    if (holder) holder.install = { key: runKey(state), answers: put.answers };
    return put.action;
  }
  note('asked');
  // A fetch that can't be played is no way past: the line is read again without the kept cards
  const board = fetch ? keptCards(state).reduce((b, c) => withoutCard(b, c.instanceId), unspent(state)) : state;
  const a = spare ?? (line && !fetch ? line : runLine(board, run.server, options));
  // No toll at the server's approach, nothing left to choose: continue (6.9.4e-g, past 6.9.4c's jack-out)
  const go = a.refused === 'past' && run.phase === 'approach_server' ? translate(state, legal, { line: [], rig: [], plans: {} })?.action : undefined;
  if (a.refused) {
    note(go ? 'serverContinue' : 'refused');
    return go;
  }
  const at = { line: a.line, rig: a.rig, plans: a.plans };
  if (holder) holder.last = { key: runKey(state), at };
  const t = translate(state, legal, at);
  if (!t) note('gaps');
  return t?.action;
}

/**
 * The run the Runner picks has its line held (one owner of a run-begin choice): a Runner prompt before the run's first decision, where the walk is not asked (a prompt open: Knickknack
 * O'Brian's run-begin trash), is answered by reader 3 from this line's step, not by a second price (the card's own answer).
 * Asked as the in-run readers ask (the run under way's riders come with the run), keyed as the run will be.
 */
export function holdRunLine(state: GameState, server: string, memory: RunnerMemory | undefined, holder?: LineHolder): void {
  if (!holder) return;
  const a = runLine(state, server, { memory });
  if (a.refused) return;
  holder.last = { key: `${state.turnNumber}|${state.runsThisTurn.length + 1}|${server}`, at: { line: a.line, rig: a.rig, plans: a.plans } };
}

/**
 * Reader 3, the line's step: a Runner prompt in the run under way (before its breach) answered by the walk's step for it,
 * from the walk asked here (an approach toll at the server) or the line last asked in this run; undefined when the line
 * has no step for it (prompts.ts then prices each answer's board, S4a).
 */
export function walkPromptStep(state: GameState, memory: RunnerMemory | undefined, holder?: LineHolder): GameAction | undefined {
  const run = state.activeRun;
  const prompt = activePrompt(state);
  if (!run || !prompt || prompt.side !== 'runner' || run.breached || run.isSuccessful || run.phase === 'access') return undefined;
  const key = runKey(state);
  const install = holder?.install;
  if (install?.key === key) {
    const left = install.answers.length;
    const priced = heldInstallAnswer(state, prompt, install);
    if (priced) note('held');
    else if (left) note('heldMissed');
    if (priced) return priced;
  }
  const legal = getLegalActions(state, 'runner');
  let last = holder?.last?.key === key ? holder.last : undefined;
  // At a run-begin prompt (beginCard) the line held as the run was picked answers (INITIATE_RUN's runs); a run a card began has none held, so the walk is asked there from the run's start (the `begin`
  // entry, live) and its line held for the run's later prompts
  const begin = !!beginCard(state);
  let at: LineAt | undefined = begin ? last?.at : undefined;
  if (!at) {
    const a = runLine(state, run.server, inRunOptions(state, memory));
    at = !a.refused ? { line: a.line, rig: a.rig, plans: a.plans } : last?.at;
    if (begin && !a.refused && holder) holder.last = last = { key, at: at! };
  }
  if (!at) return undefined;
  const t = translate(state, legal, at);
  if (!t?.step) return undefined;
  // The step is played: off the line (a break step stays while its subroutines are still to break, as the judge's; a
  // kept step, a bypass offer declined for it, is not played)
  if (last && at === last.at && t.step.kind !== 'break' && !t.keep) last.at = { ...at, line: at.line.filter(x => x !== t.step) };
  return t.action;
}

/** Reader 3's run term from `state` (the board an answer leaves). */
export function runRest(state: GameState, memory: RunnerMemory | undefined, lost = 0): number {
  return rest(state, memory, 0, lost);
}

/**
 * `lost`: the grip cards lost by chance on the way to `state` (promptOutcome.ts walkDamage), priced once by the
 * walk's damage mark: inside the line's end board where a line is asked (its clicks left to draw back), else on `state`.
 */
function rest(state: GameState, memory: RunnerMemory | undefined, depth: number, lost: number): number {
  const run = state.activeRun;
  if (state.winner) return 0;
  const mark = () => damageMark(state, 0, state.runner.clicks, lost);
  if (!run || run.isJackedOut) return -mark();
  // The breach begun, or no ice left before it: the breach's term (no ice ahead, so no share of it is unsure)
  if (run.phase === 'access' || run.breached || run.isSuccessful) return runRestWorth(state, memory) + (carried(state) ? GOT_IN : 0) - mark();
  // The walk's own refusal values, `past` (the breach's term) and `over` (nothing)
  const past = () => runRestWorth(state, memory) + (carried(state) ? GOT_IN : 0) - mark();
  const over = () => -mark();
  const a = runLine(state, run.server, inRunOptions(state, memory), { line: false, lost });
  // Every way fails (runLine's -Infinity): the run gains nothing (`over`), never -Infinity here
  if (!a.refused) return Number.isFinite(a.worth) ? a.worth : deep(over());
  if (a.refused === 'past') return past();
  if (a.refused === 'over' || a.refused === 'otherServer') return over();
  // A prompt open (inside a resolution or not): each answer played by the engine, the walk asked from its board. Past the
  // bound (DEPTH, MAX_ANSWERS), with no prompt to follow or no answer simulated, the run goes on unasked: `past`, counted
  const prompt = activePrompt(state);
  if (!prompt || depth >= DEPTH) return deep(past());
  const order = abilityOrderAnswer(state);
  const answers = order ? [order] : getLegalActions(state, prompt.side).filter(x => x.type === 'RESOLVE_PROMPT');
  if (!answers.length || answers.length > MAX_ANSWERS) return deep(past());
  let best: number | undefined;
  for (const x of answers) {
    const next = simulate(state, x);
    if (!next) continue;
    const step = walkStepTerms(state, next);
    const v = step.terms + rest(next, memory, depth + 1, lost + step.lost);
    if (best === undefined || (prompt.side === 'runner' ? v > best : v < best)) best = v;
  }
  return best ?? deep(past());
}
