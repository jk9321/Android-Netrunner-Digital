import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { HeuristicCorpAI, createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { stopReadings } from '../src/ai/corp/rez';
import { inDecision } from '../src/ai/handValues';
import { GameRunner } from '../src/ai/playout';
import { asSide } from '../src/ai/pricing';

/**
 * GitHub issue #101 (netrunner-ai/bug-reports/issue-101-triage.md; tracker F251). Jeff's game, T3: Epiphany Analytica
 * installed Next Big Thing over Superconducting Hub in remote-4 (moves 47-49; the old card trashed facedown, rules 8.5.6a,
 * 8.5.7), the Runner ran iceless Archives (51) and stole Hub (7.3.2: facedown cards turned faceup on the breach; 7.4.1d:
 * every Archives card a candidate). Spin Doctor sat rezzed in remote-3 ("Remove this asset from the game: Shuffle up to 2
 * cards from Archives into R&D"), a paid ability the Corp may use in the window before the approach to the server
 * (6.9.4e), and the Corp passed at move 54: only cards with a stopper entry were fired, while Spin Doctor's `spent` worth
 * already credited the rescue. Its entry now states the use (cost removeSelf, effect shuffleArchives), priced by stopGain.
 * Move numbers index the fixture's moves (the board before that move).
 */

interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-101.json', import.meta.url), 'utf8'));
const SPIN_DOCTOR = '30053';
const HUB = 'inst-12'; // Superconducting Hub, in Archives facedown after move 49
const T = 120_000;

function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

/** The run on `target` from the board before move 51, played in the engine to the Corp's window before the approach (6.9.4e). */
function atApproach(target: string, edit: (s: GameState) => void = () => {}): GameState {
  const b = structuredClone(replayTo(51));
  edit(b);
  let s = executeAction(b, { type: 'INITIATE_RUN', player: 'runner', targetServerId: target });
  for (let i = 0; i < 40 && s.activeRun && !(s.activeRun.phase === 'approach_server' && s.priority?.holder === 'corp'); i++) {
    const p = activePrompt(s);
    const la = getLegalActions(s, p ? p.side : s.priority?.holder ?? 'runner');
    s = executeAction(s, la.find(x => x.type === 'CONTINUE_RUN') ?? la.find(x => x.type === 'PASS') ?? la[0]);
  }
  expect([s.activeRun?.server, s.activeRun?.phase, s.priority?.holder]).toEqual([target, 'approach_server', 'corp']);
  return s;
}

const spinReading = (s: GameState) =>
  asSide('corp', () => inDecision(s, 'corp', () => stopReadings(s))).find(r => r.action.type === 'USE_ABILITY' && findCardAnywhere(s, r.action.cardInstanceId)?.cardCode === SPIN_DOCTOR);

describe('issue #101: Spin Doctor fired before an Archives breach', () => {
  it('its entry states the use by the card text', () => {
    expect(CARDS[SPIN_DOCTOR]?.stopper).toEqual({ cost: { kind: 'removeSelf' }, effect: { kind: 'shuffleArchives', n: 2 }, where: 'any' });
  });

  it('move 54 (Jeff\'s board): the Corp fires Spin Doctor, shuffles Hub into R&D, and the Runner steals nothing', { timeout: T }, () => {
    const s = replayTo(54);
    expect([s.activeRun?.server, s.activeRun?.phase, s.priority?.holder]).toEqual(['archives', 'approach_server', 'corp']);
    expect(s.corp.archives.faceDown.map(c => c.instanceId)).toContain(HUB);
    expect(spinReading(s)?.fires).toBe(true);
    const gr = new GameRunner(structuredClone(s), { corp: new HeuristicCorpAI(), runner: createAgent('runner', 'normal') });
    gr.step();
    expect(gr.last).toMatchObject({ type: 'USE_ABILITY', player: 'corp' });
    expect(findCardAnywhere(s, (gr.last as { cardInstanceId: string }).cardInstanceId)?.cardCode).toBe(SPIN_DOCTOR);
    gr.step();
    expect(gr.last).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_cards' } });
    expect((gr.last as { choice: { cardInstanceIds: string[] } }).choice.cardInstanceIds).toContain(HUB);
    expect(gr.state.corp.rd.some(c => c.instanceId === HUB)).toBe(true);
    const score = gr.state.runner.score;
    for (let i = 0; i < 20 && gr.state.activeRun; i++) gr.step();
    expect(gr.state.activeRun).toBeFalsy();
    expect(gr.state.runner.score).toBe(score);
    expect(gr.state.runner.scoreArea.some(c => c.instanceId === HUB)).toBe(false);
  });

  // The use is priced (stopGain), not gated: it is kept when it rescues nothing on this run
  it('kept on an Archives run with no agenda there, and on HQ and R&D runs', { timeout: T }, () => {
    expect(spinReading(atApproach('archives', b => void (b.corp.archives.faceDown = [])))?.fires).toBe(false);
    expect(spinReading(atApproach('hq'))?.fires).toBe(false);
    expect(spinReading(atApproach('rd'))?.fires).toBe(false);
  });
});
