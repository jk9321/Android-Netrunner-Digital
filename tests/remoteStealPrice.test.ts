import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, createInitialGameState, executeAction, GameAction, GameState, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { stealChance } from '../src/ai/breachWorth';
import { flatlineOdds, threatReach } from '../src/ai/damageClock';
import { runOutcome } from '../src/ai/runner/read';
import { withPricing } from '../src/ai/pricing';
import { clearBuildTargets } from '../src/ai/valueModel';
import { giveCard, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

beforeEach(() => clearBuildTargets());

// Jeff's Ob game v Umbrella Supremacy (GitHub issue #160). These pin what the one remote steal price gives, and are no
// proof that the play is right.
const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-160.json', import.meta.url), 'utf8'));
const rezzes = (a: GameAction): boolean => a.type === 'REZ_CARD';
/** The game to `move`, then a run on remote 2 with its ice rezzed: what the Runner AI did in the run, and the points it took. */
function remoteRun(move: number): { done: string[]; stole: number } {
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  for (const m of (report.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
  s = { ...s, stops: { corp: 'ai', runner: 'ai' } };
  const score = s.runner.score;
  const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  s = executeAction(s, getLegalActions(s, 'runner').find(a => a.type === 'INITIATE_RUN' && a.targetServerId === 'remote-2')!);
  const done: string[] = [];
  for (let i = 0; i < 60 && !s.winner && (s.activeRun || s.pendingPrompts.length > 0); i++) {
    const side = getLegalActions(s, 'runner').length > 0 ? 'runner' : 'corp';
    const pick = (side === 'corp' && getLegalActions(s, 'corp').find(rezzes)) || agents[side].chooseAction(s);
    if (side === 'runner') done.push(pick.type);
    s = executeAction(s, pick);
  }
  return { done, stole: s.runner.score - score };
}

describe('a facedown remote card denies the remote share, counters or not (accessPrices.ts serverDeny)', () => {
  // The old turn 5 pin ("turns back") rested on a guess by the number of remotes, which the recorded games do not bear out
  it.each([['turn 5', 66], ['turn 7', 89]])('#160 %s: a run on remote 2 breaks Kessleroid and steals', (_, move) => {
    const { done, stole } = remoteRun(move);
    expect(done.filter(t => t === 'BREAK_SUBROUTINE')).toHaveLength(2);
    expect(stole).toBe(2);
  });
});

describe("the threat level weighs the Runner's own steal by its chance (damageClock.ts flatlineOdds)", () => {
  const MR = '35078';
  /** One point short of Measured Response's threat level 4 (rules 1.17.1a), with one click for a run on open R&D. */
  function board(): GameState {
    const s = newGame(5);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.grip = [];
    s.runner.stack = [0, 1, 2, 3, 4, 5].map(() => createCardInstance(s, '30030'));
    for (let i = 0; i < 3; i++) giveCard(s, 'runner', '30030');
    startRunnerTurn(s);
    for (let i = 0; i < 3; i++) giveCard(s, 'corp', MR);
    s.corp.credits = 10;
    s.runner.credits = 3;
    s.runner.score = 3;
    s.runner.clicks = 1;
    return s;
  }

  it('a run the line added: the danger is the sure steal\'s times the chance the breach gives it', () => {
    const root = board();
    inDecision(root, 'runner', () => {
      const after = runOutcome(root, 'rd')!.after;
      const sure = withPricing({ ownSteal: 1 }, () => flatlineOdds(after, 3, true));
      const none = withPricing({ ownSteal: 0 }, () => flatlineOdds(after, 3, true));
      const chance = stealChance(root, 'rd', 1);
      expect(chance).toBeGreaterThan(0);
      expect(chance).toBeLessThan(1);
      expect(sure).toBeGreaterThan(none);
      expect(flatlineOdds(after, 3, true)).toBeCloseTo(none + chance * (sure - none), 9);
    });
  });

  it('a real run this turn and none added: the steal that could still come carries its own danger, so none is charged here', () => {
    const root = { ...board(), runsThisTurn: [{ server: 'rd', successful: true }] };
    inDecision(root, 'runner', () => {
      expect(withPricing({ ownSteal: 1 }, () => flatlineOdds(root, 3, true))).toBeGreaterThan(0);
      expect(flatlineOdds(root, 3, true)).toBe(withPricing({ ownSteal: 0 }, () => flatlineOdds(root, 3, true)));
      expect(flatlineOdds(root, 3, true)).toBe(0);
    });
  });

  it("the Corp's own score can take the threat to 4: the whole danger stays, with no steal needed", () => {
    const s = board();
    s.runner.score = 0;
    s.corp.score = 3;
    const card = createCardInstance(s, '30067'); // Offworld Office, facedown with 3 counters: the Corp scores it next turn
    card.advancementCounters = 3;
    s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [], root: [card] };
    const root = { ...s, runsThisTurn: [{ server: 'rd', successful: true }] };
    inDecision(root, 'runner', () => {
      const whole = withPricing({ ownSteal: 7 }, () => flatlineOdds(root, 3, true));
      expect(threatReach(root)).toBeGreaterThanOrEqual(4);
      expect(whole).toBeGreaterThan(0);
      expect(flatlineOdds(root, 3, true)).toBe(whole);
    });
  });

  it('a steal of more points is never likelier than one of fewer', () => {
    const root = board();
    inDecision(root, 'runner', () => expect(stealChance(root, 'rd', 2)).toBeLessThanOrEqual(stealChance(root, 'rd', 1)));
  });
});
