import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, executeAction, getLegalActions } from '../src/core';
import { HeuristicCorpAI } from '../src/ai';
import { withDiagnostics } from '../src/ai/diagnostics';
import { asSide, withPricing } from '../src/ai/pricing';
import { tuning } from '../src/ai/synergy';
import { corpKnownRdSlots, guessHidden } from '../src/ai/runnerReply';
import { corpDecisionView, decisionSeedFor } from '../src/ai/turnPlanner';

/**
 * Untangle U1d commit 3 (brief netrunner-ai/untangle/briefs/u1d-reply-budget.md rev 1 item 1; tracker F138; F136 phase A
 * seed 7): a Corp planner line that draws used to keep the playout's one deal of its draws in every Runner-reply sample,
 * so a reply that accessed HQ saw the drawn card as the Corp's real hand (seed 7 T6: Project Ingatan drawn in the deal,
 * stolen in sample 0; the draw line read -9.28 at 2 samples against 2.41 over every card it could draw). Now the line's
 * unseen draws go back on top of R&D before the sample's one shuffle and are dealt from the top again, as a draw is
 * (rules 10.2.2a: R&D's order is hidden from both players; 4.2.3: the Corp does not know a card it has not seen).
 */
const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f136/${name}.json`, import.meta.url), 'utf8'));
const ids = (cards: { instanceId: string }[]) => cards.map(c => c.instanceId);
const sorted = (xs: string[]) => [...xs].sort();

describe('F138: a line\'s unseen draws are dealt with R&D in each reply sample', () => {
  const s = board('seed7-t6');
  const seed = decisionSeedFor(s, 'corp');
  // In the deciding Corp's frame with the decision's seed, as planTurn deals its replies (plannerSeed: the common deal)
  const frame = <T,>(f: () => T): T => asSide('corp', () => withPricing({ frozen: true, decisionSeed: seed }, f));
  const root = frame(() => corpDecisionView(s));
  const draw = getLegalActions(root, 'corp').find(a => a.type === 'DRAW_CARD') as GameAction;
  const end = executeAction(root, draw);
  const drawn = end.corp.hq.filter(c => !root.corp.hq.some(h => h.instanceId === c.instanceId));
  const redeal = new Set(ids(drawn));

  it('the board draws one unknown card (the case phase A traced)', () => {
    expect(drawn).toHaveLength(1);
    expect(corpKnownRdSlots(root).size).toBe(0);
  });

  it('without the set, every sample keeps the playout\'s card in HQ; with it, the drawn slot is dealt from R&D', () => {
    const slot = end.corp.hq.findIndex(c => redeal.has(c.instanceId));
    const without = new Set<string>();
    const withSet = new Set<string>();
    for (let k = 0; k < 24; k++) {
      const a = frame(() => guessHidden(end, k));
      without.add(a.corp.hq[slot].instanceId);
      const b = frame(() => guessHidden(end, k, redeal));
      withSet.add(b.corp.hq[slot].instanceId);
      // The zones keep their sizes and cards: HQ's other cards stay, HQ and R&D together hold the same cards
      expect(b.corp.hq).toHaveLength(end.corp.hq.length);
      expect(b.corp.rd).toHaveLength(end.corp.rd.length);
      b.corp.hq.forEach((c, i) => i !== slot && expect(c.instanceId).toBe(end.corp.hq[i].instanceId));
      expect(sorted([...ids(b.corp.hq), ...ids(b.corp.rd)])).toEqual(sorted([...ids(end.corp.hq), ...ids(end.corp.rd)]));
      // The Runner's cards are dealt as before: the set touches only the Corp's draw
      expect(ids(b.runner.grip)).toEqual(ids(a.runner.grip));
      expect(ids(b.runner.stack)).toEqual(ids(a.runner.stack));
    }
    expect([...without]).toEqual([...redeal]);
    expect(withSet.size).toBeGreaterThan(5);
  });

  it('the common deal holds: the drawing line\'s sample is a non-drawing line\'s sample with the top card drawn', () => {
    for (let k = 0; k < 8; k++) {
      const quiet = frame(() => guessHidden(root, k)); // a line that drew nothing (R&D as at the root)
      const drew = frame(() => guessHidden(end, k, redeal));
      const slot = end.corp.hq.findIndex(c => redeal.has(c.instanceId));
      expect(drew.corp.hq[slot].instanceId).toBe(quiet.corp.rd[0].instanceId);
      expect(ids(drew.corp.rd)).toEqual(ids(quiet.corp.rd.slice(1)));
    }
  });

  it("the Corp's own view of the decision deals no draw again (corpDecisionView passes no set)", () => {
    expect(frame(() => corpDecisionView(s))).toBe(root);
  });

  it('seed 7 T6: the draw line is no longer scored on the one drawn agenda (phase A: -9.28 at 2 samples, 2.41 over every draw)', () => {
    // The old Corp as it plays when it is the Corp createAgent gives (plan.simpleCorp off): its reply samples' Corp is
    // itself. With the clean-sheet Corp in its samples the two lines tie (draw 5.84, credit 5.77)
    const was = tuning.plan.simpleCorp;
    tuning.plan.simpleCorp = false;
    let values: { a: GameAction; v: number }[];
    try {
      values = withDiagnostics(d => {
        let got: { a: GameAction; v: number }[] = [];
        d.onCandidates = (side, v, actions) => {
          if (side === 'corp' && !got.length) got = actions.map((a, i) => ({ a, v: v[i] }));
        };
        new HeuristicCorpAI().chooseAction(structuredClone(s));
        return got;
      });
    } finally {
      tuning.plan.simpleCorp = was;
    }
    // On beta 29fbe00 (U1c, before this commit) the draw line read -9.73 and the Kessleroid on HQ (which also draws) -6.78;
    // with the draws dealt again, 3.00 and 4.97 (the pick stays the Kessleroid on HQ, f136DeadPurge.test.ts)
    // Untangle U5 V1-4 (rev 1 S3): the reply's Runner knows an agenda in HQ (35044) and now prices it at its own points, so
    // every line reads about 4 lower (draw -1.07, the first click for a credit -1.07, the Kessleroid 2.51, still the pick).
    // The bar is the draw line against the same click spent on a credit: the drawn card no longer decides it.
    // Since stealOdds reads the Runner's next-turn money (nextTurnMoney.ts runnerMoney) the credit line leads at 0 Corp
    // credits (draw -4.51, credit -0.08; with the income read at 0: draw 2.87, credit -4.30): the money read, not the
    // drawn card, decides the gap (checked by reading the income at 0, the one change), so the credit line leads now;
    // pinned there: the draw line below the credit line by less than 5, short of the 11.7-point gap the old one-agenda
    // score made (phase A: -9.28 v 2.41)
    const drawLine = values.find(x => x.a.type === 'DRAW_CARD');
    const creditLine = values.find(x => x.a.type === 'GAIN_CREDIT');
    expect(drawLine).toBeDefined();
    expect(drawLine!.v).toBeLessThan(creditLine!.v);
    expect(drawLine!.v).toBeGreaterThan(creditLine!.v - 5);
  }, 120000);
});
