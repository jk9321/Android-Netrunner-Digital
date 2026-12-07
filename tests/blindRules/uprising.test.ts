// Blind rules tests: written from the card text and the Comprehensive Rules v26.03 only. See README.md.
import { describe, expect, it } from 'vitest';
import { breakerStrength, executeAction, GameState, iceStrength, iceSubroutines, isLegalAction } from '../../src/core';
import {
  giveCard,
  installCorpForTest,
  installIceForTest,
  installProgramForTest,
  newGame,
  run,
  runnerInstall,
  scoreForTest,
  setIdentity,
  startRunnerTurn,
  useAbility,
} from '../helpers';
import { accessedSince, chooseCard, drive, Handler, pick } from './util';
import { ability, boost, brk, corpCard, corpTurn, encountering, grip, instance, moveTo, nextTurn, playCard } from './drivers';

// Uprising
const DEVIL_CHARM = '26068';
const BOOMERANG = '26075';
const AFTERIMAGE = '26079';
const ANICCAM = '26084';
const MANTLE = '26088';
const PENROSE = '26089';
const TALUT = '26091';
const DREAMNET = '26095';
const MEGAPRIX = '26096';
const VACHERON = '26097';
const NEXT_ACTIVATION = '26103';
const SCAPENET = '26104';
const KONJIN = '26109';
const PRECOG = '26110';
const SYNC = '26118';
const GANKED = '26119';
const TRANSPORT = '26121';
const AKHET = '26123';
const WINCHESTER = '26125';
const ARGUS = '26126';
const CAYAMBE = '26127';
const NAPD = '26130';
const BELLONA = '26114';
// Downfall
const LAT = '26019'; // 1 base link

// System Gateway
const CLEAVER = '30006';
const SURE_GAMBLE = '30030';
const MAYFLY = '30032';
const PING = '30055';
const OFFWORLD = '30067';
const PALISADE = '30072';
const TITHE = '30073';

const corpPicks =
  (re: RegExp): Handler =>
  p =>
    p.side === 'corp' && p.kind === 'effect_choice' ? pick(p, re) : undefined;
const runnerPicks =
  (re: RegExp): Handler =>
  p =>
    p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, re) : undefined;
/** Answers Psi Game bids: the Corp bids `corp`, the Runner `runner`; other prompts go to `rest`. */
const psi =
  (corp: number, runner: number, rest: Handler = () => undefined): Handler =>
  (p, s) =>
    p.kind === 'effect_choice' && /psi/i.test(p.message) ? pick(p, new RegExp(`^${p.side === 'corp' ? corp : runner}$`)) : rest(p, s);
/** Answers trace prompts: both sides spend nothing; other prompts go to `rest`. */
const traceZero =
  (rest: Handler = () => undefined): Handler =>
  (p, s) =>
    p.kind === 'effect_choice' && /trace|link/i.test(p.message) && p.options.some(o => o.id === '0') ? pick(p, /^0$/) : rest(p, s);
/** Plays a lockdown operation on a Corp turn and returns the state. */
function lockdown(s: GameState, code: string, h: Handler = () => undefined): GameState {
  corpTurn(s);
  s.corp.credits += 5;
  const id = giveCard(s, 'corp', code);
  return drive(executeAction(s, playCard('corp', id)), h);
}

// ===================================================================================================
// Lockdowns (rules 3.5.1c)
// ===================================================================================================

describe('NEXT Activation Command ("Each piece of ice gets +2 strength. The Runner cannot use non-icebreaker cards to break subroutines"; lockdown)', () => {
  it('Boomerang (hardware) cannot break; Cleaver (icebreaker) can', () => {
    let s = newGame();
    const pal = installIceForTest(s, PING, 'hq', true);
    s = lockdown(s, NEXT_ACTIVATION);
    s = nextTurn(s);
    let b: string;
    [s, b] = runnerInstall(s, BOOMERANG);
    s = drive(s, p => (p.side === 'runner' && (p.kind === 'effect_cards' || p.kind === 'effect_choice') ? chooseCard(p, pal) : undefined));
    const cl = installProgramForTest(s, CLEAVER);
    s.runner.credits = 10;
    s = drive(run(s, 'hq'), undefined, encountering);
    expect(isLegalAction(s, ability('runner', b))).toBe(false);
    s = executeAction(s, boost(cl)); // Ping 1 + 2 = 3 = Cleaver's 3: no boost needed, but harmless
    expect(isLegalAction(s, brk(cl, 0))).toBe(true);
  });
});

describe('SYNC Rerouting ("Whenever a run begins, give the Runner 1 tag unless they pay 4 credits")', () => {
  it('paying 4 avoids the tag; with 3 credits the Runner takes it', () => {
    for (const [credits, tags] of [
      [5, 0],
      [3, 1],
    ]) {
      let s = lockdown(newGame(), SYNC);
      s = nextTurn(s);
      s.runner.credits = credits;
      s = drive(run(s, 'archives'), runnerPicks(/pay|4/i));
      expect(s.runner.tags).toBe(tags);
      expect(s.runner.credits).toBe(tags ? 3 : 1);
    }
  });
});

describe('Argus Crackdown ("Whenever the Runner makes a successful run on a server protected by ice, do 2 meat damage")', () => {
  it('HQ with ice: 2 meat; Archives without ice: nothing', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq', false); // unrezzed: still protects HQ
    s = lockdown(s, ARGUS);
    s = nextTurn(s);
    grip(s, 5);
    s = drive(run(s, 'archives'));
    expect(s.runner.grip).toHaveLength(5);
    s = drive(run(s, 'hq'));
    expect(s.runsThisTurn[1].successful).toBe(true);
    expect(s.runner.grip).toHaveLength(3);
  });
});

describe('NAPD Cordon ("As an additional cost to steal an agenda, the Runner must pay 4 credits plus 2 credits for each advancement counter")', () => {
  // Rules 1.17.4 steal costs.
  function steal(credits: number) {
    let s = newGame();
    const ag = installCorpForTest(s, OFFWORLD, 'remote-1');
    corpCard(s, ag)!.advancementCounters = 2;
    s = lockdown(s, NAPD);
    s = nextTurn(s);
    s.runner.credits = credits;
    return drive(run(s, 'remote-1'), runnerPicks(/steal|pay/i));
  }

  it('2 counters: 8 credits steals it', () => {
    const s = steal(8);
    expect(s.runner.scoreArea.map(c => c.cardCode)).toContain(OFFWORLD);
    expect(s.runner.credits).toBe(0);
  });

  it('7 credits: not stolen', () => {
    const s = steal(7);
    expect(s.runner.scoreArea).toHaveLength(0);
    expect(s.runner.credits).toBe(7);
  });
});

describe('Hyoubu Precog Manifold ("Whenever the Runner makes a successful run on the chosen server, play a Psi Game. If the bids differ, end the run")', () => {
  function go(corp: number, runner: number, server = 'hq') {
    let s = lockdown(newGame(), PRECOG, corpPicks(/^hq$|hq/i));
    s = nextTurn(s);
    s.runner.credits = 5;
    s.corp.credits = 5;
    const log = s.log.length;
    s = drive(run(s, server), psi(corp, runner));
    return { s, accessed: accessedSince(s, log) };
  }

  it('bids match: the Runner accesses HQ', () => {
    const { accessed } = go(1, 1);
    expect(accessed).toHaveLength(1);
  });

  it('a run on R&D: no Psi Game', () => {
    const { s, accessed } = go(0, 1, 'rd');
    expect(accessed).toHaveLength(1);
    expect(s.runner.credits).toBe(5);
  });
});

// ===================================================================================================
// Encounter stack: Konjin, Ganked!
// ===================================================================================================

describe('Konjin ("If the bids differ, you may choose another rezzed piece of ice. The Runner encounters that ice")', () => {
  // Rules 6.1.4: Ping's ETR ends the run during the nested encounter.
  function go(corp: number, runner: number) {
    let s = newGame();
    installIceForTest(s, KONJIN, 'hq', true);
    const ping = installIceForTest(s, PING, 'rd', true);
    startRunnerTurn(s);
    s.runner.credits = 5;
    s.corp.credits = 5;
    s = drive(run(s, 'hq'), psi(corp, runner, p => (p.side === 'corp' && (p.kind === 'effect_cards' || p.kind === 'effect_choice') ? chooseCard(p, ping) : undefined)));
    return s;
  }

  it('bids differ: the Runner encounters Ping and the run ends', () => {
    const s = go(0, 1);
    expect(s.runsThisTurn[0].successful).toBe(false);
  });

  it('bids match: Konjin has no subroutines, the run succeeds', () => {
    const s = go(1, 1);
    expect(s.runsThisTurn[0].successful).toBe(true);
  });
});

describe('Ganked! ("you may trash it to choose a rezzed piece of ice protecting this server. The Runner encounters that ice")', () => {
  // Rules 6.1.4a: ending the run also ends the breach, so the agenda still waiting is not accessed.
  function go(useIt: boolean) {
    let s = newGame();
    const pal = installIceForTest(s, PALISADE, 'remote-1', true);
    const g = installCorpForTest(s, GANKED, 'remote-1');
    installCorpForTest(s, OFFWORLD, 'remote-1');
    const cl = installProgramForTest(s, CLEAVER);
    startRunnerTurn(s);
    s.runner.credits = 10;
    s = drive(run(s, 'remote-1'), undefined, encountering);
    s = executeAction(s, boost(cl));
    s = executeAction(s, brk(cl, 0));
    s.runner.credits = 0; // no more breaks
    const log = s.log.length;
    s = drive(s, (p, st) => {
      if (p.kind === 'access_order') {
        const o = p.options.find(o => o.id.includes(g)) ?? p.options[0];
        return { kind: 'access_order', optionId: o.id };
      }
      if (p.side === 'corp' && p.kind === 'effect_choice' && p.options.some(o => o.id.includes(pal))) return chooseCard(p, pal);
      if (p.side === 'corp' && p.kind === 'effect_cards' && p.candidateIds.includes(pal)) return chooseCard(p, pal);
      if (p.side === 'corp' && p.kind === 'effect_choice') return pick(p, useIt ? /yes|trash/i : /^no$|no|decline/i);
      if (p.side === 'runner' && p.kind === 'effect_choice' && /steal/i.test(p.message + JSON.stringify(p.options))) return pick(p, /steal/i);
      void st;
      return undefined;
    });
    return { s, g, accessed: accessedSince(s, log) };
  }

  it('used: Palisade ends the run during the breach; the agenda is not stolen', () => {
    const { s, g } = go(true);
    expect(corpCard(s, g)).toBeUndefined();
    expect(s.runner.scoreArea).toHaveLength(0);
  });

  it('declined: the agenda is stolen', () => {
    const { s } = go(false);
    expect(s.runner.scoreArea.map(c => c.cardCode)).toContain(OFFWORLD);
  });
});

// ===================================================================================================
// Agendas
// ===================================================================================================

describe('Project Vacheron ("When this agenda would be added to the Runner\'s score area from anywhere except Archives, instead ... 4 hosted agenda counters ... worth 0")', () => {
  // Rules 9.9.8 replacement (example under 9.9.9).
  it('stolen from Archives: 3 points at once', () => {
    let s = newGame();
    const v = giveCard(s, 'corp', VACHERON);
    moveTo(s.corp.hq, s.corp.archives.faceDown, v);
    startRunnerTurn(s);
    s = drive(run(s, 'archives'));
    expect(s.runner.score).toBe(3);
    expect(s.runner.scoreArea[0].tokens.agenda ?? 0).toBe(0);
  });
});

describe('Bellona ("As an additional cost to steal this agenda, the Runner must pay 5 credits")', () => {
  it('4 credits: not stolen; 5: stolen', () => {
    for (const credits of [4, 5]) {
      let s = newGame();
      installCorpForTest(s, BELLONA, 'remote-1');
      startRunnerTurn(s);
      s.runner.credits = credits;
      s = drive(run(s, 'remote-1'), runnerPicks(/steal|pay/i));
      expect(s.runner.score).toBe(credits === 5 ? 3 : 0);
    }
  });
});

describe('Megaprix Qualifier ("if there is another copy ... in either player\'s score area, place 1 agenda counter ... worth 1 more agenda point")', () => {
  it('the first is worth 1; the second (one already scored) is worth 2', () => {
    let s = newGame();
    s = drive(scoreForTest(s, MEGAPRIX, 'remote-1'));
    expect(s.corp.score).toBe(1);
    s = drive(scoreForTest(s, MEGAPRIX, 'remote-2'));
    expect(s.corp.score).toBe(3);
  });

});

describe('Transport Monopoly ("Hosted agenda counter: This run cannot be declared successful. Use this ability only during a run")', () => {
  // Rules 6.9.5: only step a (declared successful) is stopped; the Runner still breaches (6.8.4a, Crisium Grid example).
  it('used during a run on HQ: not declared successful, but the Runner still breaches; 1 counter left', () => {
    let s = newGame();
    s = drive(scoreForTest(s, TRANSPORT));
    const tm = s.corp.scoreArea[0].instanceId;
    expect(s.corp.scoreArea[0].tokens.agenda).toBe(2);
    expect(isLegalAction(s, ability('corp', tm))).toBe(false);
    startRunnerTurn(s);
    const log = s.log.length;
    s = run(s, 'hq');
    s = drive(useAbility(s, 'corp', tm));
    expect(accessedSince(s, log)).toHaveLength(1);
    expect(s.runsThisTurn[0].successful).toBe(false);
    expect(s.corp.scoreArea[0].tokens.agenda).toBe(1);
  });
});

// ===================================================================================================
// Ice
// ===================================================================================================

describe('Winchester ("While this ice is protecting HQ, it gains [Trace[3]. If successful, end the run] after its other subroutines")', () => {
  it('3 subroutines on HQ, 2 on R&D; on HQ the third ends the run', () => {
    const s0 = newGame();
    const a = installIceForTest(s0, WINCHESTER, 'hq', true);
    const b = installIceForTest(s0, WINCHESTER, 'rd', true);
    expect(iceSubroutines(s0, corpCard(s0, a)!)).toHaveLength(3);
    expect(iceSubroutines(s0, corpCard(s0, b)!)).toHaveLength(2);
    startRunnerTurn(s0);
    s0.runner.clicks = 2;
    let s = drive(run(s0, 'rd'), traceZero());
    expect(s.runsThisTurn[0].successful).toBe(true);
    s = drive(run(s, 'hq'), traceZero());
    expect(s.runsThisTurn[1].successful).toBe(false);
  });
});

describe('Akhet ("While there are 3 or more hosted advancement counters, this ice gets +3 strength and the Runner cannot break more than 1 of its printed subroutines during each encounter")', () => {
  it('2 counters: 2 strength, Cleaver breaks both; 3 counters: 5 strength and only 1', () => {
    for (const counters of [2, 3]) {
      let s = newGame();
      const a = installIceForTest(s, AKHET, 'hq', true);
      corpCard(s, a)!.advancementCounters = counters;
      expect(iceStrength(s, corpCard(s, a)!)).toBe(counters === 3 ? 5 : 2);
      const cl = installProgramForTest(s, CLEAVER);
      startRunnerTurn(s);
      s.runner.credits = 20;
      s = drive(run(s, 'hq'), undefined, encountering);
      if (counters === 3) for (let i = 0; i < 2; i++) s = executeAction(s, boost(cl));
      expect(isLegalAction(s, brk(cl, [0, 1]))).toBe(counters === 2);
      expect(isLegalAction(s, brk(cl, 0))).toBe(true);
    }
  });
});

// ===================================================================================================
// Corp: operations, upgrades, identity
// ===================================================================================================

describe('Scapenet ("Play only if the Runner made a successful run during their last turn. Trace[7]. If successful, remove 1 installed chip or virtual card from the game")', () => {
  it('no run last turn: not playable', () => {
    let s = newGame();
    startRunnerTurn(s);
    s = nextTurn(s);
    s.corp.credits = 5;
    const id = giveCard(s, 'corp', SCAPENET);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });
});

describe('Cayambe Grid ("Whenever the Runner approaches this server, end the run unless they pay 2 credits for each advanced piece of ice protecting this server")', () => {
  it('2 advanced ice: pay 4 or the run ends', () => {
    for (const credits of [4, 3]) {
      let s = newGame();
      installCorpForTest(s, CAYAMBE, 'remote-1', true);
      const a = installIceForTest(s, PALISADE, 'remote-1', false);
      const b = installIceForTest(s, PALISADE, 'remote-1', false);
      corpCard(s, a)!.advancementCounters = 1;
      corpCard(s, b)!.advancementCounters = 1;
      startRunnerTurn(s);
      s.runner.credits = credits;
      s = drive(run(s, 'remote-1'), runnerPicks(/pay|4/i));
      expect(s.runsThisTurn[0].successful).toBe(credits === 4);
    }
  });
});

// ===================================================================================================
// Runner
// ===================================================================================================

describe('Devil Charm ("you may remove this hardware from the game. If you do, that ice gets -6 strength for the remainder of this run")', () => {
  it('Palisade 2 -> -4 (rules 1.1.3: values can be negative); Mayfly breaks it without boosting', () => {
    let s = newGame();
    const pal = installIceForTest(s, PALISADE, 'hq', true);
    let d: string;
    [s, d] = runnerInstall(s, DEVIL_CHARM);
    const m = installProgramForTest(s, MAYFLY);
    s.runner.credits = 1;
    s = drive(run(s, 'hq'), runnerPicks(/yes|remove/i), encountering);
    expect(s.removedFromGame.map(c => c.instanceId)).toContain(d);
    expect(iceStrength(s, corpCard(s, pal)!)).toBe(-4);
    expect(isLegalAction(s, brk(m, 0))).toBe(true);
  });
});

describe('Cybertrooper Talut ("+1 link. Whenever you install a non-AI icebreaker, that icebreaker gets +2 strength for the remainder of the turn")', () => {
  it('Cleaver installed: 5 this turn, 3 the next; Mayfly (AI) stays 1', () => {
    let s = newGame();
    [s] = runnerInstall(s, TALUT);
    let cl: string;
    let m: string;
    [s, cl] = runnerInstall(s, CLEAVER);
    [s, m] = runnerInstall(s, MAYFLY);
    expect(breakerStrength(s, instance(s, cl)!)).toBe(5);
    expect(breakerStrength(s, instance(s, m)!)).toBe(1);
    s = nextTurn(nextTurn(s));
    expect(breakerStrength(s, instance(s, cl)!)).toBe(3);
  });
});

describe('DreamNet ("The first time each turn you make a successful run, draw 1 card. If ... you have at least 2 link, also gain 1 credit")', () => {
  it('0 link: draws 1, no credit; second run: nothing', () => {
    let s = newGame();
    [s] = runnerInstall(s, DREAMNET);
    s.runner.clicks = 2;
    s.runner.credits = 0;
    const g = s.runner.grip.length;
    s = drive(run(s, 'archives'));
    expect(s.runner.grip.length).toBe(g + 1);
    expect(s.runner.credits).toBe(0);
    s = drive(run(s, 'archives'));
    expect(s.runner.grip.length).toBe(g + 1);
  });

  it('2 link (Lat 1 + Talut 1): draws 1 and gains 1', () => {
    let s = newGame();
    setIdentity(s, 'runner', LAT);
    [s] = runnerInstall(s, DREAMNET);
    [s] = runnerInstall(s, TALUT);
    s.runner.clicks = 1;
    s.runner.credits = 0;
    s = drive(run(s, 'archives'));
    expect(s.runner.credits).toBe(1);
  });
});

describe('Aniccam ("The first time each turn an event is trashed (from any location), draw 1 card")', () => {
  it('playing Sure Gamble draws 1 (it is trashed after resolving); a second event draws nothing', () => {
    let s = newGame();
    [s] = runnerInstall(s, ANICCAM);
    s.runner.credits = 10;
    s.runner.clicks = 2;
    s.runner.grip = [];
    const a = giveCard(s, 'runner', SURE_GAMBLE);
    const b = giveCard(s, 'runner', SURE_GAMBLE);
    s = drive(executeAction(s, playCard('runner', a)));
    expect(s.runner.grip).toHaveLength(2); // b + drawn
    s = drive(executeAction(s, playCard('runner', b)));
    expect(s.runner.grip).toHaveLength(1);
  });

  it('net damage trashing an event from the grip draws 1', () => {
    let s = newGame();
    installIceForTest(s, TITHE, 'hq', true);
    [s] = runnerInstall(s, ANICCAM);
    grip(s, 3);
    const stack = s.runner.stack.length;
    s.runner.clicks = 1;
    s = drive(run(s, 'hq'));
    expect(s.runner.stack.length).toBe(stack - 1);
    expect(s.runner.grip).toHaveLength(3);
  });
});

describe('Mantle ("1 recurring credit. You can spend hosted credits to use hardware and programs") with Penrose ("1 credit: +3 strength. Spend credits only from stealth cards")', () => {
  function encounter(withMantle: boolean) {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    const p = installProgramForTest(s, PENROSE);
    if (withMantle) [s] = runnerInstall(s, MANTLE);
    startRunnerTurn(s);
    s.runner.credits = 5;
    s = drive(run(s, 'hq'), undefined, encountering);
    return { s, p };
  }

  it('without a stealth credit Penrose cannot boost, even with 5 in the pool', () => {
    const { s, p } = encounter(false);
    expect(isLegalAction(s, boost(p))).toBe(false);
  });

});

describe('Afterimage ("Once per turn -> When you encounter a sentry, you may pay 2 credits to bypass it. Spend credits only from stealth cards")', () => {
  it('with only pool credits it cannot bypass Tithe', () => {
    let s = newGame();
    installIceForTest(s, TITHE, 'hq', true);
    installProgramForTest(s, AFTERIMAGE);
    startRunnerTurn(s);
    s.runner.credits = 10;
    grip(s, 3);
    let asked = false;
    s = drive(run(s, 'hq'), p => {
      if (p.side === 'runner' && p.kind === 'effect_choice' && /afterimage|bypass/i.test(p.message)) {
        asked = true;
        return pick(p, /yes|bypass|pay/i);
      }
      return undefined;
    });
    expect(s.runner.credits).toBe(10);
    expect(s.runner.grip).toHaveLength(2); // Tithe's damage
    expect(asked).toBe(false);
  });
});
