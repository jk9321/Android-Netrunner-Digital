import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { coreSlotWorth, coreStep } from '../src/ai/effectValues';
import { sideStrength } from '../src/ai/evaluate';
import { asSide, withPricing } from '../src/ai/pricing';
import { runOutcome } from '../src/ai/runner/read';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { flatlineWorth } from '../src/ai/valueModel';
import { tuning } from '../src/ai/synergy';
import { GameAction, GameState, createInitialGameState, executeAction, maxHandSize } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Core damage has one price (effectValues.ts coreStep), the board's own step on the Runner's side (evaluate.ts
 * sideStrength): the lost hand slots, the grip at the lower hand size and the damage clock there (rule 5.5.3b: core
 * damage lowers the maximum hand size for the rest of the game; rule 1.7.2b: the cards over it are discarded at the end
 * of the turn). The walk, the ice and access subroutine prices and the card entries read it. Issue #120 move 203: at 3
 * core damage (hand size 2), 2 tags, no click left after the run, the Runner ran a rezzed Jaguarundi.
 */
const boardAt = (move: number): GameState => {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-120.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  for (const m of (report.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
  return s;
};
/** The run's end board at `grip` cards: no click left, Jaguarundi's 2 tags taken. */
const endAt = (s: GameState, grip: number): GameState => {
  const e = structuredClone(s);
  e.runner.clicks = 0;
  e.runner.tags += 2;
  e.runner.grip = e.runner.grip.slice(0, grip);
  return e;
};
/** `s` with `k` more core damage: the hand size the AI reads moves with it, as the engine syncs it (cardEffects.ts syncDerivedStats). */
const withCoreDamage = (s: GameState, k: number): GameState => ({ ...s, runner: { ...s.runner, coreDamage: s.runner.coreDamage + k, handSizeLimit: s.runner.handSizeLimit - k } });
/**
 * `fn` with the flat punisher read (plan.tagUseWorth off). Priced by its tag use, a damage punisher's worth moves with the
 * hand size too (tagUseWorth's damage and core damage): a step of the board's tag clock that coreStep leaves out (open
 * item for the R-D co-read of the Behold! fix; #120's board has 2 tags and the Corp's punishers).
 */
const flatTags = (fn: () => void) => {
  const was = tuning.plan.tagUseWorth;
  tuning.plan.tagUseWorth = false;
  try {
    fn();
  } finally {
    tuning.plan.tagUseWorth = was;
  }
};
const runnerSide = (s: GameState, k: number) => sideStrength(s, 'runner', 'runner') - sideStrength(withCoreDamage(s, k), 'runner', 'runner');

describe('core damage: one price, the board\'s step (rules 5.5.3b, 1.7.2b; #120 move 203)', () => {
  it('the walk\'s price of a core damage is the board\'s step on the Runner\'s side', () => {
    flatTags(() => asSide('runner', () => withPricing({}, () => {
      const view = runnerDecisionView(structuredClone(boardAt(203)));
      expect(view.runner.coreDamage).toBe(3);
      expect(view.runner.handSizeLimit).toBe(2);
      // At the hand size or under it: the slot (the clock reads no damage the Corp can deal on this board)
      const small = endAt(view, 2);
      expect(coreStep(small, 1)).toBeCloseTo(runnerSide(small, 1), 6);
      expect(coreStep(small, 1)).toBeCloseTo(coreSlotWorth(small), 2);
      // Over the lower hand size: the card it discards at the end of the turn is priced too (the board at 1 core damage, so
      // the cards over the limit are past the first few the hand prices as life whatever the limit: evaluate.ts handValue)
      const full = endAt(view, 5);
      full.runner.coreDamage = 1;
      full.runner.handSizeLimit = maxHandSize(full, 'runner');
      expect(full.runner.handSizeLimit).toBe(4);
      expect(coreStep(full, 1)).toBeCloseTo(runnerSide(full, 1), 6);
      expect(coreStep(full, 1)).toBeGreaterThan(coreStep(small, 1) + 0.5);
      // Past 0: the lost game at the discard step
      expect(coreStep(small, 3)).toBe(flatlineWorth(small));
    })));
  }, 60_000);

  it('the hand size the AI reads is the engine\'s on every board it reads: engine boards (mid-run and mid-prompt too), and the run leaf it builds', () => {
    // The engine syncs runner.handSizeLimit from maxHandSize after every action (cardEffects.ts syncDerivedStats)
    const s = boardAt(203);
    expect(s.runner.handSizeLimit).toBe(maxHandSize(s, 'runner'));
    // Every board of #120, those mid-run or with a prompt pending after core damage too (Jaguarundi's in a run, move 205;
    // Élivágar Bifurcation's prompt after it, move 217): the engine syncs at the end of each action (gameEngine.ts
    // executeAction), so the field lags only inside one, where no AI read runs
    const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-120.json', import.meta.url), 'utf8'));
    let b: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) b = { ...b, stops: report.startStops };
    const mid: number[] = [];
    (report.moves as GameAction[]).forEach((m, i) => {
      const core = b.runner.coreDamage;
      b = executeAction(b, m);
      expect(b.runner.handSizeLimit).toBe(maxHandSize(b, 'runner'));
      if (b.runner.coreDamage > core && (b.pendingPrompts.length > 0 || b.activeRun)) mid.push(i);
    });
    expect(mid).toEqual(expect.arrayContaining([205, 217]));
    // runner/read.ts runOutcome raises the core damage and lowers the hand size together
    const out = runOutcome(structuredClone(s), 'remote-6');
    expect(out!.after.runner.handSizeLimit).toBe(maxHandSize(out!.after, 'runner'));
  }, 60_000);
});
