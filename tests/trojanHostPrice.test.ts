import { describe, expect, it } from 'vitest';
import '../src/ai';
import { rigCardLost, runnerRigValue } from '../src/ai/evaluate';
import { encounterShare } from '../src/ai/accessRisk';
import { heldRelief, iceWorth, trojanRelief } from '../src/ai/iceValues';
import { installFilter } from '../src/ai/prompts';
import { CardInstance, GameState } from '../src/core';
import { findInstalledCorpCard } from '../src/core/engine/helpers';
import { giveCard, installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * Botulus on its host has one price: the ice's own (iceValues.ts standingCost), for both sides. "When your turn begins,
 * place 1 virus counter on this program." "Hosted virus counter: Break 1 subroutine on host ice." The Runner's turn formally
 * begins, and the counter is placed, before it takes any action (rule 5.7.1d), so its next encounter always finds one more.
 */
const BOTULUS = '30004';
const KESSLEROID = '35075'; // Barrier: "End the run." twice
const PALISADE = '30072'; // Barrier: "End the run."
const PAD = '30037'; // an asset for a remote's root
const PROPELLER = '33027';

function board(ice: string, server: string, holds: number[] = [], root = false): { s: GameState; host: string; trojans: string[] } {
  const s = newGame(5);
  s.stops = { corp: 'ai', runner: 'ai' };
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = 10;
  const host = installIceForTest(s, ice, server);
  if (root) installCorpForTest(s, PAD, server, true);
  const trojans = holds.map(n => {
    const id = installProgramForTest(s, BOTULUS);
    const c = s.runner.rig.programs.find(x => x.instanceId === id)!;
    c.hostedOnId = host;
    c.tokens = { ...c.tokens, virus: n };
    return id;
  });
  return { s, host, trojans };
}
const asRunner = <T>(s: GameState, f: () => T): T => inDecision(s, 'runner', f);
const iceOf = (s: GameState, id: string): CardInstance => findInstalledCorpCard(s, id)!.card;
const worth = (b: { s: GameState; host: string }, viewer: 'corp' | 'runner' = 'runner') => inDecision(b.s, viewer, () => iceWorth(b.s, iceOf(b.s, b.host), viewer));
const inGrip = (s: GameState): CardInstance => {
  const id = giveCard(s, 'runner', BOTULUS);
  return s.runner.grip.find(c => c.instanceId === id)!;
};
const program = (s: GameState, id: string): CardInstance => s.runner.rig.programs.find(c => c.instanceId === id)!;

describe('Botulus is priced once, by its host', () => {
  it('the counter the next turn places counts (5.7.1d): 1 counter opens Kessleroid on HQ, on either turn', () => {
    const bare = worth(board(KESSLEROID, 'hq'));
    const one = board(KESSLEROID, 'hq', [1]);
    expect(asRunner(one.s, () => encounterShare(one.s, 'hq'))).toBeGreaterThan(0.5);
    expect(worth(one)).toBeLessThan(bare - 5);
    expect(worth(one)).toBeCloseTo(worth(board(KESSLEROID, 'hq', [2])), 9);
    const corpTurn = board(KESSLEROID, 'hq', [1]);
    corpTurn.s.activePlayer = 'corp';
    expect(worth(corpTurn)).toBeCloseTo(worth(one), 9);
  });

  it('a second copy on ice the first opens adds nothing; one that opens it with the first does', () => {
    const { s, host } = board(KESSLEROID, 'hq', [1]);
    const card = inGrip(s);
    expect(asRunner(s, () => trojanRelief(s, card, iceOf(s, host), 1))).toBe(0);
    const spent = board(KESSLEROID, 'hq', [0]); // 1 counter next turn: one of its two subroutines stays
    const again = inGrip(spent.s);
    expect(asRunner(spent.s, () => trojanRelief(spent.s, again, iceOf(spent.s, spent.host), 1))).toBeGreaterThan(5);
  });

  it('counts by how often the Runner gets there: in step with its runs on HQ and R&D, nothing on an empty remote', () => {
    const drop = (server: string, root = false) => worth(board(PALISADE, server, [], root)) - worth(board(PALISADE, server, [1], root));
    const share = (server: string) => {
      const { s } = board(PALISADE, server);
      return asRunner(s, () => encounterShare(s, server));
    };
    for (const server of ['hq', 'rd']) {
      expect(share(server)).toBeGreaterThan(0);
      expect(share(server)).toBeLessThan(1);
    }
    expect(drop('rd') / share('rd')).toBeCloseTo(drop('hq') / share('hq'), 1);
    expect(drop('remote-9')).toBe(0);
    expect(drop('remote-9', true)).toBeGreaterThan(0);
  });

  it('holding it and installing it compare like with like: the grip reads the drop in the host\'s price', () => {
    for (const server of ['hq', 'rd', 'remote-9']) {
      const { s, host } = board(PALISADE, server);
      const card = inGrip(s);
      const drop = worth(board(PALISADE, server)) - worth(board(PALISADE, server, [1]));
      expect(asRunner(s, () => trojanRelief(s, card, iceOf(s, host), 1)), server).toBeCloseTo(drop, 9);
    }
  });

  it('the rig takes no second price for it on rezzed ice, and on facedown ice no more than that ice is charged at', () => {
    const { s, trojans } = board(PALISADE, 'hq', [3]);
    const without = structuredClone(s);
    without.runner.rig.programs = without.runner.rig.programs.filter(c => c.instanceId !== trojans[0]);
    expect(asRunner(s, () => runnerRigValue(s))).toBeCloseTo(asRunner(without, () => runnerRigValue(without)), 9);
    const down = board(PALISADE, 'hq', [3]);
    iceOf(down.s, down.host).isRezzed = false;
    const bare = structuredClone(down.s);
    bare.runner.rig.programs = [];
    const gain = asRunner(down.s, () => runnerRigValue(down.s)) - asRunner(bare, () => runnerRigValue(bare));
    expect(gain).toBeGreaterThan(0);
    expect(gain).toBeLessThanOrEqual(asRunner(bare, () => iceWorth(bare, iceOf(bare, down.host), 'runner')));
  });

  it('a run that spends its counters gives back what the board shows after it, and the lost card all of it', () => {
    const at = (n: number) => board(KESSLEROID, 'hq', [n]);
    const { s, trojans } = at(2);
    const relief = (n: number) => asRunner(s, () => heldRelief(s, program(s, trojans[0]), n));
    expect(relief(2) - relief(0)).toBeCloseTo(worth(at(0)) - worth(at(2)), 9);
    expect(relief(2)).toBeCloseTo(worth(board(KESSLEROID, 'hq')) - worth(at(2)), 9);
    expect(relief(2)).toBe(relief(1)); // the next turn's counter makes up for one
  });

  it('losing it costs what the board loses: on rezzed ice more than an empty Propeller, for both sides', () => {
    for (const [ice, held] of [[KESSLEROID, 1], [KESSLEROID, 2], [PALISADE, 0], [PALISADE, 1]] as const) {
      const b = board(ice, 'hq', [held]);
      const empty = installProgramForTest(b.s, PROPELLER);
      program(b.s, empty).tokens = { power: 0 };
      const bare = structuredClone(b);
      bare.s.runner.rig.programs = bare.s.runner.rig.programs.filter(c => c.cardCode !== BOTULUS);
      for (const side of ['runner', 'corp'] as const) {
        const lost = (id: string) => inDecision(b.s, side, () => rigCardLost(b.s, [program(b.s, id)]));
        expect([ice, held, side, lost(b.trojans[0]) > lost(empty)]).toEqual([ice, held, side, true]);
      }
      // The Runner's board without it: the ice's price goes up by the same (its own term in the rig is 0)
      const rigs = asRunner(b.s, () => runnerRigValue(b.s)) - asRunner(bare.s, () => runnerRigValue(bare.s));
      expect(asRunner(b.s, () => rigCardLost(b.s, [program(b.s, b.trojans[0])]))).toBeCloseTo(worth(bare) - worth(b) + rigs, 9);
    }
  });

  it('an install that makes room throws the empty Propeller away before it (the look-ahead filter)', () => {
    const b = board(KESSLEROID, 'hq', [1]);
    const empty = installProgramForTest(b.s, PROPELLER);
    program(b.s, empty).tokens = { power: 0 };
    const card = giveCard(b.s, 'runner', '30005');
    const seen = (gone: string) => asRunner(b.s, () => installFilter(b.s, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: 'make-room', choice: { kind: 'effect_cards', cardInstanceIds: [card], trashFirst: [gone] } }));
    expect(seen(empty)).toBeGreaterThan(seen(b.trojans[0]));
  });

  it('a purge (10.1.2) moves the ice only past the counter the next turn places: none on one subroutine, once on two', () => {
    const corp = (ice: string, n: number) => {
      const b = board(ice, 'hq', [n]);
      return worth(b, 'corp') - inDecision(b.s, 'corp', () => runnerRigValue(b.s, 'corp'));
    };
    expect(corp(PALISADE, 0)).toBeCloseTo(corp(PALISADE, 1), 9);
    expect(corp(KESSLEROID, 0)).toBeGreaterThan(corp(KESSLEROID, 1));
    expect(corp(KESSLEROID, 1)).toBeCloseTo(corp(KESSLEROID, 5), 9);
  });
});
