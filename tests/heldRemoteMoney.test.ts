/**
 * On a run that takes from HQ, the Corp passes a rez that would spend the money holding its agenda's remote this turn.
 *   6.4.3, 6.9.2b: the Corp may rez the approached ice, paying its cost; 6.9.2c: unrezzed ice is passed.
 *   5.7.1f-g: the Runner takes another action, so may run again, while it has a click left.
 * Board: the Corp at 6 credits, an agenda behind a facedown Ballista (5 to rez, the Runner has no killer) and an agenda in
 * HQ behind a facedown Palisade (3 to rez, Cleaver passes it for 1). A saved game: Anemone on HQ (2 net damage when
 * rezzed), the Runner tagged, a damage kill in HQ: that rez is not for HQ's agendas alone.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState, cardDef, createCardInstance, executeAction } from '../src/core';
import { serverHold } from '../src/ai/corp/hold';
import { reachablePoints } from '../src/ai/corp/pools';
import { rezCandidates } from '../src/ai/playout';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { stealWins } from '../src/ai/valueModel';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

const PALISADE = '30072', BALLISTA = '30062', CLEAVER = '30006', AGENDA = '30067', FILLER = '30075';

/** The run on HQ at Palisade's rez window; `edit` changes the board before the run starts. */
function board(edit: (s: GameState) => void = () => {}): GameState {
  const s = newGame(1);
  installIceForTest(s, PALISADE, 'hq', false);
  installIceForTest(s, BALLISTA, 'remote-1', false);
  s.corp.servers['remote-1'].root.push(createCardInstance(s, AGENDA));
  installProgramForTest(s, CLEAVER);
  s.corp.hq = [AGENDA, FILLER, FILLER, FILLER, FILLER].map(c => createCardInstance(s, c));
  startRunnerTurn(s);
  s.corp.credits = 6;
  s.runner.credits = 5;
  edit(s);
  const run = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
  return executeAction(run, { type: 'CONTINUE_RUN', player: 'runner' });
}
const answer = (s: GameState) => new SimpleCorpAI().chooseRez(s, rezCandidates(s, 'approach_ice'))?.type ?? 'pass';
const holds = (s: GameState, server: string, corpCredits: number) => serverHold(s, server, { when: 'restOfTurn', corpCredits }).holds;

describe("a rez on HQ that would spend the agenda remote's money", () => {
  it('is passed: the remote holds with 6 credits and not with 3', () => {
    const s = board();
    expect([cardDef(s.corp.servers.hq.ice[0]).title, holds(s, 'remote-1', 6), holds(s, 'remote-1', 3)]).toEqual(['Palisade', true, false]);
    expect(answer(s)).toBe('pass');
  });

  it.each<[string, (s: GameState) => void]>([
    ['8 credits pay for both', s => (s.corp.credits = 8)],
    ['the remote has no ice: nothing holds it', s => (s.corp.servers['remote-1'].ice = [])],
    ['the remote has no agenda', s => (s.corp.servers['remote-1'].root = [])],
    ['this is the last click: the remote is safe this turn', s => (s.runner.clicks = 1)],
    ["the steal in HQ would win the Runner the game", s => (s.runner.score = 5)],
  ])('is made when %s', (_, edit) => {
    expect(answer(board(edit))).toBe('REZ_CARD');
  });

  it('match point is read by the run itself (1.7.2a)', () => {
    const s = board(b => (b.runner.score = 5));
    expect(stealWins(s, reachablePoints(s))).toBe(true);
  });

  it('a saved game: Anemone on HQ is still rezzed for its own effect, though remote 2 then stops holding', () => {
    const s: GameState = JSON.parse(readFileSync('tests/fixtures/held-remote-anemone.json', 'utf8'));
    const ice = s.corp.servers.hq.ice.find(c => c.instanceId === 'inst-22')!;
    expect([cardDef(ice).title, s.corp.credits, holds(s, 'remote-2', 4), holds(s, 'remote-2', 1)]).toEqual(['Anemone', 4, true, false]);
    expect(answer(s)).toBe('REZ_CARD');
  });
});
