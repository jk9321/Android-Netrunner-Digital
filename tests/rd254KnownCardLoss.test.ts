/**
 * R-254 rev 1-2 "a known rig card lost" (tracker R-254; brief netrunner-ai/runner-rework/briefs/rd-254-known-card-loss.md
 * rev 1 and rev 2; red team adversarial/2026-12-04-rd-254/findings.md; Corp co-read rd-254-corp-coread.md C1, C2).
 *   rev 1 item 1  a profiled card with no `runner` hook (Telework Contract, Open Market) is lost at its owner's term,
 *                 addRigCard's (evaluate.ts runnerRigValue), not the rig-wide trashedCardCost (red team S1)
 *   rev 1 item 2  the counters it holds are added on every branch (M1), the no-hook ones too
 *   rev 2 item 2  the bounced card's reinstall click reads clickRate (was a flat 1)
 * Icebreakers keep the rig-wide trashedCardCost until R-257 (their coverage delta), so a take between breakers does not
 * move (the Biawak board). Since R-390 S7(b) that price is, per card, the more of its proxy and the coverage the rig loses.
 */
import { describe, expect, it } from 'vitest';
import { cardDef, CardInstance, createCardInstance, GameState } from '../src/core';
import { bouncedCardPrice, subroutineCost, trashedCardCost } from '../src/ai/subroutineCosts';
import { clickRate } from '../src/ai/valueModel';
import { countersWorth } from '../src/ai/counterValues';
import { coverageLost, runnerRigValue } from '../src/ai/evaluate';
import { gatherRun } from '../src/ai/runner/walkView';
import { endParts, lostCardPrice, outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { runLine } from '../src/ai/runner/runLine';
import { Traversal } from '../src/ai/walk/traversal';
import { asSide } from '../src/ai/pricing';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';
import '../src/ai';

const PALISADE = '30072';
const BIAWAK = '35074';
const MARJANAH = '30016';
const CLEAVER = '30006';
const UNITY = '30026';
const DZMZ = '30022';
const CARMEN = '30015';
const LOBISOMEM = '34090';
const AUDREY = '34004';
const TELEWORK = '30027';
const OPEN_MARKET = '35022';

/** The Runner's turn: `ice` known on remote-9 (an agenda root, 3 advancements), the rig `rig` (with `tokens`), 2 clicks, 5 credits. */
function board(ice: string[], rig: { code: string; tokens?: Record<string, number> }[]): GameState {
  const s = newGame();
  const hqIce = s.corp.hq.filter(c => cardDef(c).type_code === 'ice');
  s.corp.hq = s.corp.hq.filter(c => cardDef(c).type_code !== 'ice');
  s.corp.rd.push(...hqIce);
  for (const code of ice) {
    const id = installIceForTest(s, code, 'remote-9');
    s.corp.servers['remote-9'].ice.find(x => x.instanceId === id)!.runnerKnows = true;
  }
  installCorpForTest(s, '30036', 'remote-9');
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  for (const { code, tokens } of rig) {
    const c = createCardInstance(s, code);
    c.isRezzed = true;
    if (tokens) c.tokens = { ...c.tokens, ...tokens };
    const t = cardDef(c).type_code;
    (t === 'program' ? s.runner.rig.programs : t === 'hardware' ? s.runner.rig.hardware : s.runner.rig.resources).push(c);
    if (t === 'program') s.runner.memoryUnitsUsed += cardDef(c).memory_cost || 0;
  }
  s.runner.clicks = 2;
  s.runner.credits = 5;
  s.corp.servers['remote-9'].root[0].advancementCounters = 3;
  return s;
}

const rigOf = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const card = (s: GameState, code: string): CardInstance => rigOf(s).find(c => c.cardCode === code)!;
const without = (s: GameState, code: string): GameState => {
  const t = structuredClone(s);
  for (const z of ['programs', 'hardware', 'resources'] as const) t.runner.rig[z] = t.runner.rig[z].filter(c => c.cardCode !== code);
  return t;
};

describe('R-254 rev 1: a profiled card with no hook is lost at its owner\'s term', () => {
  for (const [name, code, credits] of [['Telework Contract', TELEWORK, 9], ['Open Market', OPEN_MARKET, 6]] as const) {
    it(`${name}, loaded (${credits}) beside Lobisomem: its loss is its own term in runnerRigValue, its credits counted once (C2)`, () => {
      const s = board([PALISADE], [{ code: LOBISOMEM, tokens: { power: 2 } }, { code: CARMEN }, { code, tokens: { credit: credits } }]);
      const c = card(s, code);
      const lost = inDecision(s, 'runner', () => lostCardPrice(s, c, 0, 0));
      // The owner's term: the rig worth with the card less the rig worth without it (a non-breaker adds no coverage);
      // the profile prices its hosted credits inside runnerCardValue, so addRigCard adds no credit counter for it
      const owner = inDecision(s, 'runner', () => runnerRigValue(s)) - inDecision(without(s, code), 'runner', () => runnerRigValue(without(s, code)));
      expect(lost).toBeCloseTo(owner, 9);
      const credit = inDecision(s, 'runner', () => countersWorth(s, c, 'credit'));
      expect(credit).toBeGreaterThan(0);
      expect(Math.abs(lost - (owner + credit))).toBeGreaterThan(0.5);
      // The rig-wide card: its proxy (Lobisomem's 8) or, more, the coverage the rig loses with it (evaluate.ts coverageLost)
      const rigWide = inDecision(s, 'runner', () => trashedCardCost(s));
      const covered = inDecision(s, 'runner', () => Math.max(...rigOf(s).map(x => coverageLost(s, x))));
      expect(covered).toBeGreaterThan(8);
      expect(rigWide).toBeCloseTo(covered, 9);
      expect(Math.abs(lost - rigWide)).toBeGreaterThan(0.1);
    });
  }

  it('an icebreaker (no hook, no profile) keeps the rig-wide trashedCardCost until R-257, plus the counters it holds (M1)', () => {
    const s = board([PALISADE], [{ code: LOBISOMEM }, { code: AUDREY, tokens: { virus: 2 } }]);
    const audrey = card(s, AUDREY);
    const lost = inDecision(s, 'runner', () => lostCardPrice(s, audrey, 2, 0));
    const virus = inDecision(s, 'runner', () => countersWorth(s, audrey, 'virus'));
    expect(virus).toBeGreaterThan(0);
    expect(lost).toBeCloseTo(inDecision(s, 'runner', () => trashedCardCost(s)) + virus, 9);
    // The rig-wide price: the more of the dearest proxy (Lobisomem's 8) and the coverage a breaker's loss takes
    const covered = inDecision(s, 'runner', () => Math.max(...rigOf(s).map(x => coverageLost(s, x))));
    expect(inDecision(s, 'runner', () => lostCardPrice(s, audrey, 0, 0))).toBeCloseTo(Math.max(8, covered), 9);
  });

  it('the Biawak board (Palisade, Biawak; rig Marjanah, Cleaver, Unity, DZMZ): the walk\'s Corp take does not move (breakers unchanged)', () => {
    const s = board([PALISADE, BIAWAK], [{ code: MARJANAH }, { code: CLEAVER }, { code: UNITY }, { code: DZMZ }]);
    const g = Traversal.prototype as unknown as { grainKeep: unknown };
    const grain = g.grainKeep;
    const ask = (every: boolean) => {
      g.grainKeep = every ? () => undefined : grain;
      try {
        return asSide('runner', () => runLine(structuredClone(s), 'remote-9'));
      } finally {
        g.grainKeep = grain;
      }
    };
    const a = ask(false);
    const takes = a.line.filter(x => x.kind === 'corp' && x.what === 'takes').map(x => JSON.stringify(x));
    // Marjanah (index 0): the rig-wide price ties the breakers, the lower index wins, as on beta
    expect(takes).toEqual(['{"kind":"corp","what":"takes","ice":"' + s.corp.servers['remote-9'].ice[1].instanceId + '","choice":0}']);
    expect(a.end?.gone).toEqual([0]);
    // The grain is exact here: the every-card walk gives the same answer
    const b = ask(true);
    expect(b.worth).toBe(a.worth);
    expect(JSON.stringify(b.line)).toBe(JSON.stringify(a.line));
  }, 60_000);
});

describe('R-254 rev 2: the bounced card\'s reinstall click at clickRate', () => {
  it('Lethe\'s toGrip row and the walk\'s bounced card are 0.5 x trashedCardCost + clickRate (was + 1)', () => {
    const s = board([PALISADE], [{ code: CARMEN }, { code: LOBISOMEM }]);
    const want = inDecision(s, 'runner', () => 0.5 * trashedCardCost(s) + clickRate());
    expect(clickRate()).not.toBe(1);
    expect(inDecision(s, 'runner', () => bouncedCardPrice(s))).toBeCloseTo(want, 9);
    expect(inDecision(s, 'runner', () => subroutineCost(s, 'Add 1 installed Runner card to the grip.'))).toBeCloseTo(want, 9);
    const walk = inDecision(s, 'runner', () => {
      const q = gatherRun(s, 'remote-9', {});
      if (typeof q === 'string') throw new Error(q);
      const i = q.rig.findIndex(c => c.cardCode === CARMEN);
      const base: EndBoard = {
        kind: 'out', pool: s.runner.credits, clicks: s.runner.clicks - 1, fund: 0, hosted: q.first.hosted, stealth: q.first.stealth, programs: q.first.programs, grip: s.runner.grip.length,
        damage: 0, core: 0, discard: 0, tags: 0, virus: [...q.first.virus], power: [...q.first.power], gone: [i], bounced: [i], noSteal: false, labels: [], corp: s.corp.credits, up: [],
      };
      return endParts(s, q, {}, outsidePrice(s, q, {}), s.runner.credits, base, 0).lostCards;
    });
    expect(walk).toBeCloseTo(want, 9);
  });
});
