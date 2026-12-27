import { CardInstance, GameAction, GameState, Prompt, activePrompt, findCardAnywhere, getLegalActions, hasKeyword } from '../../core';
import { iceSubtypes } from '../../core/engine/ice';
import { CARDS } from '../cards';
import { breakerTypesNow, rigCardLost } from '../evaluate';
import { K } from '../params';
import { P } from '../pricing';
import { scoreOutcome, simulate } from '../promptOutcome';
import type { RunnerMemory } from '../runs';

/**
 * Installing a program at the ice encountered (RunFacts.installsInRun: Arissana, Self-modifying Code, Simulchip). The
 * walk's line has no install step, so this is asked before it (runner/inRun.ts walkRunAction). It prices nothing itself:
 * each install is played by the engine through its prompts and the board it leaves priced as a prompt's answer is
 * (promptOutcome.ts scoreOutcome), less a program the run's end trashes (trashAtRunEnd: Arissana's non-trojans) at the
 * rig's price of losing it (evaluate.ts rigCardLost).
 *
 * The best install is started when
 *  - its board is worth more than going on without it, and
 *  - the rest of the run is worth something with it, and more than without it by a click's worth (P(K.click)): what the
 *    install saves on any ice is the click it would take on the table, so a run that gains less doesn't need it here, and
 *    it is kept for the ice to come. A named approximation: nothing prices the ice still ahead itself.
 *
 * Only programs that change this ice are weighed (a trojan put on it, a breaker of its subtype), each with one choice of
 * what to trash (cheapest).
 * What it doesn't count: a trojan's use in a later run; and part of an advanced card's gain is in the board's terms as
 * well as the run's, which the second condition, on the run alone, is free of.
 */

/**
 * An answer the priced install gave, for the prompt it was given at: the card picked, by its code (the board priced is the
 * Runner's own view of the stack) or, an installed one, by its id (which copy goes matters: the ice it is on); what it
 * trashes; the option.
 */
interface InstallAnswer {
  source: string;
  card?: string;
  trash: string[];
  option?: string;
}
/** The install started, its answers still to give (runner/inRun.ts LineHolder); `at`: the prompt last asked and its answer, given again if it is asked again. */
export interface HeldInstall {
  key: string;
  answers: InstallAnswer[];
  at?: { prompt: string; answer?: InstallAnswer };
}

/** The prompts one install may open: what it costs, what it installs, what it trashes, where it goes. */
const MAX_PROMPTS = 6;

type Answer = Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
const described = (state: GameState, prompt: Prompt, a: Answer): InstallAnswer => {
  const c = a.choice;
  const source = 'source' in prompt ? prompt.source.cardCode : '';
  if (c.kind === 'effect_cards') {
    const id = c.cardInstanceIds[0] ?? '';
    return { source, card: state.runner.rig.programs.some(p => p.instanceId === id) ? id : findCardAnywhere(state, id)?.cardCode, trash: c.trashFirst ?? [] };
  }
  return { source, trash: c.kind === 'effect_choice' ? c.trashFirst ?? [] : [], option: c.kind === 'effect_choice' ? c.optionId : undefined };
};
const answersOf = (state: GameState): Answer[] => getLegalActions(state, 'runner').filter((a): a is Answer => a.type === 'RESOLVE_PROMPT');

/** The held answer for the prompt open, the next one at each new prompt; undefined when it isn't the prompt the answer was priced at (the hold is dropped, the prompt's owner answers) or none is left. */
export function heldInstallAnswer(state: GameState, prompt: Prompt, held: HeldInstall): GameAction | undefined {
  if (held.at?.prompt !== prompt.id) held.at = { prompt: prompt.id, answer: held.answers.shift() };
  if (!held.at.answer) return undefined;
  const want = JSON.stringify(held.at.answer);
  const hit = answersOf(state).find(a => JSON.stringify(described(state, prompt, a)) === want);
  if (!hit) Object.assign(held, { answers: [], at: { prompt: prompt.id } });
  return hit;
}

/** The boards the install `start` can leave at the ice `iceId`, each with the answers that led there. */
function installBoards(state: GameState, start: GameAction, iceId: string, ahead: ReadonlySet<string>): { board: GameState; answers: InstallAnswer[] }[] {
  const out: { board: GameState; answers: InstallAnswer[] }[] = [];
  const ice = findCardAnywhere(state, iceId)!;
  const allIce = new Set(Object.values(state.corp.servers).flatMap(s => s.ice.map(c => c.instanceId)));
  const changes = (board: GameState, card: CardInstance): boolean => {
    if (hasKeyword(card, 'trojan')) return true;
    const types = breakerTypesNow(board, card);
    return types === 'any' || !!types?.some(t => iceSubtypes(ice, board).includes(t));
  };
  const follow = (board: GameState, answers: InstallAnswer[]): void => {
    const prompt = activePrompt(board);
    if (!prompt) return void out.push({ board, answers });
    if (prompt.side !== 'runner' || answers.length >= MAX_PROMPTS) return;
    const rig = (id: string) => board.runner.rig.programs.find(c => c.instanceId === id);
    // A program on an ice of this run still to pass is not trashed to make the install
    const kept = (id: string) => ahead.has(rig(id)?.hostedOnId ?? '');
    const lost = (ids: string[]) => ids.reduce((n, id) => n + rigCardLost(board, [rig(id)!]), 0);
    let next = answersOf(board);
    if (prompt.kind === 'effect_cards') {
      const best = new Map<string, { a: Answer; lost: number }>();
      for (const a of next) {
        if (a.choice.kind !== 'effect_cards' || a.choice.cardInstanceIds.length !== 1) continue;
        const id = a.choice.cardInstanceIds[0];
        // An installed program picked is the ability's cost (Simulchip), else it is the program to install
        const cost = !!rig(id);
        const trash = [...(cost ? [id] : []), ...(a.choice.trashFirst ?? [])];
        const card = findCardAnywhere(board, id)!;
        if (trash.some(kept) || (!cost && !changes(board, card))) continue;
        const key = cost ? '' : card.cardCode;
        const price = lost(trash);
        if (!best.has(key) || price < best.get(key)!.lost) best.set(key, { a, lost: price });
      }
      next = [...best.values()].map(b => b.a);
    } else if (prompt.kind === 'effect_choice' && prompt.options.some(o => allIce.has(o.id))) {
      next = next.filter(a => a.choice.kind === 'effect_choice' && a.choice.optionId === iceId);
    }
    for (const a of next) {
      const after = simulate(board, a);
      if (after) follow(after, [...answers, described(board, prompt, a)]);
    }
  };
  const begun = simulate(state, start);
  if (begun) follow(begun, []);
  return out;
}

/** The install to start at the ice encountered, with the answers it was priced with, or undefined: go on without. `rest`: what the rest of the run is worth from a board (runner/inRun.ts runRest). */
export function runInstall(state: GameState, legal: GameAction[], memory: RunnerMemory | undefined, rest: (board: GameState) => number): { action: GameAction; answers: InstallAnswer[] } | undefined {
  const run = state.activeRun!;
  const iceId = run.encounter?.iceId;
  if (!iceId) return undefined;
  const cardOf = (id: string) => (id === state.runner.identity.instanceId ? state.runner.identity : findCardAnywhere(state, id));
  const starts = legal.filter(a => a.type === 'USE_ABILITY' && !!CARDS[cardOf(a.cardInstanceId)?.cardCode ?? '']?.runFacts?.installsInRun);
  if (!starts.length) return undefined;
  const ice = state.corp.servers[run.server]?.ice ?? [];
  const ahead = new Set(ice.slice(0, ice.findIndex(c => c.instanceId === iceId) + 1).map(c => c.instanceId));
  let best: { action: GameAction; answers: InstallAnswer[]; worth: number } | undefined;
  let stay: { worth: number; rest: number } | undefined;
  for (const action of starts) {
    for (const { board, answers } of installBoards(state, action, iceId, ahead)) {
      stay ??= { worth: scoreOutcome(state, state, 'runner', memory), rest: rest(state) };
      const with_ = rest(board);
      if (!(with_ > 0 && with_ - stay.rest > P(K.click))) continue;
      const ends = board.runner.rig.programs.filter(c => board.activeRun?.trashAtRunEnd.includes(c.instanceId) && !run.trashAtRunEnd.includes(c.instanceId));
      const worth = scoreOutcome(state, board, 'runner', memory) - rigCardLost(board, ends);
      if (worth > (best?.worth ?? stay.worth)) best = { action, answers, worth };
    }
  }
  return best;
}
