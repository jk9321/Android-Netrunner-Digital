/**
 * Muse in a deck built around search cards: it waits for a program a run uses (src/ai/searchUse.ts, effectValues.ts searchDeck).
 * Card texts: Muse, "When you install this program, search your stack, heap, or grip for 1 non-daemon program. ... install it
 * on this program".
 * Comprehensive Rules v26.03: 5.7 (the Runner's turn), 5.7.2a (the discard).
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { type GameAction, type GameState, activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, hasKeyword } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { runnerEffect, searchDeck } from '../src/ai/effectValues';
import { evaluate } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { gripUse } from '../src/ai/keptInstall';
import { landingAnswers, landsTooSoon } from '../src/ai/landingTurn';
import { agentDecision } from '../src/ai/pricing';
import { GameRunner } from '../src/ai/playout';
import { answerPrompt, promptAnswers } from '../src/ai/prompts';
import { runOutcome } from '../src/ai/runner/read';
import { plannedFetch, runInstall } from '../src/ai/runner/runInstall';
import { runLine } from '../src/ai/runner/runLine';
import { gatherRun } from '../src/ai/runner/walkView';
import { type EndBoard, endParts, outsidePrice } from '../src/ai/runner/walkWorth';
import { asideAnswer } from '../src/ai/searchUse';
import { PLANNER } from '../src/ai/turnPlanner';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { installCorpForTest, installIceForTest, installProgramForTest, startRunnerTurn } from './helpers';

const MUSE = '34091', PROPELLER = '33027', LILYPAD = '34023';
const EULER = '26087';
const B1001 = '34065', REVOLVER = '33018', BOTULUS = '30004';
const KESSLEROID = '35075', FLYSWATTER = '35079', SENTRY = '30062'; // barrier, code gate, Ballista
const AGENDA = '30044', BOTO = '34109';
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

  /** guarded, behind a code gate as well: two programs are missing, so one alone opens nothing. */
  const twice = (hand: string[], credits: number): GameState => {
    const s = board(EMERALD, hand, credits);
    installIceForTest(s, FLYSWATTER, 'remote1');
    s.runner.score = s.corp.score = 5;
    return guarded(s);
  };
  it('two that would wait for each other are installed: two kinds of ice before the agenda, a program from each', () => {
    const s = twice([MUSE, MUSE], 11);
    expect(waits(s)).toBe(false);
    const names = takes(s)!;
    expect(names).toContain('Euler');
    expect(names).not.toContain('Coalescence');
    expect(names).not.toContain('Revolver');
    // Played out, the turn wins the game
    const g = new GameRunner(s, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    while (!g.state.winner && g.state.activePlayer === 'runner' && g.step());
    expect(g.state.winner).toBe('runner');
  }, 60_000);
  it('one beside a program best on the turn it is installed (Euler) is asked with it', () => {
    expect(waits(twice([MUSE, EULER], 14))).toBe(false);
    expect(waits(twice([MUSE], 14))).toBe(true);
  });
  it('two still wait where the pair opens nothing either', () => {
    const s = twice([MUSE, MUSE], 11);
    installIceForTest(s, SENTRY, 'remote1');
    expect(waits(s)).toBe(true);
  });
  it('the list is counted with the cards removed from the game: the same answer from a page refreshed', () => {
    const s = board(EMERALD, [MUSE], 12);
    s.id += '-refreshed';
    s.removedFromGame.push(...s.runner.grip.splice(s.runner.grip.findIndex(c => c.cardCode === MUSE), 1));
    expect(agentDecision('runner', () => searchDeck(s))).toBe(true);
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

  it('ten cards down to five, the answer built a card at a time, keep it too', () => {
    const s = board(EMERALD, [MUSE], 9, 0);
    s.runner.stack.push(...s.runner.grip.splice(1));
    for (const title of ['Touchstone', 'Dr. Nuka Vrolyck', 'Revolver', 'Creative Commission', 'Simulchip', 'Khusyuk', 'Ritual', 'Coalescence', 'DZMZ Optimizer'])
      s.runner.grip.push(s.runner.stack.splice(s.runner.stack.findIndex(c => cardDef(c).title === title), 1)[0]);
    const at = executeAction(s, { type: 'END_TURN', player: 'runner' });
    const a = agentDecision('runner', () => answerPrompt(at, 'runner'));
    const out = a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'discard' ? a.choice.cardInstanceIds.map(id => cardDef(findCardAnywhere(at, id)!).title) : [];
    expect(out).toHaveLength(5);
    expect(out).not.toContain('Muse');
  });

  it('takes its whole memory unit once it hosts a program, with nothing for the search', () => {
    const s = board(EMERALD, [], 12);
    const muse = { ...createCardInstance(s, MUSE), isRezzed: true };
    agentDecision('runner', () => {
      const alone = runnerEffect(s, MUSE, muse)!, hosting = runnerEffect(s, MUSE, { ...muse, hostedCardIds: ['any'] })!;
      expect(alone).toBeLessThan(0);
      expect(hosting / alone).toBeCloseTo(1 / 0.3);
    });
  });
});

describe('Muse installed at an ice by Arissana', () => {
  const inPlay = (s: GameState, title: string) => {
    const [c] = s.runner.stack.splice(s.runner.stack.findIndex(x => cardDef(x).title === title), 1);
    s.runner.rig.programs.push({ ...c, isRezzed: true });
    s.runner.memoryUnitsUsed += cardDef(c).memory_cost ?? 0;
  };
  const met = (...rig: string[]) => {
    const s = guarded(board(UMBRELLA, [MUSE], 12));
    for (const title of rig) inPlay(s, title);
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
  it('unplanned by the line, is weighed at the ice, and only for a run that gets in', () => {
    const games = JSON.parse(readFileSync('tests/fixtures/searched-in-run.json', 'utf8')) as { seed: number; corp: string; runner: string; line: string; moves: GameAction[] }[];
    const picks = games.map(g => {
      let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
      const runner = createAgent('runner', 'normal') as ReturnType<typeof createAgent> & { observe(s: GameState): void };
      for (const m of g.moves) {
        if (s.activePlayer === 'runner') runner.observe(s);
        s = executeAction(s, m);
      }
      const a = runner.chooseAction(s);
      return [g.line, a.type === 'USE_ABILITY' && a.cardInstanceId === s.runner.identity.instanceId];
    });
    expect(picks).toEqual([['stops', false], ['gets in', true]]);
  }, 60_000);
  it('a run planned with it that stops short is worth less than none, on the line and with the board it leaves', () => {
    const s = board(UMBRELLA, [MUSE], 9, 1);
    s.runner.stack.push(...s.runner.grip.splice(-1));
    for (const ice of [KESSLEROID, KESSLEROID, BOTO]) installIceForTest(s, ice, 'remote1');
    const id = installCorpForTest(s, AGENDA, 'remote1');
    s.corp.servers.remote1.root.find(c => c.instanceId === id)!.advancementCounters = 3;
    s.corp.credits = 12;
    inPlay(s, 'Umbrella');
    agentDecision('runner', () => inDecision(s, 'runner', () => {
      const line = runLine(s, 'remote1');
      expect(line.line.some(x => x.kind === 'fetch')).toBe(true);
      expect(line.reaches).toBe(false);
      expect(line.worth).toBeLessThan(0);
      const read = runOutcome(s, 'remote1')!;
      expect(read.worth + evaluate(read.after, 'runner') - evaluate(s, 'runner')).toBeLessThan(0);
    }));
  });
  it('on a line run again twice it is priced once, and by how the last run ends (5.2.7f: a rerun is a new run)', () => {
    const s = guarded(board(UMBRELLA, [MUSE], 40));
    const at = installIceForTest(s, FLYSWATTER, 'remote1');
    installProgramForTest(s, '30006'); // Cleaver, for the barrier
    s.runner.score = 5;
    agentDecision('runner', () => inDecision(s, 'runner', () => {
      const { end } = runLine(s, 'remote1');
      const use = gripUse(s, s.corp.servers.remote1.ice.find(c => c.instanceId === at)!)!;
      expect([end!.kind, end!.gripAt]).toEqual(['breach', at]);
      expect(use.ifIn).toBeGreaterThan(0);
      const q = gatherRun(s, 'remote1', {});
      if (typeof q === 'string') throw new Error(q);
      const lost = (e: EndBoard) => endParts(s, q, {}, outsidePrice(s, q, {}), s.runner.credits, e).lostCards;
      for (const kind of ['breach', 'out', 'jack'] as const) {
        const want = kind === 'breach' ? -use.worth : use.ifIn! - use.worth;
        for (const reran of [undefined, 1, 2]) expect(lost({ ...end!, kind, reran }), `${kind} ${reran}`).toBeCloseTo(want, 9);
      }
    }));
  });
  it('a trojan it brings is on the ice when the server is run again after a stop; a breaker is trashed as the run ends, a counter of its own is spent', () => {
    // One tag for one use of B-1001 ("Remove 1 tag: End the run"), rezzed in another server
    const stopped = (hand: string[], ice: string, more: string[] = []) => {
      const s = board(UMBRELLA, hand, 20);
      s.runner.grip.push(...more.map(c => createCardInstance(s, c)));
      const at = installIceForTest(s, ice, 'remote1');
      const agenda = installCorpForTest(s, AGENDA, 'remote1');
      s.corp.servers.remote1.root.find(c => c.instanceId === agenda)!.advancementCounters = 3;
      const id = installCorpForTest(s, B1001, 'remote2');
      Object.assign(s.corp.servers.remote2.root.find(c => c.instanceId === id)!, { isRezzed: true, faceUp: true });
      s.runner.tags = 1;
      return agentDecision('runner', () => inDecision(s, 'runner', () => ({ line: runLine(s, 'remote1'), use: gripUse(s, s.corp.servers.remote1.ice.find(c => c.instanceId === at)!)! })));
    };
    const trojan = stopped([MUSE], FLYSWATTER);
    expect(cardDef(trojan.use.program).keywords).toContain('Trojan');
    expect([trojan.use.again, trojan.line.reaches, trojan.line.end!.reran, trojan.line.end!.gripAt !== undefined]).toEqual([true, true, 1, true]);
    expect(trojan.line.line.filter(x => x.kind === 'fetch')).toHaveLength(1);
    // Arissana: "When that run ends, trash that program if it is not a trojan"
    const breaker = stopped([REVOLVER], SENTRY);
    expect([breaker.use.program.cardCode, breaker.use.again, breaker.line.reaches]).toEqual([REVOLVER, undefined, false]);
    const counted = stopped([], FLYSWATTER, [BOTULUS]);
    expect([counted.use.program.cardCode, counted.use.again, counted.line.reaches]).toEqual([BOTULUS, undefined, false]);
  });
  it('trashed for the memory of the program it brought, it is still asked whether the run gets in', () => {
    const { at } = met('Umbrella', 'Propeller', 'Revolver', 'Monkeywrench');
    const asked: GameState[] = [];
    const pick = agentDecision('runner', () =>
      runInstall(at, getLegalActions(at, 'runner'), undefined, b => (b === at ? 0 : 50), b => {
        asked.push(b);
        return { kind: 'out' };
      }),
    );
    expect(asked.some(b => b.runner.heap.some(c => c.cardCode === MUSE))).toBe(true);
    expect(pick).toBeUndefined();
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
