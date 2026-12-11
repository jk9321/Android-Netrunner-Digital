/**
 * Stage D item 1 branch 2 (brief rev 2, section 6): the hold walk (src/ai/corp/hold.ts) on the boards of the brief's
 * section 2, each with its mirror (the same board one credit, click, counter, tag or card different, where the answer
 * turns), and each checked against the engine oracle (scripts/stage-d/hold-oracle.ts), which plays the Runner's turn in
 * the engine. Rules: Comprehensive Rules v26.03, cited on each row.
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { GameState, executeAction, findCardAnywhere, rezCostOf } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { turnKey } from '../src/core/engine/helpers';
import { answer, installCorpForTest, installIceForTest, installProgramForTest, keepGoing, newGame, passTurn, run, scoreForTest, startRunnerTurn, toCorp } from './helpers';
import { oracle, oracleGetsIn } from '../scripts/stage-d/hold-oracle';
import { reachOrder, reachQuestion, reachSets, restOfTurn, serverHold, turnEndDerezPicks, turnReach, walkStart } from '../src/ai/corp/hold';
import { runnerEarnings } from '../src/ai/nextTurnMoney';
import { rezMoney } from '../src/ai/corp/rezMoney';
import { askedFreeze } from '../src/ai/valueModel';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { RunFlag, setRunFlag } from '../src/core/engine/flags';
import { installCorpFloorCheck } from './helpers/corpFloor';

// F241: every Corp walk value on this file's boards is checked against the Corp reading's floor (tests/helpers/corpFloor.ts)
beforeAll(() => installCorpFloorCheck());

const C = {
  BRAN: '30039', ANSEL: '30038', PALISADE: '30072', CLEAVER: '30006', PHAROS: '30063', FLY: '35079', AUDREY: '34004',
  BOTULUS: '30004', TRANQ: '30017', LAMP: '35080', KARUNA: '30047', GRUBBER: '36050', PAYWALL: '36052', WHITESPACE: '30074',
  UNITY: '30026', VALENTAO: '34060', PING: '30055', FUNHOUSE: '30054', MAYFLY: '30032', HANTU: '35008', VERBAL: '30034', LYCIAN: '34100', CARMEN: '30015',
  COALESCENCE: '34089', SIDE_HUSTLE: '35034', KNICKKNACK: '35033', CARNIVORE: '30003', LIGHTNING: '34097',
};

/** A Corp turn-7 board with an empty rig and HQ, the Runner at $0 and 4 clicks, the Corp at $20. */
function board(setup: (s: GameState) => void): GameState {
  const s = newGame(3);
  s.corp.hq = [];
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = 0;
  s.corp.credits = 20;
  s.turnNumber = 7;
  setup(s);
  return s;
}
const ice = (s: GameState, code: string, rezzed = true) => installIceForTest(s, code, 'remote1', rezzed);
function hosted(s: GameState, code: string, host: string, virus: number) {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  c.hostedOnId = host;
  c.tokens = { virus };
  s.runner.rig.programs.push(c);
}
const counters = (s: GameState, id: string, virus: number) => (s.runner.rig.programs.find(c => c.instanceId === id)!.tokens = { virus });
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));

/** The walk's answer for remote1 on the Runner's next turn, the Corp's rezzes limited to `corp` credits. */
const walk = (s: GameState, corp = s.corp.credits) => inCorp(s, () => serverHold(s, 'remote1', { when: 'runnerTurn', corpCredits: corp }));
/** The oracle's answer for the rez set the walk names (none when it does not hold: the cheapest set, nothing rezzed). */
// The walk is judged against the turn's whole truth: a run that fails may be followed by another (the 10:10Z ruling)
const oracleOn = (s: GameState, rez: string[], cap?: number) => oracleGetsIn(s, 'remote1', 'runnerTurn', rez, undefined, cap, true).answer;

/** The walk holds with rez set `rez` exactly when the oracle says the Runner can't get in through it. */
function agrees(s: GameState, corp = s.corp.credits, cap?: number) {
  const h = walk(s, corp);
  expect(h.margin).toBe(h.need - h.budget);
  // `need` is a single run's (brief rev 2, 2.5): holding needs it above the budget; a run after a failed one may get in
  // where it is above, so "does not hold" with a margin above 0 is allowed, and then at least one run gets in
  if (h.holds) expect(h.need).toBeGreaterThan(h.budget);
  else expect(h.entries).toBeGreaterThanOrEqual(1);
  if (h.holds) expect(oracleOn(s, h.rez ?? [], cap)).toBe('holds');
  return h;
}

describe('hold walk, commit 1: clicks, counters, plans, the turn start (runnerTurn)', () => {
  it('A1 Ansel 1.0 outside Palisade, Cleaver, $0: holds (1 click runs, Ansel takes 2, 1 earns $1 < 3; 5.2.7b, 1.16.1)', () => {
    const s = board(st => {
      ice(st, C.PALISADE);
      ice(st, C.ANSEL);
      installProgramForTest(st, C.CLEAVER);
    });
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });

  it('A1 mirror: $2 more, it gets in (oracle too)', () => {
    const s = board(st => {
      ice(st, C.PALISADE);
      ice(st, C.ANSEL);
      installProgramForTest(st, C.CLEAVER);
      st.runner.credits = 2;
    });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('A2 two Brân 1.0, no fracter: holds (4 clicks to break, 3 after the run; 1.16.1, 1.11.3)', () => {
    const s = board(st => { ice(st, C.BRAN); ice(st, C.BRAN); });
    expect(agrees(s).holds).toBe(true);
  });

  it('A2 mirror: one Brân 1.0 (2 clicks): gets in', () => {
    const s = board(st => { ice(st, C.BRAN); });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('A4 two Flyswatters, Botulus at 0 counters on each: gets in (each gains 1 at the turn start, 5.7.1)', () => {
    // Botulus breaks with its own counters, on its host only
    const s = board(st => { for (let i = 0; i < 2; i++) hosted(st, C.BOTULUS, ice(st, C.FLY), 0); });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('A4 mirror: three Flyswatters, Botulus on two of them: holds (the third has nothing)', () => {
    const s = board(st => { ice(st, C.FLY); for (let i = 0; i < 2; i++) hosted(st, C.BOTULUS, ice(st, C.FLY), 0); });
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });

  it('A4 Hantu: its counters pay its boosts and are shared across sentries (two Karunā, Hantu with 2 counters, $4)', () => {
    // Karunā is strength 3, Hantu 2: one counter (+2) a Karunā; 2 credits a Karunā to break its 2 subroutines
    const s = board(st => { ice(st, C.KARUNA); ice(st, C.KARUNA); counters(st, installProgramForTest(st, C.HANTU), 2); st.runner.credits = 4; st.runner.maxClicks = 1; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('A4 Hantu mirror: 1 counter: the second Karunā can only be tanked (2 + 2 net on a grip of 1: flatline, 10.4.4)', () => {
    const s = board(st => {
      ice(st, C.KARUNA);
      ice(st, C.KARUNA);
      counters(st, installProgramForTest(st, C.HANTU), 1);
      st.runner.credits = 4;
      st.runner.maxClicks = 1;
      st.runner.grip = st.runner.grip.slice(0, 1);
    });
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });

  it('A5 Pharos outside Flyswatter, Audrey v2 (1 counter), Cleaver, $2: gets in (Cleaver on Pharos for 5, Audrey on Flyswatter)', () => {
    const s = board(st => {
      ice(st, C.FLY);
      ice(st, C.PHAROS);
      counters(st, installProgramForTest(st, C.AUDREY), 1);
      installProgramForTest(st, C.CLEAVER);
      st.runner.credits = 2;
    });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('A5 mirror: Audrey with no counter, $5 and only the run click: Cleaver pays Pharos, nothing breaks Flyswatter: holds', () => {
    const s = board(st => {
      ice(st, C.FLY);
      ice(st, C.PHAROS);
      installProgramForTest(st, C.AUDREY);
      installProgramForTest(st, C.CLEAVER);
      st.runner.credits = 5;
      st.runner.maxClicks = 1;
    });
    expect(agrees(s).holds).toBe(true);
    // With the counter it gets in on the same click
    const t = structuredClone(s);
    counters(t, t.runner.rig.programs.find(c => c.cardCode === C.AUDREY)!.instanceId, 1);
    expect(agrees(t).holds).toBe(false);
    expect(oracleOn(t, [])).toBe('getsIn');
  }, 60_000);

  it("T1 Pharos hosting Botulus (1 counter), no fracter: gets in (2 counters at the Runner's turn start, 5.7.1)", () => {
    const s = board(st => hosted(st, C.BOTULUS, ice(st, C.PHAROS), 1));
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('T1 mirror: Pharos with Botulus at 0 counters (1 at the turn start, 2 subroutines): holds', () => {
    const s = board(st => hosted(st, C.BOTULUS, ice(st, C.PHAROS), 0));
    expect(agrees(s).holds).toBe(true);
  });

  it('T2 Palisade rezzed, Tranquilizer with 2 counters, Corp at $0: gets in (derezzed at the turn start; 5.7.1, 6.9.2c)', () => {
    const s = board(st => { hosted(st, C.TRANQ, ice(st, C.PALISADE), 2); st.corp.credits = 0; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('T2 mirror: Corp at $3 rezzes Palisade again as it is approached: holds, for a rez of 3 (6.4.3)', () => {
    const s = board(st => { hosted(st, C.TRANQ, ice(st, C.PALISADE), 2); st.corp.credits = 3; });
    const h = agrees(s);
    expect(h.holds).toBe(true);
    expect(h.rezCost).toBe(3);
  });

  it("Flyswatter's purge: Botulus on Pharos (2 counters at the turn start) behind an unrezzed Flyswatter the Corp rezzes: holds", () => {
    // Flyswatter is outermost; rezzed on approach it purges Botulus's counters (its text), then ends the run itself
    let fly = '';
    const s = board(st => { hosted(st, C.BOTULUS, ice(st, C.PHAROS), 1); fly = ice(st, C.FLY, false); });
    const h = agrees(s);
    expect(h.holds).toBe(true);
    expect(h.rez).toEqual([fly]);
    // Not rezzed, Flyswatter is passed (6.9.2c) and Botulus breaks Pharos
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it("Flyswatter's purge mirror: Flyswatter inside Pharos, Botulus on it and a second on Pharos: the purge comes too late for Pharos", () => {
    const s = board(st => {
      const fly = ice(st, C.FLY, false);
      hosted(st, C.BOTULUS, fly, 0);
      hosted(st, C.BOTULUS, ice(st, C.PHAROS), 1);
    });
    // Pharos broken by its Botulus; Flyswatter's own Botulus is purged as it is rezzed: holds with Flyswatter rezzed
    expect(agrees(s).holds).toBe(true);
    const t = structuredClone(s);
    t.corp.credits = 0;
    t.corp.servers.remote1.ice[0].isRezzed = true;
    // Rezzed before the run (no purge): both Botulus break their host, it gets in
    expect(agrees(t).holds).toBe(false);
    expect(oracleOn(t, [])).toBe('getsIn');
  });
});

describe('hold walk, commit 2: tags and grip move through the turn (runnerTurn)', () => {
  it('G1 Lamplighter, the Runner tagged with $5, no killer: gets in (5.2.7g: a click and 2 credits clear the tag, then it pays 3)', () => {
    const s = board(st => { ice(st, C.LAMP); st.runner.tags = 1; st.runner.credits = 5; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('G2 Lamplighter alone, untagged, $0, 3 clicks: holds (sub 1 tags it, sub 2 ends the run; 9.8.7b)', () => {
    const s = board(st => { ice(st, C.LAMP); st.runner.maxClicks = 3; });
    expect(agrees(s).holds).toBe(true);
  });

  it('G3 two Karunā, grip 5, no killer: gets in at 3 clicks of draws (8 damage on a grip of 8; 10.4.4, 5.2.7c)', () => {
    const s = board(st => { ice(st, C.KARUNA); ice(st, C.KARUNA); });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('G3 mirror: grip 4, the draws make 7 < 8: holds (10.4.4)', () => {
    const s = board(st => { ice(st, C.KARUNA); ice(st, C.KARUNA); st.runner.grip = st.runner.grip.slice(0, 4); });
    expect(agrees(s).holds).toBe(true);
  });

  // Found in the oracle comparison (deal 1041 T10, walk-measurements.md section 9): Verbal Plasticity, "The first time
  // each turn you take the basic action to draw 1 card, instead draw 2 cards" (the engine's firstBasicDraw)
  it('G3 mirror with Verbal Plasticity: grip 4, the first draw gives 2, 4 + 4 = 8 survives 8 (10.4.4, 5.2.7c): gets in', () => {
    const s = board(st => {
      ice(st, C.KARUNA);
      ice(st, C.KARUNA);
      st.runner.grip = st.runner.grip.slice(0, 4);
      const vp = createCardInstance(st, C.VERBAL);
      vp.isRezzed = true;
      st.runner.rig.resources.push(vp);
    });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  // Found in the oracle comparison (human games 18, 36, 49; walk-measurements.md section 9): Lycian Multi-Munition, "When
  // you rez this ice, choose 1 or more subtypes among barrier, code gate, and sentry"; its subroutines work only for
  // the subtypes it has. The Corp chooses as it rezzes (ruling 6: the walk takes the choice that keeps the Runner out)
  it('R Lycian unrezzed, Carmen and Unity (no fracter), $10: holds for its rez (the Corp makes it a barrier)', () => {
    const s = board(st => {
      ice(st, C.LYCIAN, false);
      installProgramForTest(st, C.CARMEN);
      installProgramForTest(st, C.UNITY);
      st.runner.credits = 10;
    });
    const h = agrees(s);
    expect(h.holds).toBe(true);
    expect(h.rez).toEqual([s.corp.servers.remote1.ice[0].instanceId]);
    // The oracle with retries tries the Corp's every choice on every run
  }, 60_000);

  it('R Lycian mirror: Cleaver as well, the Runner breaks whatever the Corp chooses: gets in', () => {
    const s = board(st => {
      ice(st, C.LYCIAN, false);
      installProgramForTest(st, C.CARMEN);
      installProgramForTest(st, C.UNITY);
      installProgramForTest(st, C.CLEAVER);
      st.runner.credits = 10;
    });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [s.corp.servers.remote1.ice[0].instanceId])).toBe('getsIn');
  });

  // The turn's whole truth (the 10:10Z ruling): the first run ends at Lamplighter (Ping's rez tagged the Runner); the
  // Runner clears the tag (5.2.7g: a click and 2 credits) and runs again past a Ping already rezzed (no new tag)
  it('R1 unrezzed Ping outside Lamplighter, Cleaver, $10, no killer: the tag is cleared and a second run gets in', () => {
    const s = board(st => { ice(st, C.LAMP); ice(st, C.PING, false); installProgramForTest(st, C.CLEAVER); st.runner.credits = 10; });
    expect(agrees(s).holds).toBe(false);
    const ping = [s.corp.servers.remote1.ice[1].instanceId];
    expect(oracleOn(s, ping)).toBe('getsIn');
    // One run alone is kept out by the rez of Ping (the count's old one-run definition)
    expect(oracleGetsIn(s, 'remote1', 'runnerTurn', ping).answer).toBe('holds');
  });

  it('R1 mirror: no clicks for a second run (2 clicks, $10): the rez of Ping holds, for the whole turn too', () => {
    const s = board(st => { ice(st, C.LAMP); ice(st, C.PING, false); installProgramForTest(st, C.CLEAVER); st.runner.credits = 10; st.runner.maxClicks = 2; });
    const h = agrees(s);
    expect(h.holds).toBe(true);
    expect(h.rez).toEqual([s.corp.servers.remote1.ice[1].instanceId]);
    // The oracle with a failed run followed by another (the pin's truth) agrees: one click clears the tag, none is left
    expect(oracleGetsIn(s, 'remote1', 'runnerTurn', h.rez ?? [], undefined, undefined, true).answer).toBe('holds');
  });

  it('R1 mirror: Ping already rezzed (no rez this turn, no tag): gets in', () => {
    const s = board(st => { ice(st, C.LAMP); ice(st, C.PING); installProgramForTest(st, C.CLEAVER); st.runner.credits = 10; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('Bumi 1.0 rezzed during the run trashes the Botulus the ice further in needs (the Corp chooses; ruling 6)', () => {
    // Bumi outermost and unrezzed; Pharos inside it hosts Botulus. Bumi's own subroutines are broken by clicks
    const s = board(st => { hosted(st, C.BOTULUS, ice(st, C.PHAROS), 1); ice(st, '35041', false); st.runner.credits = 0; });
    const h = agrees(s);
    expect(h.holds).toBe(true);
    // Without the rez, Botulus breaks Pharos
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('F1 Funhouse alone, $0: gets in (the Runner takes the tag; 6.9.3a), as on beta: no toll is a credit (ruling 1)', () => {
    const s = board(st => { ice(st, C.FUNHOUSE); });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('F1 mirror: Funhouse outside Lamplighter, $0, 3 clicks: the tag Funhouse gives ends the run at Lamplighter: holds', () => {
    const s = board(st => { ice(st, C.LAMP); ice(st, C.FUNHOUSE); st.runner.maxClicks = 3; });
    expect(agrees(s).holds).toBe(true);
  });
});

describe('hold walk, commit 3: credits move on both sides through the run', () => {
  it('B4 Whitespace with Unity, $0, 3 clicks: gets in (Unity breaks both subroutines for 2; 6.9.3b)', () => {
    const s = board(st => { ice(st, C.WHITESPACE); installProgramForTest(st, C.UNITY); st.runner.maxClicks = 3; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('B4 2 clicks ($1 after a click): Unity breaks only the end-the-run for 1 and the loss takes nothing: gets in', () => {
    const s = board(st => { ice(st, C.WHITESPACE); installProgramForTest(st, C.UNITY); st.runner.maxClicks = 2; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('B4 mirror: 1 click, $0: Unity breaks nothing: holds', () => {
    const s = board(st => { ice(st, C.WHITESPACE); installProgramForTest(st, C.UNITY); st.runner.maxClicks = 1; });
    expect(agrees(s).holds).toBe(true);
  });

  it('C1 Whitespace alone, $8, no decoder: gets in (three clicks make 11, less 3 is 8, more than 6; 9.8.7b)', () => {
    const s = board(st => { ice(st, C.WHITESPACE); st.runner.credits = 8; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('C1 mirror: $6 (9 less 3 is 6): holds', () => {
    const s = board(st => { ice(st, C.WHITESPACE); st.runner.credits = 6; });
    expect(agrees(s).holds).toBe(true);
  });

  it('C2 Valentão unrezzed, Corp $6, Runner $3 and tagged: gets in on runnerTurn (5 or more at the encounter; 6.4.3, 9.8.7b)', () => {
    const s = board(st => { ice(st, C.VALENTAO, false); st.corp.credits = 6; st.runner.credits = 3; st.runner.tags = 1; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [s.corp.servers.remote1.ice[0].instanceId])).toBe('getsIn');
  });

  it('C2 thisRun: the same run under way, the Runner at $3 with no clicks to earn: holds (3 against 1+2)', () => {
    const s = board(st => { ice(st, C.VALENTAO, false); st.corp.credits = 6; st.runner.credits = 3; st.runner.tags = 1; });
    startRunnerTurn(s);
    const r = toCorp(executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' }));
    const v = r.corp.servers.remote1.ice[0].instanceId;
    expect(r.priority?.holder).toBe('corp');
    const h = inCorp(r, () => serverHold(r, 'remote1', { when: 'thisRun', mustRez: [v], further: false }));
    expect(h.holds).toBe(true);
    expect(oracleGetsIn(r, 'remote1', 'thisRun', [v]).answer).toBe('holds');
  });

  it('E1 two Palisades, Cleaver, $1, Corp with 2 bad publicity: gets in (1 + 3 clicks + the fund of 2; 6.9.1b, 10.6.3)', () => {
    const s = board(st => { ice(st, C.PALISADE); ice(st, C.PALISADE); installProgramForTest(st, C.CLEAVER); st.runner.credits = 1; st.corp.badPublicity = 2; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('E1 mirror: no bad publicity: holds', () => {
    const s = board(st => { ice(st, C.PALISADE); ice(st, C.PALISADE); installProgramForTest(st, C.CLEAVER); st.runner.credits = 1; });
    expect(agrees(s).holds).toBe(true);
  });
});

describe('hold walk, commit 4: the run sequence (turnReach; brief 5.6)', () => {
  /** How many of `targets` the oracle's Runner breaches in order on its next turn, nothing more rezzed. */
  const reached = (s: GameState, targets: string[]) => oracle(s, { when: 'runnerTurn', targets, rez: new Set() }).reached;

  it('A3 one Brân 1.0, no breakers: 1 entry (a run and 2 clicks to break it of 4; 1.16.1, 5.2.7d)', () => {
    const s = board(st => { ice(st, C.BRAN); });
    expect(walk(s).entries).toBe(1);
    expect(reached(s, ['remote1', 'remote1'])).toBe(1);
  });

  it('A3 mirror: Palisade on a remote (strength 4) with Cleaver, $8: 3 entries (3 a run: boost 2, break 1; the 4th click earns the 9th)', () => {
    const s = board(st => { ice(st, C.PALISADE); installProgramForTest(st, C.CLEAVER); st.runner.credits = 8; });
    const h = walk(s);
    expect(h.holds).toBe(false);
    expect(h.entries).toBe(3);
    expect(reached(s, ['remote1', 'remote1', 'remote1', 'remote1'])).toBe(3);
  });

  it('Mayfly is trashed as its run ends: 1 entry through Palisade (its text; 6.9.6)', () => {
    const s = board(st => { ice(st, C.PALISADE); installProgramForTest(st, C.MAYFLY); st.runner.credits = 8; });
    expect(walk(s).entries).toBe(1);
    expect(reached(s, ['remote1', 'remote1'])).toBe(1);
  });

  it('one turn reaches each of two Brân servers alone but not both (the clicks are shared; 1.16.1)', () => {
    const s = board(st => { ice(st, C.BRAN); installIceForTest(st, C.BRAN, 'remote2', true); });
    const reach = (servers: string[]) => inCorp(s, () => turnReach(s, servers, servers.map(() => []))).reaches;
    expect([reach(['remote1']), reach(['remote2']), reach(['remote1', 'remote2'])]).toEqual([true, true, false]);
    expect(reached(s, ['remote1', 'remote2'])).toBe(1);
  });

  it("rezMoney's keep: two agenda remotes, each a rezzed Brân 1.0 outside an unrezzed Palisade: keep is one Palisade, not two (one turn reaches one of them)", () => {
    const s = board(st => {
      for (const id of ['remote1', 'remote2']) {
        installIceForTest(st, C.PALISADE, id, false);
        installIceForTest(st, C.BRAN, id, true);
        st.corp.servers[id].root.push(createCardInstance(st, '30067'));
      }
    });
    const money = inCorp(s, () => rezMoney(s));
    expect(money.byServer).toMatchObject({ remote1: 3, remote2: 3 });
    expect(money.keep).toBe(3);
    expect(reached(s, ['remote1', 'remote2'])).toBe(1);
  });
});

describe('hold walk, commit 5: what an ice takes besides breaks', () => {
  it('B1 Grubber outside Palisade, Cleaver, $4: holds (Grubber 5 to break or 6 to pay, Palisade 3: 8 against 7; 1.16.11b)', () => {
    const s = board(st => { ice(st, C.PALISADE); ice(st, C.GRUBBER); installProgramForTest(st, C.CLEAVER); st.runner.credits = 4; });
    expect(agrees(s).holds).toBe(true);
  });

  it('B1 mirror: $5: 8 against 8: gets in', () => {
    const s = board(st => { ice(st, C.PALISADE); ice(st, C.GRUBBER); installProgramForTest(st, C.CLEAVER); st.runner.credits = 5; });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('B2 Paywall alone, $0: gets in (3 clicks earn 3; it loses 1 and pays 1; 5.2.7b, 6.9.3a)', () => {
    const s = board(st => { ice(st, C.PAYWALL); });
    const h = agrees(s);
    expect(h).toMatchObject({ holds: false, need: 2 });
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('B2 mirror: 1 click, $1: the encounter takes the 1 it would pay: holds', () => {
    const s = board(st => { ice(st, C.PAYWALL); st.runner.maxClicks = 1; st.runner.credits = 1; });
    expect(agrees(s)).toMatchObject({ holds: true, need: 2 });
  });

  it('B3 Paywall alone, $1: need 2 (the encounter loss counted; 6.9.3a)', () => {
    const s = board(st => { ice(st, C.PAYWALL); st.runner.credits = 1; });
    expect(agrees(s).need).toBe(2);
  });

  // Thunderbolt Armaments: the subroutine the ice gains when rezzed during a run lasts for that run only (9.8.3e). The
  // first run ends; the second meets Diviner rezzed without it (the turn's whole truth, the 10:10Z ruling)
  it('R2 Thunderbolt Armaments, unrezzed Diviner, nothing installed: the first run ends, the second gets in', () => {
    const s = board(st => { st.corp.identity = createCardInstance(st, '34096'); ice(st, '30046', false); });
    expect(agrees(s).holds).toBe(false);
    const diviner = s.corp.servers.remote1.ice.map(c => c.instanceId);
    expect(oracleOn(s, diviner)).toBe('getsIn');
    expect(oracleGetsIn(s, 'remote1', 'runnerTurn', diviner).answer).toBe('holds');
  });

  it('R2, human game 49 turn 1 (Thunderbolt Armaments, Diviner on R&D, nothing installed): the walk agrees with the oracle', () => {
    const f = JSON.parse(readFileSync(new URL('./fixtures/hold-walk/thunderbolt-49-t1-rd.json', import.meta.url), 'utf8'));
    const s: GameState = f.state;
    const h = inCorp(s, () => serverHold(s, f.server, { when: 'runnerTurn', corpCredits: Infinity }));
    expect(h.holds).toBe(false);
    const all = s.corp.servers[f.server].ice.map(c => c.instanceId);
    expect(oracleGetsIn(s, f.server, 'runnerTurn', all, Infinity, undefined, true).answer).toBe('getsIn');
  });

  it('R2 mirror: one click (a single run): the rez holds, for the whole turn too', () => {
    const s = board(st => { st.corp.identity = createCardInstance(st, '34096'); ice(st, '30046', false); st.runner.maxClicks = 1; });
    const h = agrees(s);
    expect(h.holds).toBe(true);
    expect(h.rez).toHaveLength(1);
    expect(oracleGetsIn(s, 'remote1', 'runnerTurn', h.rez ?? [], undefined, undefined, true).answer).toBe('holds');
  });

  it('R2 mirror: a card installed to trash: gets in', () => {
    const s = board(st => { st.corp.identity = createCardInstance(st, '34096'); ice(st, '30046', false); installProgramForTest(st, C.CLEAVER); st.runner.grip = st.runner.grip.slice(0, 5); });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, s.corp.servers.remote1.ice.map(c => c.instanceId))).toBe('getsIn');
  });

  it('G1 mirror: two tags, $5: clearing both (2 clicks, $4) leaves 1 click to run and $1 for a 3-credit toll: holds', () => {
    const s = board(st => { ice(st, C.LAMP); st.runner.tags = 2; st.runner.credits = 5; });
    expect(agrees(s).holds).toBe(true);
  });

  it('G2 mirror: 4 clicks: 3 earn the 3 it pays: gets in', () => {
    const s = board(st => { ice(st, C.LAMP); });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });
});

// The failed run (ai-hold-retry, brief rev 2 section 2): a run that ends may be followed by another; `need` and `margin`
// stay a single run's (2.5), `holds` and `entries` are the turn's. Each board against the oracle's whole turn
describe('hold walk: a run that fails, then another (brief rev 2)', () => {
  const VICSEK = '36042';
  const VOVO = '34038';
  const pingBoard = (credits: number, clicks = 4) => board(st => { ice(st, C.LAMP); ice(st, C.PING, false); installProgramForTest(st, C.CLEAVER); st.runner.credits = credits; st.runner.maxClicks = clicks; });

  it("Ping's board: a single run is kept out, so `need` is above the budget, yet the turn gets in: margin above 0, holds false, entries 2 (2.5)", () => {
    const s = pingBoard(10);
    const h = agrees(s);
    expect(h.holds).toBe(false);
    expect(h.margin).toBeGreaterThan(0);
    // `entries` is the turn's too: run 1 ended at Ping (its subroutine left unbroken), the tag cleared ($2), then in
    // twice ($1 for Cleaver on Ping, $3 for Lamplighter's first subroutine, each time): $10 and 4 clicks
    expect(h.entries).toBe(2);
    // 3 clicks: one entry
    expect(serverHold(pingBoard(10, 3), 'remote1', { when: 'runnerTurn' }).entries).toBe(1);
  });

  it('an ice that trashed itself is gone on the next run: Vicsek outside Lamplighter, nothing installed, $7: in (its text: "Give the Runner 1 tag. Trash this ice."; 5.2.7g)', () => {
    // Run 1: Vicsek tags and trashes itself, Lamplighter's second subroutine ends the run (tagged); its first is a second
    // tag or 3 paid. Then the tags are cleared (a click and $2 each) and run 2 meets Lamplighter alone: pay 3, not
    // tagged, in. Two tags: 4 clicks and $7; one tag: 3 clicks, the fourth earns 1, $8 - 1: $7 either way. A single run
    // never gets in. The turn's line costs the budget exactly (the retry's own boundary)
    const s = board(st => { ice(st, C.LAMP); ice(st, VICSEK); st.runner.credits = 7; });
    const h = agrees(s);
    expect(h.holds).toBe(false);
    expect(h.need).toBe(Infinity);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('Vicsek mirror: $6: holds (a credit short of the line)', () => {
    const s = board(st => { ice(st, C.LAMP); ice(st, VICSEK); st.runner.credits = 6; });
    const h = agrees(s);
    expect(h.holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });

  it("a run ended on purpose: Ping's board at $5, its subroutine left unbroken (Cleaver's break saved for run 2): in", () => {
    // Run 1: Ping rezzed (a tag), its "End the run." left to resolve: nothing paid. A click and $2 clear the tag
    // (5.2.7g); run 2: Ping broken by Cleaver, Lamplighter's first subroutine paid (3), the second finds no tag. Breaking
    // Ping on run 1 too (the line without the ending left in) needs $9
    const s = pingBoard(5);
    const h = agrees(s);
    expect(h.holds).toBe(false);
    expect(oracleOn(s, [s.corp.servers.remote1.ice[1].instanceId])).toBe('getsIn');
  });

  it('the run ended on purpose, mirror: $4: holds', () => {
    const s = pingBoard(4);
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [s.corp.servers.remote1.ice[1].instanceId])).toBe('holds');
  }, 30_000); // the oracle walk takes about 3 s alone and passed 5 s on a loaded CI shard

  it('Vicsek mirror: 2 clicks (no click to clear the tag and run again), $7: holds', () => {
    const s = board(st => { ice(st, C.LAMP); ice(st, VICSEK); st.runner.credits = 7; st.runner.maxClicks = 2; });
    const h = agrees(s);
    expect(h.holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });

  it("a rez the Corp pays 0 for is a change a retry reads: Ping's board with Vovô Ozetti in the root (Ping's rez cost lowered by 2: its text)", () => {
    const s = pingBoard(10);
    installCorpForTest(s, VOVO, 'remote1', true);
    expect(rezCostOf(s, s.corp.servers.remote1.ice[1])).toBe(0);
    const h = agrees(s);
    expect(h.holds).toBe(false);
    expect(oracleOn(s, [s.corp.servers.remote1.ice[1].instanceId])).toBe('getsIn');
  });
});

// A liability rez (design answer of 16:29Z, 2): Piranhas' text, "As an additional cost to rez this ice, take 1 bad
// publicity or remove 1 tag" (the Corp's choice, 1.14.3a). Bad publicity taken during a run adds to the fund from the next
// run on (6.9.1b, 10.6.3a, 10.6.3c). Piranhas unrezzed on remote1 (in the rez set; HQ empty, so its "End the run if there
// are more cards in HQ than in the grip" does not fire, and its 1 net damage is taken), then Palisade on remote2 with
// Cleaver (3 a run: boost 2, break 1); 2 clicks, both runs
describe('hold walk: a liability rez, the Corp choosing bad publicity or a tag (Piranhas)', () => {
  const liability = (credits: number, tags: number) => {
    const s = board(st => {
      installIceForTest(st, '34117', 'remote1', false);
      installIceForTest(st, C.PALISADE, 'remote2', true);
      installProgramForTest(st, C.CLEAVER);
      st.runner.credits = credits;
      st.runner.tags = tags;
      st.runner.maxClicks = 2;
      st.corp.hq = [];
    });
    const piranhas = s.corp.servers.remote1.ice[0].instanceId;
    s.corp.credits = rezCostOf(s, s.corp.servers.remote1.ice[0]);
    const reaches = inCorp(s, () => turnReach(s, ['remote1', 'remote2'], [[piranhas], []])).reaches;
    const reached = oracle(s, { when: 'runnerTurn', targets: ['remote1', 'remote2'], rez: new Set([piranhas]) }).reached;
    return { reaches, reached };
  };

  it('untagged, the Corp can only take the bad publicity: its credit pays on remote2, $2 gets in', () => {
    expect(liability(2, 0)).toEqual({ reaches: true, reached: 2 });
  });

  it('bad publicity mirror: untagged, $1: kept out of remote2', () => {
    expect(liability(1, 0)).toEqual({ reaches: false, reached: 1 });
  });

  it('tagged (the tag reads nothing here), the Corp removes the tag and gives no fund: $2 is kept out of remote2', () => {
    expect(liability(2, 1)).toEqual({ reaches: false, reached: 1 });
  });

  it('tag mirror: tagged, $3: gets in without the fund', () => {
    expect(liability(3, 1)).toEqual({ reaches: true, reached: 2 });
  });
});

// Found-list row 31 (audit AI-HOLD-STEALTH-TWICE, probes/stealth-double.ts): Touchstone's credits are stealth credits that
// pay any cost during a run, counted once (runCredits). Corsair lowers Palisade (strength 4 on a remote) by 3 for each
// stealth credit, then breaks for 1
describe('hold walk: stealth credits counted once (found-list row 31)', () => {
  const corsair = (credits: number, pool: number, breaker = '36004') =>
    board(st => {
      ice(st, C.PALISADE);
      installProgramForTest(st, breaker);
      const t = createCardInstance(st, '36021');
      t.isRezzed = true;
      t.tokens = { credit: credits };
      st.runner.rig.hardware.push(t);
      st.runner.credits = pool;
      st.runner.maxClicks = 1;
    });

  it('Palisade, Corsair, Touchstone holding 2, pool 0: holds (2 stealth credits lower it; the break needs 1 more; before, need 0)', () => {
    const s = corsair(2, 0);
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });

  it('mirror: pool 1: it gets in', () => {
    const s = corsair(2, 1);
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  it('Touchstone pays any cost during the run: Cleaver, Touchstone holding 3, pool 0: it gets in; holding 2: holds', () => {
    const open = corsair(3, 0, C.CLEAVER);
    expect(agrees(open).holds).toBe(false);
    expect(oracleOn(open, [])).toBe('getsIn');
    const shut = corsair(2, 0, C.CLEAVER);
    expect(agrees(shut).holds).toBe(true);
    expect(oracleOn(shut, [])).toBe('holds');
  });

  // The run under way (runCredits' first branch: the engine's credits less its stealth credits): the same boards after
  // the Runner has made its run on remote1 with its one click, Palisade at its approach
  const during = (credits: number, pool: number) => {
    const s = corsair(credits, pool);
    startRunnerTurn(s);
    return toCorp(executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' }));
  };
  const thisRun = (r: GameState) => inCorp(r, () => serverHold(r, 'remote1', { when: 'thisRun', further: false }));

  it('thisRun: Corsair, Touchstone holding 2, pool 0, the run under way: holds (counted twice, 4 credits got in)', () => {
    const r = during(2, 0);
    expect(r.activeRun?.server).toBe('remote1');
    expect(thisRun(r).holds).toBe(true);
    expect(oracleGetsIn(r, 'remote1', 'thisRun', []).answer).toBe('holds');
  });

  it('thisRun mirror: pool 1: it gets in', () => {
    const r = during(2, 1);
    expect(thisRun(r).holds).toBe(false);
    expect(oracleGetsIn(r, 'remote1', 'thisRun', []).answer).toBe('getsIn');
  });

  // The engine pays in a fixed order (spendCredits: the fund, then the cards that pay during runs, then the pool), and the
  // walk with it. Rule 1.10.3c would let the Runner divide a payment; on these two boards the best division gets in where
  // the fixed order does not (found-list row 49). They break the day the engine gives the choice: then the walk must too
  const ordered = (inner: string, outer: string, breaker: string, credits: number, pool: number) =>
    board(st => {
      ice(st, inner);
      ice(st, outer);
      installProgramForTest(st, breaker);
      const t = createCardInstance(st, '36021');
      t.isRezzed = true;
      t.tokens = { credit: credits };
      st.runner.rig.hardware.push(t);
      st.runner.credits = pool;
      st.runner.maxClicks = 1;
    });

  it('fixed order, a loss on the way: Palisade then Paywall, Cleaver, Touchstone 3, pool 1: holds (Touchstone pays Palisade, Paywall takes the pool; paying 1 from the pool first would get in)', () => {
    const s = ordered(C.PAYWALL, C.PALISADE, C.CLEAVER, 3, 1);
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });

  it('fixed order, Corsair after a cost: Paywall then Palisade, Corsair, Touchstone 2, pool 3: holds (Paywall\'s 1 drains a stealth credit; paying it from the pool would get in)', () => {
    const s = ordered(C.PALISADE, C.PAYWALL, '36004', 2, 3);
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });

  // Aircheck (scripts/stage-d/aircheck-probe.ts): its run's credit hosts pay any cost, and the engine counts them with
  // the stealth credits (stealthCredits reads every run payer). Two Palisades on HQ (strength 2), Cleaver: 2 to break both
  const aircheck = (credits: number) => {
    const s0 = board(st => {
      st.corp.servers.hq.ice = [];
      installIceForTest(st, C.PALISADE, 'hq', true);
      installIceForTest(st, C.PALISADE, 'hq', true);
      installProgramForTest(st, C.CLEAVER);
      const a = createCardInstance(st, '36018');
      a.tokens = { credit: credits };
      st.runner.heap.push(a);
    });
    startRunnerTurn(s0);
    // the run made by the engine, then Aircheck's part of it (its hosted credits pay, the pool locked) set on a copy
    const s = structuredClone(executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' }));
    s.activeRun = { ...s.activeRun!, creditHosts: [s.runner.heap.at(-1)!.instanceId] };
    setRunFlag(s.activeRun, RunFlag.poolLocked);
    return { s, h: inCorp(s, () => serverHold(s, 'hq', { when: 'thisRun', further: false })), o: oracleGetsIn(s, 'hq', 'thisRun', []).answer };
  };

  it('Aircheck holding 1, pool locked at 0, two Palisades on HQ: holds (1 credit breaks one)', () => {
    const { h, o } = aircheck(1);
    expect(h.holds).toBe(true);
    expect(o).toBe('holds');
  });

  it('Aircheck mirror: holding 2: it gets in', () => {
    const { h, o } = aircheck(2);
    expect(h.holds).toBe(false);
    expect(o).toBe('getsIn');
  });

  // The locked pool (audit 2026-11-18 AI-RUN-POOL-LOCKED, scripts/stage-d/aircheck-probe.ts). Aircheck 36018: "you cannot
  // lose or spend credits from your credit pool" (the "cannot" wins, rules 1.2.2): the 'thisRun' budget is the pool's
  // part of every cost, so it is 0 while the pool is locked, as the engine spends none (spendablePool). One Palisade on
  // HQ (strength 2), Cleaver: 1 to break it
  const lockedPool = (hostedCredits: number, pool: number, locked: boolean, coalescence = 0) => {
    const s0 = board(st => {
      st.corp.servers.hq.ice = [];
      installIceForTest(st, C.PALISADE, 'hq', true);
      installProgramForTest(st, C.CLEAVER);
      if (coalescence) {
        const id = installProgramForTest(st, C.COALESCENCE);
        st.runner.rig.programs.find(c => c.instanceId === id)!.tokens = { power: coalescence };
      }
      const a = createCardInstance(st, '36018');
      a.tokens = { credit: hostedCredits };
      st.runner.heap.push(a);
    });
    startRunnerTurn(s0);
    const s = structuredClone(executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' }));
    s.runner.credits = pool;
    s.activeRun = { ...s.activeRun!, creditHosts: [s.runner.heap.at(-1)!.instanceId] };
    setRunFlag(s.activeRun, RunFlag.poolLocked, locked ? 1 : 0);
    return { h: inCorp(s, () => serverHold(s, 'hq', { when: 'thisRun', further: false })), o: oracleGetsIn(s, 'hq', 'thisRun', []).answer };
  };

  it('Aircheck holding 0, pool 5 locked, Palisade on HQ: holds, budget 0 (fails with the pool counted: need 1, budget 5)', () => {
    const { h, o } = lockedPool(0, 5, true);
    expect(h).toMatchObject({ holds: true, need: 1, budget: 0 });
    expect(o).toBe('holds');
  });

  it('mirror: the same board with the pool not locked: it gets in, budget 5', () => {
    const { h, o } = lockedPool(0, 5, false);
    expect(h).toMatchObject({ holds: false, need: 1, budget: 5 });
    expect(o).toBe('getsIn');
  });

  it('mirror: Aircheck holding 4, pool 5 locked: it gets in, need 0 (the hosted credits pay)', () => {
    const { h, o } = lockedPool(4, 5, true);
    expect(h).toMatchObject({ holds: false, need: 0, budget: 0 });
    expect(o).toBe('getsIn');
  });

  it("Coalescence's 2 credits during the run go into the locked pool (1.10.3a), so they cannot be spent either: holds (fails with its counters in the budget)", () => {
    const { h, o } = lockedPool(0, 0, true, 2);
    expect(h).toMatchObject({ holds: true, budget: 0 });
    expect(o).toBe('holds');
  });

  // A credit floor under the lock (found row 88 f, the red team of bundle H; provable since the engine fix of 2026-11-19:
  // Whitespace's loss goes through loseCredits, so a locked pool loses nothing, rule 1.2.2). Whitespace 30074: "The Runner
  // loses 3 credits." / "If the Runner has 6 credits or less, end the run." Unbroken on HQ (Cleaver breaks no code gate),
  // Aircheck's run with nothing left on the event, pool 7 locked: the engine takes nothing and 7 stands above the floor,
  // so the run gets in. The walk reads need 10 (7 after a loss of 3) against a budget of 0 (the locked pool pays no
  // cost): a false "holds". The floor reads the pool as it stands and the loss cannot happen; the budget is the wrong
  // quantity for both under the lock. Known-failing; the fix goes with the cards the count cannot read (the Runner
  // rework's shared card facts, found row 61): one Runner deck in the batch plays Aircheck.
  const lockedFloor = (pool: number, locked: boolean) => {
    const s0 = board(st => {
      st.corp.servers.hq.ice = [];
      installIceForTest(st, C.WHITESPACE, 'hq', true);
      installProgramForTest(st, C.CLEAVER);
      const a = createCardInstance(st, '36018');
      a.tokens = { credit: 0 };
      st.runner.heap.push(a);
    });
    startRunnerTurn(s0);
    const s = structuredClone(executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' }));
    s.runner.credits = pool;
    s.activeRun = { ...s.activeRun!, creditHosts: [s.runner.heap.at(-1)!.instanceId] };
    setRunFlag(s.activeRun, RunFlag.poolLocked, locked ? 1 : 0);
    return { h: inCorp(s, () => serverHold(s, 'hq', { when: 'thisRun', further: false })), o: oracleGetsIn(s, 'hq', 'thisRun', []).answer };
  };

  it('engine: Whitespace unbroken, Aircheck holding 0, pool 7 locked: the run gets in (nothing is lost, 7 is over the floor)', () => {
    expect(lockedFloor(7, true).o).toBe('getsIn');
  });

  it.fails('Whitespace unbroken, pool 7 locked (Aircheck): does not hold (today: holds, need 10, budget 0)', () => {
    expect(lockedFloor(7, true).h.holds).toBe(false);
  });

  it('twin: pool 6 locked: holds (the floor ends the run)', () => {
    const { h, o } = lockedFloor(6, true);
    expect(h.holds).toBe(true);
    expect(o).toBe('holds');
  });

  it('twin: pool 7 not locked: holds (the loss takes it to 4); pool 10 not locked: it gets in', () => {
    const open = lockedFloor(7, false);
    expect(open.h).toMatchObject({ holds: true, need: 10, budget: 7 });
    expect(open.o).toBe('holds');
    const rich = lockedFloor(10, false);
    expect(rich.h).toMatchObject({ holds: false, need: 10, budget: 10 });
    expect(rich.o).toBe('getsIn');
  });
});

describe('hold walk: break plans kept with the board they were worked out on (review R3)', () => {
  it('a breaker installed in place on the same board is read: Palisade, $5, holds; Cleaver added: gets in', () => {
    askedFreeze.on = false; // the in-place path is this test's subject: the freeze off (tests/setup.ts), the check is frameChecks' (R-115)
    try {
      const s = board(st => { ice(st, C.PALISADE); st.runner.credits = 5; });
      expect(serverHold(s, 'remote1', { when: 'runnerTurn' }).holds).toBe(true);
      installProgramForTest(s, C.CLEAVER);
      expect(serverHold(s, 'remote1', { when: 'runnerTurn' }).holds).toBe(false);
    } finally {
      askedFreeze.on = true;
    }
  });
});

describe("hold walk: a run's encounter is this run's (review R2)", () => {
  // A 'runnerTurn' question asked during an encounter (a rez window in a run reads keep) is about the Runner's next turn:
  // the subroutines broken on this encounter are not broken then (6.9.3, 6.9.4: an encounter ends with its run)
  it('rezzed Palisade, Palisade broken on the encounter under way, $0: the next turn still holds, as with no run', () => {
    const s = board(st => { ice(st, C.PALISADE); });
    const id = s.corp.servers.remote1.ice[0].instanceId;
    const before = walk(s);
    const during = structuredClone(s);
    during.activeRun = { ...(during.activeRun ?? {}), server: 'remote1', phase: 'encounter_ice', icePosition: 0, encounter: { iceId: id, broken: [true], boosts: {}, resolvingIndex: null, iceStrengthModifier: 0 } } as GameState['activeRun'];
    const h = walk(during);
    expect(before.holds).toBe(true);
    expect(h.holds).toBe(true);
    expect(h.need).toBe(before.need);
  });
});

/**
 * Stage D item 1 follow-up 4, part 1 (branch ai-runner-money; followup4-runner-money/design-answer.md): the Runner's
 * money the count missed, one fact per card in its entry (HoldFacts), one reader each. Money that arrives with the turn
 * (Coalescence's counters) is runnerEarnings'; money that arrives as a run begins (Side Hustle, Knickknack) is walk
 * state, from both starts; Lightning Laboratory's end-of-turn derez is the next turn's start only. Each board fails on
 * beta's count (which left these out), with its mirror; the truth from the engine oracle where it plays the board.
 */
describe("hold walk: the Runner's money the count missed (ai-runner-money part 1)", () => {
  /** Palisade rezzed on remote1 (Cleaver breaks it for 3 here), Cleaver installed, one click: the run's need is 3. */
  const palisade = (credits: number, setup: (s: GameState) => void = () => {}) =>
    board(st => {
      ice(st, C.PALISADE);
      installProgramForTest(st, C.CLEAVER);
      st.runner.credits = credits;
      st.runner.maxClicks = 1;
      st.runner.clicks = 1;
      setup(st);
    });
  const resource = (s: GameState, code: string, credits = 0) => {
    const c = createCardInstance(s, code);
    c.isRezzed = true;
    if (credits) c.tokens = { credit: credits };
    s.runner.rig.resources.push(c);
    return c;
  };
  const coalescence = (s: GameState, n: number) => {
    const id = installProgramForTest(s, C.COALESCENCE);
    s.runner.rig.programs.find(c => c.instanceId === id)!.tokens = { power: n };
  };
  const rest = (s: GameState) => inCorp(s, () => serverHold(s, 'remote1', { when: 'restOfTurn', corpCredits: s.corp.credits }));

  // Coalescence: "Hosted power counter: Gain 2 credits. Use this ability only during your turn." (9.5.1, 1.10.3a)
  it('Coalescence with 1 power counter, $1: the 2 credits pay Palisade\'s 3, it gets in (beta: holds)', () => {
    const s = palisade(1, st => coalescence(st, 1));
    const h = agrees(s);
    expect([h.holds, h.budget]).toEqual([false, 3]);
    expect(oracleOn(s, [])).toBe('getsIn');
  });
  it('Coalescence mirror: no counter left, it holds', () => {
    const s = palisade(1, st => coalescence(st, 0));
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });
  it('Coalescence: its counters as they stand from either start (a used counter is gone)', () => {
    const s = palisade(1, st => coalescence(st, 1));
    expect([runnerEarnings(s)[0], runnerEarnings(s, restOfTurn(s))[0]]).toEqual([2, 2]);
    expect(rest(s).holds).toBe(false);
  });
  // The run under way: its budget is the Runner's credits and, on its turn, the counters (6.9.3b, a paid ability window)
  const during = (n: number) => {
    const s = palisade(1, st => coalescence(st, n));
    startRunnerTurn(s);
    return toCorp(executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' }));
  };
  const thisRun = (r: GameState) => inCorp(r, () => serverHold(r, 'remote1', { when: 'thisRun', further: false }));
  it('Coalescence, the run under way at Palisade, $1 and 1 counter: it gets in (beta: holds)', () => {
    const r = during(1);
    expect(r.activeRun?.server).toBe('remote1');
    expect(thisRun(r)).toMatchObject({ holds: false, budget: 3 });
    expect(oracleGetsIn(r, 'remote1', 'thisRun', []).answer).toBe('getsIn');
  });
  it('Coalescence mirror, the run under way: no counter, it holds', () => {
    const r = during(0);
    expect(thisRun(r).holds).toBe(true);
    expect(oracleGetsIn(r, 'remote1', 'thisRun', []).answer).toBe('holds');
  });
  it("Coalescence mirror, the run's budget on the Corp's turn: the counters pay only during the Runner's turn, it holds", () => {
    const r = structuredClone(during(1));
    r.activePlayer = 'corp';
    expect(thisRun(r)).toMatchObject({ holds: true, budget: 1 });
  });

  // Side Hustle: "whenever a run begins, place 1 credit on this resource. When there are 6 or more hosted credits, take
  // all credits from this resource, trash it, and draw 1 card." (6.9.1c, 1.10.4a)
  it('Side Hustle holding 5, $0: the run places the 6th and pays 6, it gets in (beta: holds)', () => {
    const s = palisade(0, st => resource(st, C.SIDE_HUSTLE, 5));
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });
  it('Side Hustle mirror: holding 4, the run places the 5th and pays nothing, it holds', () => {
    const s = palisade(0, st => resource(st, C.SIDE_HUSTLE, 4));
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });
  it('Side Hustle holding 4, 2 clicks: the first run ends at Palisade, the second places the 6th and gets in (a credit placed is progress, `moved`)', () => {
    const s = palisade(0, st => {
      resource(st, C.SIDE_HUSTLE, 4);
      st.runner.maxClicks = 2;
      st.runner.clicks = 2;
    });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });
  it('Side Hustle: walk state from the rest of the turn too (holding 5, 1 click left: it gets in)', () => {
    expect(rest(palisade(0, st => resource(st, C.SIDE_HUSTLE, 5))).holds).toBe(false);
    expect(rest(palisade(0, st => resource(st, C.SIDE_HUSTLE, 4))).holds).toBe(true);
  });

  // Two Side Hustles on one board (review R1; 8 of the 21 deals the one-game check changed have two): each places its
  // own credit and pays its own payout, and one gone is that one only. Palisades on remote1, $0; the truth from the oracle
  const hustles = (a: number, b: number, clicks: number, palisades: number) =>
    palisade(0, st => {
      for (let k = 1; k < palisades; k++) ice(st, C.PALISADE);
      resource(st, C.SIDE_HUSTLE, a);
      resource(st, C.SIDE_HUSTLE, b);
      st.runner.maxClicks = clicks;
      st.runner.clicks = clicks;
    });
  it('two Side Hustles holding 4 and 4, 2 clicks: the second run pays both, 12 for one Palisade, it gets in (beta: holds)', () => {
    const s = hustles(4, 4, 2, 1);
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });
  it('two Side Hustles mirror: holding 3 and 3, 2 clicks: neither pays by the second run, it holds', () => {
    const s = hustles(3, 3, 2, 1);
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });
  it('two Side Hustles holding 5 and 5, 1 click, 3 Palisades: both pay, 12 for 9, it gets in (one payout is not enough)', () => {
    const s = hustles(5, 5, 1, 3);
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });
  it('two Side Hustles mirror: holding 5 and 4, 1 click, 3 Palisades: one pays 6 of the 9, it holds', () => {
    const s = hustles(5, 4, 1, 3);
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });
  it('two Side Hustles holding 0 and 5, 2 clicks, 2 Palisades: the second pays 6 on the first run and is gone, the first does not, it gets in', () => {
    const s = hustles(0, 5, 2, 2);
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });
  it('two Side Hustles mirror: holding 0 and 5, 2 clicks, 3 Palisades: the 6 the second paid is all there is (it is gone, it does not pay again), it holds', () => {
    const s = hustles(0, 5, 2, 3);
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });
  it('two Side Hustles holding 5 and 4, 2 clicks, 3 Palisades: each pays on its own run, 12 for 9, it gets in (the one gone is the one that paid)', () => {
    const s = hustles(5, 4, 2, 3);
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });

  // "Knickknack" O'Brian: "The first time each turn a run begins, you may trash 1 of your other installed cards. If you
  // do, gain credits equal to its printed install cost and draw 1 card." Counted as the bound (the largest printed
  // install cost among the other installed cards, the card kept; design answer section 3)
  it('Knickknack with Carnivore (printed 4), $0: the first run trashes it for 4, it gets in (beta: holds)', () => {
    const s = palisade(0, st => {
      resource(st, C.KNICKKNACK);
      const c = createCardInstance(st, C.CARNIVORE);
      c.isRezzed = true;
      st.runner.rig.hardware.push(c);
    });
    expect(agrees(s).holds).toBe(false);
    expect(oracleOn(s, [])).toBe('getsIn');
  });
  const knick = (installedThisTurn: boolean) =>
    palisade(0, st => {
      const k = resource(st, C.KNICKKNACK);
      if (installedThisTurn) k.installedTurn = turnKey(st);
      const c = createCardInstance(st, C.CARNIVORE);
      c.isRezzed = true;
      st.runner.rig.hardware.push(c);
      st.runsThisTurn = [{ server: 'hq', successful: false }];
    });
  it('Knickknack mirror: from the rest of a turn where a run has begun, its first run is over: it holds', () => {
    expect(rest(knick(false)).holds).toBe(true);
    // The next turn is a new turn: its first run is open again
    expect(walk(knick(false)).holds).toBe(false);
  });
  // "The first time each turn a run begins" counts the turn's runs, not the card's: a Knickknack installed after the
  // turn's first run gets no first run this turn (rules 9.3.2b, 9.6.5b, the example under 10.11.5; the engine's
  // firstEachTurn count, tests/firstEachTurn.test.ts)
  it('Knickknack installed this turn after a run began: no first run is left this turn, it holds (rules 9.6.5b, 10.11.5)', () => {
    expect(rest(knick(true)).holds).toBe(true);
  });
  it('Knickknack mirror: installed this turn with no run begun yet, the next run is the first, it gets in', () => {
    const s = knick(true);
    s.runsThisTurn = [];
    expect(rest(s).holds).toBe(false);
  });

  // Lightning Laboratory: "When this turn ends, derez 2 pieces of ice protecting that server" (the server it rezzed ice
  // on this turn, the engine's turn flag). All of them with 2 or fewer rezzed; else the Corp picks 2, and the count asks
  // every pick (ruling 8 (a)): it holds only if it holds for every pick
  const lightning = (s: GameState, server = 'remote1') => {
    const lab = createCardInstance(s, C.LIGHTNING);
    s.corp.scoreArea.push(lab);
    s.turnFlags = { ...s.turnFlags, [`lightning:${lab.instanceId}`]: Object.keys(s.corp.servers).indexOf(server) + 1 };
  };
  const derezzed = (s: GameState, ids: string[]) => {
    const t = structuredClone(s);
    for (const c of t.corp.servers.remote1.ice) if (ids.includes(c.instanceId)) c.isRezzed = false;
    t.turnFlags = {};
    return t;
  };
  it('Lightning Laboratory, Palisade alone rezzed, the Corp on $2: derezzed by the next turn and not rezzed again, it gets in (beta: holds)', () => {
    const s = palisade(0, st => {
      st.corp.credits = 2;
      lightning(st);
    });
    expect(walk(s).holds).toBe(false);
    // The truth on the board the turn's end leaves (Palisade facedown)
    expect(oracleOn(derezzed(s, [s.corp.servers.remote1.ice[0].instanceId]), [])).toBe('getsIn');
  });
  it('Lightning Laboratory mirrors: the rest of this turn meets Palisade rezzed; the Corp on $3 rezzes it again: both hold', () => {
    const s = palisade(0, st => {
      st.corp.credits = 2;
      lightning(st);
    });
    expect(rest(s).holds).toBe(true);
    const rich = palisade(0, st => {
      st.corp.credits = 3;
      lightning(st);
    });
    expect(walk(rich)).toMatchObject({ holds: true, rez: [rich.corp.servers.remote1.ice[0].instanceId] });
  });
  // Three rezzed, inner Palisade, two Whitespaces (Cleaver breaks neither code gate; with $3 or less the Runner is
  // stopped by either), the Corp on $0: the pick of both Whitespaces leaves Palisade alone, which $3 breaks
  const three = (outer: string) =>
    palisade(3, st => {
      st.corp.credits = 0;
      ice(st, C.WHITESPACE);
      ice(st, outer);
      lightning(st);
    });
  it('Lightning Laboratory, 3 rezzed: one pick of 2 lets the Runner in, so it does not hold (beta: holds)', () => {
    const s = three(C.WHITESPACE);
    const ids = s.corp.servers.remote1.ice.map(c => c.instanceId);
    expect(inCorp(s, () => turnEndDerezPicks(s, ['remote1']))).toEqual([[ids[0], ids[1]], [ids[0], ids[2]], [ids[1], ids[2]]]);
    expect(walk(s).holds).toBe(false);
    // The truth per pick (the board the turn's end leaves): only the Whitespaces' pick gets in
    expect([[ids[0], ids[1]], [ids[0], ids[2]], [ids[1], ids[2]]].map(p => oracleOn(derezzed(s, p), []))).toEqual(['holds', 'holds', 'getsIn']);
    // keepFor's run sequence: reached, by that pick
    const q = inCorp(s, () => reachQuestion(s, ['remote1']));
    expect(q.others?.length).toBe(2);
    expect(inCorp(s, () => reachSets(q)(['remote1']))).toBe(true);
    expect(inCorp(s, () => reachOrder(q, ['remote1']))).toBe(true);
    expect(inCorp(s, () => turnReach(s, ['remote1'], [[]]).reaches)).toBe(true);
  });
  it('Lightning Laboratory mirror, 3 rezzed: a third Whitespace instead of Palisade, every pick leaves one: it holds', () => {
    const s = palisade(3, st => {
      st.corp.credits = 0;
      st.corp.servers.remote1.ice = [];
      ice(st, C.WHITESPACE);
      ice(st, C.WHITESPACE);
      ice(st, C.WHITESPACE);
      lightning(st);
    });
    expect(walk(s).holds).toBe(true);
    expect(inCorp(s, () => reachSets(reachQuestion(s, ['remote1']))(['remote1']))).toBe(false);
    expect(inCorp(s, () => reachOrder(reachQuestion(s, ['remote1']), ['remote1']))).toBe(false);
    expect(rest(three(C.WHITESPACE)).holds).toBe(true);
  });

  // The engine and the count agree on what the turn's end derezzes: with 2 rezzed, both; with 3, the engine asks the
  // Corp for 2 of them, and every answer it may give is one of the count's picks
  it("Lightning Laboratory: the engine's turn end derezzes what the next turn's start has derezzed (2 rezzed)", () => {
    let s = scoreForTest(newGame(), C.LIGHTNING);
    const a = installIceForTest(s, C.PALISADE, 'hq', false);
    const b = installIceForTest(s, C.WHITESPACE, 'hq', false);
    s = run(s, 'hq');
    s = keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: [a, b] }));
    s.activeRun = null;
    expect([a, b].map(id => findCardAnywhere(s, id)!.isRezzed)).toEqual([true, true]);
    const next = walkStart(s, true);
    expect([a, b].map(id => next.derezzed.has(id))).toEqual([true, true]);
    expect([a, b].map(id => walkStart(s, true, false).derezzed.has(id))).toEqual([false, false]);
    s = passTurn(s);
    expect([a, b].map(id => findCardAnywhere(s, id)!.isRezzed)).toEqual([false, false]);
  });
  it("Lightning Laboratory: with 3 rezzed the engine's choices are the count's picks", () => {
    let s = scoreForTest(newGame(), C.LIGHTNING);
    const a = installIceForTest(s, C.PALISADE, 'hq', false);
    const b = installIceForTest(s, C.WHITESPACE, 'hq', false);
    const c = installIceForTest(s, C.WHITESPACE, 'hq', true);
    s = run(s, 'hq');
    s = keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: [a, b] }));
    s.activeRun = null;
    const picks = turnEndDerezPicks(s, ['hq']);
    expect(picks.map(p => [...p].sort())).toEqual([[a, b], [a, c], [b, c]].map(p => [...p].sort()));
    const ended = passTurn(s);
    const prompt = ended.pendingPrompts[0];
    expect(prompt?.kind === 'effect_cards' && [...prompt.candidateIds].sort()).toEqual([a, b, c].sort());
    expect(prompt?.kind === 'effect_cards' && [prompt.min, prompt.max]).toEqual([2, 2]);
  });
});

// Saci (34017, Liberation): "Install only on a piece of ice. Whenever host ice is rezzed or derezzed, gain 3 credits."
// (ai-rez-set; red team 2026-11-18-rez-set finding 1). The card fact holdFacts.hostRezPays; the walk takes the credits
// off the need where the Corp rezzes the host (9.2.8: the reaction window after the rez, before the encounter)
describe('hold walk: the money a rez pays the Runner (Saci, ai-rez-set)', () => {
  const SACI = '34017';
  /** Palisade on remote1 (Cleaver breaks it for 3), rezzed or not, Saci hosted on it or not; $0 and one click. */
  const saciBoard = (palisadeRezzed: boolean, withSaci: boolean) =>
    board(st => {
      const id = ice(st, C.PALISADE, palisadeRezzed);
      installProgramForTest(st, C.CLEAVER);
      if (withSaci) hosted(st, SACI, id, 0);
      st.runner.maxClicks = 1;
      st.runner.clicks = 1;
    });
  it('unrezzed Palisade hosting Saci, Cleaver, $0, 1 click: the rez pays the 3 the break costs, it gets in (beta: holds for the rez)', () => {
    const s = saciBoard(false, true);
    const pal = s.corp.servers.remote1.ice[0].instanceId;
    expect(agrees(s).holds).toBe(false);
    expect(inCorp(s, () => serverHold(s, 'remote1', { when: 'runnerTurn', mustRez: [pal] })).holds).toBe(false);
    expect(oracleOn(s, [pal])).toBe('getsIn');
  });
  it('mirror: no Saci, the rez holds', () => {
    const s = saciBoard(false, false);
    const h = agrees(s);
    expect([h.holds, h.rez]).toEqual([true, [s.corp.servers.remote1.ice[0].instanceId]]);
  });
  it('mirror: the Palisade already rezzed, no rez this turn: Saci pays nothing, it holds', () => {
    const s = saciBoard(true, true);
    expect(agrees(s).holds).toBe(true);
    expect(oracleOn(s, [])).toBe('holds');
  });
  it('thisRun: the run approaching the unrezzed Palisade with Saci on it, $0: the rez does not hold', () => {
    const s = saciBoard(false, true);
    startRunnerTurn(s);
    const r = toCorp(executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote1' }));
    const pal = r.corp.servers.remote1.ice[0].instanceId;
    expect(inCorp(r, () => serverHold(r, 'remote1', { when: 'thisRun', mustRez: [pal], further: false })).holds).toBe(false);
    expect(oracleGetsIn(r, 'remote1', 'thisRun', [pal]).answer).toBe('getsIn');
  });
  // A Saci the walk has trashed pays nothing (review R1): Bumi 1.0 outermost and unrezzed ("When you rez this ice during a
  // run against this server, you may trash 1 installed trojan program"; Saci is a trojan, the Corp chooses, ruling 6),
  // the unrezzed Palisade inside it hosting Saci; $0 and 3 clicks. The Runner breaks Bumi with 2 clicks (or lets its
  // subroutines trash Cleaver); with Saci trashed the Palisade's rez pays nothing and Cleaver's 3 is not there
  const bumiOuter = (saciOn: 'palisade' | 'bumi') =>
    board(st => {
      const pal = ice(st, C.PALISADE, false);
      const bumi = ice(st, '35041', false);
      installProgramForTest(st, C.CLEAVER);
      hosted(st, SACI, saciOn === 'palisade' ? pal : bumi, 0);
      st.runner.maxClicks = 3;
      st.runner.clicks = 3;
    });
  it("Bumi 1.0 outside the Palisade that hosts Saci, $0: Bumi's rez trashes Saci, the Palisade's rez pays nothing, it holds", () => {
    const s = bumiOuter('palisade');
    const all = s.corp.servers.remote1.ice.map(c => c.instanceId);
    const h = agrees(s);
    expect([h.holds, [...(h.rez ?? [])].sort()]).toEqual([true, [...all].sort()]);
    expect(oracleOn(s, all)).toBe('holds');
  });
  it('Bumi mirror: Saci on Bumi itself: its 3 arrive with that rez, so the Corp holds with the Palisade alone and Bumi left unrezzed', () => {
    const s = bumiOuter('bumi');
    const [pal] = s.corp.servers.remote1.ice.map(c => c.instanceId);
    const h = agrees(s);
    expect([h.holds, h.rez]).toEqual([true, [pal]]);
    expect(oracleOn(s, s.corp.servers.remote1.ice.map(c => c.instanceId))).toBe('getsIn');
  });
  // The derez half is not walked: a derez at the Runner's turn start (Tranquilizer's derezHostAt) or at a turn's end
  // (Lightning Laboratory, Lycian) pays the Runner 3 that the walk does not see (hand-off, ai-rez-set)
  it.todo("Saci's derez half: a host derezzed by the walk's start (Tranquilizer, Lightning Laboratory, Lycian) pays the Runner 3");
});

// Red team F13 (ruled 02:50Z): cards outside the batch pool the walk does not model yet. The next set's thread, or the
// thread that brings one into a batch deck, turns its line into a row with a mirror and the oracle
describe('hold walk: not modelled yet (cards outside the batch pool)', () => {
  it.todo('Event Horizon: "trash: End the run", a paid ability usable during any run on its server (rezzed: holds whatever the credits)');
  it.todo('Attini at threat 3: credits cannot be spent while its subroutines resolve (no paying through)');
  it.todo('Capacitor: +2 strength while the Runner is tagged (a tag on the way raises the break price)');
  it.todo('Phoneutria and Virtual Service Agent: a tag when the Runner passes the ice');
  it.todo('Cloud Eater');
  it.todo("Logjam's counters placed on rez");
  it.todo('Hammer and Sorocaban Blade: a subroutine that trashes the breaker needed further in (today: not modelled, errs toward "does not hold")');
  it.todo("Thunderbolt Armaments' +1 strength on the ice it rezzes during a run (its gained subroutine is modelled)");
});
