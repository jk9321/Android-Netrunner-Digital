/**
 * K3 (brief netrunner-ai/agenda-ice-1214/k3-brief.md rev 1, rulings adversarial/2026-12-14-ice-counters): one owner for
 * advancement counters on ice, the telescoping worth inside the Corp-viewer iceWorth (iceValues.ts counteredCost), which
 * ADVANCE, every placement answer and the planner's leaf read (plan.iceCounters; off: the old per-reader prices).
 * Rules: an advance costs a click and a credit (5.2.6); "you can advance this ice" (Pharos, Syailendra, Tree Line) is the
 * engine's isAdvanceable; Pharos gets +5 strength at 3 or more hosted counters (card text).
 * Pins marked "fails on beta" fail with the switch off (beta's prices) and pass with it on.
 */
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { createAgent } from '../src/ai';
import { iceCounterStep, iceWorth } from '../src/ai/iceValues';
import { placedCounterWorth } from '../src/ai/effectValues';
import { untaianPick } from '../src/ai/prompts';
import { evaluate } from '../src/ai/evaluate';
import { tuning } from '../src/ai/synergy';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { cont, giveCard, installCorpForTest, installIceForTest, installProgramForTest, newGame, passTurn, run } from './helpers';
import { inDecision } from './helpers/pricing';

const PHAROS = '30063', SYAILENDRA = '35076', TREE_LINE = '34059', PALISADE = '30072', SEND = '30069', NICO = '30037';
const CLEARINGHOUSE = '30061', SERICULTURE = '35049';
// Cleaver (fracter), Buzzsaw (decoder), Carmen (killer): Pharos at 3 counters (strength 8) costs more to break than at 0
const RIG = ['30006', '30005', '30015'];

/** The switch flipped for `fn` (plan.iceCounters off = beta's prices). */
const arm = <T>(on: boolean, fn: () => T): T => {
  const was = tuning.plan;
  tuning.plan = { ...was, iceCounters: on };
  try {
    return fn();
  } finally {
    tuning.plan = was;
  }
};
const card = (s: GameState, id: string): CardInstance => findCardAnywhere(s, id)!;
const withRig = (s: GameState): void => {
  s.runner.rig.programs = [];
  for (const b of RIG) installProgramForTest(s, b);
  s.runner.credits = 9;
};
/** Pharos with `n` counters guarding a remote with an agenda in it. */
function pharosBoard(n: number, clicks = 3): { s: GameState; ice: CardInstance } {
  const s = structuredClone(newGame(1));
  s.corp.credits = 8;
  s.corp.clicks = clicks;
  installCorpForTest(s, SEND, 'remote-1');
  const id = installIceForTest(s, PHAROS, 'remote-1', true);
  card(s, id).advancementCounters = n;
  withRig(s);
  return { s, ice: card(s, id) };
}
const worth = (s: GameState, ice: CardInstance, viewer: 'corp' | 'runner' = 'corp') => inDecision(s, 'corp', () => iceWorth(s, ice, viewer));

describe('K3 owner: advancement counters on ice (iceValues.ts counteredCost)', () => {
  it('telescopes: a step of k counters is V(n + k) - V(n), and the steps add up to the jump to the threshold', () => {
    for (const clicks of [3, 0]) {
      const V = [0, 1, 2, 3].map(n => {
        const { s, ice } = pharosBoard(n, clicks);
        return worth(s, ice);
      });
      for (let n = 0; n < 3; n++) {
        const { s, ice } = pharosBoard(n, clicks);
        for (let k = 1; n + k <= 3; k++) expect(inDecision(s, 'corp', () => iceCounterStep(s, ice, k))).toBeCloseTo(V[n + k] - V[n], 9);
      }
      // The forward term is 0 at the threshold and rises to it: V(0) < V(1) < V(2) < V(3)
      expect(V[1]).toBeGreaterThan(V[0]);
      expect(V[2]).toBeGreaterThan(V[1]);
      expect(V[3]).toBeGreaterThan(V[2]);
      // Red team S2: never a sum of per-step shares. The 0 -> 3 step is the jump less the forward already held at 0
      const { s, ice } = pharosBoard(0, clicks);
      expect(inDecision(s, 'corp', () => placedCounterWorth(s, ice, 3))).toBeCloseTo(V[3] - V[0], 9);
    }
  });

  it('on the Corp\'s turn with the clicks to finish, each advance before the threshold reads its price (a click and a credit, 5.2.6)', () => {
    const steps = [0, 1, 2].map(n => {
      const { s, ice } = pharosBoard(n, 3);
      return inDecision(s, 'corp', () => iceCounterStep(s, ice, 1));
    });
    expect(steps[0]).toBeCloseTo(steps[1], 9);
    expect(steps[1]).toBeCloseTo(steps[2], 9);
    // With no clicks left the Corp waits a Runner turn (advanceTempo): the first steps read less than their price
    const late = [0, 1].map(n => {
      const { s, ice } = pharosBoard(n, 0);
      return inDecision(s, 'corp', () => iceCounterStep(s, ice, 1));
    });
    expect(late[0]).toBeLessThan(steps[0]);
  });

  it('pin 5 (fails on beta): a counter on ice that does nothing with it reads 0, not the trap bluff floor', () => {
    const { s } = pharosBoard(0);
    const pal = card(s, installIceForTest(s, PALISADE, 'remote-1', true));
    expect(arm(true, () => inDecision(s, 'corp', () => placedCounterWorth(s, pal, 1)))).toBe(0);
    expect(arm(false, () => inDecision(s, 'corp', () => placedCounterWorth(s, pal, 1)))).toBeGreaterThan(0);
  });

  it('is the Corp viewer only: the Runner\'s iceWorth is the same either way (ruling S5)', () => {
    for (const n of [0, 2]) {
      const { s, ice } = pharosBoard(n);
      expect(arm(true, () => worth(s, ice, 'runner'))).toBe(arm(false, () => worth(s, ice, 'runner')));
    }
  });

  it('switch off reads the break cost alone (beta): no forward term below the threshold', () => {
    const at = (n: number) => {
      const { s, ice } = pharosBoard(n);
      return arm(false, () => worth(s, ice));
    };
    expect(at(0)).toBe(at(2));
  });

  it('reads what protects gives at the threshold: a server whose stake is already covered gains no forward term', () => {
    // Nico Campaign's keep worth is the whole stake: Pharos's dearer break at 3 protects no more of it
    const s = structuredClone(newGame(1));
    installCorpForTest(s, NICO, 'remote-2');
    const ice = card(s, installIceForTest(s, PHAROS, 'remote-2', true));
    withRig(s);
    expect(inDecision(s, 'corp', () => placedCounterWorth(s, ice, 2))).toBeCloseTo(0, 9);
  });
});

describe('K3 readers: placements read the owner', () => {
  // Syailendra at 3 counters on HQ: "you may place 1 advancement counter on an installed card you can advance" as the
  // Runner encounters it; the only targets are ice (Syailendra itself, and Pharos guarding R&D)
  function syailendraEncounter(pharos: number): { s: GameState; pharosId: string } {
    let s = structuredClone(newGame(1));
    const sy = installIceForTest(s, SYAILENDRA, 'hq', true);
    card(s, sy).advancementCounters = 3;
    const pharosId = installIceForTest(s, PHAROS, 'rd', true);
    card(s, pharosId).advancementCounters = pharos;
    withRig(s);
    s = cont(run(s, 'hq'));
    return { s, pharosId };
  }

  it('pin 2 (fails on beta): Syailendra\'s encounter counter goes on Pharos at 0 or 1 (beta declined every ice-only target)', () => {
    for (const n of [0, 1]) {
      const { s, pharosId } = syailendraEncounter(n);
      expect(s.pendingPrompts[0]).toMatchObject({ kind: 'effect_cards', side: 'corp' });
      const answer = (on: boolean) => arm(on, () => createAgent('corp', 'normal', {}).chooseAction(structuredClone(s)));
      expect(answer(true)).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_cards', cardInstanceIds: [pharosId] } });
      expect(answer(false)).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_cards', cardInstanceIds: [] } });
    }
  }, 120_000);

  it('pin 3 (fails on beta): Sericulture\'s 2 counters price Pharos above a trap root by the forward term (beta: a tie)', () => {
    // Pharos at 0 guarding HQ, which holds two agendas; Clearinghouse in a remote (the board prices no trap counter)
    let s = structuredClone(newGame(1));
    const sericulture = installCorpForTest(s, SERICULTURE, 'remote-score');
    card(s, sericulture).advancementCounters = 4;
    s.corp.clicks = 3;
    s = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: sericulture });
    const trap = installCorpForTest(s, CLEARINGHOUSE, 'remote-1');
    const pharos = installIceForTest(s, PHAROS, 'hq', true);
    giveCard(s, 'corp', SEND);
    giveCard(s, 'corp', SEND);
    withRig(s);
    s = passTurn(s);
    const use = s.pendingPrompts[0];
    expect(use).toMatchObject({ kind: 'effect_choice' });
    const used = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: use.id, choice: { kind: 'effect_choice', optionId: 'use' } });
    const place = used.pendingPrompts[0];
    // The answer is scoreOutcome's evaluate(after) (prompts.ts): the margin of Pharos over the trap
    const margin = (on: boolean) =>
      arm(on, () => {
        const after = (id: string) => inDecision(used, 'corp', () => evaluate(executeAction(used, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: place.id, choice: { kind: 'effect_cards', cardInstanceIds: [id] } }), 'corp'));
        return after(pharos) - after(trap);
      });
    expect(margin(false)).toBeCloseTo(0, 9);
    expect(margin(true)).toBeGreaterThan(1);
    expect(arm(true, () => createAgent('corp', 'normal', {}).chooseAction(structuredClone(used)))).toMatchObject({ choice: { cardInstanceIds: [pharos] } });
  }, 120_000);

  it('pin 4 (fails on beta): PT Untaian picks by the owner\'s step, not by card code (beta: ice never reached 1)', () => {
    for (const n of [0, 1, 2]) {
      const { s, ice } = pharosBoard(n);
      const pal = installIceForTest(s, PALISADE, 'remote-1', true);
      s.corp.credits = 5;
      expect(arm(true, () => inDecision(s, 'corp', () => untaianPick(s, [ice.instanceId, pal])))).toEqual([ice.instanceId]);
      expect(arm(false, () => inDecision(s, 'corp', () => untaianPick(s, [ice.instanceId, pal])))).toEqual([]);
    }
  });
});

describe('K3 pin 1: Tree Line\'s "trash from HQ: 3 counters on an ice" (both arms: the board already prices counters that arrive)', () => {
  /** A Still no targets deal (standardPool.ts std-still-no-targets: 3 Pharos, 3 Tree Line), HQ emptied into R&D. */
  function stillNoTargets(): GameState {
    const corp = STANDARD_POOL_DECKS.find(d => d.id === 'std-still-no-targets')!;
    const runner = STANDARD_POOL_DECKS.find(d => d.side === 'runner')!;
    let s = createInitialGameState(deckGameSetup(7, corp, runner));
    while (s.pendingPrompts.length) {
      const p = s.pendingPrompts[0];
      s = executeAction(s, { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'mulligan', mulligan: false } });
    }
    s = structuredClone(s);
    s.corp.rd.push(...s.corp.hq.splice(0));
    withRig(s);
    return s;
  }

  // Red team S3/S1: the counters' realized jump is on iceWorth's board already, so beta plays this too; the pin keeps
  // the play with the owner, whose forward term at Pharos 0 or 1 is part of the jump the ability no longer adds
  it('with 1 click, plays the ability onto a Pharos below 3 guarding the scoring remote', () => {
    for (const n of [0, 1]) {
      const s = stillNoTargets();
      s.corp.clicks = 1;
      s.corp.credits = 4;
      card(s, installCorpForTest(s, SEND, 'remote-1')).advancementCounters = 1;
      card(s, installIceForTest(s, PHAROS, 'remote-1', true)).advancementCounters = n;
      const tree = giveCard(s, 'corp', TREE_LINE);
      giveCard(s, 'corp', SEND);
      for (const on of [true, false]) expect(arm(on, () => createAgent('corp', 'normal', {}).chooseAction(structuredClone(s)))).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: tree });
    }
  }, 240_000);

  // Negative pin (ruling S3): build 1's board C, whose ice gains nothing from counters, still declines the ability
  it('build 1 board C (no ice that uses counters): the ability is not played', () => {
    const s = stillNoTargets();
    s.corp.clicks = 3;
    s.corp.credits = 4;
    s.corp.score = 3;
    s.runner.score = 6;
    s.runner.credits = 14;
    for (const c of ['35044', '36053', '36053', '30053', '34130', TREE_LINE, SEND]) giveCard(s, 'corp', c);
    const ice: [string, string, boolean][] = [
      ['hq', '34034', true], ['hq', '35042', true], ['hq', '26101', false], ['rd', '26101', false], ['rd', '35042', true],
      ['remote-4', '26101', false], ['remote-6', '35042', true], ['remote-7', '35079', true], ['remote-7', '34034', false],
    ];
    for (const [server, code, rezzed] of ice) installIceForTest(s, code, server, rezzed);
    installCorpForTest(s, '34033', 'remote-2');
    installCorpForTest(s, '34033', 'remote-4');
    installCorpForTest(s, SEND, 'remote-6');
    card(s, installCorpForTest(s, SEND, 'remote-7')).advancementCounters = 2;
    expect(getLegalActions(s, 'corp').some(a => a.type === 'USE_ABILITY')).toBe(true);
    for (const on of [true, false]) expect(arm(on, () => createAgent('corp', 'normal', {}).chooseAction(structuredClone(s)))).not.toMatchObject({ type: 'USE_ABILITY' });
  }, 240_000);
});

