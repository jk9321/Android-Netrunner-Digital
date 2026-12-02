import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { GameState } from '../src/core';
import { cont, installCorpForTest, newGame, run, startRunnerTurn } from './helpers';

const BOREHOLE = '33123'; // Superdeep Borehole: trash cost 6; the Corp wins when its 6 bad publicity counters are gone

/** The Runner accessing a rezzed Superdeep Borehole with `left` counters in an open remote, holding `credits`. */
function atBorehole(left: number, credits: number): GameState {
  const s = newGame(3);
  s.corp.rd.push(...s.corp.hq.splice(0));
  const id = installCorpForTest(s, BOREHOLE, 'remote-1', true);
  s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!.tokens['bad-publicity'] = left;
  startRunnerTurn(s);
  s.runner.credits = credits;
  let t = run(s, 'remote-1');
  for (let i = 0; i < 10 && t.pendingPrompts[0]?.kind !== 'access_trash'; i++) t = cont(t);
  expect(t.pendingPrompts[0]?.kind).toBe('access_trash');
  return t;
}

describe('Parhelion AI: Superdeep Borehole (Corp review R1, 2026-12-02)', () => {
  // Priced as the game end by the counters left, not a flat 8: with 1 counter the Corp's next turn wins the game, so the
  // Runner pays the 6 even when it leaves it broke
  it('the Runner AI trashes a Borehole on 1 counter with 6 credits', () => {
    const s = atBorehole(1, 6);
    expect(createAgent('runner', 'normal').chooseAction(structuredClone(s))).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'access_trash', trash: true } });
  });
});
