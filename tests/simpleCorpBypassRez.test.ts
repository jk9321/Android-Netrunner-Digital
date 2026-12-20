import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { SIMPLE, SimpleCorpAI } from '../src/ai/simpleCorp';
import { giveCard, installIceForTest, newGame, startRunnerTurn } from './helpers';

// Old Corp untangle step 4c: the old counted rez passed ice the run bypasses once rezzed unless the card has an effect of
// its own on rez (CardAI rezEffect); the Simple Corp reads the same (SIMPLE.bypassRez). Rules 6.5.8a (a bypassed ice's
// subroutines don't resolve), 6.9.2b (the rez window at approach). S-Dobrado 34012: "Run a central server. The first time
// you encounter a piece of ice during that run, bypass it." Ping 30055: "When you rez this ice during a run against this
// server, give the Runner 1 tag."
const PALISADE = '30072';
const PING = '30055';
const AGENDA = '30067';

/** S-Dobrado on HQ: the run at the approach of HQ's one unrezzed ice, an agenda in HQ, the Corp at $10. */
function board(ice: string): GameState {
  const s0 = newGame();
  installIceForTest(s0, ice, 'hq', false);
  startRunnerTurn(s0);
  s0.runner.credits = 5;
  const id = giveCard(s0, 'runner', '34012');
  const s = executeAction(s0, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id });
  const pick = getLegalActions(s, activePrompt(s)!.side).find(x => x.type === 'RESOLVE_PROMPT' && 'optionId' in x.choice && x.choice.optionId === 'hq')!;
  const started = executeAction(s, pick);
  // The Runner passes priority at the approach: the Corp's rez window (6.9.2b)
  const run = structuredClone(executeAction(started, getLegalActions(started, 'runner').find(a => a.type === 'CONTINUE_RUN')!));
  run.corp.hq = [createCardInstance(run, AGENDA)];
  run.corp.credits = 10;
  expect([run.activeRun?.phase, run.activeRun?.eventCode]).toEqual(['approach_ice', '34012']);
  return run;
}
const decide = (s: GameState, on: boolean): GameAction | null => {
  const saved = SIMPLE.bypassRez;
  SIMPLE.bypassRez = on;
  try {
    const b = structuredClone(s);
    return new SimpleCorpAI({ search: false }).chooseRez(b, [b.corp.servers.hq.ice[0]]);
  } finally {
    SIMPLE.bypassRez = saved;
  }
};
const iceId = (s: GameState) => s.corp.servers.hq.ice[0].instanceId;

describe('SimpleCorpAI does not rez ice the run bypasses (bypassRez)', () => {
  it('S-Dobrado on HQ: Palisade, bypassed once rezzed, is left unrezzed; v1 paid for it', () => {
    const s = board(PALISADE);
    expect(decide(s, true)).not.toMatchObject({ type: 'REZ_CARD', cardInstanceId: iceId(s) });
    expect(decide(s, false)).toMatchObject({ type: 'REZ_CARD', cardInstanceId: iceId(s) });
  });

  it("S-Dobrado on HQ: Ping is still rezzed for its tag on rez", () => {
    const s = board(PING);
    expect(decide(s, true)).toMatchObject({ type: 'REZ_CARD', cardInstanceId: iceId(s) });
  });
});
