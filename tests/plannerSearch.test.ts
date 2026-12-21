import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameState, cardDef, createRng, executeAction } from '../src/core';
import { guessHidden } from '../src/ai/runnerReply';
import { discardStep, planTurn } from '../src/ai/turnPlanner';
import { newGame, putInHand } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * Structural review item 4 (Fable spec, 2026-11-07): the planner's widened search, plan.plannerSearch and its pieces.
 * Always on since cleanup lane 1 group 3 (2026-12-04; the switch and its pieces folded).
 */

const ids = (cards: { instanceId: string }[]) => cards.map(c => c.instanceId);
/** The same position with another rng history (an action that drew or shuffled, then the same board). */
const otherHistory = (s: GameState): GameState => ({ ...s, rng: createRng(((s.rng?.state ?? 1) * 7919 + 13) >>> 0) });

describe('plannerSeed: every candidate of a turn is played out on the same deal', () => {
  it('the Runner reply deals the same grip, stack and R&D order whatever the rng history', () => {
    const s = newGame();
    const t = otherHistory(s);
    for (let k = 0; k < 2; k++) {
      const a = guessHidden(s, k);
      const b = guessHidden(t, k);
      expect(ids(b.runner.grip)).toEqual(ids(a.runner.grip));
      expect(ids(b.runner.stack)).toEqual(ids(a.runner.stack));
      expect(ids(b.corp.rd)).toEqual(ids(a.corp.rd));
      expect(b.rng.state).toBe(a.rng.state);
    }
    // the two samples still differ from each other
    expect(ids(guessHidden(s, 0).runner.stack)).not.toEqual(ids(guessHidden(s, 1).runner.stack));
  });

  it('the deal does not depend on the order the hidden cards sat in (nothing about them is read)', () => {
    const s = newGame();
    const t = { ...s, runner: { ...s.runner, stack: [...s.runner.stack].reverse() }, corp: { ...s.corp, rd: [...s.corp.rd].reverse() } };
    expect(ids(guessHidden(t, 0).runner.grip)).toEqual(ids(guessHidden(s, 0).runner.grip));
    expect(ids(guessHidden(t, 0).corp.rd)).toEqual(ids(guessHidden(s, 0).corp.rd));
  });

  it('the same decision with two rng histories picks the same action, and twice the same', () => {
    const s = newGame();
    const pick = (state: GameState) =>
      inDecision(state, 'corp', () => {
        const ai = new SimpleCorpAI({ search: false });
        const ranked = ai.rankMain(state);
        return planTurn(state, 'corp', ranked, { rank: x => ai.rankMain(x), answer: x => ai.chooseAction(x), memory: { line: [] } });
      });
    const first = JSON.stringify(pick(s));
    expect(JSON.stringify(pick(s))).toBe(first);
    expect(JSON.stringify(pick(otherHistory(s)))).toBe(first);
  });
});

describe('plannerDiscard: the discard step at the leaf (rules 5.6.3a, 5.7.2a)', () => {
  const ai = () => {
    const corp = new SimpleCorpAI({ search: false });
    return { rank: (x: GameState) => corp.rankMain(x), answer: (x: GameState) => corp.chooseAction(x) };
  };

  it('a Corp line that ends over its hand size discards down to it with its own discard answer', () => {
    const s = newGame();
    while (s.corp.hq.length < 8) putInHand(s, 'corp', 'operation');
    s.corp.clicks = 0;
    const after = inDecision(s, 'corp', () => discardStep(s, 'corp', ai()));
    expect(after.corp.hq.length).toBe(5);
    expect(after.corp.archives.faceDown.length + after.corp.archives.faceUp.length).toBe(3);
    // the rest of the position is the end of the action phase, as for a line under the limit
    expect(after.activePlayer).toBe('corp');
    expect(after.turnStep).toBe(s.turnStep);
    expect(after.runner).toBe(s.runner);
  });

  it('under the hand size, or with clicks left, the end state is left as it is', () => {
    const s = newGame();
    while (s.corp.hq.length > 5) s.corp.hq.pop();
    s.corp.clicks = 0;
    expect(discardStep(s, 'corp', ai())).toBe(s);
    const t = newGame();
    while (t.corp.hq.length < 8) putInHand(t, 'corp', 'operation');
    expect(discardStep(t, 'corp', ai())).toBe(t);
  });
});

describe('plannerBuild in self-play positions (the ice-then-install build, item 4 acceptance 4)', () => {
  // A self-play position (scripts/planner-stats.ts, plannerSearch on; turn 4, 11 credits, Send a Message, Nico Campaign
  // and Urtica Cipher in HQ) where Palisade into a new remote ranked 8th, outside the planner's top 4. With plannerBuild
  // the Corp builds the remote and installs Send a Message behind it; without it, it ices remote-1 and advances there.
  const turn = (file: string) => {
    let s: GameState = JSON.parse(readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8'));
    const corp = new SimpleCorpAI();
    for (let i = 0; i < 12 && s.activePlayer === 'corp' && s.corp.clicks > 0 && !s.winner; i++) s = executeAction(s, corp.chooseAction(s));
    return s;
  };
  const agendasBehindIce = (s: GameState) =>
    Object.values(s.corp.servers).reduce((n, v) => n + (v.isRemote && v.ice.length > 0 ? v.root.filter(c => cardDef(c).type_code === 'agenda').length : 0), 0);
  for (const file of ['planner-build-2.json']) {
    it(`${file}: the turn ends with an agenda installed behind ice`, () => {
      const before: GameState = JSON.parse(readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8'));
      const after = turn(file);
      // Main's Urtica Cipher fix (rule 9.3.2c, 2026-11-08): with no damage from HQ the planner double-advances Offworld Office behind
      // a second ice instead of building a new remote; both are agenda progress behind ice. plannerBuild itself gets its own
      // fixture later (planner-build-3, AI Coordinator).
      const nearlyScored = (s: GameState) =>
        Object.values(s.corp.servers).some(
          v => v.isRemote && v.ice.length > 0 && v.root.some(c => cardDef(c).type_code === 'agenda' && c.advancementCounters >= (cardDef(c).advancement_cost ?? 0) - 1),
        );
      expect(agendasBehindIce(after) === agendasBehindIce(before) + 1 || (nearlyScored(after) && !nearlyScored(before))).toBe(true);
    }, 60_000);
  }
});
