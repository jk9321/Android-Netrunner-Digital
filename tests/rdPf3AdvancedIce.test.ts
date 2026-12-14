/**
 * PF3 (R-277; brief runner-rework/briefs/rd-pf3-advanced-ice.md, step 0 and ruling in runner-rework/r-d/pf3/): ice facts
 * that depend on hosted counters or on a printed per-encounter limit, read by the walk and the subroutine prices as the
 * engine resolves them.
 */
import { describe, expect, it } from 'vitest';
import { createCardInstance, findCardAnywhere, type GameState } from '../src/core';
import { revealInHand } from '../src/core/engine/helpers';
import '../src/ai';
import { knownSubroutineCost } from '../src/ai/runs';
import { labelPrice } from '../src/ai/runner/walkWorth';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { runLine } from '../src/ai/runner/runLine';
import { cont, installIceForTest, installProgramForTest, newGame, run, startRunnerTurn } from './helpers';

const AKHET = '26123'; // barrier; at 3+ counters +3 strength, only 1 printed subroutine broken each encounter
const CLEAVER = '30006'; // fracter: 1 credit, break up to 2 barrier subroutines; 2 credits, +1 strength
const HEADLINE = '30052'; // Tomorrow's Headline, a 2-point agenda

const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('runner', f));

/** HQ behind a rezzed Akhet with `counters`, the Runner with Cleaver and 20 credits; `agenda`: HQ is one known agenda. */
function akhetBoard(counters: number, agenda: boolean): GameState {
  const s = newGame(1);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  const id = installIceForTest(s, AKHET, 'hq');
  findCardAnywhere(s, id)!.advancementCounters = counters;
  installProgramForTest(s, CLEAVER);
  s.runner.credits = 20;
  s.corp.credits = 10;
  if (agenda) {
    s.corp.rd.push(...s.corp.hq.splice(0));
    const card = createCardInstance(s, HEADLINE);
    s.corp.hq.push(card);
    revealInHand(s, 'corp', [card]);
  }
  return s;
}

describe('PF3 S1: Akhet at 3, one subroutine broken', () => {
  it("the walk's label for Akhet's placement is priced as the subroutine price prices it (install), not as an unknown effect", () => {
    const s = newGame(1);
    const label = 'inst-1#0|corpSide|place 1 advancement counter on an installed card';
    const install = knownSubroutineCost(s, 'You may install 1 card from HQ.');
    expect(install).toBeDefined();
    expect(labelPrice(s, label)).toBe(install);
  });

  it('in the run, with a known agenda in HQ: the line breaks the End the run only and reaches', () => {
    const t = cont(run(akhetBoard(3, true), 'hq'));
    const a = honest(() => runLine(t, 'hq'));
    expect(a.reaches).toBe(true);
    expect(a.line[0]).toMatchObject({ kind: 'break', broken: [1] });
  });
});
