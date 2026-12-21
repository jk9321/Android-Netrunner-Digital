/**
 * Counted scoring C2, plan.scoreInTwo (spec /mnt/project-files/netrunner-ai/redesign/spec-counted-scoring.md): when the
 * count says an agenda can be scored by the end of the Corp's next turn behind a server that holds in between, the Corp
 * plays that line (countedScore.ts scoreInTwoPick), keeps it in the agent's own memory, and finishes it next turn.
 * Stage 0b measured the forced two-turn half at +3.0 ± 1.8. Hand-built positions (System Gateway and Elevation cards)
 * shaped on the stage 0 misses (deal 1641 turn 7, deal 1681 turn 6): the recorded deals replay to other boards on
 * today's engine, so these are built from the stage 0 boards.
 *
 * Rules (Comprehensive Rules v26.03):
 *  - 1.17.3a "The Corp can only score an agenda that has advancement counters on it greater than or equal to its
 *    advancement requirement." 1.17.3b-c: the Corp may score it when it has priority in its own turn; scoring is not
 *    an action and costs no click.
 *  - 1.18.1 advancement counters are placed by advancing; 5.2.6f the basic action "[click], 1[credit]: Advance 1
 *    installed card"; 5.2.6a "[click]: Gain 1[credit]".
 *  - 8.5.11a the install cost of a piece of ice is 1 credit for each piece of ice already protecting the server.
 *  - 3.4.3a ice is rezzed when the Corp chooses, 6.9.2b as it is approached; 6.9.2c unrezzed ice is passed. So the hold
 *    is judged with the Corp's rez money as it ends its turn, against what the Runner could pay to break.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { knownIncome } from '../src/ai/nextTurnMoney';
import { installCorpForTest, newGame } from './helpers';

/** Corp turn 1 of a starter game with an empty HQ and the given credits (a copy). */
function corpMain(credits: number, clicks = 3): GameState {
  const s = structuredClone(newGame(1));
  s.corp.rd.push(...s.corp.hq.splice(0));
  s.corp.credits = credits;
  s.corp.clicks = clicks;
  return s;
}

describe('plan.scoreInTwo: the Corp scores over two turns when the count holds (1.17.3a, 1.18.1, 5.2.6f, 3.4.3a, 6.9.2b-c)', () => {

  it("next turn's income: the card entry's turnIncome of rezzed cards, a campaign no more than it holds", () => {
    const s = corpMain(4);
    const nico = installCorpForTest(s, '30037', 'remote-1', true); // Nico Campaign: when your turn begins, take 3 credits from this asset
    installCorpForTest(s, '35062', 'remote-2', true); // Public Access Plaza: when your turn begins, gain 1 credit
    installCorpForTest(s, '35062', 'remote-3'); // unrezzed: pays nothing
    const at = (id: string) => Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id)!;
    at(nico).tokens = { credit: 9 };
    expect(knownIncome(s)).toBe(4);
    at(nico).tokens = { credit: 2 };
    expect(knownIncome(s)).toBe(3);
  });

  it('each income card pays through its entry: Otto 2, Nico 3, Anthill 4 (no more than they hold), Public Access Plaza 1', () => {
    for (const [code, pays] of [['35040', 2], ['30037', 3], ['35072', 4], ['35062', 1]] as const) {
      const s = corpMain(4);
      const id = installCorpForTest(s, code, 'remote-1', true);
      const card = s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!;
      card.tokens = { credit: 9 };
      expect(knownIncome(s)).toBe(pays);
      card.tokens = { credit: 1 };
      expect(knownIncome(s)).toBe(1); // a campaign holding 1 pays 1; the Plaza pays 1 regardless
      card.isRezzed = false;
      expect(knownIncome(s)).toBe(0);
    }
  });
});

