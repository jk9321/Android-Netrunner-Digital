/**
 * PF3 (R-277; brief runner-rework/briefs/rd-pf3-advanced-ice.md, step 0 and ruling in runner-rework/r-d/pf3/): ice facts
 * that depend on hosted counters or on a printed per-encounter limit, read by the walk and the subroutine prices as the
 * engine resolves them.
 */
import { describe, expect, it } from 'vitest';
import { createCardInstance, findCardAnywhere, type GameState } from '../src/core';
import { revealInHand } from '../src/core/engine/helpers';
import '../src/ai';
import { breakPlans, breakRoom } from '../src/ai/breakPlans';
import { asRezzed, knownSubroutineCost, plannedSubroutines, subroutineRowsFor, tagCost, trashedCardCost } from '../src/ai/subroutineCosts';
import { walkIce, walkStart } from '../src/ai/corp/hold';
import { iceStrength } from '../src/core/engine/ice';
import { labelPrice } from '../src/ai/runner/walkWorth';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { runLine } from '../src/ai/runner/runLine';
import { cont, installIceForTest, installProgramForTest, newGame, rezForTest, run, startRunnerTurn } from './helpers';

const AKHET = '26123'; // barrier; at 3+ counters +3 strength, only 1 printed subroutine broken each encounter
const CLEAVER = '30006'; // fracter: 1 credit, break up to 2 barrier subroutines; 2 credits, +1 strength
const HEADLINE = '30052'; // Tomorrow's Headline, a 2-point agenda
const AFSHAR = '26058'; // code gate; protecting HQ, only 1 printed subroutine broken each encounter
const BUZZSAW = '30005'; // decoder: 1 credit, break up to 2 code gate subroutines
const TSAREVNA = '33117'; // its limit is a run flag set as it is rezzed during a run
const ANVIL = '33124'; // its limit is an encounter flag (the Corp's choice as it is encountered)
const MAYFLY = '30032';
const LOGJAM = '34127'; // strength 0, +1 per counter; as it is rezzed, 1 counter plus 1 per card type faceup in Archives
const HEDGE_FUND = '30075';
const NICO = '30037';
const COLOSSUS = '26124'; // sentry, +1 strength a counter; at 3+ its subroutines give 2 tags, trash a program and a resource
const DAILY_CASTS = '26094';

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

/** `ice` rezzed on `server`, the Runner with `breaker` and 20 credits, no run under way. */
function oneIce(ice: string, server: string, breaker: string): GameState {
  const s = newGame(1);
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  installIceForTest(s, ice, server);
  installProgramForTest(s, breaker);
  s.runner.credits = 20;
  s.corp.credits = 10;
  return s;
}
const iceOn = (s: GameState, server: string) => s.corp.servers[server].ice[0];

// Rules 6.9.3a and 9.8.4a: each encounter begins with every subroutine unbroken, so a printed "during each encounter"
// limit holds for every encounter, the first included; 1.2.2: the "cannot" wins. Read before the run begins too.
describe('PF3 B: printed per-encounter break limits read before the run', () => {
  it('Afshar on HQ, no run under way: one subroutine at a time (breakRoom 1, no 2-subroutine plan), the board left as it was', () => {
    const s = oneIce(AFSHAR, 'hq', BUZZSAW);
    const ice = iceOn(s, 'hq');
    const breaker = s.runner.rig.programs[0];
    honest(() => {
      expect(breakRoom(s, ice, breaker)).toBe(1);
      expect(breakPlans(s, ice, 2)).toEqual([]);
      expect(breakPlans(s, ice, 2, { nextRun: true })).toEqual([]);
      expect(breakPlans(s, ice, 1).length).toBe(1);
    });
    expect(s.activeRun).toBeNull();
  });

  it('Afshar on HQ: the line planned before the run is the one the run plays (break the End the run, let the loss resolve)', () => {
    const s = oneIce(AFSHAR, 'hq', BUZZSAW);
    const before = honest(() => runLine(s, 'hq'));
    const inRun = honest(() => runLine(cont(run(structuredClone(s), 'hq')), 'hq'));
    expect(inRun.line[0]).toMatchObject({ kind: 'break', broken: [1] });
    expect(before.line[0]).toMatchObject({ kind: 'break', broken: [1] });
  });

  it('Afshar on a remote has no limit (its text: while protecting HQ)', () => {
    const s = oneIce(AFSHAR, 'remote1', BUZZSAW);
    honest(() => expect(breakRoom(s, iceOn(s, 'remote1'), s.runner.rig.programs[0])).toBe(Infinity));
  });

  it('Akhet at 3 with a known agenda in HQ: planned before the run, the line breaks the End the run only and reaches', () => {
    const a = honest(() => runLine(akhetBoard(3, true), 'hq'));
    expect(a.reaches).toBe(true);
    expect(a.line[0]).toMatchObject({ kind: 'break', broken: [1] });
  });

  it('Akhet at 2: no limit, both broken together before and in the run', () => {
    const s = akhetBoard(2, true);
    const before = honest(() => runLine(s, 'hq'));
    expect(before.line[0]).toMatchObject({ kind: 'break', broken: [0, 1] });
  });

  it('limits a run makes stay out of a run not begun: Unsmiling Tsarevna (rez flag), Anvil (encounter flag)', () => {
    for (const code of [TSAREVNA, ANVIL]) {
      const s = oneIce(code, 'remote1', MAYFLY);
      honest(() => expect(breakRoom(s, iceOn(s, 'remote1'), s.runner.rig.programs[0])).toBe(Infinity));
    }
  });
});

describe('PF3 C: an unrezzed ice read as it will be once rezzed (asRezzed), Logjam\'s rez counters', () => {
  /** An unrezzed Logjam on HQ, an operation and an asset faceup in Archives (2 types). */
  function logjamBoard(): { s: GameState; id: string } {
    const s = newGame();
    s.corp.archives.faceUp.push(createCardInstance(s, HEDGE_FUND), createCardInstance(s, NICO));
    const id = installIceForTest(s, LOGJAM, 'hq', false);
    return { s, id };
  }

  it('the read matches the engine played forward: 3 counters, strength 3 (liberationCorp Logjam board)', () => {
    const { s, id } = logjamBoard();
    const read = asRezzed(s, findCardAnywhere(s, id)!);
    const t = rezForTest(run(structuredClone(s), 'hq'), id);
    const rezzed = findCardAnywhere(t, id)!;
    expect(rezzed.advancementCounters).toBe(3);
    expect(read.advancementCounters).toBe(rezzed.advancementCounters);
    expect(iceStrength(s, read)).toBe(iceStrength(t, rezzed));
    expect(findCardAnywhere(s, id)!.advancementCounters).toBe(0); // the board is not written
  });

  it("the Corp's hold walk meets the unrezzed Logjam at its rez strength", () => {
    const { s } = logjamBoard();
    const [w] = walkIce(s, walkStart(s, true), s.corp.servers.hq.ice);
    expect(w.card.advancementCounters).toBe(3);
    expect(iceStrength(s, w.card)).toBe(3);
  });

  it('a rezzed ice is itself; an asked count replaces its own; ice with no rez counters gains none', () => {
    const { s, id } = logjamBoard();
    const t = rezForTest(run(structuredClone(s), 'hq'), id);
    const rezzed = findCardAnywhere(t, id)!;
    expect(asRezzed(t, rezzed)).toBe(rezzed);
    expect(asRezzed(t, rezzed, 5).advancementCounters).toBe(5);
    expect(asRezzed(s, findCardAnywhere(s, id)!, 1).advancementCounters).toBe(4);
    const u = newGame();
    const afshar = installIceForTest(u, AFSHAR, 'hq', false);
    expect(asRezzed(u, findCardAnywhere(u, afshar)!).advancementCounters).toBe(0);
  });
});

describe('PF3 A: Colossus read at its counters (uprisingCorp pins the engine: at 3, 2 tags, a program and a resource trashed)', () => {
  /** HQ behind a rezzed Colossus with `counters`; the Runner with Cleaver (no killer), Daily Casts and 5 credits; HQ one known agenda. */
  function colossusBoard(counters: number): GameState {
    const s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.memoryUnitsUsed = 0;
    installIceForTest(s, COLOSSUS, 'hq');
    s.corp.servers.hq.ice[0].advancementCounters = counters;
    installProgramForTest(s, CLEAVER);
    s.runner.rig.resources.push(createCardInstance(s, DAILY_CASTS));
    s.runner.credits = 5;
    s.corp.credits = 10;
    s.corp.rd.push(...s.corp.hq.splice(0));
    const card = createCardInstance(s, HEADLINE);
    s.corp.hq.push(card);
    revealInHand(s, 'corp', [card]);
    return s;
  }

  it('at 3 the subroutines are read as the engine resolves them and priced so: 2 tags, a program and a resource', () => {
    const s = colossusBoard(3);
    const labels = plannedSubroutines(s, s.corp.servers.hq.ice[0]).map(x => x.label);
    expect(labels).toEqual(['Give the Runner 2 tags.', 'Trash 1 installed program. Trash 1 installed resource.']);
    honest(() => {
      expect(knownSubroutineCost(s, labels[0])).toBe(tagCost(s, 2));
      // each trash over the cards it can hit (the program at the coverage the rig loses with it, the resource at its proxy)
      expect(knownSubroutineCost(s, labels[1])).toBe(trashedCardCost(s, 'program') + trashedCardCost(s, 'resource'));
    });
    // The Runner's line lets both fire (no killer): its end board carries 2 tags and both rig cards lost
    const a = honest(() => runLine(s, 'hq'));
    expect(a.line.filter(x => x.kind === 'corp')).toHaveLength(2);
    expect(a.end).toMatchObject({ tags: 2 });
    expect(a.end!.gone).toHaveLength(2);
  });

  it('at 2 the printed subroutines and their prices are unchanged: 1 tag, a program', () => {
    const s = colossusBoard(2);
    const labels = plannedSubroutines(s, s.corp.servers.hq.ice[0]).map(x => x.label);
    expect(labels[0]).toBe('Give the Runner 1 tag (2 tags with 3 or more hosted advancement counters).');
    honest(() => {
      expect(knownSubroutineCost(s, labels[0])).toBe(tagCost(s));
      expect(knownSubroutineCost(s, labels[1])).toBe(trashedCardCost(s));
    });
    const a = honest(() => runLine(s, 'hq'));
    expect(a.end).toMatchObject({ tags: 1 });
    expect(a.end!.gone).toHaveLength(1);
  });

  it('the widened trash row takes only labels whose every effect is a known-zone trash (a trash and a gain keeps its row)', () => {
    const row = (label: string) => subroutineRowsFor(label).find(r => r.selected)?.id;
    expect(row('Trash 1 installed program. Trash 1 installed resource.')).toBe('trashType');
    expect(row('Trash 1 installed Runner card. Gain 3 [credit].')).not.toBe('trashType');
    expect(row('Trash 1 installed program or end the run.')).not.toBe('trashType');
  });
});
