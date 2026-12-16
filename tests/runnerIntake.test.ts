/**
 * R1 of the Runner card pass (plan.runnerIntake, runner/intake.ts runnerIntake): behind the ranking's first K the
 * Runner's look-ahead also plays out the best row of each install kind (icebreaker, other program, hardware, resource)
 * and of the non-money events that has no row in those K, at most PLANNER.runnerSlots of them, through the one owner of
 * the slots behind K (plannerIntake.ts appendSlots) the Corp's intake uses (runner-cardcount-1215: installs and
 * non-money events ranked 5th to 8th against an intake of 4, "not offered" 53-63% by group).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardDef, createInitialGameState, getLegalActions, type GameAction, type GameState } from '../src/core';
import { HeuristicCorpAI, HeuristicRunnerAI, createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { runnerIntake, runnerSlot } from '../src/ai/runner/intake';
import { RUNNER_SLOTS, type RunnerSlot, appendSlots } from '../src/ai/plannerIntake';
import { withDiagnostics } from '../src/ai/diagnostics';
import { plan, withPricing } from '../src/ai/pricing';
import { PLANNER } from '../src/ai/turnPlanner';
import { inDecision } from '../src/ai/handValues';
import { giveCard, newGame, startRunnerTurn } from './helpers';

/** A Runner main decision with one grip card of every kind: Buzzsaw (breaker), Leech (program), Docklands Pass
 * (hardware), DreamNet (resource), Overclock (run event, not money), Sure Gamble (money event). */
function board(): { s: GameState; ids: Record<string, string> } {
  const s = newGame(7);
  startRunnerTurn(s);
  s.runner.grip = [];
  s.runner.credits = 15;
  const ids = { buzzsaw: giveCard(s, 'runner', '30005'), leech: giveCard(s, 'runner', '30008'), docklands: giveCard(s, 'runner', '30013'), dreamnet: giveCard(s, 'runner', '26095'), overclock: giveCard(s, 'runner', '30029'), gamble: giveCard(s, 'runner', '30030') };
  return { s, ids };
}

const by = (s: GameState, id: string) => getLegalActions(s, 'runner').find(a => (a as { cardInstanceId?: string }).cardInstanceId === id)!;
const withIntake = <T>(on: boolean, fn: () => T): T => withPricing({ plan: { ...plan(), runnerIntake: on } }, fn);
const open = (s: GameState) => inDecision(s, 'runner', () => new HeuristicRunnerAI({ planner: false }).rankMainActions(s)).filter(r => r.score > -Infinity && r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');

describe('Runner intake slots (plan.runnerIntake)', () => {
  it('files each grip play by its card kind; a money event, a click action and a missing card fill none', () => {
    const { s, ids } = board();
    expect(runnerSlot(s, by(s, ids.buzzsaw))).toBe('breaker');
    expect(runnerSlot(s, by(s, ids.leech))).toBe('program');
    expect(runnerSlot(s, by(s, ids.docklands))).toBe('hardware');
    expect(runnerSlot(s, by(s, ids.dreamnet))).toBe('resource');
    expect(runnerSlot(s, by(s, ids.overclock))).toBe('event');
    expect(runnerSlot(s, by(s, ids.gamble))).toBeNull();
    expect(runnerSlot(s, { type: 'GAIN_CREDIT', player: 'runner' })).toBeNull();
    expect(runnerSlot(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: 'nowhere' })).toBeNull();
  });

  it('keeps the first K as they are, then each missing kind\'s best row in ranking order, at most `max`, writing nothing on the rows', () => {
    const { s } = board();
    const rows = open(s).map(r => Object.freeze(r));
    const k = PLANNER.candidates;
    const all = runnerIntake(s, rows, k, RUNNER_SLOTS.length);
    expect(all.picked.slice(0, k)).toEqual(rows.slice(0, k));
    const inK = new Set(rows.slice(0, k).map(r => runnerSlot(s, r.action)));
    const kinds = [...all.slots.values()];
    // One row per kind with none in the first K, each the first of its kind in the ranking
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const kind of kinds) expect(inK.has(kind as RunnerSlot)).toBe(false);
    for (const [row, kind] of all.slots) expect(rows.find(r => runnerSlot(s, r.action) === kind)).toBe(row);
    const missing = RUNNER_SLOTS.filter(kind => !inK.has(kind) && rows.some(r => runnerSlot(s, r.action) === kind));
    expect(kinds.length).toBe(missing.length);
    expect(kinds.length).toBeGreaterThan(0);
    // In ranking order behind K, so the work cap cuts the worst-ranked slot first
    const at = all.picked.slice(k).map(r => rows.indexOf(r));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    // The cap-2 arm takes the first two of the same list
    const two = runnerIntake(s, rows, k, 2);
    expect(two.picked).toEqual(all.picked.slice(0, k + Math.min(2, kinds.length)));
  });

  it('appendSlots skips a missing or already picked candidate and records the slot of each one added', () => {
    const a = { action: { type: 'GAIN_CREDIT', player: 'runner' } as GameAction, score: 1 };
    const b = { action: { type: 'DRAW_CARD', player: 'runner' } as GameAction, score: 0 };
    const out = appendSlots([a], [['breaker', a], ['hardware', undefined], ['event', b]]);
    expect(out.picked).toEqual([a, b]);
    expect([...out.slots]).toEqual([[b, 'event']]);
  });

  it('plays the slots out on a Runner decision, counted on the Runner\'s own tallies, the Corp\'s untouched; off: the first K', { timeout: 60_000 }, () => {
    const { s } = board();
    const run = (on: boolean) => withIntake(on, () => withDiagnostics(d => {
      let played: GameAction[] = [];
      d.onCandidates = (side, _v, actions) => { if (side === 'runner') played = actions; };
      new HeuristicRunnerAI().chooseAction(structuredClone(s));
      return { played, d };
    }));
    const on = run(true);
    const off = run(false);
    expect(off.played.length).toBe(PLANNER.candidates);
    expect(on.played.slice(0, PLANNER.candidates)).toEqual(off.played);
    const filled = RUNNER_SLOTS.reduce((n, kind) => n + on.d.runnerSlot[kind], 0);
    expect(filled).toBe(on.played.length - PLANNER.candidates);
    expect(filled).toBeGreaterThan(0);
    for (const d of [on.d, off.d]) for (const key of ['agendaSlot', 'buildSlot', 'supportSlot', 'remoteSlot', 'agendaSlotWins', 'buildSlotWins', 'supportSlotWins', 'remoteSlotWins'] as const) expect(d.planner[key]).toBe(0);
    expect(RUNNER_SLOTS.reduce((n, kind) => n + off.d.runnerSlot[kind], 0)).toBe(0);
  });

  it('leaves a Corp decision as it was (the Corp\'s sampled Runner reply is planner-off)', { timeout: 60_000 }, () => {
    const s = newGame(7);
    const pick = (on: boolean) => withIntake(on, () => new HeuristicCorpAI().chooseAction(structuredClone(s)));
    expect(pick(true)).toEqual(pick(false));
  });
});

/** The board after `steps` steps of a Standard-pool AI v AI game played with plan.runnerIntake off (today's play). */
function gameBoard(corp: string, runner: string, seed: number, steps: number): GameState {
  const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
  return withIntake(false, () => {
    const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    for (let n = 0; n < steps; n++) gr.step();
    return gr.state;
  });
}

/** A fresh Runner's pick on the board (no plan memory: a searched decision), with the slots on or off, and the lines it played out. */
function decide(s: GameState, on: boolean): { pick: string; lines: number } {
  return withIntake(on, () => withDiagnostics(d => {
    let lines = 0;
    d.onCandidates = (side, _v, actions) => { if (side === 'runner') lines = actions.length; };
    const a = createAgent('runner', 'normal').chooseAction(structuredClone(s)) as GameAction & { cardInstanceId?: string };
    const card = s.runner.grip.find(c => c.instanceId === a.cardInstanceId);
    return { pick: `${a.type}${card ? ' ' + cardDef(card).title : ''}`, lines };
  }));
}

// Boards from the R1 hunt over the card count's games (cardpass-r1/scratch/_r1_hunt.ts): the held card's install sat
// behind the first K, so today's Runner never played it out; with the slot it is played out and wins
describe('Runner intake slots in play (plan.runnerIntake, R1 pins)', () => {
  it('installs the held Unity (its only decoder) on turn 1 instead of a credit click (ESA Strike Back v A Kingly Gift, seed 348)', { timeout: 120_000 }, () => {
    const s = gameBoard('std-a-kingly-gift', 'std-esa-strike-back', 348, 14);
    expect(decide(s, false).pick).toBe('GAIN_CREDIT');
    expect(decide(s, true).pick).toBe('INSTALL_CARD Unity');
  });

  // Re-picked on the R-341 reads (the Revolver board, Goodstuff Muslihat 341 step 34, no longer differs)
  it('installs the held Shibboleth on turn 4 instead of Transfer of Wealth (Cemmodeluxe v I Ship It Undefeated, seed 344)', { timeout: 180_000 }, () => {
    const s = gameBoard('std-i-ship-it-undefeated', 'std-cemmodeluxe-s-ma-zahya', 344, 58);
    expect(decide(s, false).pick).toBe('PLAY_OPERATION_OR_EVENT Transfer of Wealth');
    expect(decide(s, true).pick).toBe('INSTALL_CARD Shibboleth');
  });

  // The board is frozen as found (step 56 of that game on ai-runner-cardpass 42ee0c34): the game reaches another board once
  // the Runner prices a rich Corp's iced remote given it gets in, and the slot's behaviour is pinned on the board the hunt found
  it('installs the held DZMZ Optimizer (hardware) on turn 4 instead of a credit click (KhusYUM v Efficiency, seed 382)', { timeout: 180_000 }, () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/r1/khusyum-efficiency-382-step56.json', import.meta.url), 'utf8'));
    expect(decide(s, false).pick).toBe('GAIN_CREDIT');
    expect(decide(s, true).pick).toBe('INSTALL_CARD DZMZ Optimizer');
  });

  it('control: slots played out behind K leave the pick where the first K win it (ESA Strike Back turn 2 at 3 credits, Unity held, seed 348)', { timeout: 120_000 }, () => {
    const s = gameBoard('std-a-kingly-gift', 'std-esa-strike-back', 348, 27);
    const off = decide(s, false);
    const on = decide(s, true);
    expect(on.lines).toBeGreaterThan(off.lines);
    expect(off.pick).toBe('GAIN_CREDIT');
    expect(on.pick).toBe('GAIN_CREDIT');
  });
});
