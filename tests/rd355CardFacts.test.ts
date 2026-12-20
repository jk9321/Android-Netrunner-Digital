import { describe, expect, it } from 'vitest';
import { GameState, getLegalActions } from '../src/core';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { HeuristicRunnerAI, readWriteFullShuffle } from '../src/ai/runnerAI';
import { giveCard, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

const WINDOW = '34077';
const RWS = '36022';
const UNITY = '30025';
const PALISADE = '30072';

/** Runs `body` with one fact taken off a card's entry, then puts it back. */
function without<K extends keyof (typeof CARDS)[string]>(code: string, key: K, body: () => void): void {
  const entry = CARDS[code] as Record<string, unknown>;
  const kept = entry[key as string];
  delete entry[key as string];
  try {
    body();
  } finally {
    entry[key as string] = kept;
  }
}

function withShare(hosted: number): { s: GameState; id: string } {
  const s = newGame();
  startRunnerTurn(s);
  const id = installProgramForTest(s, RWS);
  const share = s.runner.rig.programs.find(p => p.instanceId === id)!;
  share.hostedCards = s.runner.stack.splice(0, hosted);
  return { s, id };
}

describe('Read-Write Share: the full-host shuffle reads its entry (CardAI shuffleWhenFull)', () => {
  it('its entry states its limit of 4', () => {
    expect(CARDS[RWS]?.shuffleWhenFull).toEqual({ hosts: 4 });
  });

  it('full, the shuffle is offered; without the fact, not', () => {
    const { s, id } = withShare(4);
    const legal = getLegalActions(s, 'runner');
    expect(readWriteFullShuffle(s, legal)).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: id });
    without(RWS, 'shuffleWhenFull', () => expect(readWriteFullShuffle(s, legal)).toBeUndefined());
  });

  it('the limit is read from the fact, not a 4 in the decision code', () => {
    const { s, id } = withShare(2);
    const legal = getLegalActions(s, 'runner');
    expect(readWriteFullShuffle(s, legal)).toBeUndefined();
    const entry = CARDS[RWS]!;
    const kept = entry.shuffleWhenFull;
    entry.shuffleWhenFull = { hosts: 2 };
    try {
      expect(readWriteFullShuffle(s, legal)).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: id });
    } finally {
      entry.shuffleWhenFull = kept;
    }
  });
});

describe('Window of Opportunity: its install is answered before its run is priced (CardAI runAfterOwnPrompts)', () => {
  it('its entry states it', () => {
    expect(CARDS[WINDOW]?.runAfterOwnPrompts).toBe(true);
  });

  it("the play's score reads the fact: without it the play is priced another way", () => {
    const s = newGame(3);
    startRunnerTurn(s);
    s.corp.servers.hq.ice = [];
    installIceForTest(s, PALISADE, 'hq', true);
    s.runner.credits = 6;
    const w = giveCard(s, 'runner', WINDOW);
    giveCard(s, 'runner', UNITY);
    const score = () => {
      const agent = createAgent('runner', 'normal') as HeuristicRunnerAI;
      const ranked = agent.rankMainActions(structuredClone(s));
      return ranked.find(r => r.action.type === 'PLAY_OPERATION_OR_EVENT' && r.action.cardInstanceId === w)?.score;
    };
    const withFact = score();
    expect(withFact).toBeDefined();
    expect(score()).toBe(withFact); // the same on a second ask: the difference below is the fact's
    let withoutFact: number | undefined;
    without(WINDOW, 'runAfterOwnPrompts', () => (withoutFact = score()));
    expect(withoutFact).toBeDefined();
    expect(withFact).not.toBe(withoutFact);
  });
});
