import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { builtBoard } from '../src/ai/boards';
import { asRanked, corpCandidates, plannerIntake } from '../src/ai/corp/candidates';
import { iceCount, scoringShort } from '../src/ai/corp/placement';
import { inDecision } from '../src/ai/handValues';
import { corpDecisionView } from '../src/ai/turnPlanner';

/**
 * Jeff's playtest #107 (netrunner-ai/playtests/report-107-review.md finding 1; tracker F279): the Corp stacked 5 ice on
 * its scoring remote while HQ and R&D kept 1 each, and the Runner won off R&D. The ice redirect sent every remote ice
 * to the scoring remote while it did not hold, as the card's only candidate. Since the corp gameplan fold an ice install
 * is offered at every server and the order's sections rank them (the scoring remote's ice first while it does not hold,
 * the 2-a-line cap letting HQ's in); the look-ahead weighs them. Rules: ice costs 1 credit per ice already protecting the
 * server (8.5.11a).
 * Move numbers index the fixture's moves (the board before that move).
 */
interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-107.json', import.meta.url), 'utf8'));

function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string; asNewRemote?: boolean };
const iceIn = (s: GameState, title: string): CardInstance => s.corp.hq.find(c => cardDef(c).title === title)!;
const newRemote = (s: GameState, card: CardInstance) =>
  getLegalActions(s, 'corp').find(a => a.type === 'INSTALL_CARD' && (a as Install).cardInstanceId === card.instanceId && (a as Install).asNewRemote) as Install;
const at = (card: CardInstance, server: string) => ({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: card.instanceId, targetServerId: server }) as unknown as Install;
const inCorp = <T>(s: GameState, f: (v: GameState) => T): T => {
  const v = corpDecisionView(s);
  return inDecision(v, 'corp', () => f(v));
};
/** The servers the order offers an install of `card` at. */
const offered = (s: GameState, card: CardInstance) =>
  inCorp(s, v => corpCandidates(v, getLegalActions(s, 'corp'), { held: null, freeExhausted: false })
    .filter(c => c.action.type === 'INSTALL_CARD' && (c.action as Install).cardInstanceId === card.instanceId)
    .map(c => (c.action as Install).targetServerId ?? 'new'));

describe('F279 (#107): ice is offered at every server, the scoring remote first while it does not hold', () => {
  it('T8 #123: Tatu-Bola is offered at HQ, R&D, remote-1 and more; remote-1 (short) is its first, in the scoringRemote section', () => {
    const s = replayTo(123);
    const tatu = iceIn(s, 'Tatu-Bola');
    expect(s.corp.hq.some(c => cardDef(c).title === 'Fujii Asset Retrieval')).toBe(true);
    inCorp(s, v => {
      expect(scoringShort(v)?.id).toBe('remote-1');
      expect(iceCount(v, at(tatu, 'remote-1'), tatu, builtBoard(v, at(tatu, 'remote-1')))?.improves).toBe(false);
      expect(iceCount(v, at(tatu, 'hq'), tatu, builtBoard(v, at(tatu, 'hq')))?.staked).toBe(true);
    });
    expect(offered(s, tatu)).toEqual(expect.arrayContaining(['hq', 'rd', 'remote-1', 'new']));
    const first = inCorp(s, v => corpCandidates(v, getLegalActions(s, 'corp'), { held: null, freeExhausted: false })).find(c => c.card === tatu.instanceId);
    expect(first).toMatchObject({ section: 'scoringRemote', action: { targetServerId: 'remote-1' } });
    expect(newRemote(s, tatu)).toBeDefined();
  });

  it("T8 #123: the planner's intake takes ice at remote-1 and at HQ (the 2-a-line cap), and money joins in its slot", () => {
    const s = replayTo(123);
    const list = inCorp(s, v => asRanked(v, corpCandidates(v, getLegalActions(s, 'corp'), { held: null, freeExhausted: false })));
    const server = (c: { action: GameAction }) => (c.action.type === 'INSTALL_CARD' ? (c.action as Install).targetServerId : undefined);
    const four = plannerIntake(list, 4);
    expect(four.picked.map(server)).toEqual(expect.arrayContaining(['hq', 'remote-1']));
    const money = four.picked.filter(c => four.slots.get(c) === 'money');
    expect(money.map(c => c.action.type)).toContain('GAIN_CREDIT');
  });

  it('T5 #52: Boto, which makes remote-1 hold, is the first ice in the order (the scoringRemote section), with HQ and R&D offered behind it', () => {
    const s = replayTo(52);
    const boto = iceIn(s, 'Boto');
    const order = inCorp(s, v => corpCandidates(v, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }))
      .filter(c => c.card === boto.instanceId);
    expect(order[0]).toMatchObject({ line: 2, section: 'scoringRemote', action: { targetServerId: 'remote-1' } });
    expect(order.map(c => (c.action as Install).targetServerId)).toEqual(expect.arrayContaining(['hq', 'rd']));
  });

  // Since the Corp's steal odds read the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices) and its run
  // gate the Runner's view (an unknown ice at its own price, the facedown card at its agenda read): Send a Message on
  // remote-1 behind the unrezzed Attini (no end-the-run) reads 0.383 stolen next turn (the Runner prices the unknown ice at
  // 1.5 credits against a 27% agenda read; was 0.045 while Attini read as a wall), so the Corp draws (look-ahead: draw
  // -5.05, install -5.76) and keeps building money. Since the gate prices the unknown ice as the Runner's walk does
  // (runs.ts unknownIcePrice: 1.5 credits and 11.8 damage risk at the 3-card grip) the gate closes (0.038), and with the
  // Runner's next-turn money read (nextTurnMoney.ts runnerMoney) the Corp installs it: the Normal Runner did not run it in
  // the played-out turns, Attini unrezzed or rezzed (scripts/gameplan/attini-turn.ts); stealOddsTank pins the gate
  // R-396 (an agenda's damage as it is scored counts on the damage clock only when the Corp can score it): the pick moves
  // to a draw (recorded as found, not traced). Installed, the played-out turns (attini-turn.ts) still see the Runner run
  // Archives and HQ, not remote-1. With the run gate on the Runner's own breach worth (effectValues.ts runnerBreachWorth)
  // the Corp draws too: remote-1 reads 0.038 stolen either way, and the install and the draw are a near tie (one reply
  // sample of four flips it, -9.09)
  it('T2 #12: the Normal Corp draws (R-396; it put Send a Message behind the unrezzed Attini before)', () => {
    const pick = createAgent('corp', 'normal').chooseAction(structuredClone(replayTo(12)));
    expect(pick).toMatchObject({ type: 'DRAW_CARD' });
  }, 240_000);
});
