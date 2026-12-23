import { describe, expect, it } from 'vitest';
import { GameAction, GameState, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame } from './helpers';

// Seamless Launch (30040: "Place 2 advancement counters on 1 installed card that you did not install this turn") is
// proposed only where the counters are worth something (effectValues.ts placedCounterWorth), whatever the engine allows as
// a target (rule 1.18.3 limits advancing, not placing).
const SEAMLESS = '30040';
const PALISADE = '30072'; // does nothing with counters
const PHAROS = '30063'; // +5 strength at 3 counters
const CLEAVER = '30006'; // breaks both, so what the ice costs to break counts

function board(ice: string): { s: GameState; seamless: string } {
  const s = newGame();
  for (const v of Object.values(s.corp.servers)) v.ice = [];
  s.corp.hq = [];
  s.turnNumber = 5;
  s.corp.credits = 12;
  installIceForTest(s, ice, 'hq');
  installIceForTest(s, ice, 'rd');
  installProgramForTest(s, CLEAVER);
  const seamless = createCardInstance(s, SEAMLESS);
  s.corp.hq.push(seamless);
  return { s, seamless: seamless.instanceId };
}

/** The rules' own actions for the rest of the turn. */
function turn(start: GameState): GameAction[] {
  const ai = new SimpleCorpAI({ search: false });
  const actions: GameAction[] = [];
  for (let s = structuredClone(start); s.activePlayer === 'corp' && actions.length < 20; s = executeAction(s, actions[actions.length - 1])) actions.push(ai.chooseAction(s));
  return actions;
}

describe('SimpleCorpAI: a placed counter counts only where it is worth something', () => {
  it('keeps Seamless Launch when only ice that does nothing with counters is installed', () => {
    const { s, seamless } = board(PALISADE);
    expect(turn(s)).not.toContainEqual(expect.objectContaining({ cardInstanceId: seamless }));
  });

  it('still plays it on ice whose counters do something', () => {
    const { s, seamless } = board(PHAROS);
    expect(turn(s)).toContainEqual(expect.objectContaining({ type: 'PLAY_OPERATION_OR_EVENT', cardInstanceId: seamless }));
  });

  it('still plays it on an installed agenda', () => {
    const { s, seamless } = board(PALISADE);
    installIceForTest(s, PALISADE, 'remote-9');
    installCorpForTest(s, '30067', 'remote-9');
    expect(turn(s)).toContainEqual(expect.objectContaining({ type: 'PLAY_OPERATION_OR_EVENT', cardInstanceId: seamless }));
  });
});

describe('SimpleCorpAI: an agenda in HQ is not spent for an effect that does not score', () => {
  const SLASH_AND_BURN = '34057'; // [click], 1 credit, reveal and trash this agenda from HQ: 2 counters on a card you can advance

  function withSlashAndBurn(): { s: GameState; agenda: string } {
    const { s } = board(PHAROS);
    const agenda = createCardInstance(s, SLASH_AND_BURN);
    s.corp.hq = [agenda];
    s.corp.clicks = 1;
    return { s, agenda: agenda.instanceId };
  }

  it('keeps it when only ice could take the counters, even where they are worth something', () => {
    const { s, agenda } = withSlashAndBurn();
    expect(getLegalActions(s, 'corp')).toContainEqual(expect.objectContaining({ type: 'USE_ABILITY', cardInstanceId: agenda }));
    expect(turn(s)).not.toContainEqual(expect.objectContaining({ type: 'USE_ABILITY', cardInstanceId: agenda }));
  });

  it('still spends it to score an installed agenda this turn', () => {
    const { s, agenda } = withSlashAndBurn();
    const target = installCorpForTest(s, '30067', 'remote-9'); // Offworld Office, 4 to score
    s.corp.servers['remote-9'].root[0].advancementCounters = 2;
    const actions = turn(s);
    expect(actions[0]).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: agenda });
    expect(actions).toContainEqual(expect.objectContaining({ type: 'SCORE_AGENDA', cardInstanceId: target }));
  });
});
