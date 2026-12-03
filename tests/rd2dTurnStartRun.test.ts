/**
 * R-D 2d item 1 (R-33a; brief runner-rework/briefs/rd-2d-bypass-facts.md rev 1): Alarm Clock's turn-start run in the
 * Corp's next-turn walk. Alarm Clock (34078): "When your turn begins, you may run HQ. The first time you encounter a
 * piece of ice during that run, you may spend [click][click] to bypass it." Rules 5.7.1d (the Runner's turn formally
 * begins: "when your turn begins" abilities), 5.7.1f (then actions), 9.6.13 and 9.10.1 (the bypass is a delayed
 * conditional ability of the run). The walk offers the run only on a walk whose start comes before the Runner's turn
 * begins (Corp co-read D1; red team S1), at no click, with the turn's start money and the clicks' earnings after it
 * (Corp co-read D2, red team S2/M7: exact). The brute-force reference for it is tests/holdWalkReference.test.ts (HQ
 * servers with Alarm Clock).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, createCardInstance, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { serverHold, turnReach, walkBoard, walkIce, walkStart } from '../src/ai/corp/hold';
import { gatherRun } from '../src/ai/runner/walkView';
import { inDecision } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';
import { corpDecisionView } from '../src/ai/turnPlanner';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import '../src/ai';

const ALARM_CLOCK = '34078';
const withoutClock = (s: GameState): GameState => ({ ...s, runner: { ...s.runner, rig: { ...s.runner.rig, hardware: s.runner.rig.hardware.filter(c => c.cardCode !== ALARM_CLOCK) } } });
const corpHold = (s: GameState, server: string, when: 'runnerTurn' | 'restOfTurn' = 'runnerTurn') => {
  const view = s.activePlayer === 'corp' && !s.activeRun ? corpDecisionView(s) : s;
  return asSide('corp', () => inDecision(view, 'corp', () => serverHold(view, server, { when })));
};

/**
 * Human report-43, turn 14 (the R-D 2d due diligence board): HQ behind one rezzed Tatu-Bola, Alarm Clock in the rig and
 * no breaker for it. `corp`: the Corp's last main-phase board before the Runner's turn; `runner`: the Runner's first
 * board after Alarm Clock's run on HQ is over (its turn under way, no run, no prompt).
 */
function report43(): { corp: GameState; runner: GameState } {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-43.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  let corp: GameState | undefined;
  let ran = false;
  for (const move of report.moves as GameAction[]) {
    const main = !s.activeRun && !activePrompt(s) && !s.turnStep;
    if (s.turnNumber === 14 && s.activePlayer === 'corp' && main) corp = s;
    if (s.turnNumber === 14 && s.activeRun?.server === 'hq') ran = true;
    if (ran && s.activePlayer === 'runner' && main) return { corp: corp!, runner: s };
    s = executeAction(s, move);
  }
  throw new Error('report-43: turn 14 not reached');
}

describe('R-D 2d item 1: Alarm Clock\'s turn-start run (R-33a) in the Corp\'s next-turn walk', () => {
  const { corp, runner } = report43();

  it('report-43 T14: on the Corp\'s last board HQ does not hold (the turn-start run bypasses Tatu-Bola for 2 clicks)', { timeout: 60_000 }, () => {
    expect(corp.runner.rig.hardware.some(c => c.cardCode === ALARM_CLOCK)).toBe(true);
    expect(corpHold(corp, 'hq').holds).toBe(false);
  });

  it('report-43 T14 twin: the same board without Alarm Clock holds, need Infinity', { timeout: 60_000 }, () => {
    const h = corpHold(withoutClock(corp), 'hq');
    expect([h.holds, h.need]).toEqual([true, Infinity]);
  });

  // D1: the Runner's turn has begun, the run declined or over: a 'runnerTurn' question there offers no turn-start run
  it('report-43 T14, the Runner\'s board after the turn began: HQ holds, need Infinity (Corp co-read D1)', { timeout: 60_000 }, () => {
    expect([runner.activePlayer, runner.activeRun, runner.turnStep ?? null]).toEqual(['runner', null, null]);
    const h = corpHold(runner, 'hq');
    expect([h.holds, h.need]).toEqual([true, Infinity]);
  });

  // S1: the rest of the Runner's turn (the Corp's restOfTurn, the Runner's own planning gather) starts after 5.7.1d
  it('offers no turn-start run from the rest of a turn: the Corp\'s restOfTurn hold, the Runner\'s planning gather (red team S1)', { timeout: 60_000 }, () => {
    const h = corpHold(runner, 'hq', 'restOfTurn');
    expect([h.holds, h.need]).toEqual([true, Infinity]);
    const q = asSide('runner', () => inDecision(runner, 'runner', () => gatherRun(runner, 'hq')));
    expect(typeof q).toBe('object');
    expect(typeof q === 'object' && q.board.turnStart).toBeUndefined();
    const start = walkStart(corp, true, false);
    const board = asSide('corp', () => inDecision(corp, 'corp', () => walkBoard(corp, start, [{ server: 'hq', ice: walkIce(corp, start, corp.corp.servers.hq.ice) }])));
    expect(board.turnStart).toBeUndefined();
  });
});

/**
 * A small board (the V-C hunt's shape, tests/exploitPins.test.ts): HQ with Sleipnir (code gate, rezzed) outermost, the
 * Runner with Cleaver only (no code gate breaker) and Alarm Clock; remote1 one rezzed Palisade (Cleaver breaks it).
 * `inner`: a rezzed Palisade inside Sleipnir on HQ too (Cleaver breaks its subroutine for 2 credits at strength 3).
 */
function small(opts: { credits: number; inner?: boolean; clock?: boolean }): GameState {
  const s = newGame(5);
  s.activePlayer = 'corp';
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  installProgramForTest(s, '30006');
  if (opts.clock !== false) s.runner.rig.hardware.push(Object.assign(createCardInstance(s, ALARM_CLOCK), { isRezzed: true }));
  s.runner.credits = opts.credits;
  s.runner.maxClicks = 4;
  s.runner.tags = 0;
  s.corp.credits = 0;
  s.corp.servers.hq = { ...s.corp.servers.hq, ice: [] };
  if (opts.inner) installIceForTest(s, '30072', 'hq', true);
  installIceForTest(s, '36030', 'hq', true);
  installIceForTest(s, '30072', 'remote1', true);
  return s;
}
const reach = (s: GameState, servers: string[]) => asSide('corp', () => inDecision(s, 'corp', () => turnReach(s, servers, servers.map(() => [])).reaches));

describe('R-D 2d item 1: where the turn-start run is offered, and its money', () => {
  it('HQ first: reached; without Alarm Clock: not', () => {
    expect(reach(small({ credits: 5 }), ['hq'])).toBe(true);
    expect(reach(small({ credits: 5, clock: false }), ['hq'])).toBe(false);
  });

  it('HQ after remote1: no turn-start run there (it is the turn\'s first run, 5.7.1d before 5.7.1f); HQ then remote1: both', () => {
    const s = small({ credits: 5 });
    expect(reach(s, ['remote1'])).toBe(true);
    expect(reach(s, ['remote1', 'hq'])).toBe(false);
    expect(reach(s, ['hq', 'remote1'])).toBe(true);
  });

  it('a second HQ run carries no bypass (the use is the turn-start run\'s only, 9.10.1)', () => {
    expect(reach(small({ credits: 5 }), ['hq', 'hq'])).toBe(false);
  });

  it('the run is made with the turn\'s start money: 0 credits and Palisade inside Sleipnir holds, though 2 clicks could earn its 2 (D2, exact)', () => {
    // The turn-start run comes before any action (5.7.1f): with 0 credits it cannot pay Cleaver's 2 at Palisade; its
    // bypass leaves 2 clicks, whose 2 credits come only after it. Then no run gets past Sleipnir.
    expect(reach(small({ credits: 0, inner: true }), ['hq'])).toBe(false);
    expect(reach(small({ credits: 2, inner: true }), ['hq'])).toBe(true);
  });

  it('is offered in the paid ability window before the Runner\'s turn begins (5.7.1b), not once the turn has begun', () => {
    const s = small({ credits: 5 });
    startRunnerTurn(s);
    expect(reach({ ...s, turnStep: { kind: 'runner_turn_start' } }, ['hq'])).toBe(true);
    expect(reach({ ...s, turnStep: null }, ['hq'])).toBe(false);
  });
});
