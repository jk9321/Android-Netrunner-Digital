/**
 * R-D 2f, parked (Jeff 2026-12-03, the R-51 card: "park it with a pin"; R-51 folded into tracker R-165, its trigger
 * widened). Brief runner-rework/briefs/rd-2f-which-credits.md, rev 0 recommendation and Pins.
 *
 * Rule 1.10.3c: the player paying a cost divides it among the sources allowed to pay it. Baker's redirect is a cost
 * "Spend credits only from stealth cards to pay this cost"; Touchstone (Stealth) may pay anything during a run. The AI
 * pays every cost in the engine's default order, which spends a run-usable card credit before the pool, so a break the
 * pool could cover takes Touchstone's last credit and Baker's redirect can no longer be paid.
 *
 * Board: Baker and Cleaver installed, Touchstone holding 1, a pool of 5; Palisade (barrier, End the run) rezzed on
 * Archives, which Cleaver breaks for 1. Offworld Office lies face up in Archives, so the AI breaks in (the walk does not
 * price Baker's redirect, the brief's D4: with Archives empty it lets Palisade end the run). The Runner uses Baker; both
 * sides are the Normal AI from there.
 */
import { describe, expect, it } from 'vitest';
import { GameState, activePrompt, createCardInstance, executeAction, findCardAnywhere } from '../src/core';
import { HeuristicCorpAI, createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

const BAKER = '36015', TOUCHSTONE = '36021', CLEAVER = '30006', PALISADE = '30072', OFFWORLD_OFFICE = '30067';
const T = 60_000;

function board() {
  const s = newGame(5);
  s.corp.hq = [];
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  const palisade = installIceForTest(s, PALISADE, 'archives', true);
  const baker = installProgramForTest(s, BAKER);
  installProgramForTest(s, CLEAVER);
  const t = createCardInstance(s, TOUCHSTONE);
  t.isRezzed = true;
  t.tokens = { credit: 1 };
  s.runner.rig.hardware.push(t);
  s.corp.archives.faceUp.push(createCardInstance(s, OFFWORLD_OFFICE));
  s.runner.credits = 5;
  startRunnerTurn(s);
  const r = executeAction(s, { type: 'USE_ABILITY', player: 'runner', cardInstanceId: baker, abilityIndex: 0 });
  return { s: r, palisade, baker, touchstone: t.instanceId };
}

/** Both Normal AIs play the run out; what happened to Palisade, Touchstone's credit and Baker's redirect offer. */
function playRun(s0: GameState, ids: { palisade: string; baker: string; touchstone: string }) {
  const g = new GameRunner(s0, { corp: new HeuristicCorpAI(), runner: createAgent('runner', 'normal') });
  let broke = false, touchstoneAfterBreak: number | undefined, poolAfterBreak: number | undefined, offered = false;
  for (let n = 0; n < 80 && g.state.activeRun; n++) {
    const p = activePrompt(g.state);
    if (p && 'source' in p && p.source?.instanceId === ids.baker) offered = true;
    if (!g.step()) break;
    const s = g.state;
    const a = g.last;
    if (!broke && a?.type === 'BREAK_SUBROUTINE' && s.activeRun?.encounter?.iceId === ids.palisade) {
      broke = true;
      touchstoneAfterBreak = findCardAnywhere(s, ids.touchstone)!.tokens.credit ?? 0;
      poolAfterBreak = s.runner.credits;
    }
  }
  return { broke, touchstoneAfterBreak, poolAfterBreak, offered, server: g.state.runsThisTurn[0]?.server };
}

describe('R-D 2f parked: Baker\'s stealth-only redirect and the default payment order (1.10.3c; tracker R-165, R-51)', () => {
  it("today: the AI breaks Palisade, the default order pays it from Touchstone's credit, and Baker's redirect is never offered", { timeout: T }, () => {
    const b = board();
    expect(b.s.activeRun).toMatchObject({ server: 'archives' });
    const r = playRun(b.s, b);
    expect(r.broke).toBe(true);
    expect(r.touchstoneAfterBreak).toBe(0);
    expect(r.poolAfterBreak).toBe(5);
    expect(r.offered).toBe(false);
  });

  // Passes once the Runner chooses the split (R-165): the pool pays the break, Touchstone's credit is kept for Baker.
  it.fails("parked (R-165): the break is paid from the pool, Touchstone's credit kept, so Baker's redirect is offered", { timeout: T }, () => {
    const b = board();
    const r = playRun(b.s, b);
    expect(r.broke).toBe(true);
    expect(r.touchstoneAfterBreak).toBe(1);
    expect(r.offered).toBe(true);
  });
});
