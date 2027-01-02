import { GameAction, GameState, Prompt, activePrompt, findCardAnywhere, getLegalActions } from '../../core';
import { CARDS } from '../cards';
import { rigCardLost } from '../evaluate';
import { changesIce, gripCard, gripInstaller, searchedPays } from '../keptInstall';
import { K } from '../params';
import { P } from '../pricing';
import { scoreOutcome, simulate } from '../promptOutcome';
import type { RunnerMemory } from '../runs';
import { searchDeck, searcher } from '../effectValues';
import { asideAnswer } from '../searchUse';

/**
 * Installing a program at the ice encountered (RunFacts.installsInRun: Arissana, Self-modifying Code, Simulchip). The
 * walk's line plans one with a card kept on the table for a rezzed ice (keptInstall.ts), which is played as planned
 * (plannedFetch); any other is asked for before the line (runner/inRun.ts walkRunAction). It prices nothing itself:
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
 * what to trash (cheapest); and, in a deck built around them (effectValues.ts searchDeck), one brought by a search card of the hand (Muse),
 * for a run that gets in with it only (keptInstall.ts searchedPays).
 * A question the install raises and doesn't turn on has one answer (searchUse.ts asideAnswer).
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

/** The held answer for the prompt open, the next one at each new prompt; a question the install doesn't turn on (searchUse.ts asideAnswer) gets the answer it was priced with and takes none of them; undefined when it isn't the prompt the answer was priced at (the hold is dropped, the prompt's owner answers) or none is left. */
export function heldInstallAnswer(state: GameState, prompt: Prompt, held: HeldInstall): GameAction | undefined {
  const aside = asideAnswer(state);
  if (aside) return aside;
  if (held.at?.prompt !== prompt.id) held.at = { prompt: prompt.id, answer: held.answers.shift() };
  if (!held.at.answer) return undefined;
  const want = JSON.stringify(held.at.answer);
  const hit = answersOf(state).find(a => JSON.stringify(described(state, prompt, a)) === want);
  if (!hit) Object.assign(held, { answers: [], at: { prompt: prompt.id } });
  return hit;
}

/** The boards the install `start` can leave at the ice `iceId`, each with the answers that led there; `plan`: the asker has chosen the installed program to trash for it, as its cost or for its memory, or that none is. */
function installBoards(state: GameState, start: GameAction, iceId: string, ahead: ReadonlySet<string>, plan?: { trash?: string }): { board: GameState; answers: InstallAnswer[] }[] {
  const out: { board: GameState; answers: InstallAnswer[] }[] = [];
  const ice = findCardAnywhere(state, iceId)!;
  const allIce = new Set(Object.values(state.corp.servers).flatMap(s => s.ice.map(c => c.instanceId)));
  const follow = (board: GameState, answers: InstallAnswer[]): void => {
    const prompt = activePrompt(board);
    if (!prompt) return void out.push({ board, answers });
    if (prompt.side !== 'runner' || answers.length >= MAX_PROMPTS) return;
    const aside = asideAnswer(board);
    if (aside) {
      const after = simulate(board, aside);
      if (after) follow(after, answers);
      return;
    }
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
        const pays = !!rig(id);
        const trash = [...(pays ? [id] : []), ...(a.choice.trashFirst ?? [])];
        if (plan && trash.some(t => t !== plan.trash)) continue;
        const card = findCardAnywhere(board, id)!;
        if (trash.some(kept) || (!pays && !changesIce(board, ice, card) && !(searcher(card) && searchDeck(board)))) continue;
        const key = pays ? '' : card.cardCode;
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

/** An install's first action and the answers its prompts get. */
interface RunInstall {
  action: GameAction;
  answers: InstallAnswer[];
}
/** The ice of the attacked server from the innermost to the one encountered. */
const iceAhead = (state: GameState, iceId: string): Set<string> => {
  const ice = state.corp.servers[state.activeRun!.server]?.ice ?? [];
  return new Set(ice.slice(0, ice.findIndex(c => c.instanceId === iceId) + 1).map(c => c.instanceId));
};

/** Whether the answers install the planned program: as the card's own pick, except where the grip's installer brings one that is not in the hand, through a search card of the hand. */
function bringsPlanned(state: GameState, answers: InstallAnswer[], fetch: { card: string; program: string }): boolean {
  const installed = new Set(state.runner.rig.programs.map(c => c.instanceId));
  const picks = answers.flatMap(a => (a.card !== undefined && !installed.has(a.card) ? [a.card] : []));
  const through = fetch.card === gripInstaller(state)?.instanceId && !gripCard(state, fetch.program);
  return through ? picks.includes(fetch.program) : picks[0] === fetch.program;
}

/** The fetch the run's line planned at the ice encountered (LineStep 'fetch': the kept `card`, its `program`, the installed one trashed), or undefined where the board no longer allows it. It isn't weighed again: the run was chosen for it. */
export function plannedFetch(state: GameState, legal: GameAction[], iceId: string, fetch: { card: string; program: string; trash?: string }): RunInstall | undefined {
  for (const action of legal) {
    if (action.type !== 'USE_ABILITY' || action.cardInstanceId !== fetch.card) continue;
    const hit = installBoards(state, action, iceId, iceAhead(state, iceId), fetch).find(b => bringsPlanned(state, b.answers, fetch));
    if (hit) return { action, answers: hit.answers };
  }
  return undefined;
}

/**
 * The install to start at the ice encountered, with the answers it was priced with, or undefined: go on without. `rest`:
 * what the rest of the run is worth from a board (runner/inRun.ts runRest); `end`: where its line from there ends.
 * `without`: the board "going on without" is read on, the state unless the caller takes out a kept card whose planned fetch can't be made.
 */
export function runInstall(state: GameState, legal: GameAction[], memory: RunnerMemory | undefined, rest: (board: GameState) => number, end: (board: GameState) => { kind: string } | null, without = state): RunInstall | undefined {
  const run = state.activeRun!;
  const iceId = run.encounter?.iceId;
  if (!iceId) return undefined;
  const cardOf = (id: string) => (id === state.runner.identity.instanceId ? state.runner.identity : findCardAnywhere(state, id));
  const starts = legal.filter(a => a.type === 'USE_ABILITY' && !!CARDS[cardOf(a.cardInstanceId)?.cardCode ?? '']?.runFacts?.installsInRun);
  if (!starts.length) return undefined;
  const ahead = iceAhead(state, iceId);
  let best: { action: GameAction; answers: InstallAnswer[]; worth: number } | undefined;
  let stay: { worth: number; rest: number } | undefined;
  for (const action of starts) {
    for (const { board, answers } of installBoards(state, action, iceId, ahead)) {
      if (!stay) {
        const on = rest(without);
        // The state's own rest of the run counts the planned use: going on without it is worth the run read without
        stay = { worth: scoreOutcome(state, state, 'runner', memory) - (without === state ? 0 : rest(state) - on), rest: on };
      }
      const with_ = rest(board);
      if (!(with_ > 0 && with_ - stay.rest > P(K.click))) continue;
      // Brought by a search card of the hand, still in play or trashed for its program's memory: for a run that gets in only
      if (state.runner.grip.some(c => searcher(c) && !board.runner.grip.some(p => p.instanceId === c.instanceId)) && !searchedPays(end(board))) continue;
      const ends = board.runner.rig.programs.filter(c => board.activeRun?.trashAtRunEnd.includes(c.instanceId) && !run.trashAtRunEnd.includes(c.instanceId));
      const worth = scoreOutcome(state, board, 'runner', memory) - rigCardLost(board, ends);
      if (worth > (best?.worth ?? stay.worth)) best = { action, answers, worth };
    }
  }
  return best;
}
