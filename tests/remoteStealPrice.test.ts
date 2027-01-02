import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, GameState } from '../src/core';
import { serverValue } from '../src/ai/breachWorth';
import { asSide, P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { rootDeny } from '../src/ai/serverOdds';
import { clearBuildTargets } from '../src/ai/valueModel';
import { newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

beforeEach(() => clearBuildTargets());

/** A facedown card with `counters` in a remote with one facedown ice, at the start of a Runner turn. */
function board(counters = 0): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  const card = createCardInstance(s, '30067'); // Offworld Office
  card.advancementCounters = counters;
  s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [createCardInstance(s, '30072')], root: [card] };
  return s;
}
const card = (s: GameState) => s.corp.servers['remote-1'].root[0];

describe("a facedown remote card's deny share by who decides (serverOdds.ts rootDeny)", () => {
  it("unadvanced: the remote share in the Corp's own decision, the Runner it imagines included; the central share in the Runner's", () => {
    const s = board();
    inDecision(s, 'corp', () => {
      expect(rootDeny(card(s))).toBe(P(K.denyRemote));
      asSide('runner', () => expect(rootDeny(card(s))).toBe(P(K.denyRemote)));
    });
    inDecision(s, 'runner', () => {
      expect(rootDeny(card(s))).toBe(P(K.denyCentral));
      asSide('corp', () => expect(rootDeny(card(s))).toBe(P(K.denyCentral)));
    });
  });

  it('advanced: the remote share whoever decides', () => {
    const s = board(1);
    for (const side of ['corp', 'runner'] as const) inDecision(s, side, () => expect(rootDeny(card(s))).toBe(P(K.denyRemote)));
  });

  it("the remote is worth more to the Runner the Corp imagines than to the Runner itself", () => {
    const s = board();
    const worth = (side: 'corp' | 'runner') => inDecision(s, side, () => asSide('runner', () => serverValue(s, 'remote-1')));
    expect(worth('corp')).toBeGreaterThan(worth('runner'));
  });
});
