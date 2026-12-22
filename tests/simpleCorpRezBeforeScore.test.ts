import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, executeAction, findCardAnywhere } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';

// The window before the turn begins (rule 5.6.1b): a rez there never gives up points the turn would score without it, by the
// cards the Corp holds (10.2.2b). Boards are recorded Standard games, just before the rez.
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/rez-before-score/${name}.json`, import.meta.url), 'utf8'));

/** The Corp's rezzes before the turn begins, and the points it scores by the end of its turn. */
function turn(start: GameState): { rezzed: string[]; scored: number; winner: GameState['winner'] } {
  const ai = new SimpleCorpAI({ search: false });
  const rezzed: string[] = [];
  let s = structuredClone(start);
  for (let i = 0; i < 60 && !s.winner && s.turnNumber === start.turnNumber && s.activePlayer === 'corp'; i++) {
    const a: GameAction = ai.chooseAction(s);
    if (a.type === 'REZ_CARD' && s.turnStep?.kind === 'corp_turn_start') rezzed.push(cardDef(findCardAnywhere(s, a.cardInstanceId)!).title);
    s = executeAction(s, a);
  }
  return { rezzed, scored: s.corp.score - start.corp.score, winner: s.winner };
}

describe('SimpleCorpAI: no rez before the turn that costs a score this turn', () => {
  it('Phật Gioan Baotixita (1 credit) waits when the last advance wins the game', () => {
    expect(turn(read('700968-276'))).toMatchObject({ rezzed: [], winner: 'corp' });
  });

  it('Wage Workers waits when its 2 credits are advances', () => {
    expect(turn(read('700363-184'))).toMatchObject({ rezzed: [], scored: 3 });
  });

  it('Nihilo Agent waits when it would remove the tag the score needs', () => {
    expect(turn(read('702131-82'))).toMatchObject({ rezzed: [], scored: 3 });
  });

  it('Spin Doctor waits when the turn scores more without it', () => {
    expect(turn(read('702115-147'))).toMatchObject({ rezzed: [], scored: 3 });
  });

  it('still rezzes when no score is lost', () => {
    const s = read('700363-184');
    s.corp.credits += 10;
    expect(turn(s)).toMatchObject({ rezzed: expect.arrayContaining(['Wage Workers']), scored: 3 });
  });
});
