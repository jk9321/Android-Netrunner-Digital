import { describe, expect, it } from 'vitest';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { keptUse } from '../src/ai/keptInstall';
import { asSide } from '../src/ai/pricing';
import { createCardInstance, executeAction, findCardAnywhere, GameState, getLegalActions } from '../src/core';
import { runnerTrashInstalledCorpCard } from '../src/core/engine/actions/run';
import { counters, enforceInstallLimits, purgeVirusCounters, takeHostedCredits, trashInstalledCard, TurnFlag, turnFlag } from '../src/core/engine/cardEffects';
import { trashInstalledRunnerCard } from '../src/core/engine/damage';
import { returnInstalledToHQ } from '../src/core/scripts/liberation/corp/helpers';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, installProgramForTest, keepGoing, newGame, passTurn, play, rezForTest, run, runnerInstall, setIdentity, startRunnerTurn, useAbility } from './helpers';

/**
 * Who trashes a Runner card. The player who carries out the effect or pays the cost does (rules 1.14.5, 1.14.5a); a card
 * that goes with its host (1.13.13, 10.3.1g) or to a newer unique card or console (10.1.1, 10.3.1d) is trashed by the
 * game rules, not by a player (official rulings: Storgotic Resonator, Ob Superheavy Logistics, Yakov Erikovich Avdakov).
 */
const C = {
  boi: '34071', simulchip: '26085', botulus: '30004', cleaver: '30006', buzzsaw: '30005', mayfly: '30032', fermenter: '30007',
  smartware: '30033', telework: '30027', dailyCasts: '26094', dzmz: '30022', heliamphora: '34072', hannah: '34008', carnivore: '30003', pennyshaver: '30014',
  palisade: '30072', tithe: '30073', anvil: '33124', storgotic: '26043', ob: '33057', yakov: '33126', nico: '30037', chainReaction: '36001', loup: '30001',
};
const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const own = (s: GameState) => turnFlag(s, TurnFlag.runnerTrashedOwnInstalled);
const programs = (s: GameState) => turnFlag(s, TurnFlag.programsTrashed);
const inHeap = (s: GameState, id: string) => s.runner.heap.some(c => c.instanceId === id);
function rig(s: GameState, code: string, zone: 'hardware' | 'resources'): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[zone].push(c);
  return c.instanceId;
}
function runnerBoard(): GameState {
  const s = newGame();
  startRunnerTurn(s);
  s.runner.credits = 20;
  return s;
}
/** Botulus on a rezzed Palisade protecting HQ. */
function trojanBoard(): { s: GameState; ice: string; trojan: string } {
  const s0 = runnerBoard();
  const ice = installIceForTest(s0, C.palisade, 'hq');
  const [s, trojan] = runnerInstall(s0, C.botulus, ice);
  return { s, ice, trojan };
}

describe('Boi-tatá: "if you trashed any of your installed cards this turn"', () => {
  /** What Boi-tatá pays to break both Tithe subroutines this turn. */
  const breakCost = (s0: GameState) => {
    let s = structuredClone(s0);
    installIceForTest(s, C.tithe, 'rd');
    const boi = installProgramForTest(s, C.boi);
    s.runner.credits = 10;
    s = cont(run(s, 'rd'));
    s = keepGoing(executeAction(s, getLegalActions(s, 'runner').find(a => a.type === 'BREAK_SUBROUTINE' && a.breakerInstanceId === boi && a.subroutineIndices.length === 2)!));
    return 10 - s.runner.credits;
  };

  it('costs 2 with nothing trashed, 1 after a program trashed to make room for an install (rules 8.5.6c)', () => {
    const s = runnerBoard();
    expect(breakCost(s)).toBe(2);
    const old = installProgramForTest(s, C.cleaver);
    const id = giveCard(s, 'runner', C.buzzsaw);
    const after = keepGoing(executeAction(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: id, trashFirst: [old] }));
    expect(inHeap(after, old)).toBe(true);
    expect(own(after)).toBe(1);
    expect(breakCost(after)).toBe(1);
  });

  it('counts a cost paid with a program (Simulchip) beside its own [trash], and a [trash] ability once', () => {
    let s = runnerBoard();
    const chip = rig(s, C.simulchip, 'hardware');
    const old = installProgramForTest(s, C.fermenter);
    s.runner.heap.push(createCardInstance(s, C.cleaver));
    s = pick(useAbility(s, 'runner', chip), [old]);
    expect(inHeap(s, chip) && inHeap(s, old)).toBe(true);
    expect(own(s)).toBe(2);
  });

  it("counts a resource its own text trashes once empty: the Runner carries out the Runner's cards (rules 1.14.5)", () => {
    const s = runnerBoard();
    const casts = rig(s, C.dailyCasts, 'resources');
    card(s, casts).tokens = { credit: 2 };
    takeHostedCredits(s, card(s, casts), 2);
    expect(inHeap(s, casts)).toBe(true);
    expect(own(s)).toBe(1);
  });

  it('counts programs trashed over the memory limit: "the Runner must trash" (rules 3.9.3c)', () => {
    const s = runnerBoard();
    const dzmz = card(s, rig(s, C.dzmz, 'hardware'));
    const [, , buzzsaw] = [C.mayfly, C.cleaver, C.buzzsaw, C.cleaver].map(c => installProgramForTest(s, c));
    s.runner.rig.hardware = s.runner.rig.hardware.filter(c => c !== dzmz);
    const asked = executeAction(s, { type: 'GAIN_CREDIT', player: 'runner' });
    expect(own(asked)).toBe(0);
    expect(own(answer(asked, { kind: 'effect_choice', optionId: buzzsaw }))).toBe(1);
  });

  it("counts Anvil's \"The Runner trashes 1 of their installed cards\" (rules 1.14.5: the named player carries it out)", () => {
    let s = runnerBoard();
    installIceForTest(s, C.anvil, 'hq');
    const lost = rig(s, C.smartware, 'resources');
    s = cont(run(s, 'hq'));
    if (s.pendingPrompts[0]?.kind === 'effect_cards' && s.pendingPrompts[0].side === 'corp') s = pick(s, []);
    s = cont(s);
    s = pick(s, [lost]);
    expect(inHeap(s, lost)).toBe(true);
    expect(own(s)).toBe(1);
  });

  it('does not count a card the Corp trashes, with its own card or by Chain Reaction ("The Corp trashes 1 installed Runner card")', () => {
    let s = runnerBoard();
    const lost = rig(s, C.telework, 'resources');
    const ice = installIceForTest(s, C.palisade, 'hq');
    const asset = installCorpForTest(s, C.nico, 'remote-1');
    s.runsThisTurn = ['hq', 'rd', 'archives'].map(server => ({ server, successful: true }));
    s = pick(play(s, 'runner', giveCard(s, 'runner', C.chainReaction)), [ice, asset]);
    s = pick(s, [lost]);
    expect(inHeap(s, lost)).toBe(true);
    expect(own(s)).toBe(0);
    const t = runnerBoard();
    trashInstalledRunnerCard(t, card(t, installProgramForTest(t, C.cleaver)), 'corp');
    expect([own(t), programs(t), breakCost(t)]).toEqual([0, 1, 2]);
  });

  it('does not count a card the game rules trash: an older unique card or console (10.3.1d)', () => {
    const s = runnerBoard();
    const [old, next] = [rig(s, C.hannah, 'resources'), rig(s, C.hannah, 'resources')];
    enforceInstallLimits(s, card(s, next));
    expect([inHeap(s, old), inHeap(s, next), own(s)]).toEqual([true, false, 0]);
    const consoles = [C.carnivore, C.pennyshaver].map(code => rig(s, code, 'hardware'));
    enforceInstallLimits(s, card(s, consoles[1]));
    expect([inHeap(s, consoles[0]), own(s)]).toEqual([true, 0]);
  });
});

describe('Trojans trashed with their host (rules 1.13.13, 10.3.1g)', () => {
  const leaves: [string, (s: GameState, ice: string) => void][] = [
    ['the Runner trashes the ice', (s, ice) => void runnerTrashInstalledCorpCard(s, card(s, ice))],
    ['the Corp trashes the ice', (s, ice) => trashInstalledCard(s, card(s, ice))],
    ['the ice goes back to HQ', (s, ice) => void returnInstalledToHQ(s, card(s, ice))],
  ];
  for (const [name, leave] of leaves) {
    it(`${name}: a program was trashed, but not by the Runner`, () => {
      const { s, ice, trojan } = trojanBoard();
      const used = s.runner.memoryUnitsUsed;
      leave(s, ice);
      expect(inHeap(s, trojan)).toBe(true);
      expect(card(s, trojan)).toMatchObject({ tokens: {} });
      expect(card(s, trojan).hostedOnId).toBeUndefined();
      expect(card(s, ice).hostedCardIds).toEqual([]);
      expect(s.runner.memoryUnitsUsed).toBe(used - 1);
      expect([programs(s), own(s)]).toEqual([1, 0]);
    });
  }

  it('Simulchip then ignores its additional cost, in the rules and in what the AI plans with it', () => {
    const { s: s0, ice } = trojanBoard();
    const chip = rig(s0, C.simulchip, 'hardware');
    const wall = installIceForTest(s0, C.palisade, 'rd');
    s0.runner.heap = [];
    runnerTrashInstalledCorpCard(s0, card(s0, ice));
    s0.runner.heap = [createCardInstance(s0, C.cleaver)];
    const s = useAbility(s0, 'runner', chip);
    expect(s.pendingPrompts[0]).toMatchObject({ kind: 'effect_cards', source: { step: 'install' } });
    const use = (board: GameState) => asSide('runner', () => inDecision(board, 'runner', () => keptUse(board, card(board, wall), card(board, chip))));
    expect(use(structuredClone(s0))).toBeDefined();
    // The same board on a turn no program was trashed: nothing left to pay the cost with
    expect(use({ ...structuredClone(s0), turnFlags: {} })).toBeUndefined();
  });
});

describe('Cards that ask whether the Corp trashed', () => {
  function storgotic(): { s: GameState; id: string } {
    const s = newGame();
    setIdentity(s, 'runner', C.loup);
    return { s, id: installCorpForTest(s, C.storgotic, 'remote-1', true) };
  }

  it("Storgotic Resonator gets no counter for a trojan lost with its ice on the Corp's turn (official ruling), one for the Corp's own trash", () => {
    const { s, id } = storgotic();
    const ice = installIceForTest(s, C.palisade, 'hq');
    const trojan = card(s, installProgramForTest(s, C.botulus));
    trojan.hostedOnId = ice;
    card(s, ice).hostedCardIds = [trojan.instanceId];
    trashInstalledCard(s, card(s, ice));
    expect(inHeap(s, trojan.instanceId)).toBe(true);
    expect(counters(card(s, id), 'power')).toBe(0);
    trashInstalledRunnerCard(s, card(s, installProgramForTest(s, C.cleaver)), 'corp');
    expect(counters(card(s, id), 'power')).toBe(1);
  });

  it("Storgotic Resonator gets no counter when the Runner's own card trashes itself as the Corp purges", () => {
    const { s, id } = storgotic();
    const helia = installProgramForTest(s, C.heliamphora);
    purgeVirusCounters(s);
    expect(inHeap(s, helia)).toBe(true);
    expect(counters(card(s, id), 'power')).toBe(0);
  });

  it('Ob and Yakov ignore a card trashed because a second copy of a unique card was rezzed (official rulings)', () => {
    let s = newGame();
    setIdentity(s, 'corp', C.ob);
    s = passTurn(s);
    if (s.activePlayer !== 'corp') s = passTurn(s);
    const old = installCorpForTest(s, C.yakov, 'remote-1', true);
    const next = installCorpForTest(s, C.yakov, 'remote-1');
    s.corp.rd.push(createCardInstance(s, '30066')); // rez cost 1, what Ob would search for
    const credits = s.corp.credits;
    s = rezForTest(s, next);
    expect(s.corp.archives.faceUp.some(c => c.instanceId === old)).toBe(true);
    expect(s.pendingPrompts).toHaveLength(0);
    expect(s.corp.credits).toBe(credits - 2);
  });
});
