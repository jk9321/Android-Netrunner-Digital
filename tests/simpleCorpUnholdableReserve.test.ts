import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GameAction, GameState, actingSide, cardDef, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { createAgent } from '../src/ai';
import { lockRezCost } from '../src/ai/iceFit';
import { SIMPLE, SimpleCorpAI, creditFloor } from '../src/ai/simpleCorp';

// The money promised to the agenda's remote is what holding it over the Runner's next turn takes, and nothing where no
// money holds it. The board: The Basalt Spire behind Event Horizon, Maskirovka and two Biawak, all unrezzed, 12 credits,
// turn 18. The Runner's Mayfly gets through any rez; without it Maskirovka alone holds.
const REMOTE = 'remote-2';
const load = (): GameState => JSON.parse(readFileSync('tests/fixtures/unholdable-remote/basalt-spire-t18.json', 'utf8'));
const title = (s: GameState, a: GameAction): string => ('cardInstanceId' in a && a.cardInstanceId ? cardDef(findCardAnywhere(s, a.cardInstanceId)!).title : '');
const spire = (s: GameState) => s.corp.servers[REMOTE].root.find(c => cardDef(c).title === 'The Basalt Spire')!;
const withoutMayfly = (s: GameState) => {
  s.runner.rig.programs = s.runner.rig.programs.filter(c => cardDef(c).title !== 'Mayfly');
};

/** The board after the Corp's whole turn, the Runner passing. */
function corpTurn(s: GameState): GameState {
  const agent = createAgent('corp');
  const turn = s.turnNumber;
  for (let i = 0; i < 60 && s.turnNumber === turn && s.activePlayer === 'corp' && !s.winner; i++) {
    let a: GameAction;
    if (actingSide(s) === 'corp') {
      a = agent.chooseAction(s);
    } else {
      const legal = getLegalActions(s, 'runner');
      a = legal.find(x => x.type === 'PASS') ?? legal[0];
    }
    s = executeAction(s, a);
  }
  return s;
}

/** The Corp's answer to a run on R&D at the approach of its outer ice, Maskirovka (3 credits). */
function rezAtRd(s: GameState): string {
  s.corp.clicks = 0;
  s = executeAction(s, { type: 'END_TURN', player: 'corp' });
  for (let i = 0; i < 20 && !(s.activePlayer === 'runner' && !s.turnStep && !s.pendingPrompts.length); i++) {
    const legal = [...getLegalActions(s, 'runner'), ...getLegalActions(s, 'corp')];
    s = executeAction(s, legal.find(x => x.type === 'PASS' || x.type === 'START_TURN') ?? legal[0]);
  }
  s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
  // The identity's question as the run begins, then the Runner goes on
  for (let i = 0; i < 6 && s.priority?.holder !== 'corp'; i++) {
    const legal = getLegalActions(s, 'runner');
    s = executeAction(s, legal.find(a => a.type === 'CONTINUE_RUN' || a.type === 'PASS') ?? legal[0]);
  }
  const ice = s.corp.servers.rd.ice.at(-1)!;
  expect([cardDef(ice).title, s.priority?.step, s.priority?.holder]).toEqual(['Maskirovka', 'approach_ice', 'corp']);
  const rez = new SimpleCorpAI().chooseRez(s, [ice]);
  return rez ? title(s, rez) : 'pass';
}

describe('the money promised to an agenda remote no rez holds', () => {
  let s: GameState;
  beforeEach(() => {
    s = load();
  });

  it('is nothing: no rez set holds against Mayfly, whatever the Corp has', () => {
    for (const credits of [0, 12, 99]) {
      const b = structuredClone(s);
      b.corp.credits = credits;
      expect(lockRezCost(b, REMOTE)).toBe(Infinity);
      expect(creditFloor(b)).toBe(SIMPLE.floorMin);
    }
  });
  it("is the holding set's cost where one holds, also when the Corp can't pay it now", () => {
    withoutMayfly(s);
    for (const credits of [0, 3, 12]) {
      const b = structuredClone(s);
      b.corp.credits = credits;
      b.corp.clicks = 1;
      expect(lockRezCost(b, REMOTE)).toBe(3);
      expect(creditFloor(b)).toBe(3 + SIMPLE.floorAbove);
    }
  });
  it('turn 18: the agenda is advanced, the turn is not spent on a purge', () => {
    const pick = createAgent('corp').chooseAction(s);
    expect(`${pick.type} ${title(s, pick)}`).toBe('ADVANCE_CARD The Basalt Spire');
  }, 120_000);
  it('turn 19 from those counters, Seamless Launch drawn: wins that turn', () => {
    spire(s).advancementCounters = 3;
    s.turnNumber = 19;
    s.corp.credits = 11;
    s.corp.hq.push(...s.corp.rd.splice(s.corp.rd.findIndex(c => cardDef(c).title === 'Seamless Launch'), 1));
    const end = corpTurn(s);
    expect([end.winner, end.turnNumber]).toEqual(['corp', 19]);
  }, 120_000);
  it("R&D's outer ice is rezzed on a run there", () => {
    expect(rezAtRd(s)).toBe('Maskirovka');
  });
  it('but not with the money that does hold the remote', () => {
    withoutMayfly(s);
    s.corp.credits = 5;
    expect(rezAtRd(structuredClone(s))).toBe('pass');
    s.corp.credits = 6;
    expect(rezAtRd(s)).toBe('Maskirovka');
  });
});
