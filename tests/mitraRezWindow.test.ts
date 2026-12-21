/**
 * Mitra Aman's rez window. Card text (35056): "Whenever the Runner approaches a piece of ice protecting this server, you
 * may trash this upgrade. If you do, gain 3 credits and you may swap the ice being approached with a piece of ice from
 * Archives or HQ."
 * Rules (Comprehensive Rules v26.03): the approach condition is met at 6.9.2a, before that ice's own paid ability window
 * (6.9.2b). The computer Corp is asked for root cards at the server (6.9.4e past the last ice), after every ice approach
 * of the run, so it rezzes the card on its own turn (effectValues.ts firesOnIceApproach, rezTiming.ts rezAllowed) and not
 * during a run (runTimed).
 */
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, createCardInstance, executeAction, findCardAnywhere, getCardDefinition } from '../src/core';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { firesOnIceApproach, runTimed } from '../src/ai/effectValues';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

const MITRA = '35056';
const AGENDA = '35038';
const PALISADE = '30072';
const WHITESPACE = '30074';
const CLEAVER = '30006';

type Agent = { chooseRez?: (s: GameState, cards: CardInstance[]) => GameAction | null };
const agents = () => ({ corp: createAgent('corp') as unknown as Agent, runner: createAgent('runner', 'normal') });

/**
 * A remote with an agenda, Mitra Aman unrezzed and a rezzed Palisade, which the Runner's Cleaver breaks. HQ holds a
 * Whitespace (a code gate the Runner can't break: "lose 3 credits; end the run if the Runner has 6 or fewer").
 */
function board(): { s: GameState; mitra: string } {
  const s = newGame();
  installProgramForTest(s, CLEAVER);
  s.corp.hq = [createCardInstance(s, WHITESPACE)];
  installIceForTest(s, PALISADE, 'remote1');
  installCorpForTest(s, AGENDA, 'remote1');
  const mitra = installCorpForTest(s, MITRA, 'remote1');
  s.corp.credits = 0;
  s.runner.credits = 3;
  return { s, mitra };
}

/** One run on remote1 played by the Normal agents: the Corp's rezzes in the run, and the board as the run ends. */
function playRun(s: GameState) {
  startRunnerTurn(s);
  const st = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' });
  const { corp, runner } = agents();
  const rezzes: string[] = [];
  const orig = corp.chooseRez!.bind(corp);
  corp.chooseRez = (b, cards) => {
    const pick = orig(b, cards);
    if (pick?.type === 'REZ_CARD') rezzes.push(getCardDefinition(findCardAnywhere(b, pick.cardInstanceId)!.cardCode)!.title);
    return pick;
  };
  const g = new GameRunner(st, { corp: corp as never, runner });
  for (let i = 0; i < 200 && g.state.activeRun && !g.state.winner; i++) if (!g.step()) break;
  return { rezzes, state: g.state };
}

describe('Mitra Aman: rezzed on the Corp\'s turn, before the ice approach it fires on', () => {
  it('firesOnIceApproach: Mitra Aman only (its approach_ice trigger), and it is not runTimed; Manegarm, Anoetic Void and AMAZE are', () => {
    const s = newGame();
    const card = (code: string) => ({ ...s.corp.hq[0], cardCode: code });
    expect([firesOnIceApproach(card(MITRA)), runTimed(card(MITRA))]).toEqual([true, false]);
    for (const code of ['30042', '30050', '30058']) expect([firesOnIceApproach(card(code)), runTimed(card(code))], getCardDefinition(code)!.title).toEqual([false, true]);
    for (const code of [PALISADE, AGENDA]) expect(firesOnIceApproach(card(code))).toBe(false);
  });

  // F311: the Corp rezzes Mitra Aman on its own turn (simpleCorp.ts waitsForRun lets an ice-approach upgrade through; a
  // rez that costs nothing spends no floor), and never at the server, where every ice approach is behind it (the next test)
  it('F311: the Corp\'s turn: it rezzes Mitra Aman (rez cost 0) before the Runner\'s turn', { timeout: 120_000 }, () => {
    const { s, mitra } = board();
    const { corp, runner } = agents();
    const g = new GameRunner(s, { corp: corp as never, runner });
    for (let i = 0; i < 200 && g.state.activePlayer === 'corp' && !g.state.winner; i++) if (!g.step()) break;
    expect(g.state.activePlayer).toBe('runner');
    expect(findCardAnywhere(g.state, mitra)?.isRezzed).toBe(true);
  });

  it('a run on its server with it rezzed: it fires on the Palisade\'s approach (3 credits, the Whitespace swapped in and rezzed)', { timeout: 120_000 }, () => {
    const { s, mitra } = board();
    findCardAnywhere(s, mitra)!.isRezzed = true;
    const r = playRun(s);
    expect(r.state.corp.servers.remote1.root.some(c => c.instanceId === mitra)).toBe(false);
    expect(r.state.log.some(l => l.message.includes('Corp trashed Mitra Aman and gained 3'))).toBe(true);
    expect(r.state.corp.servers.remote1.ice.map(c => getCardDefinition(c.cardCode)?.title)).toEqual(['Whitespace']);
    expect(r.rezzes).toEqual(['Whitespace']);
  });

  it('F311: a run on its server with it unrezzed: not rezzed at the server (every ice approach is behind it)', { timeout: 120_000 }, () => {
    const { s, mitra } = board();
    const r = playRun(s);
    expect(r.rezzes).not.toContain('Mitra Aman');
    expect(findCardAnywhere(r.state, mitra)?.isRezzed ?? false).toBe(false);
  });
});
