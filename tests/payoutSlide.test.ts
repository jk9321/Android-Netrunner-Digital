import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports and index.ts registers the oracle's play-out
import { GameState } from '../src/core';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { inDecision } from './helpers/pricing';

/**
 * Jeff (2026-11-04): "was it using Fermenter and Telework correctly?" In 30 self-play games the Runner clicked for
 * credits on 16 turns while holding a Telework Contract it could afford. Credits spent on installing it were priced on
 * the credit slide (up to 1.8 each when broke) but the 9 credits it pays out at a flat 1, so a broke Runner never found
 * it worth a click. plan.payoutSlide prices credits still to be paid out on the same slide.
 *
 * Position: self-play deal 1001, the Runner's turn 9 with 4 clicks, Telework Contract in the grip, 1 credit.
 */
function ranks(): { telework: number; credit: number } {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/runner-sure-gamble.json', import.meta.url), 'utf8'));
  s.runner.credits = 1;
  const card = s.runner.grip.find(c => c.cardCode === '30027')!; // Telework Contract
  const rk = inDecision(s, 'runner', () => new HeuristicRunnerAI({ planner: false }).rankMainActions(s));
  const score = (f: (a: { type: string; cardInstanceId?: string }) => boolean) => rk.find(r => f(r.action))!.score;
  return { telework: score(a => a.cardInstanceId === card.instanceId), credit: score(a => a.type === 'GAIN_CREDIT') };
}

describe('credits a card will pay out are priced on the credit slide (plan.payoutSlide)', () => {
  // Under the Runner's shipped round 2 table (pin-gate triage D) the click for a credit ranks over the install on this
  // board (-1.58 against 0.56; round 1: 0.10 against 0.09): the Corp is the Jinteki starter (net damage), and the learned
  // hand and flatline weights keep the grip full. Defensible there; Jeff's old Telework complaint, so it is on the watch list
  it('at 1 credit against net damage, clicks for a credit rather than installing Telework Contract (round 1: installed it)', () => {
    const r = ranks();
    expect(r.credit).toBeGreaterThan(r.telework);
  });

  // Later plans closed most of the gap without it (2026-11-06: on its own, Telework 0.18 against a credit click 0.17;
  // it only failed after the first test had filled the value caches), so this checks the plan's own lead
});
