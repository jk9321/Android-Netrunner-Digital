/**
 * Muse in a deck built around search cards: it waits for a program a run uses (src/ai/searchUse.ts, effectValues.ts searchDeck).
 * Card texts: Muse, "When you install this program, search your stack, heap, or grip for 1 non-daemon program. ... install it
 * on this program"; Coalescence, "When you install this program, place 2 power counters on it. Hosted power counter: Gain
 * 2[credit]. Use this ability only during your turn."; "Knickknack" O'Brian, "The first time each turn you make a successful
 * run, you may trash 1 of your other installed cards. If you do, gain credits equal to its printed install cost ...".
 * Comprehensive Rules v26.03: 5.7 (the Runner's turn), 5.7.2a (the discard).
 */
import { afterEach, describe, expect, it } from 'vitest';
import '../src/ai';
import { type GameAction, type GameState, activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, hasKeyword } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { searchDeck } from '../src/ai/effectValues';
import { gripUse } from '../src/ai/keptInstall';
import { landingAnswers, landsTooSoon } from '../src/ai/landingTurn';
import { agentDecision } from '../src/ai/pricing';
import { answerPrompt, promptAnswers } from '../src/ai/prompts';
import { plannedFetch } from '../src/ai/runner/runInstall';
import { asideAnswer } from '../src/ai/searchUse';
import { PLANNER } from '../src/ai/turnPlanner';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { installCorpForTest, installIceForTest, installProgramForTest, startRunnerTurn } from './helpers';

const MUSE = '34091', KNICKKNACK = '35033', PROPELLER = '33027', LILYPAD = '34023';
const KESSLEROID = '35075'; // barrier
const AGENDA = '30044';
const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;

/** The Runner's turn in `list` with `hand` and three events in the grip, nothing in play, every other program in the stack. */
function board(list: string, hand: string[], credits: number, clicks = 4): GameState {
  let s = createInitialGameState(deckGameSetup(3, deck('std-flower-in-a-hurricane'), deck(list)));
  while (s.pendingPrompts.length) s = executeAction(s, { type: 'RESOLVE_PROMPT', player: s.pendingPrompts[0].side, promptId: s.pendingPrompts[0].id, choice: { kind: 'mulligan', mulligan: false } });
  s = structuredClone(s);
  startRunnerTurn(s);
  s.runner.stack.push(...s.runner.grip);
  s.runner.grip = hand.map(c => s.runner.stack.splice(s.runner.stack.findIndex(x => x.cardCode === c), 1)[0]);
  const events = s.runner.stack.filter(c => cardDef(c).type_code === 'event').slice(0, 3);
  s.runner.stack = s.runner.stack.filter(c => !events.includes(c));
  s.runner.grip.push(...events);
  s.runner.credits = credits;
  s.runner.clicks = clicks;
  return s;
}
const EMERALD = 'std-the-emerald-tablet', UMBRELLA = 'std-umbrella-supremacy';
/** An advanced agenda behind a rezzed barrier in the one remote. */
function guarded(s: GameState): GameState {
  installIceForTest(s, KESSLEROID, 'remote1');
  const id = installCorpForTest(s, AGENDA, 'remote1');
  s.corp.servers.remote1.root.find(c => c.instanceId === id)!.advancementCounters = 3;
  return s;
}
function withKnickknack(s: GameState): GameState {
  s.runner.rig.resources.push({ ...createCardInstance(s, KNICKKNACK), isRezzed: true });
  return s;
}
const install = (s: GameState, c: string): GameAction => ({ type: 'INSTALL_CARD', player: 'runner', cardInstanceId: s.runner.grip.find(x => x.cardCode === c)!.instanceId });
const waits = (s: GameState) => agentDecision('runner', () => landsTooSoon(s, install(s, MUSE), undefined));
/** The names the search may take once Muse is installed, or undefined where the rule has no say. */
function takes(s: GameState): string[] | undefined {
  const at = executeAction(s, install(s, MUSE));
  return agentDecision('runner', () => {
    const kept = landingAnswers(at, undefined);
    return kept && [...new Set(promptAnswers(at, 'runner').filter(kept).flatMap(a => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds.map(id => cardDef(findCardAnywhere(at, id)!).title) : [])))].sort();
  });
}

describe('Muse in a deck built around search cards', () => {
  const cap = PLANNER.workCap.runner;
  afterEach(() => void (PLANNER.workCap.runner = cap));

  it('is told by the list: three that search as they are installed and two that fetch later; only for the deciding Runner', () => {
    const is = (id: string, side: 'corp' | 'runner' = 'runner') => agentDecision(side, () => searchDeck(createInitialGameState(deckGameSetup(3, deck('std-flower-in-a-hurricane'), deck(id)))));
    expect(is(EMERALD)).toBe(true);
    expect(is(UMBRELLA)).toBe(true);
    expect(is(UMBRELLA, 'corp')).toBe(false);
    expect(is('std-retrograded-abomination')).toBe(false);
  });

  it('waits with no ice to break, and is installed for a program that opens a run this turn or the next', () => {
    expect(waits(board(EMERALD, [MUSE], 12))).toBe(true);
    expect(waits(guarded(board(EMERALD, [MUSE], 20)))).toBe(false);
    expect(waits(guarded(board(EMERALD, [MUSE], 20, 1)))).toBe(false);
  });

  it('searches for a program a run uses, never for one that only fills the memory', () => {
    const names = takes(guarded(board(EMERALD, [MUSE], 20)))!;
    expect(names).toContain('Propeller');
    expect(names).not.toContain('Coalescence');
    expect(names).not.toContain('Fermenter');
  });

  it('a use not shown within the work cap is none: the card waits', () => {
    PLANNER.workCap.runner = 0;
    expect(waits(guarded(board(EMERALD, [MUSE], 20)))).toBe(true);
  });

  it("the only Muse of a hand over its limit isn't the one discarded", () => {
    const s = board(EMERALD, [MUSE], 12, 0);
    s.runner.grip.push(...s.runner.stack.filter(c => cardDef(c).type_code === 'event').slice(0, 2));
    s.runner.stack = s.runner.stack.filter(c => !s.runner.grip.includes(c));
    const at = executeAction(s, { type: 'END_TURN', player: 'runner' });
    expect(activePrompt(at)?.kind).toBe('discard');
    const a = agentDecision('runner', () => answerPrompt(at, 'runner'));
    const out = a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'discard' ? a.choice.cardInstanceIds : [];
    expect(out).toHaveLength(1);
    expect(out).not.toContain(s.runner.grip.find(c => c.cardCode === MUSE)!.instanceId);
  });
});

describe("Muse for Coalescence, with \"Knickknack\" O'Brian installed (Jeff's rule)", () => {
  it('only when broke once Muse is paid for', () => {
    const poor = withKnickknack(board(EMERALD, [MUSE], 4));
    expect(waits(poor)).toBe(false);
    expect(takes(poor)).toEqual(['Coalescence']);
    expect(waits(withKnickknack(board(EMERALD, [MUSE], 12)))).toBe(true);
  });
  it('or with the engine online: breakers installed for every type of ice', () => {
    const s = withKnickknack(board(EMERALD, [MUSE], 12));
    for (const t of ['Propeller', 'Revolver', 'Euler']) {
      const id = installProgramForTest(s, s.runner.stack.find(c => cardDef(c).title === t)!.cardCode);
      s.runner.rig.programs.find(c => c.instanceId === id)!.tokens = { power: 4 };
    }
    s.runner.rig.hardware.push({ ...createCardInstance(s, s.runner.stack.find(c => cardDef(c).title === 'DZMZ Optimizer')!.cardCode), isRezzed: true });
    expect(waits(s)).toBe(false);
    expect(takes(s)).toEqual(['Coalescence']);
    const two = structuredClone(s);
    two.runner.rig.programs.pop();
    expect(waits(two)).toBe(true);
  });
  it('not without Knickknack', () => {
    expect(waits(board(EMERALD, [MUSE], 4))).toBe(true);
  });
  it('a program a run uses comes first', () => {
    expect(takes(guarded(withKnickknack(board(EMERALD, [MUSE], 20))))).not.toContain('Coalescence');
  });
});

describe('Muse installed at an ice by Arissana', () => {
  const met = () => {
    const s = guarded(board(UMBRELLA, [MUSE], 12));
    const ice = s.corp.servers.remote1.ice[0];
    let at = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
    for (let n = 0; n < 9 && !at.activeRun!.encounter; n++) at = executeAction(at, getLegalActions(at, 'corp').some(a => a.type === 'PASS') ? { type: 'PASS', player: 'corp' } : { type: 'CONTINUE_RUN', player: 'runner' });
    return { at, ice };
  };
  it('brings a program that passes the ice; what it leaves counts only for a run that gets in', () => {
    const { at, ice } = met();
    agentDecision('runner', () => {
      const use = gripUse(at, ice)!;
      expect(use).toBeDefined();
      expect(at.runner.grip.some(c => c.cardCode === use.program.cardCode)).toBe(false);
      // Stopped short, the run is charged for the cards gone, never paid for what they leave
      expect(use.worth - use.ifIn!).toBeLessThanOrEqual(0);
      const plan = plannedFetch(at, getLegalActions(at, 'runner'), ice.instanceId, { card: at.runner.identity.instanceId, program: use.program.cardCode });
      expect(plan?.answers.map(a => a.card).filter(Boolean)).toContain(use.program.cardCode);
    });
  });
  it("is not offered to another list's Runner", () => {
    const { at, ice } = met();
    const other = structuredClone(at);
    // The same board with two of its three Muses gone from the list
    other.id += '-other';
    other.runner.stack = other.runner.stack.filter(c => c.cardCode !== MUSE);
    expect(agentDecision('runner', () => gripUse(other, ice))).toBeUndefined();
  });
});

it("an install's side question has one answer: LilyPAD's card is drawn, and no other question is answered here", () => {
  const s = board(UMBRELLA, ['33027'], 12);
  expect(hasKeyword(s.runner.grip[0], 'icebreaker')).toBe(true);
  s.runner.rig.hardware.push({ ...createCardInstance(s, LILYPAD), isRezzed: true });
  const at = executeAction(s, install(s, PROPELLER));
  const a = agentDecision('runner', () => asideAnswer(at));
  expect(a?.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && a.choice.optionId).toBe('yes');
  const open = executeAction(board(EMERALD, [MUSE], 12), install(board(EMERALD, [MUSE], 12), MUSE));
  expect(activePrompt(open)?.kind).toBe('effect_cards');
  expect(agentDecision('runner', () => asideAnswer(open))).toBeUndefined();
});
