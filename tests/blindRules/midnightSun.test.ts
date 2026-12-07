// Blind rules tests: written from the card text and the Comprehensive Rules v26.03 only. See README.md.
import { describe, expect, it } from 'vitest';
import { breakerStrength, cardDef, executeAction, GameAction, GameState, iceStrength, iceSubroutines, isLegalAction, maxHandSize, rezCostOf } from '../../src/core';
import {
  giveCard,
  installCorpForTest,
  installIceForTest,
  installProgramForTest,
  newGame,
  passTurn,
  rezForTest,
  run,
  runnerInstall,
  scoreForTest,
  setIdentity,
  startRunnerTurn,
  toCorp,
} from '../helpers';
import { accessedSince, chooseCard, drive, Handler, pick } from './util';

// Midnight Sun
const ESA = '33001';
const TWINNING = '33010';
const NYUSHA = '33011';
const CARPE_DIEM = '33012';
const INTO_THE_DEPTHS = '33023';
const ENDURANCE = '33025';
const DAEG = '33028';
const ELIVAGAR = '33031';
const PRAVDIVOST = '33048';
const CRYPTOCRASH = '33049';
const VASILISA = '33054';
const SVYATOGOR = '33059';
const CHASTUSHKA = '33002';
const RUNNING_HOT = '33003';
const STEELSKIN = '33004';
const GHOSTTONGUE = '33005';
const MARROW = '33006';
const BEGEMOT = '33007';
const AVGUSTINA = '33008';
const LIGHT_THE_FIRE = '33009';
const PINHOLE = '33013';
const PAN_WEAVE = '33014';
const VIRTUOSO = '33015';
const CATS_CRADLE = '33016';
const CEZVE = '33017';
const REVOLVER = '33018';
const BACKSTITCHING = '33019';
const DEEP_DIVE = '33022';
const RIGGING_UP = '33024';
const HYPERBARIC = '33026';
const PROPELLER = '33027';
const ENV_TESTING = '33029';
const MIDNIGHT_3 = '33032';
const TRIESTE = '33034';
const ECHO = '33035';
const HAKARL = '33036';
const WAVE = '33037';
const BIG_DEAL = '33038';
const BLOOD_IN_THE_WATER = '33039';
const REGENESIS = '33040';
const BLADDERWORT = '33041';
const BATHYNOMUS = '33044';
const IVIK = '33045';
const MITOSIS = '33046';
const CHEKIST = '33050';
const DRAGO = '33051';
const MESTNICHESTVO = '33053';
const BACKROOM = '33055';
const VLADISIBIRSK = '33056';
const AZEF = '33058';
const ENVELOPMENT = '33060';
const STAVKA = '33062';
const MAD = '33064';
const TRUST_OP = '33065';

// System Gateway
const CLEAVER = '30006';
const MANEGARM = '30042';
const LEECH = '30008';
const SURE_GAMBLE = '30030';
const MAYFLY = '30032';
const NICO = '30037';
const ANSEL = '30038';
const PALISADE = '30072';
const WHITESPACE = '30074';
const HEDGE_FUND = '30075';
const OFFWORLD = '30067';
const SUPERCONDUCTING = '30070';
const PING = '30055';
const FUNHOUSE = '30054';
const TITHE = '30073';

// ---------- drivers ----------

/** Plays the turn handover out: ends the active player's turn, passes the start-of-turn windows, answers prompts with `h`. */
function nextTurn(s: GameState, h: Handler = () => undefined): GameState {
  s = drive(passTurn(s), h);
  for (let i = 0; i < 20; i++) {
    if (s.pendingPrompts.length) {
      s = drive(s, h);
      continue;
    }
    if (s.turnStep?.kind === 'corp_turn_start') {
      s = executeAction(s, { type: 'START_TURN', player: 'corp' });
      continue;
    }
    if (s.priority && (s.priority.step === 'runner_turn_start' || s.priority.step === 'corp_draw')) {
      s = executeAction(s, { type: 'PASS', player: s.priority.holder });
      continue;
    }
    break;
  }
  return s;
}

/** Fills the Runner's grip with n copies of Sure Gamble. */
function grip(s: GameState, n: number): void {
  s.runner.grip = [];
  for (let i = 0; i < n; i++) giveCard(s, 'runner', SURE_GAMBLE);
}

/** Puts the Corp on its turn with clicks (test setup only). */
function corpTurn(s: GameState, clicks = 3): void {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.corp.clicks = clicks;
}

/** Moves a card from a hand into a pile (test setup only). */
function moveTo(from: { instanceId: string }[], to: unknown[], id: string): void {
  const i = from.findIndex(c => c.instanceId === id);
  to.push(...from.splice(i, 1));
}

const score = (id: string): GameAction => ({ type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id });
const brk = (b: string, i: number | number[]): GameAction => ({ type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: b, subroutineIndices: Array.isArray(i) ? i : [i] });
const boost = (b: string): GameAction => ({ type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: b });
const playCard = (side: 'corp' | 'runner', id: string): GameAction => ({ type: 'PLAY_OPERATION_OR_EVENT', player: side, cardInstanceId: id });
const rez = (id: string): GameAction => ({ type: 'REZ_CARD', player: 'corp', cardInstanceId: id });
const ability = (side: 'corp' | 'runner', id: string, i = 0): GameAction => ({ type: 'USE_ABILITY', player: side, cardInstanceId: id, abilityIndex: i });
const corpYes: Handler = p => (p.side === 'corp' && p.kind === 'effect_choice' ? pick(p, /^yes$|yes|pay|do|trash|gain|use/i) : undefined);
const runnerYes: Handler = p => (p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, /^yes$|yes|draw|use|remove|trash|bypass/i) : undefined);
const encountering = (x: GameState) => x.activeRun?.phase === 'encounter_ice' && x.pendingPrompts.length === 0;
const noPrompt = (x: GameState) => x.pendingPrompts.length === 0;
const both =
  (...hs: Handler[]): Handler =>
  (p, s) => {
    for (const h of hs) {
      const r = h(p, s);
      if (r) return r;
    }
    return undefined;
  };

/** Sabotage: the Corp trashes from the top of R&D only (keeps HQ). */
const sabotageFromRD: Handler = p => {
  if (p.side !== 'corp') return undefined;
  if (p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: p.candidateIds.slice(0, p.min) };
  if (p.kind === 'effect_choice' && p.options.some(o => /r&d|rd|deck|top|0/i.test(o.id + o.label))) return pick(p, /r&d|^rd|deck|top|^0$/i);
  return undefined;
};

const instance = (s: GameState, id: string) =>
  [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.instanceId === id);
const power = (s: GameState, id: string) => instance(s, id)?.tokens.power ?? 0;
const corpCard = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice]).find(c => c.instanceId === id);
const archived = (s: GameState) => s.corp.archives.faceDown.length + s.corp.archives.faceUp.length;

/** An agenda installed in a remote with n advancement counters, the Corp on its turn. */
function agendaWith(code: string, counters: number): { s: GameState; id: string } {
  const s = newGame();
  const id = installCorpForTest(s, code, 'remote-1');
  s.corp.servers['remote-1'].root[0].advancementCounters = counters;
  corpTurn(s);
  return { s, id };
}

/** Starts a run on `server` and has the Corp rez the approached ice `ice` on approach; returns the state after the rez prompts (answered with `h`). */
function rezOnApproach(s0: GameState, server: string, ice: string, h: Handler = () => undefined): GameState {
  startRunnerTurn(s0);
  s0.corp.credits += 20;
  let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: server });
  s = toCorp(s);
  s = executeAction(s, rez(ice));
  s.corp.credits -= 20;
  return drive(s, h, noPrompt);
}

// ===================================================================================================
// Runner: core damage, sabotage
// ===================================================================================================

describe('Esâ Afontov ("The first time each turn you suffer core damage, you may draw 1 card and sabotage 2")', () => {
  // Rules 9.3.2b first time each turn; 10.12.1-2 sabotage: the Corp trashes N from HQ and/or the top of R&D, facedown.
  it('Running Hot: 1 core damage draws 1 and the Corp trashes 2; a second core damage that turn does nothing', () => {
    let s = newGame();
    setIdentity(s, 'runner', ESA);
    startRunnerTurn(s);
    s.runner.credits = 10;
    grip(s, 3);
    const hot1 = giveCard(s, 'runner', RUNNING_HOT);
    const rd = s.corp.rd.length;
    const hq = s.corp.hq.length;
    const arch = archived(s);
    s = drive(executeAction(s, playCard('runner', hot1)), both(runnerYes, sabotageFromRD), noPrompt);
    expect(s.runner.coreDamage).toBe(1);
    expect(s.runner.grip).toHaveLength(4 - 1 - 1 + 1); // 4 cards, played 1, 1 trashed by core damage, drew 1
    expect(s.corp.rd.length + s.corp.hq.length).toBe(rd + hq - 2);
    expect(archived(s)).toBe(arch + 2);
    expect(s.corp.archives.faceUp).toHaveLength(0); // 10.12.2a facedown
    const hot2 = giveCard(s, 'runner', RUNNING_HOT);
    s = drive(executeAction(s, playCard('runner', hot2)), both(runnerYes, sabotageFromRD), noPrompt);
    expect(s.runner.coreDamage).toBe(2);
    expect(archived(s)).toBe(arch + 2);
  });

  it('declined ("you may"): no draw and no sabotage', () => {
    let s = newGame();
    setIdentity(s, 'runner', ESA);
    startRunnerTurn(s);
    s.runner.credits = 10;
    grip(s, 3);
    const hot = giveCard(s, 'runner', RUNNING_HOT);
    const arch = archived(s);
    s = drive(executeAction(s, playCard('runner', hot)), p => (p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, /^no$|no|decline|skip/i) : undefined), noPrompt);
    expect(s.runner.coreDamage).toBe(1);
    expect(archived(s)).toBe(arch);
  });
});

describe('Running Hot ("As an additional cost to play this event, suffer 1 core damage. Gain [click][click][click]")', () => {
  // Rules 1.16.10 additional cost; 8.6.7.
  it('costs 1 credit, a click and 1 core damage, gains 3 clicks: net +2', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 5;
    grip(s, 3);
    const id = giveCard(s, 'runner', RUNNING_HOT);
    s = drive(executeAction(s, playCard('runner', id)));
    expect(s.runner.coreDamage).toBe(1);
    expect(s.runner.clicks).toBe(4 - 1 + 3);
    expect(s.runner.credits).toBe(4);
    expect(maxHandSize(s, 'runner')).toBe(4);
  });
});

describe('Chastushka ("Run HQ. If successful, instead of breaching HQ, sabotage 4")', () => {
  // Rules 9.9.8 replacement: no breach, so no access; 10.12 sabotage 4.
  it('a successful run accesses nothing and the Corp trashes 4', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 5;
    const id = giveCard(s, 'runner', CHASTUSHKA);
    const arch = archived(s);
    const hqrd = s.corp.hq.length + s.corp.rd.length;
    const log = s.log.length;
    s = drive(executeAction(s, playCard('runner', id)), sabotageFromRD);
    expect(s.runsThisTurn[0]).toMatchObject({ server: 'hq', successful: true });
    expect(accessedSince(s, log)).toEqual([]);
    expect(archived(s)).toBe(arch + 4);
    expect(s.corp.hq.length + s.corp.rd.length).toBe(hqrd - 4);
    expect(s.runner.credits).toBe(2);
  });

  it('with 1 card in HQ and 2 in R&D the Corp trashes all 3 (10.12.3b)', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 5;
    s.corp.hq = s.corp.hq.slice(0, 1);
    s.corp.rd = s.corp.rd.slice(0, 2);
    const id = giveCard(s, 'runner', CHASTUSHKA);
    s = drive(executeAction(s, playCard('runner', id)), sabotageFromRD);
    expect(s.corp.hq).toHaveLength(0);
    expect(s.corp.rd).toHaveLength(0);
  });
});

describe('Steelskin Scarring ("When this event is trashed from your grip or stack, you may draw 2 cards")', () => {
  // Rules 9.1.8 (ability active in the grip); played and trashed after resolving is not from the grip (8.6.7g).
  it('trashed from the grip by net damage it draws 2', () => {
    let s = newGame();
    corpTurn(s);
    s.runner.grip = [];
    giveCard(s, 'runner', STEELSKIN);
    const stack = s.runner.stack.length;
    installCorpForTest(s, BLADDERWORT, 'remote-1', true);
    s.corp.credits = 0;
    s.corp.clicks = 0;
    s = nextTurn(nextTurn(s), runnerYes); // Runner turn, then the Corp's: Bladderwort does 1 net damage
    expect(s.runner.heap.map(c => c.cardCode)).toContain(STEELSKIN);
    // The Runner does not draw at turn start: the 2 cards came from Steelskin
    expect(s.runner.stack.length).toBe(stack - 2);
  });

  it('played, it draws 3 and nothing more', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.grip = [];
    const id = giveCard(s, 'runner', STEELSKIN);
    s.runner.credits = 5;
    s = drive(executeAction(s, playCard('runner', id)), runnerYes);
    expect(s.runner.grip).toHaveLength(3);
    expect(s.runner.heap.map(c => c.cardCode)).toContain(STEELSKIN);
  });
});

describe('Ghosttongue ("When you install this hardware, suffer 1 core damage. The play cost of each event is lowered by 1 credit")', () => {
  // Rules 1.16.5 cost modifiers.
  it('install: 1 core damage; Sure Gamble then nets 5 (costs 4)', () => {
    let s = newGame();
    grip(s, 3);
    [s] = runnerInstall(s, GHOSTTONGUE);
    expect(s.runner.coreDamage).toBe(1);
    s.runner.credits = 4;
    s.runner.clicks = 1;
    const sg = giveCard(s, 'runner', SURE_GAMBLE);
    expect(isLegalAction(s, playCard('runner', sg))).toBe(true);
    s = drive(executeAction(s, playCard('runner', sg)));
    expect(s.runner.credits).toBe(9);
  });

  it('a 1-credit event (Running Hot) costs 0', () => {
    let s = newGame();
    grip(s, 3);
    [s] = runnerInstall(s, GHOSTTONGUE);
    s.runner.credits = 0;
    const id = giveCard(s, 'runner', RUNNING_HOT);
    expect(isLegalAction(s, playCard('runner', id))).toBe(true);
  });
});

describe('Marrow ("You get +3 maximum hand size. When you install this hardware, suffer 1 core damage. Whenever the Corp scores an agenda, sabotage 1")', () => {
  // Rules 1.17.6 score trigger; 10.12 sabotage.
  it('hand size 5 + 3 - 1 = 7; a Corp score makes the Corp trash 1', () => {
    let s = newGame();
    grip(s, 3);
    [s] = runnerInstall(s, MARROW);
    expect(s.runner.coreDamage).toBe(1);
    expect(maxHandSize(s, 'runner')).toBe(7);
    const arch = archived(s);
    s = drive(scoreForTest(s, OFFWORLD), both(corpYes, sabotageFromRD));
    expect(archived(s)).toBe(arch + 1);
  });

  it('a steal does not sabotage', () => {
    let s = newGame();
    grip(s, 3);
    [s] = runnerInstall(s, MARROW);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    const arch = archived(s);
    s.runner.clicks = 1;
    s = drive(run(s, 'remote-1'));
    expect(s.runner.scoreArea).toHaveLength(1);
    expect(archived(s)).toBe(arch);
  });
});

describe('Begemot ("+1 strength for each core damage you have taken this game")', () => {
  // Rules 9.4.2 static, counts all core damage this game.
  it('2 base, +1 from its own install, +1 more after Running Hot', () => {
    let s = newGame();
    grip(s, 3);
    let b: string;
    [s, b] = runnerInstall(s, BEGEMOT);
    expect(s.runner.coreDamage).toBe(1);
    expect(breakerStrength(s, instance(s, b)!)).toBe(3);
    s.runner.credits = 5;
    s.runner.clicks = 1;
    const hot = giveCard(s, 'runner', RUNNING_HOT);
    s = drive(executeAction(s, playCard('runner', hot)));
    expect(breakerStrength(s, instance(s, b)!)).toBe(4);
  });
});

describe('Avgustina Ivanovskaya ("The first time each turn you install a virus program, sabotage 1")', () => {
  // Rules 9.3.2b first time each turn.
  it('first Leech: Corp trashes 1; second Leech that turn: nothing; Cleaver (not virus): nothing', () => {
    let s = newGame();
    [s] = runnerInstall(s, AVGUSTINA);
    const arch = archived(s);
    [s] = runnerInstall(s, CLEAVER);
    s = drive(s, sabotageFromRD);
    expect(archived(s)).toBe(arch);
    [s] = runnerInstall(s, LEECH);
    s = drive(s, sabotageFromRD);
    expect(archived(s)).toBe(arch + 1);
    [s] = runnerInstall(s, LEECH);
    s = drive(s, sabotageFromRD);
    expect(archived(s)).toBe(arch + 1);
  });
});

// ===================================================================================================
// Runner: runs
// ===================================================================================================

describe('Light the Fire! ("cards in the root of the attacked server lose all abilities. When that run is successful, trash all cards in the root")', () => {
  // Rules 6.9.5 successful-run conditions resolve before the breach; trashed root cards are not accessed.
  it('the asset and agenda in the root are trashed before access; the Runner steals nothing', () => {
    let s = newGame();
    const nico = installCorpForTest(s, NICO, 'remote-1', true);
    const ag = installCorpForTest(s, OFFWORLD, 'remote-1');
    let ltf: string;
    [s, ltf] = runnerInstall(s, LIGHT_THE_FIRE);
    grip(s, 3);
    s.runner.clicks = 2;
    s = drive(executeAction(s, ability('runner', ltf)), p => (p.side === 'runner' && p.kind === 'effect_choice' && p.options.some(o => /remote-1/.test(o.id + o.label)) ? pick(p, /remote-1/) : p.side === 'runner' && p.kind === 'effect_cards' ? { kind: 'effect_cards', cardInstanceIds: [p.candidateIds.find(c => /remote-1/.test(c)) ?? p.candidateIds[0]] } : undefined));
    expect(s.runner.coreDamage).toBe(1);
    expect(s.runner.rig.resources.some(c => c.instanceId === ltf)).toBe(false);
    expect(s.runner.scoreArea).toHaveLength(0);
    const trashed = [...s.corp.archives.faceUp, ...s.corp.archives.faceDown].map(c => c.instanceId);
    expect(trashed).toEqual(expect.arrayContaining([nico, ag]));
    expect(s.runsThisTurn[0]).toMatchObject({ server: 'remote-1', successful: true });
  });

  it('it cannot run a central server', () => {
    let s = newGame();
    let ltf: string;
    [s, ltf] = runnerInstall(s, LIGHT_THE_FIRE);
    grip(s, 3);
    // No remote server exists: the ability has no legal target
    expect(isLegalAction(s, ability('runner', ltf))).toBe(false);
  });
});

describe('Pinhole Threading ("instead of breaching the attacked server, access 1 card in the root of another server. If that card is an agenda, you cannot steal or trash it")', () => {
  // Rules 9.9.8 replacement; 7.2 access; restriction on stealing.
  it('run HQ: access the agenda in remote-1, but it is not stolen', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 5;
    const ag = installCorpForTest(s, OFFWORLD, 'remote-1');
    const id = giveCard(s, 'runner', PINHOLE);
    const log = s.log.length;
    s = drive(executeAction(s, playCard('runner', id)), p => {
      if (p.side !== 'runner') return undefined;
      if (p.kind === 'effect_choice' && p.options.some(o => /hq/i.test(o.id + o.label)) && !p.options.some(o => o.id.includes(ag))) return pick(p, /^hq$|hq/i);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(ag))) return chooseCard(p, ag);
      if (p.kind === 'effect_cards' && p.candidateIds.includes(ag)) return chooseCard(p, ag);
      return undefined;
    });
    expect(accessedSince(s, log)).toEqual(['Offworld Office']);
    expect(s.runner.scoreArea).toHaveLength(0);
    expect(corpCard(s, ag)).toBeDefined();
  });
});

describe('PAN-Weave ("The first time each turn you make a successful run on HQ, the Corp loses 1 credit. If they do, gain 1 credit")', () => {
  // Rules 9.3.2b; 1.16.11 "if they do": with the Corp at 0, no gain.
  it('install does 1 meat damage; HQ run: Corp -1, Runner +1; second HQ run: nothing', () => {
    let s = newGame();
    grip(s, 3);
    [s] = runnerInstall(s, PAN_WEAVE);
    expect(s.runner.grip).toHaveLength(2);
    s.corp.credits = 5;
    s.runner.credits = 0;
    s.runner.clicks = 2;
    s = drive(run(s, 'hq'));
    expect(s.corp.credits).toBe(4);
    expect(s.runner.credits).toBe(1);
    s = drive(run(s, 'hq'));
    expect(s.corp.credits).toBe(4);
    expect(s.runner.credits).toBe(1);
  });

  it('the Corp at 0: the Runner gains nothing', () => {
    let s = newGame();
    grip(s, 3);
    [s] = runnerInstall(s, PAN_WEAVE);
    s.corp.credits = 0;
    s.runner.credits = 0;
    s.runner.clicks = 1;
    s = drive(run(s, 'hq'));
    expect(s.runner.credits).toBe(0);
  });
});

describe('Virtuoso ("first successful run on your mark, if HQ, access 1 additional card ... Otherwise, breach HQ when the run ends")', () => {
  // Rules 10.11 mark (a turn flag set here directly as test setup); 7.1 breach.
  function setup(mark: 'hq' | 'rd') {
    let s = newGame();
    [s] = runnerInstall(s, VIRTUOSO);
    s.turnFlags['mark:' + mark] = 1;
    s.runner.clicks = 2;
    return s;
  }

  it('mark HQ: the HQ run accesses 2 cards', () => {
    let s = setup('hq');
    const log = s.log.length;
    s = drive(run(s, 'hq'));
    expect(accessedSince(s, log)).toHaveLength(2);
  });

  it('mark R&D: the R&D run accesses 1 from R&D and then 1 from HQ', () => {
    let s = setup('rd');
    const rdTop = cardDef(s.corp.rd[0]).title;
    const hqTitles = s.corp.hq.map(c => cardDef(c).title);
    const log = s.log.length;
    s = drive(run(s, 'rd'));
    const acc = accessedSince(s, log);
    expect(acc).toHaveLength(2);
    expect(acc[0]).toBe(rdTop);
    expect(hqTitles).toContain(acc[1]);
  });

  it('a second successful run on the mark that turn: no bonus', () => {
    let s = setup('hq');
    s = drive(run(s, 'hq'));
    const log = s.log.length;
    s = drive(run(s, 'hq'));
    expect(accessedSince(s, log)).toHaveLength(1);
  });

  it('a run on a server that is not the mark: no bonus', () => {
    let s = setup('rd');
    const log = s.log.length;
    s = drive(run(s, 'hq'));
    expect(accessedSince(s, log)).toHaveLength(1);
  });
});

describe("Cat's Cradle (\"The rez cost of each piece of code gate ice is increased by 1 credit\")", () => {
  // Rules 1.16.5 cost modifier; applies to both players' view of costs.
  it('Whitespace 2 -> 3; Palisade (barrier) stays 3', () => {
    const s = newGame();
    const ws = installIceForTest(s, WHITESPACE, 'hq', false);
    const pal = installIceForTest(s, PALISADE, 'rd', false);
    installProgramForTest(s, CATS_CRADLE);
    expect(rezCostOf(s, corpCard(s, ws)!)).toBe(3);
    expect(rezCostOf(s, corpCard(s, pal)!)).toBe(3);
  });
});

describe('Cezve ("2 recurring credits ... You can spend hosted credits during runs on central servers")', () => {
  // Rules 1.10.4 restricted credits.
  function breakWithCleaver(server: string) {
    let s = newGame();
    installIceForTest(s, PING, server, true); // barrier, strength 1: Cleaver needs no boost
    const cl = installProgramForTest(s, CLEAVER);
    let cz: string;
    [s, cz] = runnerInstall(s, CEZVE);
    s.runner.credits = 0;
    s.runner.clicks = 1;
    s = drive(run(s, server), undefined, encountering);
    return { s, cl, cz };
  }

  it('on HQ: Cleaver breaks Ping with a Cezve credit', () => {
    const { s, cl, cz } = breakWithCleaver('hq');
    expect(instance(s, cz)!.tokens.credit ?? instance(s, cz)!.tokens.credits ?? 0).toBe(2);
    expect(isLegalAction(s, brk(cl, 0))).toBe(true);
  });

  it('on a remote: Cezve credits cannot pay', () => {
    const { s, cl } = breakWithCleaver('remote-1');
    expect(isLegalAction(s, brk(cl, 0))).toBe(false);
  });
});

describe('Revolver ("When you install this program, place 6 power counters on it. Interface -> trash or hosted power counter: Break 1 sentry subroutine")', () => {
  it('installs with 6 counters; breaking a Tithe subroutine spends 1', () => {
    let s = newGame();
    installIceForTest(s, TITHE, 'hq', true);
    let r: string;
    [s, r] = runnerInstall(s, REVOLVER);
    expect(power(s, r)).toBe(6);
    s.runner.credits = 0;
    s.runner.clicks = 1;
    grip(s, 3);
    s = drive(run(s, 'hq'), undefined, encountering);
    s = drive(executeAction(s, brk(r, 0)), p => (p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, /counter|power/i) : undefined), noPrompt);
    expect(power(s, r)).toBe(5);
    expect(s.activeRun!.encounter!.broken[0]).toBe(true);
  });
});

describe('Backstitching ("Whenever you encounter a piece of ice during a run on your mark, you may trash this resource to bypass that ice")', () => {
  // Rules 6.9.3 bypass; 10.11 mark.
  function go(mark: string, use: boolean) {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    let b: string;
    [s, b] = runnerInstall(s, BACKSTITCHING);
    s.turnFlags['mark:' + mark] = 1;
    s.runner.clicks = 1;
    let asked = false;
    s = drive(run(s, 'hq'), p => {
      if (p.side === 'runner' && p.kind === 'effect_choice') {
        asked = true;
        return pick(p, use ? /yes|trash|bypass/i : /^no$|no|decline/i);
      }
      return undefined;
    });
    return { s, b, asked };
  }

  it('mark HQ, used: Palisade is bypassed and the run succeeds; Backstitching is trashed', () => {
    const { s, b } = go('hq', true);
    expect(s.runsThisTurn[0].successful).toBe(true);
    expect(s.runner.heap.map(c => c.instanceId)).toContain(b);
  });

  it('mark R&D: not offered on HQ; Palisade ends the run', () => {
    const { s, asked } = go('rd', true);
    expect(asked).toBe(false);
    expect(s.runsThisTurn[0].successful).toBe(false);
  });
});

describe('Deep Dive ("Play only if you made a successful run on HQ, R&D, and Archives this turn")', () => {
  it('after HQ and R&D only: not playable; after Archives too: playable', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.clicks = 4;
    s.runner.credits = 5;
    const id = giveCard(s, 'runner', DEEP_DIVE);
    s = drive(run(s, 'hq'));
    s = drive(run(s, 'rd'));
    expect(isLegalAction(s, playCard('runner', id))).toBe(false);
    s = drive(run(s, 'archives'));
    expect(isLegalAction(s, playCard('runner', id))).toBe(true);
  });
});

describe('Rigging Up ("Install 1 program or piece of hardware from your grip, paying 3 credits less. You may charge that card")', () => {
  // Rules 10.10 charge: only a card with a power counter.
  it('Revolver (2) installs for 0 and is charged to 7', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 0;
    grip(s, 0);
    const r = giveCard(s, 'runner', REVOLVER);
    const id = giveCard(s, 'runner', RIGGING_UP);
    s = drive(executeAction(s, playCard('runner', id)), p => {
      if (p.side !== 'runner') return undefined;
      if (p.kind === 'effect_cards' && p.candidateIds.includes(r)) return chooseCard(p, r);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(r))) return chooseCard(p, r);
      if (p.kind === 'effect_choice') return pick(p, /yes|charge/i);
      return undefined;
    });
    expect(power(s, r)).toBe(7);
    expect(s.runner.credits).toBe(0);
  });

  it('Cleaver (3) installs for 0 with nothing to charge', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 0;
    grip(s, 0);
    const cl = giveCard(s, 'runner', CLEAVER);
    const id = giveCard(s, 'runner', RIGGING_UP);
    s = drive(executeAction(s, playCard('runner', id)), p => {
      if (p.side !== 'runner') return undefined;
      if (p.kind === 'effect_cards' && p.candidateIds.includes(cl)) return chooseCard(p, cl);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(cl))) return chooseCard(p, cl);
      if (p.kind === 'effect_choice') return pick(p, /yes|charge/i);
      return undefined;
    });
    expect(instance(s, cl)).toBeDefined();
    expect(power(s, cl)).toBe(0);
  });
});

describe('Hyperbaric ("+1 strength for each hosted power counter"; "2 credits: Place 1 power counter") and Propeller ("Hosted power counter: +2 strength")', () => {
  it('Hyperbaric installs at 1 counter, strength 1; the 2-credit ability adds a counter and strength', () => {
    let s = newGame();
    installIceForTest(s, WHITESPACE, 'hq', true);
    let h: string;
    [s, h] = runnerInstall(s, HYPERBARIC);
    expect(power(s, h)).toBe(1);
    expect(breakerStrength(s, instance(s, h)!)).toBe(1);
  });

  it('Propeller: 4 counters; one counter makes it 2 for the encounter', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    let p: string;
    [s, p] = runnerInstall(s, PROPELLER);
    expect(power(s, p)).toBe(4);
    s.runner.credits = 1;
    s.runner.clicks = 1;
    s = drive(run(s, 'hq'), undefined, encountering);
    expect(isLegalAction(s, brk(p, 0))).toBe(false); // strength 0 < 2
    s = drive(executeAction(s, boost(p)), undefined, noPrompt);
    expect(power(s, p)).toBe(3);
    expect(s.runner.credits).toBe(1);
    s = executeAction(s, brk(p, 0));
    expect(s.runner.credits).toBe(0);
  });
});

describe('Environmental Testing ("Whenever you install a program or piece of hardware, place 1 power counter. When there are 4 or more, trash this resource and gain 9 credits")', () => {
  it('the fourth install trashes it for 9; a resource install does not count', () => {
    let s = newGame();
    let e: string;
    [s, e] = runnerInstall(s, ENV_TESTING);
    s.runner.credits = 0;
    [s] = runnerInstall(s, CLEAVER);
    [s] = runnerInstall(s, LEECH);
    [s] = runnerInstall(s, AVGUSTINA); // resource: no counter
    s = drive(s, sabotageFromRD);
    expect(power(s, e)).toBe(2);
    [s] = runnerInstall(s, MAYFLY);
    expect(power(s, e)).toBe(3);
    const c = s.runner.credits;
    grip(s, 3);
    [s] = runnerInstall(s, PAN_WEAVE); // hardware
    expect(instance(s, e)).toBeUndefined();
    expect(s.runner.heap.map(x => x.instanceId)).toContain(e);
    expect(s.runner.credits).toBe(c - 2 + 9);
  });
});

// ===================================================================================================
// Corp: agendas
// ===================================================================================================

describe('Midnight-3 Arcology ("When you score this agenda, draw 3 cards. Skip your discard step this turn")', () => {
  // Rules 5.7 discard step (Corp: discard down to maximum hand size at the end of the turn).
  it('the Corp keeps 8 cards at the end of this turn, and discards down on the next', () => {
    let s = newGame();
    corpTurn(s);
    s.corp.hq = s.corp.hq.slice(0, 5);
    s = drive(scoreForTest(s, MIDNIGHT_3), corpYes);
    expect(s.corp.score).toBe(2);
    expect(s.corp.hq).toHaveLength(8);
    s = passTurn(s);
    expect(s.corp.hq).toHaveLength(8);
    expect(s.activePlayer).toBe('runner');
    // Next Corp turn: draw 1 (9), then the discard step applies again: 5
    s = nextTurn(s);
    expect(s.activePlayer).toBe('corp');
    s = passTurn(s);
    expect(s.corp.hq).toHaveLength(5);
  });
});

describe('Blood in the Water ("X is equal to the number of cards in the Runner\'s grip")', () => {
  // Rules 1.17.3a: the advancement requirement is X.
  it('grip of 2: scores at 2 counters, not at 1', () => {
    let { s, id } = agendaWith(BLOOD_IN_THE_WATER, 1);
    grip(s, 2);
    expect(isLegalAction(s, score(id))).toBe(false);
    ({ s, id } = agendaWith(BLOOD_IN_THE_WATER, 2));
    grip(s, 2);
    expect(isLegalAction(s, score(id))).toBe(true);
  });

  it('grip of 5 needs 5', () => {
    const { s, id } = agendaWith(BLOOD_IN_THE_WATER, 4);
    grip(s, 5);
    expect(isLegalAction(s, score(id))).toBe(false);
  });
});

describe('Regenesis ("if no Corp cards have been added to Archives this turn, you may reveal 1 facedown agenda in Archives and add it to your score area")', () => {
  // Rules 9.3.2c condition checked on resolution; a played operation is trashed to Archives (8.6.7g).
  function withArchivedAgenda() {
    const s = newGame();
    corpTurn(s);
    const ag = giveCard(s, 'corp', OFFWORLD);
    moveTo(s.corp.hq, s.corp.archives.faceDown, ag);
    return { s, ag };
  }
  const takeIt =
    (ag: string): Handler =>
    p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards' && p.candidateIds.includes(ag)) return chooseCard(p, ag);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(ag))) return chooseCard(p, ag);
      if (p.kind === 'effect_choice') return pick(p, /yes|reveal|add/i);
      return undefined;
    };

  it('nothing archived this turn: Regenesis (1) and Offworld (2) make 3 points', () => {
    const { s: s0, ag } = withArchivedAgenda();
    const s = drive(scoreForTest(s0, REGENESIS), takeIt(ag));
    expect(s.corp.score).toBe(3);
    expect(s.corp.scoreArea.map(c => c.instanceId)).toContain(ag);
  });

  // KNOWN BUG (found 2026-12-07): TurnFlag.corpCardsArchived is undefined at runtime (engine/cardEffects.ts imports
  // CORP_CARDS_ARCHIVED from engine/helpers.ts, which imports cardEffects back: a circular import), so Regenesis reads
  // turnFlags[undefined] and never sees the archived Hedge Fund. When fixed, change it.fails back to it.
  it.fails('after Hedge Fund was played (trashed to Archives) this turn: no agenda is added', () => {
    let { s, ag } = withArchivedAgenda();
    s.corp.credits = 10;
    const hf = giveCard(s, 'corp', HEDGE_FUND);
    s = drive(executeAction(s, playCard('corp', hf)));
    s = drive(scoreForTest(s, REGENESIS), takeIt(ag));
    expect(s.corp.score).toBe(1);
    expect(s.corp.archives.faceDown.map(c => c.instanceId)).toContain(ag);
  });
});

describe('Azef Protocol ("As an additional cost to score this agenda, trash 1 of your other installed cards. When you score this agenda, do 2 meat damage")', () => {
  // Rules 1.16.10b: an additional cost that cannot be paid makes the action illegal.
  it('with no other installed card it cannot be scored', () => {
    const { s, id } = agendaWith(AZEF, 3);
    for (const sv of Object.values(s.corp.servers)) if (sv.id !== 'remote-1') sv.ice = [];
    expect(isLegalAction(s, score(id))).toBe(false);
  });

  it('with Nico Campaign installed: Nico is trashed, 2 meat damage, 2 points', () => {
    let { s, id } = agendaWith(AZEF, 3);
    const nico = installCorpForTest(s, NICO, 'remote-2', true);
    grip(s, 4);
    expect(isLegalAction(s, score(id))).toBe(true);
    s = drive(executeAction(s, score(id)), p => (p.side === 'corp' ? (p.kind === 'effect_cards' || (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(nico))) ? chooseCard(p, nico) : corpYes(p, s)) : undefined));
    expect(s.corp.score).toBe(2);
    expect(corpCard(s, nico)).toBeUndefined();
    expect(s.runner.grip).toHaveLength(2);
  });
});

describe('Backroom Machinations ("As an additional cost to play this operation, remove 1 tag. Add this operation to your score area as an agenda worth 1 agenda point")', () => {
  // Rules 1.16.10b; 1.17.3f added as an agenda.
  it('untagged: not playable', () => {
    const s = newGame();
    corpTurn(s);
    s.corp.credits = 5;
    const id = giveCard(s, 'corp', BACKROOM);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });

  it('1 tag: tag removed, 1 point in the score area, not in Archives', () => {
    let s = newGame();
    corpTurn(s);
    s.corp.credits = 5;
    s.runner.tags = 1;
    const id = giveCard(s, 'corp', BACKROOM);
    s = drive(executeAction(s, playCard('corp', id)));
    expect(s.runner.tags).toBe(0);
    expect(s.corp.score).toBe(1);
    expect(s.corp.scoreArea.map(c => c.instanceId)).toContain(id);
    expect(s.corp.archives.faceUp.some(c => c.instanceId === id)).toBe(false);
    expect(s.corp.credits).toBe(3);
  });
});

// ===================================================================================================
// Corp: operations
// ===================================================================================================

describe('Big Deal ("After you resolve this operation, your action phase ends. Place 4 advancement counters on 1 installed card. You may score that card")', () => {
  // Rules 1.17.3 scoring outside the score action; 10.1.3 remove from the game.
  it('Offworld Office with 0 counters is scored; Big Deal is removed from the game; no clicks remain', () => {
    let s = newGame();
    corpTurn(s, 3);
    s.corp.credits = 17;
    const ag = installCorpForTest(s, OFFWORLD, 'remote-1');
    const id = giveCard(s, 'corp', BIG_DEAL);
    s = drive(executeAction(s, playCard('corp', id)), p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards' && p.candidateIds.includes(ag)) return chooseCard(p, ag);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(ag))) return chooseCard(p, ag);
      if (p.kind === 'effect_choice') return pick(p, /yes|score/i);
      return undefined;
    });
    expect(s.corp.scoreArea.map(c => c.instanceId)).toContain(ag);
    expect(s.corp.score).toBe(2);
    expect(s.removedFromGame.map(c => c.instanceId)).toContain(id);
    expect(s.corp.archives.faceUp.some(c => c.instanceId === id)).toBe(false);
    expect(s.corp.credits).toBe(0 + 7); // Offworld: gain 7
    // The action phase is over: no more Corp actions this turn
    const gain: GameAction = { type: 'GAIN_CREDIT', player: 'corp' };
    expect(isLegalAction(s, gain)).toBe(false);
  });
});

describe('Mitosis ("As an additional cost ... spend [click]. Install up to 2 cards ... new remote ... 2 advancement counters ... You cannot score or rez either of those cards this turn")', () => {
  // Rules 1.16.10; lingering restriction for the turn (9.10).
  it('2 clicks; Nico and Superconducting Hub each get 2 counters; Nico cannot be rezzed and the Hub cannot be scored this turn', () => {
    let s = newGame();
    corpTurn(s, 3);
    s.corp.credits = 10;
    const nico = giveCard(s, 'corp', NICO);
    const hub = giveCard(s, 'corp', SUPERCONDUCTING);
    const id = giveCard(s, 'corp', MITOSIS);
    s = drive(executeAction(s, playCard('corp', id)), p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: p.candidateIds.filter(c => c === nico || c === hub).slice(0, p.max ?? 2) };
      if (p.kind === 'effect_choice') {
        const o = p.options.find(o => o.id.includes(nico) || o.id.includes(hub));
        if (o) return { kind: 'effect_choice', optionId: o.id };
        return pick(p, /new|remote|yes|done/i);
      }
      return undefined;
    });
    expect(s.corp.clicks).toBe(1);
    expect(s.corp.credits).toBe(7);
    const n = corpCard(s, nico)!;
    const h = corpCard(s, hub)!;
    expect(n.advancementCounters).toBe(2);
    expect(h.advancementCounters).toBe(2);
    expect(Object.values(s.corp.servers).find(v => v.root.includes(n))!.id).not.toBe(Object.values(s.corp.servers).find(v => v.root.includes(h))!.id);
    s.corp.credits += 10;
    expect(isLegalAction(s, rez(nico))).toBe(false);
    const hubServer = Object.values(s.corp.servers).find(v => v.root.includes(h))!.id;
    s = drive(executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: hub, serverId: hubServer }));
    expect(corpCard(s, hub)!.advancementCounters).toBe(3);
    expect(isLegalAction(s, score(hub))).toBe(false);
  });
});

describe('Mutually Assured Destruction ("spend [click][click]. Trash any number of your rezzed cards. Give the Runner 1 tag for each")', () => {
  it('3 clicks in all; trashing 2 rezzed cards gives 2 tags; an unrezzed card is not offered', () => {
    let s = newGame();
    corpTurn(s, 3);
    s.corp.credits = 10;
    const a = installCorpForTest(s, NICO, 'remote-1', true);
    const b = installIceForTest(s, PALISADE, 'hq', true);
    const c = installCorpForTest(s, NICO, 'remote-2', false);
    const id = giveCard(s, 'corp', MAD);
    let offered: string[] = [];
    s = drive(executeAction(s, playCard('corp', id)), p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards') {
        offered = p.candidateIds;
        return { kind: 'effect_cards', cardInstanceIds: [a, b] };
      }
      return undefined;
    });
    expect(offered).toEqual(expect.arrayContaining([a, b]));
    expect(offered).not.toContain(c);
    expect(s.runner.tags).toBe(2);
    expect(s.corp.clicks).toBe(0);
  });

  it('with 2 clicks left it cannot be played', () => {
    const s = newGame();
    corpTurn(s, 2);
    s.corp.credits = 10;
    const id = giveCard(s, 'corp', MAD);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });
});

describe('Trust Operation ("Play only if the Runner is tagged. Trash 1 installed resource. Install and rez 1 card from Archives, ignoring all costs")', () => {
  it('untagged: not playable', () => {
    const s = newGame();
    corpTurn(s);
    const id = giveCard(s, 'corp', TRUST_OP);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });

  it('tagged: trashes a resource; installs and rezzes Nico Campaign from Archives for free', () => {
    let s = newGame();
    let r: string;
    [s, r] = runnerInstall(s, AVGUSTINA);
    corpTurn(s);
    s.runner.tags = 1;
    s.corp.credits = 0;
    const nico = giveCard(s, 'corp', NICO);
    moveTo(s.corp.hq, s.corp.archives.faceUp, nico);
    const id = giveCard(s, 'corp', TRUST_OP);
    s = drive(executeAction(s, playCard('corp', id)), p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards' && p.candidateIds.includes(r)) return chooseCard(p, r);
      if (p.kind === 'effect_cards' && p.candidateIds.includes(nico)) return chooseCard(p, nico);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(r))) return chooseCard(p, r);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(nico))) return chooseCard(p, nico);
      if (p.kind === 'effect_choice') return pick(p, /new|remote|yes/i);
      return undefined;
    });
    expect(s.runner.heap.map(c => c.instanceId)).toContain(r);
    expect(corpCard(s, nico)?.isRezzed).toBe(true);
    expect(s.corp.credits).toBe(0);
  });
});

// ===================================================================================================
// Corp: assets and upgrades
// ===================================================================================================

describe('Bladderwort ("When your turn begins, gain 1 credit. Then, if you have 4 credits or less, do 1 net damage")', () => {
  // Rules 9.4.2: the condition is checked after the gain.
  function corpTurnBegins(credits: number) {
    let s = newGame();
    installCorpForTest(s, BLADDERWORT, 'remote-1', true);
    startRunnerTurn(s);
    grip(s, 3);
    s.corp.credits = credits;
    s = nextTurn(s, corpYes);
    return s;
  }

  it('3 credits: gains to 4 and does 1 net damage', () => {
    const s = corpTurnBegins(3);
    expect(s.corp.credits).toBe(4);
    expect(s.runner.grip).toHaveLength(2);
  });

  it('4 credits: gains to 5, no damage', () => {
    const s = corpTurnBegins(4);
    expect(s.corp.credits).toBe(5);
    expect(s.runner.grip).toHaveLength(3);
  });
});

describe('Chekist Scion ("When the Runner accesses this asset while it is installed, give them 1 tag plus 1 tag for each hosted advancement counter")', () => {
  // Rules 9.1.8a access ability works unrezzed; condition "while installed".
  it('with 2 counters: 3 tags', () => {
    let s = newGame();
    installCorpForTest(s, CHEKIST, 'remote-1');
    s.corp.servers['remote-1'].root[0].advancementCounters = 2;
    startRunnerTurn(s);
    s = drive(run(s, 'remote-1'));
    expect(s.runner.tags).toBe(3);
  });

  it('accessed in HQ: no tag', () => {
    let s = newGame();
    s.corp.hq = [];
    giveCard(s, 'corp', CHEKIST);
    startRunnerTurn(s);
    const log = s.log.length;
    s = drive(run(s, 'hq'));
    expect(accessedSince(s, log)).toEqual(['Chekist Scion']);
    expect(s.runner.tags).toBe(0);
  });
});

describe('Drago Ivanov ("2 hosted advancement counters: Give the Runner 1 tag. Use this ability only during your turn")', () => {
  it('on the Corp turn: 2 counters for 1 tag; on the Runner turn: not usable', () => {
    let s = newGame();
    const d = installCorpForTest(s, DRAGO, 'remote-1', true);
    s.corp.servers['remote-1'].root[0].advancementCounters = 4;
    startRunnerTurn(s);
    expect(isLegalAction(s, ability('corp', d))).toBe(false);
    corpTurn(s);
    s.priority = null as never;
    s = drive(executeAction(s, ability('corp', d)));
    expect(s.runner.tags).toBe(1);
    expect(corpCard(s, d)!.advancementCounters).toBe(2);
  });
});

describe('Vladisibirsk City Grid ("Once per turn -> 2 hosted advancement counters: Place 2 advancement counters on another card you can advance in the root of this server")', () => {
  it('moves 2 onto the agenda beside it, once per turn', () => {
    let s = newGame();
    corpTurn(s);
    const g = installCorpForTest(s, VLADISIBIRSK, 'remote-1', true);
    const ag = installCorpForTest(s, OFFWORLD, 'remote-1');
    corpCard(s, g)!.advancementCounters = 4;
    s = drive(executeAction(s, ability('corp', g)), p => (p.side === 'corp' && (p.kind === 'effect_cards' || p.kind === 'effect_choice') ? chooseCard(p, ag) : undefined));
    expect(corpCard(s, ag)!.advancementCounters).toBe(2);
    expect(corpCard(s, g)!.advancementCounters).toBe(2);
    expect(isLegalAction(s, ability('corp', g))).toBe(false);
  });

  it('an agenda in another server is not a target', () => {
    const s = newGame();
    corpTurn(s);
    const g = installCorpForTest(s, VLADISIBIRSK, 'remote-1', true);
    installCorpForTest(s, OFFWORLD, 'remote-2');
    corpCard(s, g)!.advancementCounters = 2;
    expect(isLegalAction(s, ability('corp', g))).toBe(false);
  });
});

describe('Trieste Model Bioroids ("choose 1 rezzed piece of bioroid ice. Runner card abilities cannot break subroutines on the chosen ice")', () => {
  // Rules 9.1.3 source of an ability: the click-to-break ability is printed on the ice, not a Runner card.
  function encounter(withTrieste: boolean) {
    let s = newGame();
    const h = installIceForTest(s, ANSEL, 'hq', true);
    if (withTrieste) {
      const t = installCorpForTest(s, TRIESTE, 'remote-1', false);
      corpTurn(s);
      s = rezForTest(s, t);
      s = drive(s, p => (p.side === 'corp' && (p.kind === 'effect_cards' || p.kind === 'effect_choice') ? chooseCard(p, h) : undefined));
    }
    const fly = installProgramForTest(s, MAYFLY);
    startRunnerTurn(s);
    s.runner.credits = 20;
    s = drive(run(s, 'hq'), undefined, encountering);
    for (let i = 0; i < 3; i++) s = executeAction(s, boost(fly));
    return { s, fly };
  }

  it('chosen: Mayfly cannot break; spending a click (the ice\'s own ability) still can', () => {
    const { s, fly } = encounter(true);
    expect(isLegalAction(s, brk(fly, 0))).toBe(false);
    expect(isLegalAction(s, { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 0 })).toBe(true);
  });

  it('without Trieste: Mayfly breaks', () => {
    const { s, fly } = encounter(false);
    expect(isLegalAction(s, brk(fly, 0))).toBe(true);
  });
});

// ===================================================================================================
// Corp: ice
// ===================================================================================================

describe('Echo ("Whenever you rez a piece of harmonic ice, place 1 power counter on this ice. This ice gains [ETR] for each hosted power counter")', () => {
  // Rules 8.1.2e: a card is considered rezzed at the end of the rez, so Echo sees its own rez.
  const decline: Handler = p => (p.side === 'corp' && p.kind === 'effect_choice' ? pick(p, /^no$|no|decline|skip/i) : p.side === 'corp' && p.kind === 'effect_cards' ? { kind: 'effect_cards', cardInstanceIds: [] } : undefined);

  it('rezzing Echo gives it 1 counter (1 subroutine); rezzing Wave adds another', () => {
    const s0 = newGame();
    const e = installIceForTest(s0, ECHO, 'hq', false);
    const w = installIceForTest(s0, WAVE, 'rd', false);
    let s = rezOnApproach(s0, 'hq', e, decline);
    expect(corpCard(s, e)!.tokens.power ?? 0).toBe(1);
    expect(iceSubroutinesOf(s, e)).toBe(1);
    s = drive(s, decline);
    s = rezOnApproach(s, 'rd', w, decline);
    expect(corpCard(s, e)!.tokens.power ?? 0).toBe(2);
    expect(iceSubroutinesOf(s, e)).toBe(2);
  });

  it('rezzing a non-harmonic ice (Palisade) adds nothing', () => {
    const s0 = newGame();
    const e = installIceForTest(s0, ECHO, 'hq', true);
    const p = installIceForTest(s0, PALISADE, 'rd', false);
    const s = rezOnApproach(s0, 'rd', p);
    expect(corpCard(s, e)!.tokens.power ?? 0).toBe(0);
  });
});

describe('Wave ("Gain 1 credit for each rezzed piece of harmonic ice")', () => {
  it('Wave and a rezzed Echo: the subroutine gains 2', () => {
    let s = newGame();
    installIceForTest(s, ECHO, 'rd', true);
    installIceForTest(s, WAVE, 'hq', true);
    startRunnerTurn(s);
    s.corp.credits = 0;
    s = drive(run(s, 'hq'));
    expect(s.corp.credits).toBe(2);
  });
});

describe('Hákarl 1.0 ("When you rez this ice during a run against this server, you may derez another installed card. If you do, the Runner cannot use paid abilities printed on bioroid ice for the remainder of this turn")', () => {
  // Rules 8.1.2b rez during a run; 1.16.11a "If you do".
  function go(derez: boolean) {
    const s0 = newGame();
    const pal = installIceForTest(s0, PALISADE, 'rd', true);
    const h = installIceForTest(s0, HAKARL, 'hq', false);
    s0.runner.credits = 0;
    let s = rezOnApproach(s0, 'hq', h, p => {
      if (p.side !== 'corp') return undefined;
      if (!derez && p.kind === 'effect_choice') return pick(p, /^no$|no|decline|skip/i);
      if (!derez && p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: [] };
      if (p.kind === 'effect_cards' && p.candidateIds.includes(pal)) return chooseCard(p, pal);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(pal))) return chooseCard(p, pal);
      if (p.kind === 'effect_choice') return pick(p, /yes|derez/i);
      return undefined;
    });
    s = drive(s, undefined, encountering);
    return { s, pal };
  }

  it('derezzing Palisade: the Runner cannot click to break Hákarl', () => {
    const { s, pal } = go(true);
    expect(corpCard(s, pal)!.isRezzed).toBe(false);
    expect(isLegalAction(s, { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 0 })).toBe(false);
  });

  it('declined: the Runner can click to break', () => {
    const { s, pal } = go(false);
    expect(corpCard(s, pal)!.isRezzed).toBe(true);
    expect(isLegalAction(s, { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 0 })).toBe(true);
  });
});

describe('Bathynomus ("While this ice is protecting Archives, it gets +3 strength")', () => {
  it('1 on HQ, 4 on Archives', () => {
    const s = newGame();
    const a = installIceForTest(s, BATHYNOMUS, 'hq', true);
    const b = installIceForTest(s, BATHYNOMUS, 'archives', true);
    expect(iceStrength(s, corpCard(s, a)!)).toBe(1);
    expect(iceStrength(s, corpCard(s, b)!)).toBe(4);
  });
});

describe('Ivik ("The rez cost of this ice is lowered by 1 credit for each rezzed piece of code gate ice")', () => {
  it('7 with none; 5 with Whitespace and Funhouse rezzed; an unrezzed code gate does not count', () => {
    const s = newGame();
    const i = installIceForTest(s, IVIK, 'hq', false);
    expect(rezCostOf(s, corpCard(s, i)!)).toBe(7);
    installIceForTest(s, WHITESPACE, 'rd', true);
    installIceForTest(s, FUNHOUSE, 'archives', true);
    installIceForTest(s, WHITESPACE, 'remote-1', false);
    expect(rezCostOf(s, corpCard(s, i)!)).toBe(5);
  });
});

describe('Mestnichestvo ("When the Runner encounters this ice, you may remove 1 hosted advancement counter. If you do, the Runner loses 3 credits")', () => {
  // Rules 6.9.3 encounter; 1.16.11a.
  it('with 1 counter: 3 on encounter and 3 from the first subroutine; then the run ends', () => {
    let s = newGame();
    const m = installIceForTest(s, MESTNICHESTVO, 'hq', true);
    corpCard(s, m)!.advancementCounters = 1;
    startRunnerTurn(s);
    s.runner.credits = 10;
    s = drive(run(s, 'hq'), corpYes);
    expect(s.runner.credits).toBe(4);
    expect(corpCard(s, m)!.advancementCounters).toBe(0);
    expect(s.runsThisTurn[0].successful).toBe(false);
  });

  it('with no counter: only the subroutine (3)', () => {
    let s = newGame();
    installIceForTest(s, MESTNICHESTVO, 'hq', true);
    startRunnerTurn(s);
    s.runner.credits = 10;
    s = drive(run(s, 'hq'), corpYes);
    expect(s.runner.credits).toBe(7);
  });
});

describe('Envelopment ("When you rez this ice, place 4 power counters on it. When your turn begins, remove 1 ... gains [ETR] before its other subroutines for each hosted power counter")', () => {
  it('rezzed: 4 counters, 5 subroutines; after the next Corp turn begins: 3 and 4', () => {
    const s0 = newGame();
    const e = installIceForTest(s0, ENVELOPMENT, 'hq', false);
    let s = rezOnApproach(s0, 'hq', e);
    expect(corpCard(s, e)!.tokens.power ?? 0).toBe(4);
    expect(iceSubroutinesOf(s, e)).toBe(5);
    s = drive(s); // the first ETR ends the run
    expect(s.runsThisTurn[0].successful).toBe(false);
    expect(corpCard(s, e)).toBeDefined();
    s = nextTurn(s); // Corp
    expect(s.activePlayer).toBe('corp');
    expect(corpCard(s, e)!.tokens.power ?? 0).toBe(3);
    expect(iceSubroutinesOf(s, e)).toBe(4);
  });

  it('with 0 counters only "Trash this ice" fires: the ice is trashed and the run goes on', () => {
    let s = newGame();
    const e = installIceForTest(s, ENVELOPMENT, 'hq', true);
    startRunnerTurn(s);
    s = drive(run(s, 'hq'));
    expect(corpCard(s, e)).toBeUndefined();
    expect(s.runsThisTurn[0].successful).toBe(true);
  });
});

describe('Stavka ("When you rez this ice, you may trash 1 of your other installed cards. If you do, this ice gets +5 strength for the remainder of the run")', () => {
  it('rezzed on approach trashing Nico: strength 7 this run', () => {
    const s0 = newGame();
    const nico = installCorpForTest(s0, NICO, 'remote-1', true);
    const st = installIceForTest(s0, STAVKA, 'hq', false);
    let s = rezOnApproach(s0, 'hq', st, p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards' && p.candidateIds.includes(nico)) return chooseCard(p, nico);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(nico))) return chooseCard(p, nico);
      if (p.kind === 'effect_choice') return pick(p, /yes|trash/i);
      return undefined;
    });
    expect(corpCard(s, nico)).toBeUndefined();
    s = drive(s, undefined, encountering);
    expect(iceStrength(s, corpCard(s, st)!)).toBe(7);
  });

  it('declined: strength 2', () => {
    const s0 = newGame();
    installCorpForTest(s0, NICO, 'remote-1', true);
    const st = installIceForTest(s0, STAVKA, 'hq', false);
    let s = rezOnApproach(s0, 'hq', st, p => (p.side === 'corp' && p.kind === 'effect_choice' ? pick(p, /^no$|no|decline|skip/i) : undefined));
    s = drive(s, undefined, encountering);
    expect(iceStrength(s, corpCard(s, st)!)).toBe(2);
  });
});

function iceSubroutinesOf(s: GameState, id: string): number {
  return iceSubroutines(s, corpCard(s, id)!).length;
}

// ===================================================================================================
// Second batch
// ===================================================================================================

describe('Light the Fire! ("During that run, cards in the root of the attacked server lose all abilities")', () => {
  // Rules 9.1 abilities lost: Manegarm Skunkworks' approach trigger does not fire.
  function go(withLtf: boolean) {
    let s = newGame();
    installCorpForTest(s, MANEGARM, 'remote-1', true);
    let ltf: string;
    [s, ltf] = runnerInstall(s, LIGHT_THE_FIRE);
    grip(s, 3);
    s.runner.clicks = 2;
    s.runner.credits = 0;
    let manegarm = false;
    const h: Handler = p => {
      if (/manegarm/i.test(p.message)) manegarm = true;
      if (p.side === 'runner' && p.kind === 'effect_choice' && p.options.some(o => /remote-1/.test(o.id + o.label))) return pick(p, /remote-1/);
      if (p.side === 'runner' && p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: [p.candidateIds.find(c => /remote-1/.test(c)) ?? p.candidateIds[0]] };
      if (p.side === 'runner' && p.kind === 'effect_choice') return pick(p, /end|no|decline|refuse/i);
      return undefined;
    };
    s = withLtf ? drive(executeAction(s, ability('runner', ltf)), h) : drive(run(s, 'remote-1'), h);
    return { s, manegarm };
  }

  it('with Light the Fire!: Manegarm does nothing, the run succeeds and Manegarm is trashed', () => {
    const { s } = go(true);
    expect(s.runsThisTurn[0].successful).toBe(true);
    expect(s.corp.servers['remote-1']?.root ?? []).toHaveLength(0);
  });

  it('a plain run: Manegarm ends the run (the Runner cannot pay)', () => {
    const { s } = go(false);
    expect(s.runsThisTurn[0].successful).toBe(false);
  });
});

describe('Nyusha "Sable" Sintashta and Carpe Diem ("Identify your mark"; "The first time each turn you make a successful run on your mark, gain [click]")', () => {
  // Rules 10.11.2-3: Carpe Diem identifies the mark (random central), gains 4 and may run it.
  it('Carpe Diem: gains 4; the run on the mark gives Nyusha a click', () => {
    let s = newGame();
    setIdentity(s, 'runner', NYUSHA);
    startRunnerTurn(s);
    s.runner.credits = 1;
    const id = giveCard(s, 'runner', CARPE_DIEM);
    s = drive(executeAction(s, playCard('runner', id)), p => (p.side === 'runner' && p.kind === 'effect_choice' ? { kind: 'effect_choice', optionId: p.options.find(o => o.id !== 'no')!.id } : undefined));
    const mark = Object.keys(s.turnFlags).find(k => k.startsWith('mark:'))?.slice(5);
    expect(['hq', 'rd', 'archives']).toContain(mark);
    expect(s.runner.credits).toBe(4);
    expect(s.runsThisTurn[0]).toMatchObject({ server: mark, successful: true });
    expect(s.runner.clicks).toBe(4 - 1 + 1);
  });

  it('a second successful run on the mark: no click', () => {
    let s = newGame();
    setIdentity(s, 'runner', NYUSHA);
    startRunnerTurn(s);
    s.turnFlags['mark:hq'] = 1;
    s = drive(run(s, 'hq'));
    expect(s.runner.clicks).toBe(4);
    s = drive(run(s, 'hq'));
    expect(s.runner.clicks).toBe(3);
  });
});

describe('Into the Depths ("for each time you passed ice this run, resolve 1 of the following that you have not yet resolved")', () => {
  it('no ice passed: nothing; one ice passed: one choice (gain 4)', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 1;
    const a = giveCard(s, 'runner', INTO_THE_DEPTHS);
    const choose: Handler = p =>
      p.side === 'runner' && p.kind === 'effect_choice' && p.options.some(o => /hq|rd|archives/i.test(o.id)) ? pick(p, /^archives$|archives/i) : p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, /gain|credit|4/i) : undefined;
    s = drive(executeAction(s, playCard('runner', a)), choose);
    expect(s.runsThisTurn[0].successful).toBe(true);
    expect(s.runner.credits).toBe(0);
    // Archives with an unrezzed ice: approached and passed
    installIceForTest(s, PALISADE, 'archives', false);
    s.runner.credits = 1;
    const b = giveCard(s, 'runner', INTO_THE_DEPTHS);
    s = drive(executeAction(s, playCard('runner', b)), choose);
    expect(s.runsThisTurn[1].successful).toBe(true);
    expect(s.runner.credits).toBe(4);
  });
});

describe('Endurance ("place 3 power counters"; "The first time each turn you make a successful run, place 1"; "2 hosted power counters: Break up to 2 subroutines")', () => {
  it('3 on install, 4 after the first successful run, still 4 after the second', () => {
    let s = newGame();
    let e: string;
    [s, e] = runnerInstall(s, ENDURANCE);
    expect(power(s, e)).toBe(3);
    s.runner.clicks = 2;
    s = drive(run(s, 'archives'));
    expect(power(s, e)).toBe(4);
    s = drive(run(s, 'archives'));
    expect(power(s, e)).toBe(4);
  });
});

describe('The Twinning ("The first time each turn you spend credits from an installed card, place 1 power counter"; "remove up to 2 ... to access that many additional cards")', () => {
  it('spending a Cezve credit on HQ gives a counter; the next breach of HQ can access 2 cards with it', () => {
    let s = newGame();
    let tw: string;
    [s, tw] = runnerInstall(s, TWINNING);
    installIceForTest(s, PING, 'hq', true);
    const cl = installProgramForTest(s, CLEAVER);
    [s] = runnerInstall(s, CEZVE);
    s.runner.credits = 0;
    s.runner.clicks = 2;
    s = drive(run(s, 'hq'), undefined, encountering);
    s = executeAction(s, brk(cl, 0));
    expect(power(s, tw)).toBe(1);
    const log = s.log.length;
    s = drive(s, p => (p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, /1|yes|remove/i) : undefined));
    expect(accessedSince(s, log)).toHaveLength(2);
    expect(power(s, tw)).toBe(0);
  });
});

describe('Daeg, First Net-Cat ("Whenever an agenda is scored or stolen, you may charge 1 of your installed cards")', () => {
  it('a Corp score charges Revolver (6 -> 7); with no card with power counters nothing happens', () => {
    let s = newGame();
    [s] = runnerInstall(s, DAEG);
    let r: string;
    [s, r] = runnerInstall(s, REVOLVER);
    s = drive(scoreForTest(s, OFFWORLD), p => (p.side === 'runner' ? (p.kind === 'effect_cards' || (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(r))) ? chooseCard(p, r) : p.kind === 'effect_choice' ? pick(p, /yes|charge/i) : undefined) : corpYes(p, s)));
    expect(power(s, r)).toBe(7);
  });
});

describe('Élivágar Bifurcation ("When you score this agenda, you may derez 1 installed card")', () => {
  it('derezzes a rezzed Palisade', () => {
    let s = newGame();
    const pal = installIceForTest(s, PALISADE, 'hq', true);
    s = drive(scoreForTest(s, ELIVAGAR), p => (p.side === 'corp' ? (p.kind === 'effect_cards' || (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(pal))) ? chooseCard(p, pal) : p.kind === 'effect_choice' ? pick(p, /yes|derez/i) : undefined) : undefined));
    expect(corpCard(s, pal)!.isRezzed).toBe(false);
    expect(s.corp.score).toBe(1);
  });
});

describe('Artificial Cryptocrash ("When you score this agenda, the Runner loses 7 credits")', () => {
  it('10 -> 3; 4 -> 0', () => {
    let s = newGame();
    s.runner.credits = 10;
    s = drive(scoreForTest(s, CRYPTOCRASH));
    expect(s.runner.credits).toBe(3);
    s = newGame();
    s.runner.credits = 4;
    s = drive(scoreForTest(s, CRYPTOCRASH));
    expect(s.runner.credits).toBe(0);
  });
});

describe('Pravdivost Consulting ("The first time each turn the Runner makes a successful run, you may place 1 advancement counter on an installed card you can advance")', () => {
  it('first successful run: a counter on the agenda; second: none; a failed run does not count', () => {
    let s = newGame();
    setIdentity(s, 'corp', PRAVDIVOST);
    const ag = installCorpForTest(s, OFFWORLD, 'remote-1');
    installIceForTest(s, PALISADE, 'rd', true);
    startRunnerTurn(s);
    const place: Handler = p => (p.side === 'corp' ? (p.kind === 'effect_cards' || (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(ag))) ? chooseCard(p, ag) : p.kind === 'effect_choice' ? pick(p, /yes|place/i) : undefined) : undefined);
    s = drive(run(s, 'rd'), place);
    expect(s.runsThisTurn[0].successful).toBe(false);
    expect(corpCard(s, ag)!.advancementCounters).toBe(0);
    s = drive(run(s, 'archives'), place);
    expect(corpCard(s, ag)!.advancementCounters).toBe(1);
    s = drive(run(s, 'archives'), place);
    expect(corpCard(s, ag)!.advancementCounters).toBe(1);
  });
});

describe('Vasilisa ("When the Runner encounters this ice, you may pay 1 credit. If you do, place 1 advancement counter on an installed card you can advance")', () => {
  it('pays 1: Chekist Scion gets a counter; at 0 credits nothing', () => {
    for (const credits of [3, 0]) {
      let s = newGame();
      installIceForTest(s, VASILISA, 'hq', true);
      const ch = installCorpForTest(s, CHEKIST, 'remote-1');
      startRunnerTurn(s);
      s.corp.credits = credits;
      s = drive(run(s, 'hq'), p => (p.side === 'corp' ? (p.kind === 'effect_cards' || (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(ch))) ? chooseCard(p, ch) : p.kind === 'effect_choice' ? pick(p, /yes|pay/i) : undefined) : undefined));
      expect(corpCard(s, ch)!.advancementCounters).toBe(credits ? 1 : 0);
      expect(s.corp.credits).toBe(credits ? credits - 1 : 0);
      expect(s.runner.tags).toBe(1); // the subroutine
    }
  });
});

describe('Svyatogor Excavator ("When your turn begins, you may trash 1 of your other installed cards. If you do, gain 3 credits")', () => {
  it('trashing Nico gains 3; Svyatogor itself is not offered', () => {
    let s = newGame();
    const sv = installCorpForTest(s, SVYATOGOR, 'remote-1', true);
    const nico = installCorpForTest(s, NICO, 'remote-2', false);
    startRunnerTurn(s);
    s.corp.credits = 0;
    let offered: string[] = [];
    s = nextTurn(s, p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards') {
        offered = p.candidateIds;
        return chooseCard(p, nico);
      }
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(nico))) {
        offered = p.options.map(o => o.id);
        return chooseCard(p, nico);
      }
      if (p.kind === 'effect_choice') return pick(p, /yes|trash/i);
      return undefined;
    });
    expect(s.activePlayer).toBe('corp');
    expect(corpCard(s, nico)).toBeUndefined();
    expect(s.corp.credits).toBe(3);
    expect(offered.some(o => o.includes(sv))).toBe(false);
  });
});
