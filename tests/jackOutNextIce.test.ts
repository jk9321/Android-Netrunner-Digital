import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { overUnseen } from '../src/ai/iceCosts';
import { asSide } from '../src/ai/pricing';
import { gatherRun } from '../src/ai/runner/walkView';
import { endParts, outerIce, outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { runLine } from '../src/ai/runner/runLine';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { type GameState, getLegalActions } from '../src/core';

/**
 * At a jack-out window (6.1.5a, 6.9.4c) going on commits the Runner to the next ice only: behind it the Runner may jack
 * out again. So a jack-out saves the chance that the next unseen ice flatlines the Runner (9.8.7b, 10.4.4), and not the chance that
 * all the unseen ice ahead together does. Boards of recorded games, each at the Runner's choice in the movement phase.
 */
const boards = JSON.parse(readFileSync(new URL('./fixtures/jack-out-next-ice.json', import.meta.url), 'utf8')) as Record<string, GameState>;
const pick = (s: GameState) => createAgent('runner', 'normal').chooseAction(structuredClone(s)).type;
/** The chance the first `n` unseen ice ahead do more damage together than the grip holds. */
const kills = (s: GameState, n: number): number => {
  const view = runnerDecisionView(s);
  return asSide('runner', () => {
    const q = gatherRun(view, s.activeRun!.server);
    if (typeof q === 'string') throw new Error(q);
    return overUnseen(view, outsidePrice(view, q, {}).unknown.slice(0, n), t => (t > view.runner.grip.length ? 1 : 0));
  });
};

describe('the next unseen ice at a jack-out', () => {
  for (const name of ['48280720-96', '48300009-217'])
    it(`${name}: the next ice can kill at this hand, so the Runner jacks out`, () => {
      const s = boards[name];
      expect(getLegalActions(s, 'runner').some(a => a.type === 'CONTINUE_RUN')).toBe(true);
      expect(kills(s, 1)).toBeGreaterThan(0);
      expect(pick(s)).toBe('JACK_OUT');
    });

  for (const name of ['700682-195', '702250-154'])
    it(`${name}: only two unseen ice together can kill, so the Runner goes on`, () => {
      const s = boards[name];
      expect(getLegalActions(s, 'runner').some(a => a.type === 'JACK_OUT')).toBe(true);
      expect(kills(s, 1)).toBe(0);
      expect(kills(s, 2)).toBeGreaterThan(0);
      expect(pick(s)).toBe('CONTINUE_RUN');
    });

  it('only a jack-out before the first unseen ice saves it, and nothing but the killing chance', () => {
    const s = boards['48280720-96'];
    const view = runnerDecisionView(s);
    asSide('runner', () => {
      const q = gatherRun(view, s.activeRun!.server);
      if (typeof q === 'string') throw new Error(q);
      const outside = outsidePrice(view, q, {});
      const line = runLine(view, s.activeRun!.server);
      expect(line.end).toMatchObject({ kind: 'jack', short: true });
      const cost = (e: EndBoard) => endParts(view, q, {}, outside, q.pool, e).outside;
      const met: EndBoard = { ...line.end!, short: undefined };
      expect(cost(line.end!)).toBeLessThan(cost(met));
      const ice = s.corp.servers[q.server].ice.map(c => c.instanceId);
      for (const u of outside.unknown) expect(outerIce(view, q, outside).has(u.instanceId)).toBe(false);
      expect(ice.filter(i => outerIce(view, q, outside).has(i)).length).toBeGreaterThan(0);
      // At a grip no unseen ice can empty, the jack-out saves nothing
      const safe = { ...view, runner: { ...view.runner, grip: Array.from({ length: 30 }, () => view.runner.grip[0] ?? view.runner.stack[0]) } };
      expect(endParts(safe, q, {}, outside, q.pool, line.end!).outside).toBe(endParts(safe, q, {}, outside, q.pool, met).outside);
    });
  });
});
