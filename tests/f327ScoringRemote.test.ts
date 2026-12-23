import { describe, expect, it } from 'vitest';
import { agendaRemote, nextAgendaRemote, scoringRemoteNow } from '../src/ai/board';
import { cardDef, createCardInstance, GameState, ServerState } from '../src/core';
import { newGame } from './helpers';

/**
 * The scoring remote's two questions over one list and one sort (board.ts): where the Corp is scoring now (the Corp's
 * rules, scoringRemoteNow) and where the next agenda goes (the ice's stake, nextAgendaRemote). A remote root holds one
 * agenda or asset and any number of upgrades (rules 3.3.1, 4.6.6e).
 */
const PALISADE = '30072';
const OFFWORLD_OFFICE = '30067';

function remote(s: GameState, n: number, ice: number, root: ServerState['root']): void {
  s.corp.servers[`remote-${n}`] = {
    id: `remote-${n}`,
    name: `Remote Server ${n}`,
    isRemote: true,
    ice: Array.from({ length: ice }, () => createCardInstance(s, PALISADE)),
    root,
  };
}
const asset = (s: GameState) => {
  const c = s.corp.rd.find(x => cardDef(x).type_code === 'asset');
  if (!c) throw new Error('no asset in the test deck');
  return c;
};

describe('F327: the scoring remote, two questions', () => {
  it("an installed agenda's 1-ice remote is where the Corp scores now; the open 2-ice remote is where the next agenda goes", () => {
    const s = newGame();
    remote(s, 1, 1, [createCardInstance(s, OFFWORLD_OFFICE)]);
    remote(s, 2, 2, []);
    expect(scoringRemoteNow(s)?.id).toBe('remote-1');
    expect(nextAgendaRemote(s)?.id).toBe('remote-2');
  });

  it('with no iced remote, the rules take an open un-iced one and the stake has none', () => {
    const s = newGame();
    remote(s, 1, 0, []);
    expect(scoringRemoteNow(s)?.id).toBe('remote-1');
    expect(nextAgendaRemote(s)).toBeNull();
  });

  it("an advanced asset is not the rules' agenda remote; ties go to the lowest remote number", () => {
    const s = newGame();
    const advanced = { ...asset(s), advancementCounters: 1 };
    remote(s, 1, 1, []);
    remote(s, 2, 1, [advanced]);
    remote(s, 3, 1, []);
    expect(scoringRemoteNow(s)?.id).toBe('remote-1');
    // The stake leaves a root holding an asset out, unless an agenda waits in HQ (the asset form: held breaks the tie)
    expect(nextAgendaRemote(s)?.id).toBe('remote-1');
    expect(nextAgendaRemote(s, true)?.id).toBe('remote-2');
  });

  it('of two agenda remotes, the rules and the held remote name the same one: the first, though the second has more ice', () => {
    const s = newGame();
    remote(s, 1, 1, [createCardInstance(s, OFFWORLD_OFFICE)]);
    remote(s, 2, 2, [createCardInstance(s, OFFWORLD_OFFICE)]);
    expect(agendaRemote(s)?.id).toBe('remote-1');
    expect(scoringRemoteNow(s)?.id).toBe('remote-1');
  });

  it("an asset's remote is never the rules' open remote", () => {
    const s = newGame();
    remote(s, 1, 2, [asset(s)]);
    remote(s, 2, 0, []);
    expect(scoringRemoteNow(s)?.id).toBe('remote-2');
  });
});
