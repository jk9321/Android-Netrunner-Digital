// Blind rules tests: written from the card text and the Comprehensive Rules v26.03 only. See README.md.
import { describe, expect, it } from 'vitest';
import { breakerStrength, cardDef, executeAction, GameAction, GameState, isLegalAction, maxHandSize, Prompt } from '../../src/core';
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
import { chooseCard, drive, Handler, pick } from './util';

// Parhelion
const FINALITY = '33066';
const RAINDROPS = '33068';
const TIME_BOMB = '33069';
const HUSH = '33071';
const TSAKHIA = '33074';
const REPRISE = '33076';
const POISON_VIAL = '33077';
const WAKE = '33078';
const ZENIT = '33079';
const TREMOLO = '33080';
const HIPPOCAMPIC = '33085';
const BASILAR = '33086';
const NANUQ = '33088';
const K2CP = '33090';
const THULE = '33095';
const ONTOLOGICAL = '33096';
const NIGHTMARE_ARCHIVE = '33097';
const BLOOP = '33098';
const PULSE = '33099';
const DISTRIBUTED_TRACING = '33100';
const HYPOXIA = '33101';
const DJUPSTAD = '33102';
const HENDRIK = '33103';
const ISSUAQ = '33104';
const HYBRID_RELEASE = '33105';
const KEELING = '33106';
const REAPER = '33107';
const HAFRUN = '33108';
const FREEDOM_OF_INFO = '33112';
const POST_TRUTH = '33113';
const KLEVETNIK = '33116';
const TSAREVNA = '33117';
const SHIPMENT = '33119';
const REGULATORY_CAPTURE = '33120';
const KIMBERLITE = '33121';
const HOSTILE_ARCH = '33122';
const BOREHOLE = '33123';
const ANVIL = '33124';
const END_OF_THE_LINE = '33125';
const YAKOV = '33126';

// System Gateway
const CLEAVER = '30006';
const CARMEN = '30015';
const MAYFLY = '30032';
const BUZZSAW = '30005';
const VERBAL_PLASTICITY = '30034';
const SURE_GAMBLE = '30030';
const NICO = '30037';
const PALISADE = '30072';
const KARUNA = '30047';
const OFFWORLD = '30067';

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

const score = (id: string): GameAction => ({ type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id });
const brk = (b: string, i: number | number[]): GameAction => ({ type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: b, subroutineIndices: Array.isArray(i) ? i : [i] });
const boost = (b: string): GameAction => ({ type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: b });
const playCard = (side: 'corp' | 'runner', id: string): GameAction => ({ type: 'PLAY_OPERATION_OR_EVENT', player: side, cardInstanceId: id });
const corpYes: Handler = p => (p.side === 'corp' && p.kind === 'effect_choice' ? pick(p, /^yes$|yes|pay|do|trash|gain/i) : undefined);
const encountering = (x: GameState) => x.activeRun?.phase === 'encounter_ice' && x.pendingPrompts.length === 0;

/** An agenda installed in a remote with n advancement counters, the Corp on its turn. */
function agendaWith(code: string, counters: number): { s: GameState; id: string } {
  const s = newGame();
  const id = installCorpForTest(s, code, 'remote-1');
  s.corp.servers['remote-1'].root[0].advancementCounters = counters;
  corpTurn(s);
  return { s, id };
}

const instance = (s: GameState, id: string) =>
  [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.instanceId === id);
const power = (s: GameState, id: string) => instance(s, id)?.tokens.power ?? 0;

// ---------- Corp: advancement requirements ----------

describe('Ontological Dependence ("-1 advancement requirement for each core damage the Runner has taken this game")', () => {
  // Rules 1.17.3a scoring needs counters >= requirement; 9.1.8e the modifier is active while installed facedown.
  it('with 2 core damage it scores at 2 counters, not 1', () => {
    let { s, id } = agendaWith(ONTOLOGICAL, 1);
    s.runner.coreDamage = 2;
    expect(isLegalAction(s, score(id))).toBe(false);
    ({ s, id } = agendaWith(ONTOLOGICAL, 2));
    s.runner.coreDamage = 2;
    expect(isLegalAction(s, score(id))).toBe(true);
  });

  it('with no core damage it needs 4', () => {
    const { s, id } = agendaWith(ONTOLOGICAL, 3);
    expect(isLegalAction(s, score(id))).toBe(false);
  });
});

describe('Freedom of Information ("-1 advancement requirement for each tag the Runner has")', () => {
  // Rules 1.17.3a, 9.1.8e.
  it('with 3 tags it scores at 1 counter; with none it needs 4', () => {
    let { s, id } = agendaWith(FREEDOM_OF_INFO, 1);
    s.runner.tags = 3;
    expect(isLegalAction(s, score(id))).toBe(true);
    ({ s, id } = agendaWith(FREEDOM_OF_INFO, 3));
    expect(isLegalAction(s, score(id))).toBe(false);
  });
});

describe('Regulatory Capture ("For each bad publicity you have up to 4, -1 advancement requirement")', () => {
  // Rules 1.17.3a; the reduction stops at 4 bad publicity: requirement 6 - 4 = 2 at most.
  it('with 6 bad publicity the requirement is 2, not 0', () => {
    let { s, id } = agendaWith(REGULATORY_CAPTURE, 1);
    s.corp.badPublicity = 6;
    expect(isLegalAction(s, score(id))).toBe(false);
    ({ s, id } = agendaWith(REGULATORY_CAPTURE, 2));
    s.corp.badPublicity = 6;
    expect(isLegalAction(s, score(id))).toBe(true);
  });

  it('with 2 bad publicity the requirement is 4', () => {
    let { s, id } = agendaWith(REGULATORY_CAPTURE, 3);
    s.corp.badPublicity = 2;
    expect(isLegalAction(s, score(id))).toBe(false);
    ({ s, id } = agendaWith(REGULATORY_CAPTURE, 4));
    s.corp.badPublicity = 2;
    expect(isLegalAction(s, score(id))).toBe(true);
  });
});

// ---------- Corp: score and steal triggers ----------

describe('Djupstad Grid ("Whenever you score an agenda from the root of this server, do 1 core damage")', () => {
  // Rules 1.17.6 scored trigger; 9.3.2c condition on where the agenda was.
  it('scoring in its server does 1 core damage', () => {
    const s0 = newGame();
    installCorpForTest(s0, DJUPSTAD, 'remote-1', true);
    grip(s0, 5);
    const s = drive(scoreForTest(s0, OFFWORLD, 'remote-1'), corpYes);
    expect(s.runner.coreDamage).toBe(1);
  });

  it('scoring in another server does nothing', () => {
    const s0 = newGame();
    installCorpForTest(s0, DJUPSTAD, 'remote-1', true);
    grip(s0, 5);
    const s = drive(scoreForTest(s0, OFFWORLD, 'remote-2'), corpYes);
    expect(s.runner.coreDamage).toBe(0);
  });

  it('unrezzed, it does nothing (9.1.7)', () => {
    const s0 = newGame();
    installCorpForTest(s0, DJUPSTAD, 'remote-1', false);
    grip(s0, 5);
    const s = drive(scoreForTest(s0, OFFWORLD, 'remote-1'), corpYes);
    expect(s.runner.coreDamage).toBe(0);
  });
});

describe('Thule Subsea ("Whenever the Runner steals an agenda, do 1 core damage unless they spend [click] and 2 credits")', () => {
  // Rules 1.17.7 stolen trigger; 1.16.11b "unless" nested cost: paid, the damage is not done.
  function steal(clicks: number, pay: boolean) {
    const s0 = newGame();
    setIdentity(s0, 'corp', THULE);
    installCorpForTest(s0, OFFWORLD, 'remote-1');
    startRunnerTurn(s0);
    s0.runner.clicks = clicks;
    s0.runner.credits = 5;
    grip(s0, 5);
    return drive(run(s0, 'remote-1'), p =>
      p.side === 'runner' && p.kind === 'effect_choice' && /click|credit|core|damage|thule/i.test(p.message + JSON.stringify(p.options))
        ? pick(p, pay ? /spend|pay/i : /damage|decline|no|take|suffer/i)
        : undefined
    );
  }

  it('the Runner pays a click and 2 credits to avoid the damage', () => {
    const s = steal(2, true);
    expect(s.runner.scoreArea.map(c => c.cardCode)).toContain(OFFWORLD);
    expect(s.runner.coreDamage).toBe(0);
    expect(s.runner.clicks).toBe(0); // 2 - run - Thule
    expect(s.runner.credits).toBe(3);
  });

  it('the Runner declines and takes 1 core damage', () => {
    const s = steal(2, false);
    expect(s.runner.coreDamage).toBe(1);
    expect(s.runner.clicks).toBe(1);
    expect(s.runner.credits).toBe(5);
  });

  it('with no click left the Runner cannot pay: 1 core damage', () => {
    const s = steal(1, true); // offered no payable option, the default takes the damage
    expect(s.runner.coreDamage).toBe(1);
    expect(s.runner.credits).toBe(5);
  });
});

describe('Nightmare Archive ("they may add it to their score area as an agenda worth -1 agenda point. If they do not, do 1 core damage and remove this asset from the game")', () => {
  // Rules 9.1.8a accessed ability is active while inactive; 1.17.3f added "as an agenda" is not stolen; 10.1.3.
  function access(take: boolean) {
    const s0 = newGame();
    const id = installCorpForTest(s0, NIGHTMARE_ARCHIVE, 'remote-1');
    startRunnerTurn(s0);
    grip(s0, 5);
    const s = drive(run(s0, 'remote-1'), p =>
      p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, take ? /score|add|yes|take/i : /no|decline|damage/i) : undefined
    );
    return { s, id };
  }

  it('taken, it is worth -1 point', () => {
    const { s } = access(true);
    expect(s.runner.scoreArea.map(c => c.cardCode)).toContain(NIGHTMARE_ARCHIVE);
    expect(s.runner.score).toBe(-1);
    expect(s.runner.coreDamage).toBe(0);
  });

  it('refused, 1 core damage and it is removed from the game', () => {
    const { s, id } = access(false);
    expect(s.runner.coreDamage).toBe(1);
    expect(s.removedFromGame.map(c => c.instanceId)).toContain(id);
    expect(s.corp.servers['remote-1']?.root.some(c => c.instanceId === id) ?? false).toBe(false);
  });
});

describe('Mr. Hendrik ("If the Runner has any [click] remaining, they may lose all their [click] to prevent this damage")', () => {
  // Rules 9.1.8a access ability while unrezzed; 1.16.11a "may pay 2 to"; 10.4 damage prevention.
  function access(clicks: number, prevent: boolean, where: 'root' | 'archives' = 'root') {
    const s0 = newGame();
    if (where === 'root') installCorpForTest(s0, HENDRIK, 'remote-1');
    else s0.corp.archives.faceDown.push(...[giveCard(s0, 'corp', HENDRIK)].map(id => s0.corp.hq.splice(s0.corp.hq.findIndex(c => c.instanceId === id), 1)[0]));
    startRunnerTurn(s0);
    s0.runner.clicks = clicks;
    s0.corp.credits = 5;
    grip(s0, 5);
    let corpAsked = false;
    const s = drive(run(s0, where === 'root' ? 'remote-1' : 'archives'), p => {
      if (p.side === 'corp' && p.kind === 'effect_choice') {
        corpAsked = true;
        return pick(p, /pay|yes|damage/i);
      }
      if (p.side === 'runner' && p.kind === 'effect_choice') return pick(p, prevent ? /lose|prevent|yes/i : /no|decline|take|suffer/i);
      return undefined;
    });
    return { s, corpAsked };
  }

  it('the Corp pays 2; the Runner with clicks left loses them all to prevent', () => {
    const { s } = access(3, true);
    expect(s.corp.credits).toBe(3);
    expect(s.runner.clicks).toBe(0);
    expect(s.runner.coreDamage).toBe(0);
  });

  it('the Runner chooses to take it and keeps their clicks', () => {
    const { s } = access(3, false);
    expect(s.runner.coreDamage).toBe(1);
    expect(s.runner.clicks).toBe(2);
  });

  it('with no click left the Runner cannot prevent it', () => {
    const { s } = access(1, true);
    expect(s.runner.coreDamage).toBe(1);
  });

  it('accessed in Archives (not installed) it does nothing', () => {
    const { s, corpAsked } = access(3, true, 'archives');
    expect(corpAsked).toBe(false);
    expect(s.runner.coreDamage).toBe(0);
    expect(s.corp.credits).toBe(5);
  });
});

describe('Issuaq Adaptics ("score an agenda that you did not install or advance this turn ... you need 1 less agenda point to win")', () => {
  // Rules 1.17.6 scored trigger; 1.17.2 win at the threshold (changed by the identity).
  it('agendas installed and advanced on an earlier turn give a counter each; 5 points with 2 counters wins', () => {
    let s = newGame();
    setIdentity(s, 'corp', ISSUAQ);
    s = drive(scoreForTest(s, OFFWORLD, 'remote-1'), corpYes); // installed directly: not this turn
    expect(s.corp.identity.tokens.power ?? 0).toBe(1);
    s = drive(scoreForTest(s, OFFWORLD, 'remote-2'), corpYes);
    expect(s.corp.identity.tokens.power ?? 0).toBe(2);
    expect(s.corp.score).toBe(4);
    expect(s.winner).toBe(null);
    // 5 points >= 7 - 2: the Corp wins at the checkpoint after scoring (1.17.2), before the third counter is placed
    s = drive(scoreForTest(s, HYBRID_RELEASE, 'remote-3'), corpYes);
    expect(s.corp.score).toBe(5);
    expect(s.winner).toBe('corp');
  });

  it('an agenda installed and advanced this turn gives no counter', () => {
    let s = newGame();
    setIdentity(s, 'corp', ISSUAQ);
    corpTurn(s, 3);
    s.corp.credits = 10;
    const id = giveCard(s, 'corp', POST_TRUTH);
    s = drive(executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, asNewRemote: true }));
    const server = Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === id))!.id;
    s = drive(executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: id, serverId: server }));
    s = drive(executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: id, serverId: server }));
    s = drive(executeAction(s, score(id)), corpYes);
    expect(s.corp.scoreArea.map(c => c.cardCode)).toContain(POST_TRUTH);
    expect(s.corp.identity.tokens.power ?? 0).toBe(0);
  });

  it('an agenda installed on an earlier turn but advanced this turn gives no counter', () => {
    let s = newGame();
    setIdentity(s, 'corp', ISSUAQ);
    const id = installCorpForTest(s, POST_TRUTH, 'remote-1');
    s.corp.servers['remote-1'].root[0].advancementCounters = 1;
    corpTurn(s, 3);
    s = drive(executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: id, serverId: 'remote-1' }));
    s = drive(executeAction(s, score(id)), corpYes);
    expect(s.corp.identity.tokens.power ?? 0).toBe(0);
  });
});

describe('Hybrid Release ("you may install 1 facedown card from Archives")', () => {
  // Rules 4.4.6 faceup and facedown Archives; the faceup cards are not offered.
  it('offers only the facedown Archives cards', () => {
    const s0 = newGame();
    const up = giveCard(s0, 'corp', NICO);
    const down = giveCard(s0, 'corp', PALISADE);
    const take = (id: string) => s0.corp.hq.splice(s0.corp.hq.findIndex(c => c.instanceId === id), 1)[0];
    s0.corp.archives.faceUp.push(take(up));
    s0.corp.archives.faceDown.push(take(down));
    let offered: string[] = [];
    drive(scoreForTest(s0, HYBRID_RELEASE), (p: Prompt) => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards') {
        offered = p.candidateIds;
        return { kind: 'effect_cards', cardInstanceIds: [] };
      }
      if (p.kind === 'effect_choice') {
        const o = p.options.find(o => o.id.includes(up) || o.id.includes(down));
        if (o) offered = p.options.filter(x => x.id.includes(up) || x.id.includes(down)).map(x => (x.id.includes(up) ? up : down));
        return pick(p, /no|decline|skip|none/i);
      }
      return undefined;
    });
    expect(offered).toContain(down);
    expect(offered).not.toContain(up);
  });
});

describe('Kimberlite Field ("trash 1 installed Runner card with a printed install cost equal to or less than the printed rez cost of the Corp card you trashed")', () => {
  // Rules 1.16.11a "may ... If you do"; printed costs only (2.3).
  it('trashing a rezzed Palisade (rez 3) lets the Corp trash Mayfly (1) but not Carmen (5)', () => {
    const s0 = newGame();
    const pal = installIceForTest(s0, PALISADE, 'hq');
    const fly = installProgramForTest(s0, MAYFLY);
    const carmen = installProgramForTest(s0, CARMEN);
    let offered: string[] = [];
    const s = drive(scoreForTest(s0, KIMBERLITE), p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_choice' && /yes|no/i.test(p.options.map(o => o.id).join())) {
        const yes = p.options.find(o => /yes/i.test(o.id));
        if (yes && !p.options.some(o => o.id.includes(pal))) return { kind: 'effect_choice', optionId: yes.id };
      }
      const ids = p.kind === 'effect_cards' ? p.candidateIds : p.kind === 'effect_choice' ? p.options.map(o => o.id) : [];
      if (ids.some(i => i.includes(pal))) return chooseCard(p, pal);
      if (ids.some(i => i.includes(fly) || i.includes(carmen))) {
        offered = [fly, carmen].filter(x => ids.some(i => i.includes(x)));
        return chooseCard(p, fly);
      }
      return undefined;
    });
    expect(s.corp.servers.hq.ice).toHaveLength(0);
    expect(offered).toEqual([fly]);
    expect(s.runner.rig.programs.map(c => c.instanceId)).toEqual([carmen]);
  });
});

// ---------- Corp: operations ----------

describe('Hypoxia ("Play only if the Runner is tagged ... -1 allotted click for their next turn. Remove this operation from the game")', () => {
  // Rules 1.11.2 allotted clicks; 1.16 play restriction.
  it('cannot be played while the Runner is untagged', () => {
    const s = newGame();
    corpTurn(s);
    const id = giveCard(s, 'corp', HYPOXIA);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });

  it('tagged: 1 core damage, 3 clicks next turn, removed from the game', () => {
    let s = newGame();
    corpTurn(s);
    s.runner.tags = 1;
    grip(s, 5);
    const id = giveCard(s, 'corp', HYPOXIA);
    s = drive(executeAction(s, playCard('corp', id)));
    expect(s.runner.coreDamage).toBe(1);
    expect(s.removedFromGame.map(c => c.instanceId)).toContain(id);
    expect(s.corp.archives.faceUp.some(c => c.instanceId === id)).toBe(false);
    s = nextTurn(s);
    expect(s.activePlayer).toBe('runner');
    expect(s.runner.clicks).toBe(3);
    // Only the next turn
    s = nextTurn(s);
    s = nextTurn(s);
    expect(s.activePlayer).toBe('runner');
    expect(s.runner.clicks).toBe(4);
  });
});

describe('Distributed Tracing ("As an additional cost ... spend [click]. Play only if the Runner stole an agenda during their last turn")', () => {
  // Rules 1.16.10 additional cost: 2 clicks in all; play restriction on the Runner's last turn.
  it('after a steal it costs 2 clicks and 3 credits and gives 1 tag', () => {
    let s = newGame();
    installCorpForTest(s, OFFWORLD, 'remote-1');
    startRunnerTurn(s);
    s = drive(run(s, 'remote-1'));
    expect(s.runner.scoreArea).toHaveLength(1);
    s = nextTurn(s);
    expect(s.activePlayer).toBe('corp');
    s.corp.credits = 5;
    const id = giveCard(s, 'corp', DISTRIBUTED_TRACING);
    const clicks = s.corp.clicks;
    s = drive(executeAction(s, playCard('corp', id)));
    expect(s.runner.tags).toBe(1);
    expect(s.corp.clicks).toBe(clicks - 2);
    expect(s.corp.credits).toBe(2);
  });

  it('without a steal last turn it cannot be played', () => {
    let s = newGame();
    startRunnerTurn(s);
    s = nextTurn(s);
    const id = giveCard(s, 'corp', DISTRIBUTED_TRACING);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });

  it('with only 1 click left it cannot be played', () => {
    let s = newGame();
    installCorpForTest(s, OFFWORLD, 'remote-1');
    startRunnerTurn(s);
    s = drive(run(s, 'remote-1'));
    s = nextTurn(s);
    s.corp.clicks = 1;
    const id = giveCard(s, 'corp', DISTRIBUTED_TRACING);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });
});

describe('End of the Line ("As an additional cost to play this operation, remove 1 tag. Do 4 meat damage")', () => {
  // Rules 1.16.10b: without a tag to remove it cannot be played.
  it('without a tag it cannot be played', () => {
    const s = newGame();
    corpTurn(s);
    s.corp.credits = 5;
    const id = giveCard(s, 'corp', END_OF_THE_LINE);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });

  it('with 1 tag: the tag goes and 4 meat damage', () => {
    let s = newGame();
    corpTurn(s);
    s.corp.credits = 5;
    s.runner.tags = 1;
    grip(s, 6);
    const id = giveCard(s, 'corp', END_OF_THE_LINE);
    s = drive(executeAction(s, playCard('corp', id)));
    expect(s.runner.tags).toBe(0);
    expect(s.runner.grip).toHaveLength(2);
    expect(s.winner).toBe(null);
  });
});

describe('Shipment from Vladisibirsk ("Play only if the Runner has at least 2 tags. Place a total of 4 advancement counters")', () => {
  // Rules 1.18.2: placing counters is not advancing.
  it('with 1 tag it cannot be played', () => {
    const s = newGame();
    corpTurn(s);
    s.runner.tags = 1;
    installCorpForTest(s, OFFWORLD, 'remote-1');
    const id = giveCard(s, 'corp', SHIPMENT);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });

  it('with 2 tags it places 4 counters on the only agenda', () => {
    let s = newGame();
    corpTurn(s);
    s.runner.tags = 2;
    const ag = installCorpForTest(s, OFFWORLD, 'remote-1');
    const id = giveCard(s, 'corp', SHIPMENT);
    s = drive(executeAction(s, playCard('corp', id)), p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: p.candidateIds.filter(c => c === ag).length ? [ag] : p.candidateIds.slice(0, p.min) };
      if (p.kind === 'effect_choice') return p.options.some(o => o.id.includes(ag)) ? chooseCard(p, ag) : pick(p, /4|all|done|yes/i);
      return undefined;
    });
    expect(s.corp.servers['remote-1'].root[0].advancementCounters).toBe(4);
  });
});

// ---------- Corp: assets and upgrades ----------

describe('Hostile Architecture ("The first time each turn the Runner trashes any of your installed cards (including this asset), do 2 meat damage")', () => {
  // Rules 9.3.2b first time each turn; 9.1.8g the trigger of a card trashed by the event itself still resolves.
  const trash: Handler = p => (p.kind === 'access_trash' && p.trashCost !== null ? { kind: 'access_trash', trash: true } : undefined);

  it('trashing Hostile Architecture itself does 2 meat damage', () => {
    const s0 = newGame();
    installCorpForTest(s0, HOSTILE_ARCH, 'remote-1', true);
    startRunnerTurn(s0);
    s0.runner.credits = 10;
    grip(s0, 5);
    const s = drive(run(s0, 'remote-1'), trash);
    expect(s.corp.archives.faceUp.map(c => c.cardCode)).toContain(HOSTILE_ARCH);
    expect(s.runner.grip).toHaveLength(3);
  });

  it('only the first trash each turn: a second one does nothing', () => {
    const s0 = newGame();
    installCorpForTest(s0, HOSTILE_ARCH, 'remote-1', true);
    installCorpForTest(s0, NICO, 'remote-2', true);
    installCorpForTest(s0, NICO, 'remote-3', true);
    startRunnerTurn(s0);
    s0.runner.credits = 20;
    grip(s0, 5);
    let s = drive(run(s0, 'remote-2'), trash);
    expect(s.runner.grip).toHaveLength(3);
    s = drive(run(s, 'remote-3'), trash);
    expect(s.corp.archives.faceUp.filter(c => c.cardCode === NICO)).toHaveLength(2);
    expect(s.runner.grip).toHaveLength(3);
  });

  it('unrezzed, it does nothing', () => {
    const s0 = newGame();
    installCorpForTest(s0, HOSTILE_ARCH, 'remote-1', false);
    installCorpForTest(s0, NICO, 'remote-2', true);
    startRunnerTurn(s0);
    s0.runner.credits = 20;
    grip(s0, 5);
    const s = drive(run(s0, 'remote-2'), trash);
    expect(s.runner.grip).toHaveLength(5);
  });
});

describe('Yakov Erikovich Avdakov ("Whenever a player trashes a card (including this upgrade) from the root of this server or protecting it, except during installation, gain 2 credits")', () => {
  // Rules 9.1.8g "including this upgrade"; 8.5.6 trashing during installation.
  const trashIt =
    (code: string): Handler =>
    (p, s) => {
      if (p.kind !== 'access_trash') return undefined;
      const card = Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === p.cardInstanceId);
      return { kind: 'access_trash', trash: p.trashCost !== null && card?.cardCode === code };
    };

  it('the Runner trashing an asset in its root gives the Corp 2', () => {
    const s0 = newGame();
    installCorpForTest(s0, YAKOV, 'remote-1', true);
    installCorpForTest(s0, NICO, 'remote-1', true);
    startRunnerTurn(s0);
    s0.runner.credits = 20;
    s0.corp.credits = 5;
    const s = drive(run(s0, 'remote-1'), trashIt(NICO));
    expect(s.corp.archives.faceUp.map(c => c.cardCode)).toContain(NICO);
    expect(s.corp.credits).toBe(7);
  });

  it('the Runner trashing Yakov itself gives the Corp 2', () => {
    const s0 = newGame();
    installCorpForTest(s0, YAKOV, 'remote-1', true);
    startRunnerTurn(s0);
    s0.runner.credits = 20;
    s0.corp.credits = 5;
    const s = drive(run(s0, 'remote-1'), trashIt(YAKOV));
    expect(s.corp.archives.faceUp.map(c => c.cardCode)).toContain(YAKOV);
    expect(s.corp.credits).toBe(7);
  });

  it('a trash in another server gives nothing', () => {
    const s0 = newGame();
    installCorpForTest(s0, YAKOV, 'remote-1', true);
    installCorpForTest(s0, NICO, 'remote-2', true);
    startRunnerTurn(s0);
    s0.runner.credits = 20;
    s0.corp.credits = 5;
    const s = drive(run(s0, 'remote-2'), trashIt(NICO));
    expect(s.corp.credits).toBe(5);
  });

  it('the Corp trashing an asset to install a new one in that root gives nothing', () => {
    let s = newGame();
    installCorpForTest(s, YAKOV, 'remote-1', true);
    const old = installCorpForTest(s, NICO, 'remote-1', true);
    corpTurn(s);
    s.corp.credits = 5;
    const id = giveCard(s, 'corp', NICO);
    s = drive(executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, targetServerId: 'remote-1', trashFirst: [old] }));
    expect(s.corp.servers['remote-1'].root.some(c => c.instanceId === old)).toBe(false);
    expect(s.corp.credits).toBe(5);
  });
});

describe('Superdeep Borehole ("load 6 bad publicity counters ... When it is empty, you win the game. When your turn begins, take 1 bad publicity from this asset")', () => {
  // Rules 10.x load / "when it is empty"; 5.6.1c "when your turn begins".
  it('rezzing loads 6; each Corp turn moves 1 to the Corp', () => {
    let s = newGame();
    const id = installCorpForTest(s, BOREHOLE, 'remote-1');
    corpTurn(s);
    s = rezForTest(s, id);
    const card = () => s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!;
    expect(Object.values(card().tokens).reduce((a, b) => a + b, 0)).toBe(6);
    const bp = s.corp.badPublicity;
    s = nextTurn(s); // Runner
    s = nextTurn(s); // Corp
    expect(s.activePlayer).toBe('corp');
    expect(s.corp.badPublicity).toBe(bp + 1);
    expect(Object.values(card().tokens).reduce((a, b) => a + b, 0)).toBe(5);
  });

  it('taking the last counter wins the game', () => {
    let s = newGame();
    const id = installCorpForTest(s, BOREHOLE, 'remote-1');
    corpTurn(s);
    s = rezForTest(s, id);
    const card = s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!;
    for (const k of Object.keys(card.tokens)) card.tokens[k] = 1;
    s = nextTurn(s);
    s = nextTurn(s);
    expect(s.winner).toBe('corp');
  });
});

describe('Dr. Vientiane Keeling ("When you rez this asset and when your turn begins, place 1 power counter ... -1 maximum hand size for each")', () => {
  // Rules 1.12 hand size; 5.6.1c.
  it('rezzed: 4; after the next Corp turn begins: 3', () => {
    let s = newGame();
    const id = installCorpForTest(s, KEELING, 'remote-1');
    corpTurn(s);
    s = rezForTest(s, id);
    expect(maxHandSize(s, 'runner')).toBe(4);
    s = nextTurn(s);
    s = nextTurn(s);
    expect(s.activePlayer).toBe('corp');
    expect(maxHandSize(s, 'runner')).toBe(3);
  });
});

describe('Reaper Function ("When your turn begins, you may trash this asset to do 2 net damage")', () => {
  // Rules 9.3.2 "may"; 5.6.1c.
  it('trashed at the start of the Corp turn: 2 net damage', () => {
    let s = newGame();
    installCorpForTest(s, REAPER, 'remote-1', true);
    startRunnerTurn(s);
    grip(s, 5);
    s = nextTurn(s, corpYes);
    expect(s.activePlayer).toBe('corp');
    expect(s.runner.grip).toHaveLength(3);
    expect(s.corp.archives.faceUp.map(c => c.cardCode)).toContain(REAPER);
  });

  it('declined: nothing', () => {
    let s = newGame();
    installCorpForTest(s, REAPER, 'remote-1', true);
    startRunnerTurn(s);
    grip(s, 5);
    s = nextTurn(s);
    expect(s.runner.grip).toHaveLength(5);
  });
});

// ---------- Corp: ice ----------

describe('Bloop ("As an additional cost to rez this ice, derez another piece of harmonic ice")', () => {
  // Rules 6.9.2b: ice is rezzed as the Runner approaches it.
  it('rezzed on approach, it derezzes the rezzed Pulse', () => {
    const s0 = newGame();
    const p = installIceForTest(s0, PULSE, 'rd', true);
    const b = installIceForTest(s0, BLOOP, 'hq', false);
    startRunnerTurn(s0);
    s0.corp.credits = 10;
    let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s = toCorp(s);
    expect(isLegalAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: b })).toBe(true);
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: b });
    s = drive(s, pr => (pr.side === 'corp' && (pr.kind === 'effect_cards' || pr.kind === 'effect_choice') ? chooseCard(pr, p) : undefined), x => x.pendingPrompts.length === 0);
    expect(s.corp.servers.hq.ice[0].isRezzed).toBe(true);
    expect(s.corp.servers.rd.ice[0].isRezzed).toBe(false);
    expect(s.corp.credits).toBe(7);
  });

  it('on approach, with no other rezzed harmonic ice, it cannot be rezzed', () => {
    const s0 = newGame();
    installIceForTest(s0, PULSE, 'rd', false);
    const b = installIceForTest(s0, BLOOP, 'hq', false);
    startRunnerTurn(s0);
    s0.corp.credits = 10;
    let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s = toCorp(s);
    expect(isLegalAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: b })).toBe(false);
  });
});

describe('Pulse ("When you rez this ice during a run against this server, the Runner loses [click]"; "loses 1 credit for each rezzed piece of harmonic ice")', () => {
  // Rules 8.1.2b; 9.4.2 count at resolution.
  it('rezzed on approach the Runner loses a click', () => {
    const s0 = newGame();
    const p = installIceForTest(s0, PULSE, 'hq', false);
    startRunnerTurn(s0);
    s0.corp.credits = 10;
    let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s = toCorp(s);
    const clicks = s.runner.clicks;
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: p });
    s = drive(s, undefined, x => x.pendingPrompts.length === 0);
    expect(s.runner.clicks).toBe(clicks - 1);
  });

  it('subroutine 1 counts every rezzed harmonic ice (2), and the ETR is avoided by spending a click', () => {
    const s0 = newGame();
    installIceForTest(s0, BLOOP, 'rd', true);
    installIceForTest(s0, BLOOP, 'archives', false);
    installIceForTest(s0, PULSE, 'hq', true);
    startRunnerTurn(s0);
    s0.runner.credits = 5;
    const s = drive(run(s0, 'hq'), p => (p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, /spend|click|pay|yes/i) : undefined));
    expect(s.runner.credits).toBe(3);
    expect(s.runsThisTurn[0]?.successful).toBe(true);
    expect(s.runner.clicks).toBe(2); // 4 - run - spent click
  });
});

describe('Hafrún ("you may trash 1 card from HQ. If you do, choose 1 installed Runner card. That card\'s abilities cannot break subroutines for the remainder of that run")', () => {
  // Rules 8.1.2b; 1.16.11a nested cost; lingering effect for the run.
  function encounter(useIt: boolean) {
    const s0 = newGame();
    const h = installIceForTest(s0, HAFRUN, 'hq', false);
    startRunnerTurn(s0);
    const cl = installProgramForTest(s0, CLEAVER);
    s0.runner.credits = 20;
    s0.corp.credits = 10;
    const hq = s0.corp.hq.length;
    let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s = toCorp(s);
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: h });
    s = drive(
      s,
      p => {
        if (p.side !== 'corp') return undefined;
        if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(cl))) return chooseCard(p, cl);
        if (p.kind === 'effect_cards' && p.candidateIds.includes(cl)) return chooseCard(p, cl);
        if (p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: useIt ? p.candidateIds.slice(0, 1) : [] };
        if (p.kind === 'effect_choice') return pick(p, useIt ? /yes|trash/i : /no|decline/i);
        return undefined;
      },
      encountering
    );
    return { s, cl, hq };
  }

  it('used: Cleaver cannot break its subroutine, and a card left HQ', () => {
    const { s, cl, hq } = encounter(true);
    expect(s.corp.hq.length).toBe(hq - 1);
    expect(isLegalAction(s, brk(cl, 0))).toBe(false);
  });

  it('declined: Cleaver breaks', () => {
    const { s, cl } = encounter(false);
    expect(isLegalAction(s, brk(cl, 0))).toBe(true);
  });
});

describe('Klevetnik ("you may have the Runner gain 2 credits. If you do, choose 1 installed resource. That resource loses all abilities until your next turn ends")', () => {
  // Rules 8.1.2b; lingering effect through the end of the Corp's next turn.
  it('Verbal Plasticity draws 1 for the rest of the turn, and again 2 on the Runner turn after the Corp turn', () => {
    let s = newGame();
    const k = installIceForTest(s, KLEVETNIK, 'hq', false);
    let vp: string;
    [s, vp] = runnerInstall(s, VERBAL_PLASTICITY);
    s.runner.credits = 3;
    s.corp.credits = 10;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s = toCorp(s);
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: k });
    s = drive(s, p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards' || (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(vp)))) return chooseCard(p, vp);
      if (p.kind === 'effect_choice') return pick(p, /yes|gain/i);
      return undefined;
    });
    expect(s.runner.credits).toBe(5);
    expect(s.runsThisTurn[0]?.successful).toBe(false);
    s.runner.clicks = 1;
    const g = s.runner.grip.length;
    s = drive(executeAction(s, { type: 'DRAW_CARD', player: 'runner' }));
    expect(s.runner.grip.length).toBe(g + 1);
    s = nextTurn(s); // Corp turn: the effect lasts until it ends
    s = nextTurn(s); // Runner turn
    expect(s.activePlayer).toBe('runner');
    const g2 = s.runner.grip.length;
    s = drive(executeAction(s, { type: 'DRAW_CARD', player: 'runner' }));
    expect(s.runner.grip.length).toBe(g2 + 2);
  });
});

describe('Unsmiling Tsarevna ("the Runner cannot break more than 1 of its printed subroutines")', () => {
  // Rules 8.1.2b; restriction on breaking for each encounter that run.
  function encounter(useIt: boolean) {
    const s0 = newGame();
    const t = installIceForTest(s0, TSAREVNA, 'hq', false);
    startRunnerTurn(s0);
    const c = installProgramForTest(s0, CARMEN);
    s0.runner.credits = 20;
    s0.corp.credits = 10;
    let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s = toCorp(s);
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: t });
    s = drive(s, p => (p.side === 'corp' && p.kind === 'effect_choice' ? pick(p, useIt ? /yes|gain/i : /no|decline/i) : undefined), encountering);
    return { s, c };
  }

  it('used: the Runner gained 2 and Carmen breaks only one subroutine', () => {
    let { s, c } = encounter(true);
    expect(s.runner.credits).toBe(22);
    s = executeAction(s, brk(c, 0));
    expect(isLegalAction(s, brk(c, 1))).toBe(false);
  });

  it('declined: Carmen breaks all three', () => {
    let { s, c } = encounter(false);
    for (const i of [0, 1, 2]) {
      expect(isLegalAction(s, brk(c, i))).toBe(true);
      s = executeAction(s, brk(c, i));
    }
  });
});

describe('Anvil ("you may trash 1 of your other installed cards. If you do, the Runner cannot break this ice\'s printed subroutines for the remainder of this encounter")', () => {
  // Rules 6.9.3 encounter; 1.16.11a.
  function encounter(useIt: boolean) {
    const s0 = newGame();
    installIceForTest(s0, ANVIL, 'hq', true);
    const other = installCorpForTest(s0, NICO, 'remote-1', true);
    startRunnerTurn(s0);
    const bz = installProgramForTest(s0, BUZZSAW);
    s0.runner.credits = 20;
    const s = drive(
      run(s0, 'hq'),
      p => {
        if (p.side !== 'corp') return undefined;
        if (p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: useIt ? [other] : [] };
        if (p.kind === 'effect_choice') return p.options.some(o => o.id.includes(other)) ? chooseCard(p, other) : pick(p, useIt ? /yes|trash/i : /no|decline/i);
        return undefined;
      },
      encountering
    );
    return { s, bz, other };
  }

  it('used: Nico is trashed and Buzzsaw cannot break', () => {
    const { s, bz } = encounter(true);
    expect(s.corp.archives.faceUp.map(c => c.cardCode)).toContain(NICO);
    expect(isLegalAction(s, brk(bz, 0))).toBe(false);
  });

  it('declined: Buzzsaw breaks', () => {
    const { s, bz } = encounter(false);
    expect(isLegalAction(s, brk(bz, 0))).toBe(true);
  });
});

// ---------- Runner ----------

describe('Finality ("As an additional cost to play this event, suffer 1 core damage ... access 3 additional cards")', () => {
  // Rules 1.16.10; 7.2 breaching R&D accesses 1 + 3.
  it('1 core damage, then 4 R&D accesses', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 5;
    grip(s, 3);
    const id = giveCard(s, 'runner', FINALITY);
    const from = s.log.length;
    s = drive(executeAction(s, playCard('runner', id)));
    expect(s.runner.coreDamage).toBe(1);
    expect(s.runner.credits).toBe(3);
    expect(s.log.slice(from).filter(l => l.event === 'access')).toHaveLength(4);
  });
});

describe('Raindrops Cut Stone ("Whenever a subroutine resolves during that run (including a subroutine that ends the run) ... draw 1 card for each hosted power counter and gain 3 credits")', () => {
  // Rules 6.8.5 run ends; ETR still counts as resolving.
  it('Palisade\'s ETR resolves: 1 counter, then draw 1 and gain 3', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    startRunnerTurn(s);
    s.runner.credits = 5;
    grip(s, 0);
    const id = giveCard(s, 'runner', RAINDROPS);
    s = drive(executeAction(s, playCard('runner', id)), p => (p.kind === 'effect_choice' && /server/i.test(p.message) ? pick(p, /hq/i) : undefined));
    expect(s.activeRun).toBe(null);
    expect(s.runner.grip).toHaveLength(1);
    expect(s.runner.credits).toBe(5 - 1 + 3);
  });

  it('no ice: no counter, still gain 3', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 5;
    grip(s, 0);
    const id = giveCard(s, 'runner', RAINDROPS);
    s = drive(executeAction(s, playCard('runner', id)), p => (p.kind === 'effect_choice' && /server/i.test(p.message) ? pick(p, /archives/i) : undefined));
    expect(s.runner.grip).toHaveLength(0);
    expect(s.runner.credits).toBe(7);
  });
});

describe('Time Bomb ("Install only if you made a successful run on a central server this turn")', () => {
  // Rules 9.1.8c install restriction.
  it('not installable without the run, nor after a remote run; installable after HQ, with 1 counter', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 10;
    const id = giveCard(s, 'runner', TIME_BOMB);
    expect(isLegalAction(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: id })).toBe(false);
    installCorpForTest(s, NICO, 'remote-1', false);
    s = drive(run(s, 'remote-1'));
    expect(s.runsThisTurn[0].successful).toBe(true);
    expect(isLegalAction(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: id })).toBe(false);
    s = drive(run(s, 'hq'));
    s.runner.clicks = 1;
    expect(isLegalAction(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: id })).toBe(true);
    s = drive(executeAction(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: id }));
    expect(power(s, id)).toBe(1);
  });
});

describe('Zenit Chip JZ-2MJ ("suffer 1 core damage"; "The first time each turn you make a successful run on a central server, draw 1 card")', () => {
  // Rules 9.3.2b first time each turn.
  it('install does 1 core damage; draws once on the first central run only', () => {
    let s = newGame();
    grip(s, 3);
    let z: string;
    [s, z] = runnerInstall(s, ZENIT);
    expect(instance(s, z)).toBeDefined();
    expect(s.runner.coreDamage).toBe(1);
    installCorpForTest(s, NICO, 'remote-1', false);
    s.runner.clicks = 4;
    let g = s.runner.grip.length;
    s = drive(run(s, 'remote-1'));
    expect(s.runner.grip.length).toBe(g);
    s = drive(run(s, 'archives'));
    expect(s.runner.grip.length).toBe(g + 1);
    g = s.runner.grip.length;
    s = drive(run(s, 'hq'));
    expect(s.runner.grip.length).toBe(g);
  });
});

describe('WAKE Implant v2A-JRJ ("successful run on HQ, place 1 power counter"; "breach R&D, remove up to 3 ... to access that many additional cards")', () => {
  it('1 meat on install, counters from HQ runs, spent for extra R&D accesses', () => {
    let s = newGame();
    grip(s, 3);
    let w: string;
    [s, w] = runnerInstall(s, WAKE);
    expect(s.runner.grip).toHaveLength(2);
    s.runner.clicks = 4;
    s = drive(run(s, 'hq'));
    s = drive(run(s, 'hq'));
    expect(power(s, w)).toBe(2);
    const from = s.log.length;
    s = drive(run(s, 'rd'), p => {
      if (p.side !== 'runner') return undefined;
      if (p.kind === 'effect_choice') return pick(p, /2|max|all|yes/i);
      return undefined;
    });
    expect(power(s, w)).toBe(0);
    expect(s.log.slice(from).filter(l => l.event === 'access')).toHaveLength(3);
  });
});

describe('Hippocampic Mechanocytes ("+1 maximum hand size for each hosted power counter") and Basilar Synthgland 2KVJ ("+1 allotted click")', () => {
  // Rules 1.11.2 allotted clicks; 10.4 core damage -1 hand size.
  it('Mechanocytes: 1 meat, hand size 7', () => {
    let s = newGame();
    grip(s, 3);
    [s] = runnerInstall(s, HIPPOCAMPIC);
    expect(s.runner.grip).toHaveLength(2);
    expect(maxHandSize(s, 'runner')).toBe(7);
  });

  it('Synthgland: 2 core damage (hand size 3), 5 clicks next turn', () => {
    let s = newGame();
    grip(s, 4);
    [s] = runnerInstall(s, BASILAR);
    expect(s.runner.coreDamage).toBe(2);
    expect(maxHandSize(s, 'runner')).toBe(3);
    s = nextTurn(s, p => (p.kind === 'discard' ? { kind: 'discard', cardInstanceIds: s.runner.grip.slice(0, p.count).map(c => c.instanceId) } : undefined));
    s = nextTurn(s);
    expect(s.activePlayer).toBe('runner');
    expect(s.runner.clicks).toBe(5);
  });
});

describe('Tremolo ("costs 1 credit less to use for each installed piece of cybernetic hardware")', () => {
  // Rules 1.16 cost modifiers.
  function breakPalisade(cyber: number) {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    grip(s, 5);
    let t: string;
    [s, t] = runnerInstall(s, TREMOLO);
    for (const code of [HIPPOCAMPIC, WAKE].slice(0, cyber)) [s] = runnerInstall(s, code); // both unique: one of each
    s.runner.credits = 10;
    s.runner.clicks = 1;
    s = drive(run(s, 'hq'), undefined, encountering);
    s = executeAction(s, brk(t, 0));
    return s.runner.credits;
  }

  it('3 credits with no cybernetics, 1 with two', () => {
    expect(breakPalisade(0)).toBe(7);
    expect(breakPalisade(2)).toBe(9);
  });
});

describe('K2CP Turbine ("Each installed non-AI icebreaker gets +2 strength")', () => {
  it('Cleaver 3 -> 5, Mayfly (AI) stays 1', () => {
    const s = newGame();
    const cl = installProgramForTest(s, CLEAVER);
    const fly = installProgramForTest(s, MAYFLY);
    installProgramForTest(s, K2CP);
    const card = (id: string) => s.runner.rig.programs.find(c => c.instanceId === id)!;
    expect(breakerStrength(s, card(cl))).toBe(5);
    expect(breakerStrength(s, card(fly))).toBe(1);
  });
});

describe('Nanuq ("When an agenda is scored or stolen, remove this program from the game")', () => {
  // Rules 1.17.6-7.
  it('a Corp score removes it', () => {
    const s0 = newGame();
    const n = installProgramForTest(s0, NANUQ);
    const s = drive(scoreForTest(s0, OFFWORLD));
    expect(s.runner.rig.programs.some(c => c.instanceId === n)).toBe(false);
    expect(s.removedFromGame.map(c => c.instanceId)).toContain(n);
    expect(s.runner.heap.some(c => c.instanceId === n)).toBe(false);
  });

  it('a steal removes it', () => {
    const s0 = newGame();
    const n = installProgramForTest(s0, NANUQ);
    installCorpForTest(s0, OFFWORLD, 'remote-1');
    startRunnerTurn(s0);
    const s = drive(run(s0, 'remote-1'));
    expect(s.runner.scoreArea).toHaveLength(1);
    expect(s.removedFromGame.map(c => c.instanceId)).toContain(n);
  });
});

describe('Reprise ("Play only if you stole an agenda this turn. Add 1 installed Corp card to HQ")', () => {
  it('not playable before a steal; after one it bounces a card to HQ', () => {
    let s = newGame();
    installCorpForTest(s, OFFWORLD, 'remote-1');
    const ice = installIceForTest(s, PALISADE, 'rd', true);
    startRunnerTurn(s);
    s.runner.credits = 5;
    const id = giveCard(s, 'runner', REPRISE);
    expect(isLegalAction(s, playCard('runner', id))).toBe(false);
    s = drive(run(s, 'remote-1'));
    expect(s.runner.scoreArea).toHaveLength(1);
    expect(isLegalAction(s, playCard('runner', id))).toBe(true);
    s = drive(executeAction(s, playCard('runner', id)), p => {
      if (p.side !== 'runner') return undefined;
      if (p.kind === 'effect_cards' && p.candidateIds.includes(ice)) return chooseCard(p, ice);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(ice))) return chooseCard(p, ice);
      if (p.kind === 'effect_choice') return pick(p, /no|decline|skip/i);
      return undefined;
    });
    expect(s.corp.hq.some(c => c.instanceId === ice)).toBe(true);
    expect(s.corp.servers.rd.ice).toHaveLength(0);
  });
});

describe('Poison Vial ("Use this ability only if you have already broken a subroutine during this encounter")', () => {
  it('not before a break; after Carmen breaks one, it breaks the other two', () => {
    let s = newGame();
    installIceForTest(s, KARUNA, 'hq', true);
    grip(s, 5);
    let pv: string;
    [s, pv] = runnerInstall(s, POISON_VIAL);
    expect(power(s, pv)).toBe(3);
    const c = installProgramForTest(s, CARMEN);
    s.runner.credits = 20;
    s.runner.clicks = 1;
    s = drive(run(s, 'hq'), undefined, encountering);
    const use: GameAction = { type: 'USE_ABILITY', player: 'runner', cardInstanceId: pv, abilityIndex: 0 };
    expect(isLegalAction(s, use)).toBe(false);
    s = executeAction(s, boost(c));
    s = executeAction(s, brk(c, 0));
    expect(isLegalAction(s, use)).toBe(true);
    s = drive(executeAction(s, use), p => (p.kind === 'effect_cards' ? { kind: 'effect_cards', cardInstanceIds: p.candidateIds.slice(0, 2) } : p.kind === 'effect_choice' ? pick(p, /1|all|both/i) : undefined), x => x.pendingPrompts.length === 0);
    expect(s.activeRun!.encounter!.broken.every(Boolean)).toBe(true);
    expect(power(s, pv)).toBe(2);
  });
});

describe('Tsakhia "Bankhar" Gantulga ("During the first encounter each turn with a piece of ice protecting the chosen server, whenever the Corp would resolve a subroutine, instead they resolve [Do 1 net damage]")', () => {
  // Rules 9.9.8 replacement; first encounter each turn only.
  it('Palisade on HQ: the first encounter does 1 net damage instead of ending the run; the second ends it', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'hq', true);
    [s] = runnerInstall(s, TSAKHIA);
    grip(s, 5);
    s = nextTurn(s); // Corp
    s = nextTurn(s, p => (p.side === 'runner' && p.kind === 'effect_choice' && p.options.some(o => /hq/i.test(o.id + o.label)) ? pick(p, /hq/i) : undefined));
    expect(s.activePlayer).toBe('runner');
    s.runner.grip = [];
    grip(s, 5);
    s = drive(run(s, 'hq'));
    expect(s.runsThisTurn[0].successful).toBe(true);
    expect(s.runner.grip).toHaveLength(4);
    s = drive(run(s, 'hq'));
    expect(s.runsThisTurn[1].successful).toBe(false);
    expect(s.runner.grip).toHaveLength(4);
  });
});

describe('Hush ("Host ice ... loses all abilities except its printed subroutines")', () => {
  // Rules 9.1 abilities; the rez ability of Pulse is lost, its subroutines are not.
  it('Pulse hosting Hush: rezzed on approach, the Runner keeps the click; its subroutines still fire', () => {
    let s = newGame();
    const p = installIceForTest(s, PULSE, 'hq', false);
    [s] = runnerInstall(s, HUSH, p);
    s.runner.clicks = 3;
    s.runner.credits = 5;
    s.corp.credits = 10;
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s = toCorp(s);
    const clicks = s.runner.clicks;
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: p });
    s = drive(s, undefined, x => x.pendingPrompts.length === 0);
    expect(s.runner.clicks).toBe(clicks);
    s = drive(s, pr => (pr.side === 'runner' && pr.kind === 'effect_choice' ? pick(pr, /^(?!.*spend)(?=.*(end|no|decline))/i) : undefined));
    expect(s.runner.credits).toBe(4); // subroutine 1: 1 harmonic rezzed
    expect(s.runsThisTurn[0].successful).toBe(false);
  });
});

// ---------- Interactions ----------

describe('Nightmare Archive added "as an agenda" is not a steal (1.17.3f)', () => {
  const take: Handler = p => (p.side === 'runner' && p.kind === 'effect_choice' && /nightmare archive/i.test(p.message) ? pick(p, /^score$/) : undefined);

  it('Thule Subsea does not trigger', () => {
    const s0 = newGame();
    setIdentity(s0, 'corp', THULE);
    installCorpForTest(s0, NIGHTMARE_ARCHIVE, 'remote-1');
    startRunnerTurn(s0);
    s0.runner.clicks = 3;
    s0.runner.credits = 5;
    grip(s0, 5);
    let thuleAsked = false;
    const s = drive(run(s0, 'remote-1'), (p, st) => {
      if (p.side === 'runner' && p.kind === 'effect_choice' && /core/i.test(p.message + JSON.stringify(p.options)) && /click|credit/i.test(p.message + JSON.stringify(p.options))) thuleAsked = true;
      return take(p, st);
    });
    expect(s.runner.scoreArea.map(c => c.cardCode)).toContain(NIGHTMARE_ARCHIVE);
    expect(thuleAsked).toBe(false);
    expect(s.runner.coreDamage).toBe(0);
    expect(s.runner.clicks).toBe(2);
  });

  it('Nanuq stays installed', () => {
    const s0 = newGame();
    const n = installProgramForTest(s0, NANUQ);
    installCorpForTest(s0, NIGHTMARE_ARCHIVE, 'remote-1');
    startRunnerTurn(s0);
    const s = drive(run(s0, 'remote-1'), take);
    expect(s.runner.scoreArea.map(c => c.cardCode)).toContain(NIGHTMARE_ARCHIVE);
    expect(s.runner.rig.programs.some(c => c.instanceId === n)).toBe(true);
  });

  it('Distributed Tracing cannot be played next turn', () => {
    let s = newGame();
    installCorpForTest(s, NIGHTMARE_ARCHIVE, 'remote-1');
    startRunnerTurn(s);
    s = drive(run(s, 'remote-1'), take);
    expect(s.runner.scoreArea.map(c => c.cardCode)).toContain(NIGHTMARE_ARCHIVE);
    s = nextTurn(s);
    s.corp.credits = 5;
    const id = giveCard(s, 'corp', DISTRIBUTED_TRACING);
    expect(isLegalAction(s, playCard('corp', id))).toBe(false);
  });
});

describe('Issuaq Adaptics with Shipment from Vladisibirsk (placing counters is not advancing, 1.18.2)', () => {
  it('an agenda installed earlier, given 4 counters by Shipment and scored, gives a counter', () => {
    let s = newGame();
    setIdentity(s, 'corp', ISSUAQ);
    const ag = installCorpForTest(s, OFFWORLD, 'remote-1');
    corpTurn(s);
    s.runner.tags = 2;
    const id = giveCard(s, 'corp', SHIPMENT);
    s = drive(executeAction(s, playCard('corp', id)), p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: p.candidateIds.includes(ag) ? [ag] : p.candidateIds.slice(0, p.min) };
      if (p.kind === 'effect_choice') return p.options.some(o => o.id.includes(ag)) ? chooseCard(p, ag) : pick(p, /4|all|done|yes/i);
      return undefined;
    });
    expect(s.corp.servers['remote-1'].root[0].advancementCounters).toBe(4);
    s = drive(executeAction(s, score(ag)), corpYes);
    expect(s.corp.scoreArea.map(c => c.cardCode)).toContain(OFFWORLD);
    expect(s.corp.identity.tokens.power ?? 0).toBe(1);
  });
});

describe('Hafrún ("for the remainder of that run"): the chosen breaker stays blocked on the next ice', () => {
  it('Cleaver cannot break the inner Palisade either', () => {
    const s0 = newGame();
    installIceForTest(s0, PALISADE, 'hq', true); // inner
    const h = installIceForTest(s0, HAFRUN, 'hq', false); // outer
    startRunnerTurn(s0);
    const cl = installProgramForTest(s0, CLEAVER);
    const fly = installProgramForTest(s0, MAYFLY);
    s0.runner.credits = 20;
    s0.corp.credits = 10;
    let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s = toCorp(s);
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: h });
    const corpUses: Handler = p => {
      if (p.side !== 'corp') return undefined;
      if (p.kind === 'effect_cards' && p.candidateIds.includes(cl)) return chooseCard(p, cl);
      if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(cl))) return chooseCard(p, cl);
      if (p.kind === 'effect_cards') return { kind: 'effect_cards', cardInstanceIds: p.candidateIds.slice(0, 1) };
      if (p.kind === 'effect_choice') return pick(p, /yes|trash/i);
      return undefined;
    };
    s = drive(s, corpUses, encountering);
    expect(s.activeRun!.encounter!.iceId).toBe(h);
    expect(isLegalAction(s, brk(cl, 0))).toBe(false);
    // Mayfly (AI, strength 1) boosts to 3 and breaks Hafrún's subroutine, so the run goes on to Palisade
    s = executeAction(s, boost(fly));
    s = executeAction(s, boost(fly));
    s = executeAction(s, brk(fly, 0));
    s = drive(s, corpUses, x => encountering(x) && x.activeRun!.encounter!.iceId !== h);
    expect(cardDef(s.corp.servers.hq.ice.find(c => c.instanceId === s.activeRun!.encounter!.iceId)!).title).toBe('Palisade');
    expect(isLegalAction(s, brk(cl, 0))).toBe(false);
  });
});

describe('Anvil trashing Hostile Architecture or a card under Yakov', () => {
  // Hostile Architecture: only the Runner's trashes count. Yakov: "Whenever a player trashes a card ... from the root of this server".
  function anvilTrashes(code: string, withYakov: boolean) {
    const s0 = newGame();
    installIceForTest(s0, ANVIL, 'hq', true);
    if (withYakov) installCorpForTest(s0, YAKOV, 'remote-1', true);
    const other = installCorpForTest(s0, code, 'remote-1', true);
    startRunnerTurn(s0);
    s0.corp.credits = 5;
    grip(s0, 5);
    const s = drive(
      run(s0, 'hq'),
      p => {
        if (p.side !== 'corp') return undefined;
        if (p.kind === 'effect_cards' && p.candidateIds.includes(other)) return chooseCard(p, other);
        if (p.kind === 'effect_choice' && p.options.some(o => o.id.includes(other))) return chooseCard(p, other);
        if (p.kind === 'effect_choice') return pick(p, /yes|trash|gain/i);
        return undefined;
      },
      encountering
    );
    return { s, other };
  }

  it('the Corp trashing Hostile Architecture does no meat damage', () => {
    const { s } = anvilTrashes(HOSTILE_ARCH, false);
    expect(s.corp.archives.faceUp.map(c => c.cardCode)).toContain(HOSTILE_ARCH);
    expect(s.runner.grip).toHaveLength(5);
  });

  it('the Corp trashing Nico from under Yakov gains 2', () => {
    const { s } = anvilTrashes(NICO, true);
    expect(s.corp.archives.faceUp.map(c => c.cardCode)).toContain(NICO);
    expect(s.corp.credits).toBe(7);
  });
});

describe('Tsakhia: ice on another server is not affected', () => {
  it('chose HQ; Palisade on R&D still ends the run', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'rd', true);
    [s] = runnerInstall(s, TSAKHIA);
    s = nextTurn(s);
    s = nextTurn(s, p => (p.side === 'runner' && p.kind === 'effect_choice' && p.options.some(o => /hq/i.test(o.id + o.label)) ? pick(p, /hq/i) : undefined));
    grip(s, 5);
    s = drive(run(s, 'rd'));
    expect(s.runsThisTurn[0].successful).toBe(false);
    expect(s.runner.grip).toHaveLength(5);
  });
});
