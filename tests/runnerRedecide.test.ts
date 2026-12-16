/**
 * R2 of the Runner card pass (plan.runnerRedecide, runner/intake.ts runnerRedecide): the Runner decides each remembered
 * step of its line afresh (the step is the planner-off ranking's top row on click 1's deal, runner-cardcount-1215: 29% of
 * Runner main decisions), through the planner's one re-decide owner (plannerIntake.ts Redecide, read by turnPlanner.ts
 * planTurn), the Corp's RD1 (corp/candidates.ts corpRedecide) being the other side's.
 */
import { describe, expect, it } from 'vitest';
import { cardDef, createInitialGameState, findCardAnywhere, type GameAction, type GameState, activePrompt } from '../src/core';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { runnerRedecide } from '../src/ai/runner/intake';
import { corpRedecide } from '../src/ai/corp/candidates';
import { withDiagnostics } from '../src/ai/diagnostics';
import { plan, withPricing } from '../src/ai/pricing';
import { PLANNER, type PlanMemory } from '../src/ai/turnPlanner';

// The R2 boards were picked with one run per look-ahead line (plan.runnerTwoRuns off), and are played and asked so
const withRedecide = <T>(on: boolean, fn: () => T): T => withPricing({ plan: { ...plan(), runnerRedecide: on, runnerTwoRuns: false } }, fn);

/** An action as the test reads it: its type, and its card's title or its server. */
function named(s: GameState, a: GameAction): string {
  const id = (a as { cardInstanceId?: string }).cardInstanceId;
  const card = id ? findCardAnywhere(s, id) : undefined;
  const server = (a as { targetServerId?: string; server?: string }).targetServerId ?? (a as { server?: string }).server;
  return `${a.type}${card ? ' ' + cardDef(card).title : ''}${server ? ' ' + server : ''}`;
}

/**
 * The game played with plan.runnerRedecide off up to the Runner's main decision on `turn` with `clicks` clicks left (a
 * remembered step of the line its earlier click made), and that decision asked of the game's own Runner (its plan memory
 * put back after each ask), with the re-decide on or off.
 */
function memoryStep(corp: string, runner: string, seed: number, turn: number, clicks: number) {
  const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
  const ra = createAgent('runner', 'normal');
  // The agent's own plan memory (private to the class), read and put back around each ask
  const pm = (ra as unknown as { planMemory: PlanMemory }).planMemory;
  const gr = withRedecide(false, () => {
    const g = new GameRunner(createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), { corp: createAgent('corp', 'normal'), runner: ra });
    const at = (s: GameState) => s.turnNumber === turn && s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && !s.priority && s.runner.clicks === clicks;
    for (let n = 0; n < 3000 && !at(g.state); n++) g.step();
    return g;
  });
  const s = gr.state;
  const ask = (on: boolean) => withRedecide(on, () => withDiagnostics(d => {
    const saved = { line: [...pm.line], seen: pm.seen };
    let searched = false;
    let stood: boolean | null = null;
    d.onCandidates = side => { if (side === 'runner') searched = true; };
    d.onMemoryStep = (_from, offered) => { stood = offered; };
    const a = ra.chooseAction(structuredClone(s));
    const left = pm.line.map(step => JSON.stringify(step.action));
    pm.line = saved.line;
    pm.seen = saved.seen;
    return { pick: named(s, a), left, rest: saved.line.slice(1).map(step => JSON.stringify(step.action)), searched, stood, opened: d.planner.runnerRedecide, taken: d.planner.runnerRedecideTaken, capped: d.planner.runnerCapped, corp: d.planner.supportEnabled };
  }));
  return { s, ra, ask, remembered: () => pm.line[0] };
}

describe('Runner re-decide hook (plan.runnerRedecide)', () => {
  it('opens every remembered step, takes the fresh pick unless the search was capped, records no plays, on its own tallies', () => {
    const r = runnerRedecide();
    const any: GameAction = { type: 'GAIN_CREDIT', player: 'runner' };
    expect(r.open(undefined)).toBe(true);
    expect(r.open(new Set(['GAIN_CREDIT:']))).toBe(true);
    expect(r.take(any, false)).toBe(true);
    expect(r.take(any, true)).toBe(false);
    expect(r.seen().size).toBe(0);
    expect(r.tally).toEqual({ open: 'runnerRedecide', taken: 'runnerRedecideTaken' });
    expect(r.standsOffered).toBe(false);
  });

  it('the Corp\'s RD1 opens only on a support play not seen with the line, behind plan.supportSlot', () => {
    const effect = { action: { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: 'inst-9' } as GameAction, score: 1, effect: true };
    const plain = { action: { type: 'GAIN_CREDIT', player: 'corp' } as GameAction, score: 2 };
    const r = corpRedecide([plain, effect]);
    expect(r.open(undefined)).toBe(false);
    expect(r.open(new Set())).toBe(plan().supportSlot);
    expect(r.open(new Set(['PLAY_OPERATION_OR_EVENT:inst-9']))).toBe(false);
    expect(r.take(effect.action, true)).toBe(true);
    expect(r.take(plain.action, false)).toBe(false);
    expect([...r.seen()]).toEqual(['PLAY_OPERATION_OR_EVENT:inst-9']);
    expect(r.tally).toEqual({ open: 'supportEnabled', taken: 'supportEnabledTaken' });
    expect(r.standsOffered).toBe(true);
  });

  it('leaves the Corp\'s decisions as they were: a Corp turn played step by step picks the same with the switch on and off', { timeout: 180_000 }, () => {
    const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
    const play = (on: boolean) => {
      const corp = createAgent('corp', 'normal');
      const g = withRedecide(false, () => {
        const r = new GameRunner(createInitialGameState(deckGameSetup(348, deck('std-a-kingly-gift'), deck('std-esa-strike-back'))), { corp, runner: createAgent('runner', 'normal') });
        while (!(r.state.turnNumber === 3 && r.state.activePlayer === 'corp' && r.state.corp.clicks === 3 && !activePrompt(r.state) && !r.state.priority)) r.step();
        return r;
      });
      return withRedecide(on, () => withDiagnostics(d => {
        const picks: string[] = [];
        const ask = corp.chooseAction.bind(corp);
        corp.chooseAction = (s: GameState) => { const a = ask(s); picks.push(JSON.stringify(a)); return a; };
        while (g.state.turnNumber === 3 && g.state.activePlayer === 'corp') g.step();
        return { picks, opened: d.planner.supportEnabled, taken: d.planner.supportEnabledTaken, memory: d.planner.decisions, runner: d.planner.runnerRedecide };
      }));
    };
    const on = play(true);
    const off = play(false);
    expect(on.picks.length).toBeGreaterThan(2);
    expect(on).toEqual(off);
    expect(on.runner).toBe(0);
  });
});

// Boards from the R2 red team's seed check (adversarial/2026-12-16-rd-r347/seed-rows.jsonl): the fresh search's pick
// differs from the remembered step by more than 2 under all four decision seeds, or (the control) equals it under all four
describe('Runner re-decide in play (plan.runnerRedecide, R2 pins)', () => {
  it('turn 1, 3 clicks left: replaces the remembered Running Hot with an HQ run (ESA Strike Back v High-Speed Rail, seed 363)', { timeout: 180_000 }, () => {
    const m = memoryStep('std-high-speed-rail-3', 'std-esa-strike-back', 363, 1, 3);
    const off = m.ask(false);
    const on = m.ask(true);
    expect(off.searched).toBe(false);
    expect(off.pick).toBe(named(m.s, m.remembered().action));
    expect(off.pick).toBe('PLAY_OPERATION_OR_EVENT Running Hot');
    expect(on.searched).toBe(true);
    expect(on.pick).toBe('INITIATE_RUN hq');
    expect([on.opened, on.taken, on.stood]).toEqual([1, 1, null]);
  });

  it('turn 6, 3 clicks left: replaces the remembered Self-modifying Code with a credit click first (Umbrella Supremacy v I Ship It Undefeated, seed 357)', { timeout: 300_000 }, () => {
    const m = memoryStep('std-i-ship-it-undefeated', 'std-umbrella-supremacy', 357, 6, 3);
    const off = m.ask(false);
    const on = m.ask(true);
    expect(off.searched).toBe(false);
    expect(off.pick).toBe('USE_ABILITY Self-modifying Code');
    expect(on.pick).toBe('GAIN_CREDIT');
    expect([on.opened, on.taken]).toEqual([1, 1]);
  });

  it('control: the fresh search keeps the remembered Revolver install (Dullumination Vic v A Kingly Gift turn 1, seed 335)', { timeout: 180_000 }, () => {
    const m = memoryStep('std-a-kingly-gift', 'std-dullumination-vic', 335, 1, 3);
    const off = m.ask(false);
    const on = m.ask(true);
    expect(off.pick).toBe('INSTALL_CARD Revolver');
    expect(on.searched).toBe(true);
    expect(on.pick).toBe(off.pick);
    expect([on.opened, on.taken]).toEqual([1, 1]);
  });

  it('a capped fresh search leaves the remembered step and the rest of its line standing (the cap lowered after the line was made)', { timeout: 180_000 }, () => {
    const boards = [memoryStep('std-high-speed-rail-3', 'std-esa-strike-back', 363, 1, 3), memoryStep('std-a-kingly-gift', 'std-dullumination-vic', 335, 1, 3)];
    const off = boards.map(m => m.ask(false));
    const cap = PLANNER.workCap.runner;
    PLANNER.workCap.runner = 1;
    try {
      const on = boards.map(m => m.ask(true));
      for (const [i, o] of on.entries()) {
        expect(o.capped).toBe(1);
        expect(o.pick).toBe(off[i].pick);
        expect(o.left).toEqual(o.rest);
        expect([o.opened, o.taken, o.stood]).toEqual([1, 0, false]);
      }
      // The first board's step stands where the uncapped search replaces it (the pin above); the second's line has steps left
      expect(on[0].pick).toBe('PLAY_OPERATION_OR_EVENT Running Hot');
      expect(on[1].rest.length).toBeGreaterThan(0);
    } finally {
      PLANNER.workCap.runner = cap;
    }
  });
});
