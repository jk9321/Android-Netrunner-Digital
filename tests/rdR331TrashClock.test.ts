import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, GameState } from '../src/core';
import '../src/ai';
import { createAgent } from '../src/ai';
import { flatlineOdds, lifeGrip } from '../src/ai/effectValues';
import { corpCardValue } from '../src/ai/evaluate';
import { runOutcome } from '../src/ai/runner/read';
import { trashClockStep } from '../src/ai/accessPrices';
import { clearBuildTargets, flatlineWorth } from '../src/ai/valueModel';
import { giveCard, installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

/**
 * A trash's step on the damage clock (accessPrices.ts trashClockStep; registry V18): trashing an accessed HQ operation whose entry
 * states its own-turn damage (Measured Response, Complete Image) takes its hit off the clock, and the access trash pricer
 * (accessTrash) counts it; an installed damage card's worth is its entry's, which prices the damage already. Flatline: more
 * damage than cards in the grip (1.7.2b, 10.4.4); the hand size limit caps the grip the Runner ends its turn with (5.5.2a);
 * an accessed card with a trash cost can be trashed for it (7.1.5, 1.19.2).
 * Trace: netrunner-ai/runner-rework/r-d/r330/sure-kills-trace.md.
 */

const REAPER = '33107'; // installed: boardDamage (2 net damage as the Corp's turn begins, trashing itself)
const HEDGE_FUND = '30065';
const MR = '35078';
const SURE_GAMBLE = '30030';
const PALISADE = '30072';

beforeEach(() => clearBuildTargets());

/**
 * Game 12 of the R-322 100-game MR count (seed 1012), the Runner's turn 13, the access of its second HQ run: Measured
 * Response accessed in HQ ("pay 3 to trash"), the Runner on 4 credits, 0 clicks, 4 cards in the grip and a hand size
 * of 3 (Bumi's core damage), a successful run made this turn (the card's gate open). Kept, it flatlined the Runner.
 */
const game12 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r331/game12-t13-access.json', import.meta.url), 'utf8'));

/** The Runner's turn, an empty rig, `grip` Sure Gambles, iced centrals, no Corp hand. */
function board(grip: number, credits: number): GameState {
  const s = newGame(5);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.grip = [];
  s.runner.stack = [0, 1, 2, 3, 4, 5].map(() => createCardInstance(s, SURE_GAMBLE));
  for (let i = 0; i < grip; i++) giveCard(s, 'runner', SURE_GAMBLE);
  for (const z of ['hq', 'rd', 'archives']) installIceForTest(s, PALISADE, z, true);
  s.corp.rd.push(...s.corp.hq.splice(0));
  startRunnerTurn(s);
  s.runner.credits = credits;
  s.corp.credits = 10;
  return s;
}

describe('R-331: a trash takes its certain hit off the damage clock', () => {
  it('game 12: the Runner pays 3 to trash the Measured Response that would flatline it (beta: kept)', () => {
    const s = game12();
    const id = (s.pendingPrompts[0] as { cardInstanceId: string }).cardInstanceId;
    const mr = s.corp.hq.find(c => c.instanceId === id)!;
    // Kept: certain (4 meat on a grip capped at 3); trashed: the deck's chance alone
    expect(trashClockStep(structuredClone(s), mr)).toBeGreaterThan(0.9 * flatlineWorth(structuredClone(s)));
    const pick = createAgent('runner').chooseAction(structuredClone(s));
    expect(pick).toEqual(expect.objectContaining({ type: 'RESOLVE_PROMPT', choice: expect.objectContaining({ kind: 'access_trash', trash: true }) }));
  });

  it('a card that deals no damage moves nothing (Hedge Fund in HQ)', () => {
    const s = game12();
    const id = giveCard(s, 'corp', HEDGE_FUND);
    expect(trashClockStep(s, s.corp.hq.find(c => c.instanceId === id)!)).toBe(0);
  });

  it("an installed Reaper Function takes no step: its entry's worth already prices its damage (no double count)", () => {
    const s = board(1, 5);
    const id = installCorpForTest(s, REAPER, 'remote1', true);
    const reaper = s.corp.servers.remote1.root.find(c => c.instanceId === id)!;
    expect(flatlineOdds(structuredClone(s), lifeGrip(s, 1, false), false)).toBe(1);
    expect(trashClockStep(structuredClone(s), reaper, 1)).toBe(0);
    // corpCardValue reads the entry: 0.8 x damageWorth(2) at grip 1, most of a flatline
    expect(corpCardValue(reaper, structuredClone(s), 'runner', true)).toBeGreaterThan(0.7 * flatlineWorth(structuredClone(s)));
  });

  it("the planner's run board keeps the accessed HQ card, so its leaf reads the clock as it stands (the step is the answer's alone)", () => {
    const s = board(3, 5);
    s.runner.handSizeLimit = 3;
    s.runsThisTurn = [{ server: 'rd', successful: true }];
    const id = giveCard(s, 'corp', MR);
    s.corp.knownToRunner = [{ id, code: MR }];
    const o = runOutcome(structuredClone(s), 'hq');
    expect(o).not.toBeNull();
    expect(o!.after.corp.hq.map(c => c.instanceId)).toContain(id);
    expect(flatlineOdds(o!.after, lifeGrip(o!.after, 3, false), false)).toBe(flatlineOdds(structuredClone(s), lifeGrip(s, 3, false), false));
  });
});
