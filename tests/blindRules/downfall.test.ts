// Blind rules tests: written from the card text and the Comprehensive Rules v26.03 only. See README.md.
import { describe, expect, it } from 'vitest';
import { executeAction, GameAction, GameState, iceStrength, isLegalAction } from '../../src/core';
import {
  giveCard,
  installCorpForTest,
  installIceForTest,
  installProgramForTest,
  newGame,
  run,
  runnerInstall,
  scoreForTest,
  startRunnerTurn,
  toCorp,
} from '../helpers';
import { accessedSince, chooseCard, drive, Handler, pick } from './util';
import { ability, brk, corpCard, corpTurn, corpYes, encountering, grip, instance, moveTo, nextTurn, playCard, rezOnApproach, score } from './drivers';

// Downfall
const CLIMACTIC = '26006';
const BACKUP_PLAN = '26011';
const FLIP_SWITCH = '26013';
const LUCKY_CHARM = '26014';
const WHISTLEBLOWER = '26030';
const COLD_SITE = '26038';
const YAGI_UDA = '26040';
const SAISENTAN = '26044';
const COMPLETE_IMAGE = '26045';
const LETHEIA = '26046';
const GAME_OVER = '26053';
const DIVESTED = '26055';
const SDS = '26056';
const TREBUCHET = '26060';
const REDUCED_SERVICE = '26062';
const RIME = '26065';

// System Gateway
const CLEAVER = '30006';
const LEECH = '30008';
const MAYFLY = '30032';
const PALISADE = '30072';
const PING = '30055';
const OFFWORLD = '30067';
const SUPERCONDUCTING = '30070';

const runAction = (server: string): GameAction => ({ type: 'INITIATE_RUN', player: 'runner', targetServerId: server });
const runnerPicks =
  (re: RegExp): Handler =>
  p =>
    p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, re) : undefined;
const corpPicks =
  (re: RegExp): Handler =>
  p =>
    p.side === 'corp' && p.kind === 'effect_choice' ? pick(p, re) : undefined;
const inServer = (s: GameState, server: string) => s.corp.servers[server]?.root ?? [];

// ===================================================================================================
// Corp: ice
// ===================================================================================================

describe('Trebuchet ("When you rez this ice, take 1 bad publicity"; "Trace[6]. If successful, the Runner cannot steal or trash Corp cards for the remainder of this run")', () => {
  // Rules 10.8 trace: successful when the trace strength is greater than the link strength.
  function go(runnerSpends: number) {
    const s0 = newGame();
    const t = installIceForTest(s0, TREBUCHET, 'remote-1', false);
    installCorpForTest(s0, OFFWORLD, 'remote-1');
    s0.runner.credits = 10;
    s0.corp.credits = 0;
    s0.corp.badPublicity = 0;
    let s = rezOnApproach(s0, 'remote-1', t);
    const bp = s.corp.badPublicity;
    s = drive(s, p => {
      if (p.kind !== 'effect_choice') return undefined;
      if (p.side === 'corp' && /trace/i.test(p.message)) return pick(p, /^0$/);
      if (p.side === 'runner' && /trace|link/i.test(p.message)) return pick(p, new RegExp(`^${runnerSpends}$`));
      if (p.side === 'runner' && /steal/i.test(p.message)) return pick(p, /steal|yes/i);
      return undefined;
    });
    return { s, bp };
  }

  it('rezzing takes 1 bad publicity; a successful trace stops the steal', () => {
    const { s, bp } = go(0);
    expect(bp).toBe(1);
    expect(s.runner.scoreArea).toHaveLength(0);
    expect(inServer(s, 'remote-1').map(c => c.cardCode)).toContain(OFFWORLD);
  });

  it('the Runner matches the trace (6 vs 6): unsuccessful, the agenda is stolen', () => {
    const { s } = go(6);
    expect(s.runner.scoreArea.map(c => c.cardCode)).toContain(OFFWORLD);
  });
});

describe('Rime ("Each piece of ice protecting this server gets +1 strength")', () => {
  it('Palisade with Rime on HQ: 3; Palisade on R&D: 2; Rime itself 1', () => {
    const s = newGame();
    const p1 = installIceForTest(s, PALISADE, 'hq', true);
    const r = installIceForTest(s, RIME, 'hq', true);
    const p2 = installIceForTest(s, PALISADE, 'rd', true);
    expect(iceStrength(s, corpCard(s, p1)!)).toBe(3);
    expect(iceStrength(s, corpCard(s, r)!)).toBe(1);
    expect(iceStrength(s, corpCard(s, p2)!)).toBe(2);
  });

  it('unrezzed, it gives nothing (9.1.7)', () => {
    const s = newGame();
    const p1 = installIceForTest(s, PALISADE, 'hq', true);
    installIceForTest(s, RIME, 'hq', false);
    expect(iceStrength(s, corpCard(s, p1)!)).toBe(2);
  });

  it('during a run on another server it cannot', () => {
    const s0 = newGame();
    const r = installIceForTest(s0, RIME, 'hq', false);
    installIceForTest(s0, PALISADE, 'rd', false);
    startRunnerTurn(s0);
    s0.corp.credits = 5;
    const s = toCorp(executeAction(s0, runAction('rd')));
    expect(isLegalAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: r })).toBe(false);
  });
});

describe('Saisentan ("choose a card type. ... whenever you trash a card of the chosen type with net damage from a subroutine on this ice, do 1 net damage")', () => {
  // Rules 10.4 net damage; the extra damage is itself not from a subroutine, so it does not chain.
  function go(type: RegExp) {
    const s0 = newGame();
    installIceForTest(s0, SAISENTAN, 'hq', true);
    startRunnerTurn(s0);
    grip(s0, 10); // all events
    return drive(run(s0, 'hq'), p => (p.side === 'corp' && p.kind === 'effect_choice' && p.options.some(o => type.test(o.id + o.label)) ? pick(p, type) : undefined));
  }

  it('hardware chosen: 3', () => {
    const s = go(/hardware/i);
    expect(s.runner.grip).toHaveLength(7);
  });
});

// ===================================================================================================
// Corp: upgrades
// ===================================================================================================

describe('Cold Site Server ("As an additional cost to run this server, the Runner must spend [click] and 1 credit for each hosted power counter")', () => {
  // Rules 1.16.10 additional cost to run; turn-begins removal.
  it('2 counters: a run costs 3 clicks and 2 credits; with 2 clicks left it is not allowed', () => {
    let s = newGame();
    const c = installCorpForTest(s, COLD_SITE, 'remote-1', true);
    corpCard(s, c)!.tokens.power = 2;
    startRunnerTurn(s);
    s.runner.credits = 5;
    const two = structuredClone(s);
    two.runner.clicks = 2;
    expect(isLegalAction(two, runAction('remote-1'))).toBe(false);
    s.runner.clicks = 3;
    expect(isLegalAction(s, runAction('remote-1'))).toBe(true);
    s = drive(executeAction(s, runAction('remote-1')));
    expect(s.runner.clicks).toBe(0);
    expect(s.runner.credits).toBe(3);
  });

});

describe('Reduced Service ("When you rez this upgrade, you may pay up to 4 credits ... the Runner must pay 2 credits for each hosted power counter ... successful run on a central server, remove 1")', () => {
  it('rezzed paying 3: 3 counters; running its server costs 6; an HQ run removes 1', () => {
    let s = newGame();
    const r = installCorpForTest(s, REDUCED_SERVICE, 'remote-1', false);
    corpTurn(s);
    s.corp.credits = 5;
    s = drive(executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: r }), corpPicks(/^3$|3/));
    expect(corpCard(s, r)!.tokens.power).toBe(3);
    expect(s.corp.credits).toBe(2);
    startRunnerTurn(s);
    const five = structuredClone(s);
    five.runner.credits = 5;
    expect(isLegalAction(five, runAction('remote-1'))).toBe(false);
    s.runner.credits = 6;
    expect(isLegalAction(s, runAction('remote-1'))).toBe(true);
    s = drive(run(s, 'hq'));
    expect(corpCard(s, r)!.tokens.power).toBe(2);
    s = drive(run(s, 'remote-1'));
    expect(s.runner.credits).toBe(2);
  });
});

describe('Letheia Nisei ("If the bids differ, you may trash this upgrade. If you do, the Runner moves to the outermost position of this server")', () => {
  // Rules 10.14 psi game; 6.2 positions: the Runner then approaches the outermost ice again.
  function go(corpBid: string, runnerBid: string) {
    let s = newGame();
    installIceForTest(s, PING, 'remote-1', true);
    const l = installCorpForTest(s, LETHEIA, 'remote-1', true);
    const cl = installProgramForTest(s, CLEAVER);
    startRunnerTurn(s);
    s.runner.credits = 10;
    s.corp.credits = 5;
    s = drive(run(s, 'remote-1'), undefined, encountering);
    s = executeAction(s, brk(cl, 0));
    let encounters = 1;
    s = drive(
      s,
      p => {
        if (p.kind !== 'effect_choice') return undefined;
        if (/psi/i.test(p.message)) return pick(p, new RegExp(`^${p.side === 'corp' ? corpBid : runnerBid}$`));
        if (p.side === 'corp') return pick(p, /yes|trash/i);
        return undefined;
      },
      x => {
        if (encountering(x) && x.activeRun!.encounter!.broken.every(b => !b) && x.log.length) {
          encounters++;
          return true;
        }
        return false;
      }
    );
    return { s, l, encounters };
  }

  it('bids differ: Letheia is trashed and the Runner meets Ping again', () => {
    const { s, l, encounters } = go('0', '1');
    expect(corpCard(s, l)).toBeUndefined();
    expect(encounters).toBe(2);
    expect(s.activeRun?.phase).toBe('encounter_ice');
  });

  it('bids match: the run reaches the server', () => {
    const { s, l } = go('1', '1');
    expect(corpCard(s, l)).toBeDefined();
    expect(s.runsThisTurn[0].successful).toBe(true);
  });
});

// ===================================================================================================
// Corp: agendas
// ===================================================================================================

describe('SDS Drone Deployment ("As an additional cost to steal this agenda, the Runner must trash 1 installed program. When you score this agenda, trash 1 installed program")', () => {
  // Rules 1.17.4 additional cost to steal: with no program it cannot be stolen.
  it('no program: not stolen', () => {
    let s = newGame();
    installCorpForTest(s, SDS, 'remote-1');
    startRunnerTurn(s);
    s = drive(run(s, 'remote-1'), runnerPicks(/steal|yes|pay/i));
    expect(s.runner.scoreArea).toHaveLength(0);
  });

});

describe('Divested Trust ("Whenever the Runner steals another agenda, you may forfeit this agenda to gain 5 credits and add the stolen agenda to HQ")', () => {
  it('stolen itself, it does nothing', () => {
    let s = newGame();
    installCorpForTest(s, DIVESTED, 'remote-1');
    startRunnerTurn(s);
    s = drive(run(s, 'remote-1'), corpYes);
    expect(s.runner.score).toBe(1);
  });
});

describe('Project Yagi-Uda ("place 1 agenda counter on it for each hosted advancement counter past 3"; "Use this ability only during a run")', () => {
  it('scored with 5 counters: 2 agenda counters; with 3: none', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, YAGI_UDA, 'remote-1');
    corpCard(s, id)!.advancementCounters = 5;
    s = drive(executeAction(s, score(id)));
    expect(s.corp.scoreArea[0].tokens.agenda).toBe(2);
    s = drive(scoreForTest(s, YAGI_UDA, 'remote-2'));
    expect(s.corp.scoreArea[1].tokens.agenda ?? 0).toBe(0);
    // Not usable outside a run
    expect(isLegalAction(s, ability('corp', s.corp.scoreArea[0].instanceId))).toBe(false);
  });
});

// ===================================================================================================
// Corp: operations and identity
// ===================================================================================================

describe('Complete Image ("Play only if the Runner has 3 or more agenda points and they made a successful run during their last turn ... If you trash a card with the chosen name this way, repeat")', () => {
  function setup(points: number, ran: boolean) {
    let s = newGame();
    startRunnerTurn(s);
    for (let i = 0; i < points; i++) {
      const ag = giveCard(s, 'corp', SUPERCONDUCTING); // 1 point each
      moveTo(s.corp.hq, s.runner.scoreArea, ag);
    }
    s.runner.score = points;
    if (ran) s = drive(run(s, 'archives'));
    s = nextTurn(s);
    s.corp.credits = 10;
    return s;
  }

  it('3 points and a run: naming Sure Gamble against a grip of 3 Sure Gambles flatlines the Runner', () => {
    let s = setup(3, true);
    grip(s, 3);
    const id = giveCard(s, 'corp', COMPLETE_IMAGE);
    expect(isLegalAction(s, playCard('corp', id))).toBe(true);
    s = drive(executeAction(s, playCard('corp', id)), p => (p.side === 'corp' && p.kind === 'effect_choice' ? pick(p, /sure gamble|30030/i) : undefined));
    expect(s.winner).toBe('corp');
  });

  it('2 points, or no run last turn: not playable', () => {
    for (const [pts, ran] of [
      [2, true],
      [3, false],
    ] as const) {
      const s = setup(pts, ran);
      const id = giveCard(s, 'corp', COMPLETE_IMAGE);
      expect(isLegalAction(s, playCard('corp', id))).toBe(false);
    }
  });
});

describe('Game Over ("Choose a Runner card type. Trash all installed non-icebreaker cards of the chosen type ... may pay 3 credits to prevent ... Take 1 bad publicity")', () => {
  function afterSteal() {
    let s = newGame();
    installCorpForTest(s, SUPERCONDUCTING, 'remote-1');
    startRunnerTurn(s);
    s = drive(run(s, 'remote-1'));
    s = nextTurn(s);
    s.corp.credits = 10;
    s.corp.badPublicity = 0;
    return s;
  }

  it('program: Leech and Mayfly trashed unless paid for, Cleaver (icebreaker) stays; 1 bad publicity', () => {
    let s = afterSteal();
    const cl = installProgramForTest(s, CLEAVER);
    const le = installProgramForTest(s, LEECH);
    installProgramForTest(s, MAYFLY); // an AI icebreaker: stays too
    s.runner.credits = 3;
    const id = giveCard(s, 'corp', GAME_OVER);
    let asked = 0;
    s = drive(executeAction(s, playCard('corp', id)), p => {
      if (p.side === 'corp' && p.kind === 'effect_choice') return pick(p, /program/i);
      if (p.side === 'runner' && p.kind === 'effect_choice') {
        asked++;
        return pick(p, /pay|prevent|yes/i);
      }
      if (p.side === 'runner' && p.kind === 'effect_cards') {
        asked++;
        return { kind: 'effect_cards', cardInstanceIds: [le] };
      }
      return undefined;
    });
    expect(asked).toBeGreaterThan(0);
    expect(instance(s, cl)).toBeDefined();
    expect(instance(s, le)).toBeDefined(); // paid 3
    expect(s.runner.credits).toBe(0);
    expect(s.runner.rig.programs).toHaveLength(3);
    expect(s.corp.badPublicity).toBe(1);
  });

  it('not playable without a steal last turn', () => {
    let s = newGame();
    startRunnerTurn(s);
    s = nextTurn(s);
    const id = giveCard(s, 'corp', GAME_OVER);
    s.corp.credits = 10;
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });

});

// ===================================================================================================
// Runner
// ===================================================================================================

describe('Flip Switch ("Use this hardware only during your turn. [trash]: Jack out. [trash]: Remove 1 tag. Interrupt -> [trash]: Reduce the base trace strength of a trace to 0")', () => {
  it('during a run on the Runner turn: trash to jack out while encountering ice', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    let f: string;
    [s, f] = runnerInstall(s, FLIP_SWITCH);
    s = drive(run(s, 'hq'), undefined, encountering);
    s = drive(executeAction(s, ability('runner', f, 0)));
    expect(s.activeRun).toBeNull();
    expect(s.runsThisTurn[0].successful).toBe(false);
    expect(s.runner.heap.map(c => c.instanceId)).toContain(f);
  });

  it('remove a tag on the Runner turn; not on the Corp turn', () => {
    let s = newGame();
    let f: string;
    [s, f] = runnerInstall(s, FLIP_SWITCH);
    s.runner.tags = 1;
    corpTurn(s);
    expect(isLegalAction(s, ability('runner', f, 1))).toBe(false);
    startRunnerTurn(s);
    s = drive(executeAction(s, ability('runner', f, 1)));
    expect(s.runner.tags).toBe(0);
  });

});

describe('Lucky Charm ("Prevent a Corp card ability from ending the run. Use this ability only if you made a successful run on HQ this turn")', () => {
  function go(hqFirst: boolean) {
    let s = newGame();
    installIceForTest(s, PALISADE, 'rd', true);
    let l: string;
    [s, l] = runnerInstall(s, LUCKY_CHARM);
    s.runner.clicks = 2;
    if (hqFirst) s = drive(run(s, 'hq'));
    s = drive(run(s, 'rd'), runnerPicks(/lucky|prevent|yes|remove/i));
    return { s, l };
  }

  it('without an HQ run: the run ends', () => {
    const { s, l } = go(false);
    expect(s.runsThisTurn[0].successful).toBe(false);
    expect(instance(s, l)).toBeDefined();
  });
});

describe('Always Have a Backup Plan ("When that run ends, if it was unsuccessful, you may run the attacked server again ... bypass" the last ice encountered)', () => {
  it('a successful first run: no second run', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 2;
    const id = giveCard(s, 'runner', BACKUP_PLAN);
    s = drive(executeAction(s, playCard('runner', id)), p => (p.side === 'runner' && p.kind === 'effect_choice' ? (p.options.some(o => /hq/i.test(o.id)) ? pick(p, /^hq$|hq/i) : pick(p, /yes|run|again/i)) : undefined));
    expect(s.runsThisTurn).toHaveLength(1);
  });
});

describe('Whistleblower ("you may trash this resource to choose a card name. The next time this run you access an agenda with the chosen name, steal it, ignoring all costs")', () => {
  it('SDS Drone Deployment is stolen with no program to trash', () => {
    let s = newGame();
    installCorpForTest(s, SDS, 'remote-1');
    let w: string;
    [s, w] = runnerInstall(s, WHISTLEBLOWER);
    s = drive(run(s, 'remote-1'), p => (p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, /sds|26056|yes|trash/i) : undefined));
    expect(s.runner.scoreArea.map(c => c.cardCode)).toContain(SDS);
    expect(s.runner.heap.map(c => c.instanceId)).toContain(w);
  });
});

describe('Climactic Showdown ("When your turn begins, remove this resource from the game ... The Corp may trash 1 piece of ice ... If they do not, the first time this turn you breach either R&D or HQ, access 2 additional cards")', () => {
  function go(corpTrashes: boolean) {
    let s = newGame();
    const pal = installIceForTest(s, PALISADE, 'archives', true);
    let c: string;
    [s, c] = runnerInstall(s, CLIMACTIC);
    s = nextTurn(s); // Corp
    s = nextTurn(s, p => {
      if (p.side === 'runner' && p.kind === 'effect_choice' && p.options.some(o => /archives/i.test(o.id + o.label))) return pick(p, /archives/i);
      if (p.side === 'corp' && (p.kind === 'effect_cards' || p.kind === 'effect_choice') && corpTrashes) return p.kind === 'effect_choice' && !p.options.some(o => o.id.includes(pal)) ? pick(p, /yes|trash/i) : chooseCard(p, pal);
      if (p.side === 'corp' && p.kind === 'effect_choice') return pick(p, /^no$|no|decline/i);
      if (p.side === 'corp' && p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: [] };
      return undefined;
    });
    expect(s.activePlayer).toBe('runner');
    expect(s.removedFromGame.map(x => x.instanceId)).toContain(c);
    const log = s.log.length;
    s = drive(run(s, 'rd'));
    const first = accessedSince(s, log).length;
    const log2 = s.log.length;
    s = drive(run(s, 'hq'));
    return { s, pal, first, second: accessedSince(s, log2).length };
  }

  it('the Corp keeps its ice: the first R&D breach accesses 3, the HQ breach after it 1', () => {
    const { first, second, s, pal } = go(false);
    expect(corpCard(s, pal)).toBeDefined();
    expect(first).toBe(3);
    expect(second).toBe(1);
  });

  it('the Corp trashes Palisade: no bonus', () => {
    const { first, s, pal } = go(true);
    expect(corpCard(s, pal)).toBeUndefined();
    expect(first).toBe(1);
  });
});
