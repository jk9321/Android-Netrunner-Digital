/**
 * Two-run turns of the Runner card pass (plan.runnerTwoRuns): the Runner's look-ahead line may run again after a run
 * (turnPlanner.ts playLine), and an R&D breach leaves what it accessed on the line's board (runner/read.ts runOutcome,
 * rdBreachSeen): the accessed cards as the Runner's R&D marks (rdKnowledge.ts updateRdKnowledge; rules 7.4.7a, 10.2.2b),
 * the agendas it steals out of R&D unscored (the line's worth holds the steal), never decking the Corp (corpDecksOut).
 */
import { describe, expect, it } from 'vitest';
import { type CardInstance, type GameAction, type GameState, activePrompt, cardDef, createInitialGameState } from '../src/core';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { withDiagnostics } from '../src/ai/diagnostics';
import { type PlanMemory } from '../src/ai/turnPlanner';
import { runOutcome } from '../src/ai/runner/read';
import { rdOddsMarks } from '../src/core/engine/rdKnowledge';
import { frameChecks, plan, withPricing } from '../src/ai/pricing';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { inDecision } from './helpers/pricing';
import { newGame, startRunnerTurn } from './helpers';

const withTwoRuns = <T>(on: boolean, fn: () => T): T => withPricing({ plan: { ...plan(), runnerTwoRuns: on } }, fn);
const outcome = (s: GameState, on: boolean, options = {}) => withTwoRuns(on, () => inDecision(s, 'runner', () => runOutcome(s, 'rd', options)))!;
const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';

/** A Runner turn with R&D unprotected, `top` first (the deck's own cards, reordered), and money for any steal. */
function board(top: 'agenda' | 'other', size?: number): GameState {
  const s = newGame(7);
  startRunnerTurn(s);
  s.runner.credits = 20;
  s.corp.servers.rd.ice = [];
  const first = s.corp.rd.find(c => (top === 'agenda' ? isAgenda(c) : !isAgenda(c) && !cardDef(c).trash_cost))!;
  s.corp.rd = [first, ...s.corp.rd.filter(c => c !== first)];
  if (size) s.corp.rd = s.corp.rd.slice(0, size);
  return s;
}

describe('an R&D breach on the look-ahead board (plan.runnerTwoRuns)', () => {
  it('marks the accessed card where it is, and a re-run of R&D is worth less than with the switch off; the board asked is untouched', () => {
    const s = board('other');
    const before = JSON.stringify(s);
    const on = outcome(s, true);
    const off = outcome(s, false);
    expect(JSON.stringify(s)).toBe(before);
    const top = s.corp.rd[0].instanceId;
    expect(rdOddsMarks(on.after).find(m => m.id === top)).toMatchObject({ lo: 0, hi: 0 });
    expect(rdOddsMarks(off.after).some(m => m.id === top)).toBe(false);
    // Off: the walk's board as it was (the same R&D, no notes)
    expect(off.after.corp.rd).toBe(s.corp.rd);
    expect(off.after.corp.rdKnownToRunner).toBe(s.corp.rdKnownToRunner);
    // The re-run reads the seen card: less than the same re-run on the unmarked board
    const again = outcome(on.after, true);
    const blind = outcome(off.after, false);
    expect(again.worth).toBeLessThan(blind.worth);
  });

  it('takes a stolen agenda out of R&D without scoring it (the worth holds the steal); the card below stays unseen', () => {
    const s = board('agenda');
    const [agenda, next] = s.corp.rd;
    const on = outcome(s, true);
    expect(on.after.corp.rd.some(c => c.instanceId === agenda.instanceId)).toBe(false);
    expect(on.after.corp.rd[0].instanceId).toBe(next.instanceId);
    expect(on.after.runner.score).toBe(s.runner.score);
    expect(rdOddsMarks(on.after).some(m => m.id === next.instanceId)).toBe(false);
    expect(outcome(s, false).after.corp.rd.length).toBe(s.corp.rd.length);
  });

  it('never decks the Corp: of two stolen agendas in a 2-card R&D only the first leaves, the last stays unmarked', () => {
    const s = board('agenda');
    const agendas = s.corp.rd.filter(isAgenda).slice(0, 2);
    expect(agendas.length).toBe(2);
    s.corp.rd = agendas;
    const on = outcome(s, true, { extraAccesses: 1 });
    expect(on.after.corp.rd.map(c => c.instanceId)).toEqual([agendas[1].instanceId]);
    expect(rdOddsMarks(on.after).some(m => m.id === agendas[1].instanceId)).toBe(false);
  });
});

/**
 * The deal played (plan.runnerTwoRuns as `playOn`) to the Runner's main decision on `turn` with `clicks` clicks left, and
 * that decision asked afresh of the game's own Runner (its plan memory emptied, then put back) with the switch on or off:
 * the pick (a run's server, or its type) and the runs its lines made after a first run.
 */
function freshPick(corp: string, runner: string, seed: number, turn: number, clicks: number, playOn = false) {
  const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
  const ra = createAgent('runner', 'normal');
  // The agent's own plan memory (private to the class), emptied and put back around each ask
  const own = ra as unknown as { planMemory: PlanMemory };
  const s = withTwoRuns(playOn, () => {
    const g = new GameRunner(createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), { corp: createAgent('corp', 'normal'), runner: ra });
    const at = (x: GameState) => x.turnNumber === turn && x.activePlayer === 'runner' && !x.activeRun && !activePrompt(x) && !x.priority && x.runner.clicks === clicks;
    for (let n = 0; n < 3000 && !at(g.state); n++) g.step();
    return g.state;
  });
  expect(s.turnNumber === turn && s.runner.clicks === clicks).toBe(true);
  const named = (a: GameAction) => (a.type === 'INITIATE_RUN' ? `run ${a.targetServerId}` : a.type);
  const ask = (on: boolean) => withTwoRuns(on, () => withDiagnostics(d => {
    const kept = own.planMemory;
    const again: string[] = [];
    d.onRunAgain = (first, next) => again.push(`${first} ${next}`);
    own.planMemory = { line: [] };
    try {
      return { pick: named(ra.chooseAction(structuredClone(s))), again };
    } finally {
      own.planMemory = kept;
    }
  }));
  return { s, ra, ask };
}

describe('two-run turns on played boards (plan.runnerTwoRuns)', () => {
  // Picked by asking every Runner main decision with 3+ clicks of 15 deals (turns 1-12) under the default decision seed
  // and three fixed ones: with the switch off these pick a non-run under all four, with it on a run now under all four
  it('runs R&D now and HQ after, where one run per line gains a credit and runs later', { timeout: 120_000 }, () => {
    const { ask } = freshPick('std-a-perfect-flag', 'std-goodstuff-muslihat', 341, 2, 3);
    expect(ask(false).pick).toBe('GAIN_CREDIT');
    const on = ask(true);
    expect(on.pick).toBe('run rd');
    expect(on.again).toContain('rd hq');
  });

  it('runs the remote now and HQ after, where one run per line installs first and runs the remote last', { timeout: 120_000 }, () => {
    const { ask } = freshPick('std-a-perfect-flag', 'std-dullumination-vic', 380, 3, 3);
    expect(ask(false).pick).toBe('INSTALL_CARD');
    const on = ask(true);
    expect(on.pick).toBe('run remote-1');
    expect(on.again).toContain('remote-1 hq');
  });

  it('does not run R&D again after that R&D run saw its top card (the control)', { timeout: 120_000 }, () => {
    const { s, ask } = freshPick('std-a-perfect-flag', 'std-goodstuff-muslihat', 341, 2, 2, true);
    expect(rdOddsMarks(s).length).toBeGreaterThan(0);
    expect(ask(true).pick).not.toBe('run rd');
  });

  it('leaves the real board, the decision view and the Runner\'s memory as they were across a decision whose lines re-run R&D', { timeout: 120_000 }, () => {
    const { s, ra, ask } = freshPick('std-a-perfect-flag', 'std-goodstuff-muslihat', 341, 1, 4, true);
    const known = () => (ra as unknown as { knownCards(): Map<string, string> }).knownCards();
    const was = { state: JSON.stringify(s), view: JSON.stringify(runnerDecisionView(s, known())), known: JSON.stringify([...known()]) };
    frameChecks.on = true;
    let again: string[];
    try {
      again = ask(true).again;
    } finally {
      frameChecks.on = false;
    }
    // The decision's lines did re-run R&D off the marks the first run left
    expect(again).toContain('rd rd');
    expect(JSON.stringify(s)).toBe(was.state);
    expect(JSON.stringify(runnerDecisionView(s, known()))).toBe(was.view);
    expect(JSON.stringify([...known()])).toBe(was.known);
  });

  it('leaves the Corp\'s decisions as they were: a Corp turn played step by step picks the same with the switch on and off', { timeout: 180_000 }, () => {
    const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
    const play = (on: boolean) => {
      const corp = createAgent('corp', 'normal');
      const g = withTwoRuns(false, () => {
        const r = new GameRunner(createInitialGameState(deckGameSetup(341, deck('std-a-perfect-flag'), deck('std-goodstuff-muslihat'))), { corp, runner: createAgent('runner', 'normal') });
        while (!(r.state.turnNumber === 3 && r.state.activePlayer === 'corp' && r.state.corp.clicks === 3 && !activePrompt(r.state) && !r.state.priority)) r.step();
        return r;
      });
      return withTwoRuns(on, () => withDiagnostics(d => {
        const picks: string[] = [];
        let again = 0;
        d.onRunAgain = () => again++;
        const ask = corp.chooseAction.bind(corp);
        corp.chooseAction = (x: GameState) => { const a = ask(x); picks.push(JSON.stringify(a)); return a; };
        while (g.state.turnNumber === 3 && g.state.activePlayer === 'corp') g.step();
        return { picks, again };
      }));
    };
    const on = play(true);
    const off = play(false);
    expect(on.picks.length).toBeGreaterThan(2);
    expect(on).toEqual(off);
    expect(on.again).toBe(0);
  });
});
