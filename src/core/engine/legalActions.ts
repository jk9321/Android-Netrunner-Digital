import { SideCode } from '../types/card';
import { GameAction } from '../types/actions';
import { GameState } from '../types/state';
import { isLegalAction } from './gameEngine';
import { activePrompt } from './prompts';
import { breakerScript, encounteredIce, iceSubroutines } from './ice';
import { abilitySources, abilityUsableFrom } from './actions/ability';
import { ANY_DISCOUNT, canInstallFaceUp, combinationsOf, makeRoomSets, playableHostZones } from './actions/install';
import { findCardAnywhere, namesRepeat, offeredCandidates } from './helpers';
import { advancementRequirement, optionPayable } from './cardEffects';
import { CardInstance } from '../types/card';
import { runBlocked } from './actions/run';
import { getCardScript } from '../scripts';
import { cardDef } from '../cards';
import { activeIceScript } from './lostAbilities';
import { isAdvanceable } from './helpers';
import { currentStep, isActionStep, priorityHolder } from './priority';

/**
 * Lists every action the given side can legally take right now.
 *
 * Candidates are generated broadly and then filtered through the engine
 * itself, so this never lists an action that executeAction would reject.
 * UI buttons and AI agents should read from this list rather than
 * re-implementing rules.
 */
export function getLegalActions(state: GameState, side: SideCode): GameAction[] {
  if (state.winner) return [];
  // Worked out once per state and side (states are never changed after they are made)
  let bySide = legalActionsCache.get(state);
  if (!bySide) {
    bySide = {};
    legalActionsCache.set(state, bySide);
  }
  bySide[side] ??= candidateActions(state, side).filter(action => isLegalAction(state, action));
  return [...bySide[side]];
}

/**
 * The first action of getLegalActions' list that matches `pred`, without working out the rest: each check builds a
 * board, so a caller after one kind of action asks here. `pred` reads candidates the engine may still refuse.
 */
export function findLegalAction(state: GameState, side: SideCode, pred: (action: GameAction) => boolean): GameAction | undefined {
  const known = legalActionsCache.get(state)?.[side];
  if (known) return known.find(pred);
  if (state.winner) return undefined;
  return candidateActions(state, side).find(action => pred(action) && isLegalAction(state, action));
}

/** getLegalActions' actions that match `pred`, in its order, checking no other: findLegalAction for a caller that wants them all. */
export function legalActionsWhere(state: GameState, side: SideCode, pred: (action: GameAction) => boolean): GameAction[] {
  const known = legalActionsCache.get(state)?.[side];
  if (known) return known.filter(pred);
  if (state.winner) return [];
  return candidateActions(state, side).filter(action => pred(action) && isLegalAction(state, action));
}

const legalActionsCache = new WeakMap<GameState, Partial<Record<SideCode, GameAction[]>>>();

function candidateActions(state: GameState, side: SideCode): GameAction[] {
  const prompt = activePrompt(state);
  if (prompt) return prompt.side === side ? promptAnswers(state) : [];

  // Only the player with priority acts (rules 9.2.3)
  if (priorityHolder(state) !== side) return [];
  const candidates: GameAction[] = [];
  // Cheap necessary conditions first (the engine still checks every candidate):
  // basic actions need the side's own action phase, and all but scoring need a click.
  const step = currentStep(state);
  const active = state.activePlayer === side;
  const actionPhase = active && !state.activeRun && isActionStep(step);
  const scoring = active && !state.activeRun && (step === 'corp_action' || step === 'corp_draw');
  const hasClick = state[side].clicks > 0;

  // Passing priority: Continue for the Runner in a run, Start turn for the Corp before their turn,
  // Pass for the player who was given priority (in the action phase the active player acts instead)
  if (step && !(side === 'runner' && state.activeRun) && !(side === 'corp' && step === 'corp_draw') && !actionPhase) {
    candidates.push({ type: 'PASS', player: side });
  }
  if (state.activeRun) {
    if (side === 'runner') {
      candidates.push({ type: 'CONTINUE_RUN', player: 'runner' }, { type: 'JACK_OUT', player: 'runner' });
      candidates.push(...breakCandidates(state));
    }
  } else if (active && step === 'corp_draw' && side === 'corp') {
    // Before the Corp's turn begins only rezzing, scoring and paid abilities (below) are open
    candidates.push({ type: 'START_TURN', player: 'corp' });
  } else if (actionPhase) {
    candidates.push({ type: 'END_TURN', player: side });
    if (hasClick) candidates.push({ type: 'GAIN_CREDIT', player: side }, { type: 'DRAW_CARD', player: side });
    if (side === 'runner' && hasClick && state.runner.tags > 0) candidates.push({ type: 'REMOVE_TAG', player: 'runner' });
    if (side === 'corp' && hasClick) {
      if (state.corp.clicks >= 3) candidates.push({ type: 'PURGE_VIRUS', player: 'corp' });
      if (state.runner.tags > 0) {
        for (const card of state.runner.rig.resources) {
          candidates.push({ type: 'TRASH_RESOURCE', player: 'corp', cardInstanceId: card.instanceId });
        }
      }
    }
  }

  const servers = Object.values(state.corp.servers);
  candidates.push(...abilityCandidates(state, side));

  if (side === 'corp') {
    if (actionPhase) {
      if (hasClick) {
        for (const card of state.corp.hq) {
          const type = cardDef(card).type_code;
          if (type === 'operation') {
            candidates.push({ type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: card.instanceId });
            continue;
          }
          // "Install only faceup" cards (Sacrifice Zone Expansion, rule 3.2.3a) get only the faceup options
          const onlyFaceUp = !!getCardScript(card.cardCode)?.installFaceUpOnly;
          const faceUpToo = canInstallFaceUp(state, card);
          if (!onlyFaceUp) candidates.push({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: card.instanceId, asNewRemote: true });
          if (faceUpToo) candidates.push({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: card.instanceId, asNewRemote: true, faceUp: true });
          for (const server of servers) {
            if (!server.isRemote && (type === 'agenda' || type === 'asset')) continue;
            if (type === 'ice' && server.ice.length > state.corp.credits) continue;
            if (!onlyFaceUp) candidates.push({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: card.instanceId, targetServerId: server.id });
            if (faceUpToo) {
              candidates.push({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: card.instanceId, targetServerId: server.id, faceUp: true });
            }
          }
        }
      }
      for (const server of servers) {
        if (!hasClick) continue;
        for (const card of [...server.ice, ...server.root]) {
          if (!isAdvanceable(card)) continue;
          candidates.push({ type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: card.instanceId, serverId: server.id });
        }
      }
    }
    if (scoring) {
      for (const server of servers) {
        for (const card of server.root) {
          const def = cardDef(card);
          if (def.type_code !== 'agenda' || card.advancementCounters < advancementRequirement(state, card)) continue;
          candidates.push({ type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: card.instanceId });
        }
      }
    }
    for (const server of servers) {
      for (const card of [...server.ice, ...server.root]) {
        if (!card.isRezzed && cardDef(card).type_code !== 'agenda') {
          candidates.push({ type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId });
        }
      }
    }
  } else if (actionPhase && hasClick) {
    for (const card of [...state.runner.grip, ...playableHostZones(state).flat()]) {
      if (cardDef(card).type_code === 'event') {
        candidates.push({ type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: card.instanceId });
      } else if (getCardScript(card.cardCode)?.installsOnIce) {
        for (const ice of servers.flatMap(s => s.ice)) {
          candidates.push({ type: 'INSTALL_CARD', player: 'runner', cardInstanceId: card.instanceId, hostInstanceId: ice.instanceId });
        }
      } else {
        candidates.push({ type: 'INSTALL_CARD', player: 'runner', cardInstanceId: card.instanceId });
        // Onto an installed card that hosts it (Hackerspace)
        for (const host of [...state.runner.rig.resources, ...state.runner.rig.hardware, ...state.runner.rig.programs]) {
          if (getCardScript(host.cardCode)?.hostsInstalled?.(state, host, card)) {
            candidates.push({ type: 'INSTALL_CARD', player: 'runner', cardInstanceId: card.instanceId, hostInstanceId: host.instanceId });
          }
        }
      }
    }
    for (const server of servers) {
      if (!runBlocked(state, server.id, 1)) candidates.push({ type: 'INITIATE_RUN', player: 'runner', targetServerId: server.id });
    }
  }

  return candidates;
}

/** Every ability on the side's active cards; the engine filters out the unusable ones. */
function abilityCandidates(state: GameState, side: SideCode): GameAction[] {
  return abilitySources(state, side).flatMap(({ card, where }) =>
    (getCardScript(card.cardCode)?.abilities ?? []).flatMap((ability, abilityIndex) =>
      abilityUsableFrom(ability, where, cardDef(card).side_code === side)
        ? [{ type: 'USE_ABILITY' as const, player: side, cardInstanceId: card.instanceId, abilityIndex }]
        : []
    )
  );
}

/** Break, boost and bioroid-break options for the current encounter. */
function breakCandidates(state: GameState): GameAction[] {
  const encounter = state.activeRun?.encounter;
  if (!encounter) return [];
  const unbroken = encounter.broken.flatMap((b, i) => (b ? [] : [i]));
  const actions: GameAction[] = [];
  for (const card of state.runner.rig.programs) {
    const script = breakerScript(card);
    if (!script) continue;
    actions.push({ type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: card.instanceId });
    for (const subroutineIndices of breakSets(state, unbroken, script.breakMax)) {
      actions.push({ type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: card.instanceId, subroutineIndices });
    }
  }
  for (const subroutineIndex of unbroken) {
    actions.push({ type: 'BIOROID_BREAK', player: 'runner', subroutineIndex });
  }
  // Ice whose own ability breaks several subroutines at once (Ansel 2.0)
  const ice = encounteredIce(state);
  const clickBreak = ice ? activeIceScript(state, ice)?.clickBreak : undefined;
  for (let k = 2; k <= (clickBreak?.max ?? 1); k++) {
    for (const subroutineIndices of combinations(unbroken, k)) {
      actions.push({ type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: subroutineIndices[0], subroutineIndices });
    }
  }
  return actions;
}

/** Every possible answer to the active prompt. */
function promptAnswers(state: GameState): GameAction[] {
  const prompt = activePrompt(state)!;
  const base = { type: 'RESOLVE_PROMPT' as const, player: prompt.side, promptId: prompt.id };
  switch (prompt.kind) {
    case 'mulligan':
      return [false, true].map(mulligan => ({ ...base, choice: { kind: 'mulligan' as const, mulligan } }));
    case 'access_trash':
      return [
        ...[false, true].map(trash => ({ ...base, choice: { kind: 'access_trash' as const, trash } })),
        ...(prompt.alternatives ?? []).map(a => ({
          ...base,
          choice: { kind: 'access_trash' as const, trash: false, alternativeId: a.id },
        })),
      ];
    case 'access_order':
      return prompt.options.map(o => ({ ...base, choice: { kind: 'access_order' as const, optionId: o.id } }));
    case 'effect_choice': {
      // An option whose nested cost can no longer be paid in full is not offered (rules 1.16.1)
      const answers: GameAction[] = prompt.options.filter(o => optionPayable(state, prompt.side, o)).map(o => ({ ...base, choice: { kind: 'effect_choice' as const, optionId: o.id } }));
      // "Install it?": the same answer, trashing programs first to make room (rules 8.5.6c)
      const card = prompt.source.data?.install && prompt.side === 'runner' ? findCardAnywhere(state, String(prompt.source.data.cardId ?? '')) : undefined;
      if (card && prompt.options.some(o => o.id === 'install')) {
        answers.push(...makeRoomAnswers(state, card, trashFirst => ({ ...base, choice: { kind: 'effect_choice' as const, optionId: 'install', trashFirst } })));
      }
      return answers;
    }
    case 'effect_cards': {
      // "Any number of cards" prompts (Next Big Thing) have too many answers to
      // list them all; every answer is still legal, only the listing stops.
      const answers: GameAction[] = [];
      outer: for (let k = prompt.min; k <= prompt.max; k++) {
        for (const cardInstanceIds of combinationsOf(offeredCandidates(state, prompt.candidateIds, prompt.source.data), k)) {
          if (prompt.differentNames && namesRepeat(state, cardInstanceIds)) continue; // rules 2.1.5
          answers.push({ ...base, choice: { kind: 'effect_cards' as const, cardInstanceIds } });
          // A Runner card to install: the same answer, trashing programs first to make room (rules 8.5.6c)
          const card = prompt.source.data?.install && prompt.side === 'runner' && cardInstanceIds.length === 1 ? findCardAnywhere(state, cardInstanceIds[0]) : undefined;
          if (card) answers.push(...makeRoomAnswers(state, card, trashFirst => ({ ...base, choice: { kind: 'effect_cards' as const, cardInstanceIds, trashFirst } })));
          if (answers.length >= MAX_LISTED_ANSWERS) break outer;
        }
      }
      return answers;
    }
    case 'discard': {
      // Discarding down to maximum hand size (rules 4.3.6, 5.5.4c; steps 5.6.3a, 5.7.2a): a hand of 16 or more has thousands of
      // answers (MP-DISCARD-COMBINATORICS), so the listing stops as for effect_cards; every answer of exactly
      // `count` different cards from the hand is still legal (the engine checks the answer, not the list)
      const hand = prompt.side === 'corp' ? state.corp.hq : state.runner.grip;
      const answers: GameAction[] = [];
      for (const cardInstanceIds of combinationsOf(hand.map(c => c.instanceId), prompt.count)) {
        answers.push({ ...base, choice: { kind: 'discard' as const, cardInstanceIds } });
        if (answers.length >= MAX_LISTED_ANSWERS) break;
      }
      return answers;
    }
  }
}

const MAX_LISTED_ANSWERS = 256;

/**
 * When a program would exceed the memory limit, the Runner must trash installed programs first (rules 8.5.6c): the
 * answers trashing the smallest sets of installed programs that make the install possible AND that the engine accepts.
 * The sets come from makeRoomSets (memory, the card's own restrictions, a hosted card never listed with its host) with
 * the cost left out, since only the effect knows its discount (Topan's 2 less): the engine's answer check prices each.
 * A size whose sets the effect may not trash or can't pay for (only Muse frees enough, and Muse can't be trashed for
 * that program; Principia dearer for each breaker trashed) moves on to the next size. None when the program fits.
 */
function makeRoomAnswers(state: GameState, card: CardInstance, answer: (trashFirst: string[]) => GameAction): GameAction[] {
  const programs = state.runner.rig.programs.filter(c => c.instanceId !== card.instanceId);
  for (const sets of makeRoomSets(state, card, undefined, ANY_DISCOUNT, programs)) {
    const answers = sets.map(set => answer(set.map(c => c.instanceId))).filter(a => isLegalAction(state, a));
    if (answers.length > 0) return answers;
  }
  return [];
}

/** Most break sets listed for one breaker before interchangeable subroutines are listed by count. */
const BREAK_SET_LIMIT = 256;

/**
 * The sets of unbroken subroutines a breaker that breaks up to `max` at once is offered: every set of 1 to `max`, while
 * there are at most BREAK_SET_LIMIT of them. Past that (Orca against Starlit Knight at many tags, rules 9.8.3: 2^n sets)
 * copies of the same subroutine are interchangeable, so each count of each one is listed once, lowest indices first.
 * Any other exact set stays legal: the engine judges the action itself (seatCan and the game server accept a set of
 * a listed breaker), so a player still picks which subroutines to break.
 */
function breakSets(state: GameState, unbroken: number[], max: number): number[][] {
  const k = Math.min(max, unbroken.length);
  let total = 0;
  for (let j = 1, c = 1; j <= k && total <= BREAK_SET_LIMIT; j++) total += c = (c * (unbroken.length - j + 1)) / j;
  if (total <= BREAK_SET_LIMIT) return Array.from({ length: k }, (_, j) => combinations(unbroken, j + 1)).flat();
  const ice = encounteredIce(state);
  const subs = ice ? iceSubroutines(state, ice) : [];
  const kinds = new Map<unknown, number[]>();
  for (const i of unbroken) {
    const kind = subs[i] ?? i;
    kinds.set(kind, [...(kinds.get(kind) ?? []), i]);
  }
  const groups = [...kinds.values()];
  const sets: number[][] = [];
  const pick = (g: number, chosen: number[]) => {
    if (sets.length >= BREAK_SET_LIMIT * 16) return;
    if (g === groups.length) {
      if (chosen.length > 0 && chosen.length <= k) sets.push([...chosen].sort((a, b) => a - b));
      return;
    }
    for (let n = 0; n <= groups[g].length && chosen.length + n <= k; n++) pick(g + 1, [...chosen, ...groups[g].slice(0, n)]);
  };
  pick(0, []);
  return sets;
}

function combinations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const [first, ...rest] = items;
  return [...combinations(rest, k - 1).map(c => [first, ...c]), ...combinations(rest, k)];
}
