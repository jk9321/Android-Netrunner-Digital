import { describe, expect, it } from 'vitest';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { iceCost } from '../src/ai/iceCosts';
import { iceWorth } from '../src/ai/iceValues';
import { asSide } from '../src/ai/pricing';
import type { GameState } from '../src/core';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// Slap Vandal: "Interface -> 1 credit: Break 1 subroutine on host ice. Use this ability only once per encounter." The
// Corp resolves the unbroken subroutines (rules 6.9.3c, 9.8.7); if none of them ends the run, the Runner goes on. So ice it
// takes the only "End the run" off is a price, not a wall.
const C = { slap: '34026', scatterField: '35042', sleipnir: '36030', kessleroid: '35075', envelopment: '33060', cleaver: '30006' };
const WALL = 9;

/** `code` rezzed on HQ and on R&D, a Slap Vandal on HQ's, the Runner's turn with 12 credits. */
function board(code: string): GameState {
  const s = newGame(7);
  startRunnerTurn(s);
  installIceForTest(s, code, 'hq');
  installIceForTest(s, code, 'rd');
  const id = installProgramForTest(s, C.slap);
  s.runner.rig.programs.find(c => c.instanceId === id)!.hostedOnId = s.corp.servers.hq.ice[0].instanceId;
  s.runner.credits = 12;
  return s;
}
const cost = (s: GameState, server: string) => asSide('runner', () => inDecision(s, 'runner', () => iceCost(s, s.corp.servers[server].ice[0])));
const worth = (s: GameState, server: string, viewer: 'corp' | 'runner') => asSide(viewer, () => inDecision(s, viewer, () => iceWorth(s, s.corp.servers[server].ice[0], viewer)));

describe('a breaker with a limit of its own (runFacts.breaker.breaksPerEncounter)', () => {
  it.each([['Scatter Field', C.scatterField], ['Sleipnir', C.sleipnir]])('%s, one "End the run" among its subroutines: a price on its host, a wall elsewhere', (_, code) => {
    const s = board(code);
    expect(cost(s, 'hq')).toBeGreaterThanOrEqual(1);
    expect(cost(s, 'hq')).toBeLessThan(WALL);
    expect(cost(s, 'rd')).toBe(Infinity);
    for (const viewer of ['runner', 'corp'] as const) expect(worth(s, 'hq', viewer)).toBeLessThan(worth(s, 'rd', viewer));
  });

  it('two "End the run": still a wall', () => {
    expect(cost(board(C.kessleroid), 'hq')).toBe(Infinity);
  });

  it('a breaker that breaks them all: its price stands', () => {
    const s = board(C.envelopment);
    installProgramForTest(s, C.cleaver);
    const alone = structuredClone(s);
    alone.runner.rig.programs = alone.runner.rig.programs.filter(c => c.cardCode !== C.slap);
    expect(cost(alone, 'hq')).toBeLessThan(Infinity);
    expect(cost(s, 'hq')).toBe(cost(alone, 'hq'));
  });
});
