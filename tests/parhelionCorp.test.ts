import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, findCardAnywhere, GameState, isLegalAction } from '../src/core';
import { advancementRequirement, maxHandSize, trashInstalledCard } from '../src/core/engine/cardEffects';
import { breakBlocker, iceSubroutines } from '../src/core/engine/ice';
import { abilitiesLost } from '../src/core/engine/lostAbilities';
import { pointsToWin, turnKey } from '../src/core/engine/helpers';
import { validateDeck } from '../src/core/deckValidation';
import { getCardScript } from '../src/core/scripts';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, passTurn, play, rezForTest, run, scoreForTest, setIdentity, startRunnerTurn } from './helpers';

const P = {
  thule: '33095', ontological: '33096', nightmare: '33097', bloop: '33098', pulse: '33099', tracing: '33100', hypoxia: '33101',
  djupstad: '33102', hendrik: '33103', issuaq: '33104', hybrid: '33105', keeling: '33106', reaper: '33107', hafrun: '33108',
  vampy: '33109', reset: '33110', nanisivik: '33111', foi: '33112', postTruth: '33113', gaslight: '33114', vera: '33115',
  klevetnik: '33116', tsarevna: '33117', exchange: '33118', shipment: '33119', capture: '33120', kimberlite: '33121',
  hostile: '33122', borehole: '33123', anvil: '33124', endLine: '33125', yakov: '33126', zato: '33127', ampere: '33128',
};
const SG = {
  cleaver: '30006', sureGamble: '30030', palisade: '30072', hedgeFund: '30075', offworld: '30067', nico: '30037',
  regolith: '30071', ping: '30055', diviner: '30046', manegarm: '30042', smartware: '30033', telework: '30027',
};

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const declineAccess = (s: GameState) => keepGoing(answer(s, { kind: 'access_trash', trash: false }));
const trashAccess = (s: GameState) => keepGoing(answer(s, { kind: 'access_trash', trash: true }));
const prompt = (s: GameState) => s.pendingPrompts[0];
const source = (s: GameState) => {
  const p = prompt(s);
  return p && 'source' in p ? p.source : undefined;
};
const candidates = (s: GameState) => (prompt(s) as { candidateIds: string[] }).candidateIds;
const optionIds = (s: GameState) => (prompt(s) as { options: { id: string }[] }).options.map(o => o.id);
const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
const inHQ = (s: GameState, id: string) => s.corp.hq.some(c => c.instanceId === id);
/** Installs a Runner card straight into the rig (test setup). */
function rig(s: GameState, code: string, kind: 'resources' | 'hardware' | 'programs'): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[kind].push(c);
  return c.instanceId;
}
/** Back to the Corp's action phase (test setup). */
function corpTurn(s: GameState, clicks = 3): void {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  s.corp.clicks = clicks;
}
/** Gives the Corp an operation and plays it with clicks and credits to spare. */
function playCorp(s: GameState, code: string, clicks = 3): [GameState, string] {
  corpTurn(s, clicks);
  const id = giveCard(s, 'corp', code);
  s.corp.credits += 15;
  return [play(s, 'corp', id), id];
}
/** Ends the Runner's turn and starts the Corp's (through the pre-turn paid window, rules 5.6.1b). */
function toCorpTurn(s: GameState): GameState {
  startRunnerTurn(s);
  s = passTurn(s);
  if (s.turnStep?.kind === 'corp_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'corp' }));
  return s;
}
/** Declines prompts one at a time until one from this card is first. */
function skipTo(s: GameState, code: string): GameState {
  for (let i = 0; i < 20 && s.pendingPrompts.length > 0 && source(s)?.cardCode !== code; i++) {
    const p = prompt(s);
    if (p.kind === 'access_trash') s = declineAccess(s);
    else if (p.kind === 'effect_choice') s = choose(s, p.options.find(o => /^(no|leave|stay|none|end)$/.test(o.id))?.id ?? p.options[p.options.length - 1].id);
    else if (p.kind === 'effect_cards') s = pick(s, p.candidateIds.slice(0, p.min));
    else break;
  }
  return s;
}
/** Lets the encountered ice's subroutines fire (continue with nothing broken). */
const fire = (s: GameState) => cont(s);
/** Rezzes ice during a run while the Runner approaches it. */
function approachAndRez(s: GameState, server: string, iceId: string): GameState {
  s = run(s, server);
  return rezForTest(s, iceId);
}

describe('Parhelion: Corp identities', () => {
  it('33095 Thule Subsea does 1 core damage on a steal unless the Runner spends [click] and 2 [credit]', () => {
    let s = newGame();
    setIdentity(s, 'corp', P.thule);
    emptyHQ(s);
    installCorpForTest(s, SG.offworld, 'remote-1');
    s = cont(run(s, 'remote-1'));
    expect(s.runner.score).toBe(2);
    expect(source(s)).toMatchObject({ cardCode: P.thule, step: 'pay' });
    const t = choose(structuredClone(s), 'no');
    expect(t.runner.coreDamage).toBe(1);
    const credits = s.runner.credits;
    const clicks = s.runner.clicks;
    s = choose(s, 'pay');
    expect(s.runner.coreDamage).toBe(0);
    expect(s.runner.credits).toBe(credits - 2);
    expect(s.runner.clicks).toBe(clicks - 1);
  });

  it('33095 Thule Subsea: a Runner who cannot pay both just takes the core damage (rules 1.16.1)', () => {
    let s = newGame();
    setIdentity(s, 'corp', P.thule);
    emptyHQ(s);
    installCorpForTest(s, SG.offworld, 'remote-1');
    s.runner.credits = 1;
    s = cont(run(s, 'remote-1'));
    expect(s.runner.coreDamage).toBe(1);
  });

  // Rules 1.17.2: a player with the needed agenda points wins at the next checkpoint
  it('33104 Issuaq Adaptics gains a counter for agendas not installed or advanced this turn, and needs 1 point less per counter', () => {
    let s = newGame();
    setIdentity(s, 'corp', P.issuaq);
    corpTurn(s);
    const scoreIt = (installedNow: boolean) => {
      s = structuredClone(s); // legality is cached per state (never mutate after it)
      const id = installCorpForTest(s, SG.offworld, `remote-${s.corp.score + 5}`);
      const c = card(s, id);
      c.installedTurn = installedNow ? turnKey(s) : '-1';
      c.advancementCounters = 4;
      s = keepGoing(executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id }));
    };
    scoreIt(true);
    expect(s.corp.identity.tokens.power ?? 0).toBe(0);
    scoreIt(false);
    expect(s.corp.identity.tokens.power).toBe(1);
    expect(pointsToWin(s, 'corp')).toBe(6);
    s.corp.identity.tokens.power = 2;
    s.corp.score = 2;
    scoreIt(false); // 4 points: not a win with 2 counters (needs 5), a win once the third is placed (needs 4)
    expect(s.corp.identity.tokens.power).toBe(3);
    expect(s.winner).toBe('corp');
  });

  it('33128 Ampère and 33093 Nova Initiumia are singleton; Ampère allows 2 different agendas from each Corp faction', () => {
    const deck = (identity: string, cards: string[]) => validateDeck({ identity, cards }).join(' ');
    expect(deck(P.ampere, [SG.hedgeFund, SG.hedgeFund])).toMatch(/Hedge Fund/);
    expect(deck(P.ampere, [SG.hedgeFund])).not.toMatch(/Hedge Fund/);
    expect(deck('33093', [SG.sureGamble, SG.sureGamble])).toMatch(/Sure Gamble/);
  });
});

describe('Parhelion: Corp agendas', () => {
  // Rules 9.1.8e: an agenda's advancement requirement modifier is active even while it is not
  it('33096 Ontological Dependence gets -1 requirement per core damage taken', () => {
    const s = newGame();
    const id = giveCard(s, 'corp', P.ontological);
    const printed = advancementRequirement(s, card(s, id));
    s.runner.coreDamage = 2;
    expect(advancementRequirement(s, card(s, id))).toBe(printed - 2);
  });

  it('33112 Freedom of Information gets -1 requirement per tag', () => {
    const s = newGame();
    const id = giveCard(s, 'corp', P.foi);
    const printed = advancementRequirement(s, card(s, id));
    s.runner.tags = 3;
    expect(advancementRequirement(s, card(s, id))).toBe(Math.max(0, printed - 3));
  });

  it('33120 Regulatory Capture gets -1 requirement per bad publicity, up to 4', () => {
    const s = newGame();
    const id = giveCard(s, 'corp', P.capture);
    const printed = advancementRequirement(s, card(s, id));
    s.corp.badPublicity = 6;
    expect(advancementRequirement(s, card(s, id))).toBe(Math.max(0, printed - 4));
  });

  it('33105 Hybrid Release installs a facedown card from Archives when scored', () => {
    let s = newGame();
    const nico = createCardInstance(s, SG.nico);
    s.corp.archives.faceDown.push(nico);
    s = scoreForTest(s, P.hybrid);
    expect(source(s)).toMatchObject({ cardCode: P.hybrid, step: 'pick' });
    s = pick(s, [nico.instanceId]);
    s = choose(s, optionIds(s).find(o => o.startsWith('new') || o.startsWith('remote'))!);
    expect(s.corp.archives.faceDown).not.toContain(nico);
    expect(Object.values(s.corp.servers).some(sv => sv.root.some(c => c.instanceId === nico.instanceId))).toBe(true);
  });

  it('33113 Post-Truth Dividend may draw 1 when scored', () => {
    let s = newGame();
    s = scoreForTest(s, P.postTruth);
    const hq = s.corp.hq.length;
    s = choose(s, 'yes');
    expect(s.corp.hq.length).toBe(hq + 1);
  });

  it('33121 Kimberlite Field trashes a rezzed Corp card, then a Runner card costing no more than its printed rez cost', () => {
    let s = newGame();
    const nico = installCorpForTest(s, SG.nico, 'remote-1', true); // rez 2
    const cheap = rig(s, SG.smartware, 'resources');
    s = scoreForTest(s, P.kimberlite);
    expect(source(s)).toMatchObject({ cardCode: P.kimberlite, step: 'mine' });
    s = pick(s, [nico]);
    expect(s.corp.archives.faceUp.some(c => c.instanceId === nico)).toBe(true);
    expect(candidates(s)).toContain(cheap);
    s = pick(s, [cheap]);
    expect(s.runner.heap.some(c => c.instanceId === cheap)).toBe(true);
  });
});

describe('Parhelion: Corp operations', () => {
  it('33100 Distributed Tracing needs a steal last turn and an extra click, and gives 1 tag', () => {
    let s = newGame();
    corpTurn(s);
    const id = giveCard(s, 'corp', P.tracing);
    s.corp.credits = 20;
    expect(isLegalAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: id })).toBe(false);
    s = structuredClone(s);
    s.runnerLastTurnStole = true;
    s = play(s, 'corp', id);
    expect(s.runner.tags).toBe(1);
    expect(s.corp.clicks).toBe(1);
  });

  it('33101 Hypoxia needs a tag, does 1 core damage, takes a click next turn and is removed from the game', () => {
    let s = newGame();
    s.runner.tags = 1;
    let id: string;
    [s, id] = playCorp(s, P.hypoxia);
    expect(s.runner.coreDamage).toBe(1);
    expect(s.runner.bonusClicksNextTurn).toBe(-1);
    expect(s.removedFromGame.some(c => c.instanceId === id)).toBe(true);
  });

  it('33110 Simulation Reset trashes from HQ, shuffles as many from Archives into R&D, draws that many, and is removed', () => {
    let s = newGame();
    const old = [createCardInstance(s, SG.nico), createCardInstance(s, SG.nico)];
    s.corp.archives.faceUp.push(...old);
    let id: string;
    [s, id] = playCorp(s, P.reset);
    const hq = s.corp.hq.length;
    s = pick(s, s.corp.hq.slice(0, 2).map(c => c.instanceId));
    s = pick(s, old.map(c => c.instanceId));
    expect(s.corp.hq.length).toBe(hq);
    expect(s.removedFromGame.some(c => c.instanceId === id)).toBe(true);
    expect(old.every(c => !s.corp.archives.faceUp.some(a => a.instanceId === c.instanceId))).toBe(true);
  });

  it('33118 Nonequivalent Exchange gains 5, and may give each player 2', () => {
    let s = newGame();
    const runner = s.runner.credits;
    s.corp.credits = 0;
    [s] = playCorp(s, P.exchange);
    const corp = s.corp.credits;
    s = choose(s, 'yes');
    expect(s.corp.credits).toBe(corp + 2);
    expect(s.runner.credits).toBe(runner + 2);
  });

  // Rules 1.18.2: placing advancement counters is not advancing
  it('33119 Shipment from Vladisibirsk needs 2 tags and places 4 advancement counters', () => {
    let s = newGame();
    const a = installCorpForTest(s, SG.offworld, 'remote-1');
    s.runner.tags = 2;
    [s] = playCorp(s, P.shipment);
    for (let i = 0; i < 4; i++) s = pick(s, [a]);
    expect(card(s, a).advancementCounters).toBe(4);
  });

  it('33125 End of the Line removes a tag as a cost and does 4 meat damage', () => {
    let s = newGame();
    s.runner.tags = 1;
    const grip = s.runner.grip.length;
    [s] = playCorp(s, P.endLine);
    expect(s.runner.tags).toBe(0);
    expect(s.runner.grip.length).toBe(Math.max(0, grip - 4));
  });
});

describe('Parhelion: Corp ice', () => {
  it('33098 Bloop costs derezzing another harmonic ice to rez; its subs do core damage and trash programs', () => {
    let s = newGame();
    const pulse = installIceForTest(s, P.pulse, 'rd');
    const bloop = installIceForTest(s, P.bloop, 'hq', false);
    s.corp.credits = 20;
    s = approachAndRez(s, 'hq', bloop);
    s = choose(s, pulse);
    expect(card(s, bloop).isRezzed).toBe(true);
    expect(card(s, pulse).isRezzed).toBe(false);
    const prog = rig(s, SG.cleaver, 'programs');
    s = fire(cont(s));
    expect(s.runner.coreDamage).toBe(1);
    s = pick(s, [prog]);
    expect(s.runner.heap.some(c => c.instanceId === prog)).toBe(true);
  });

  it('33099 Pulse takes a click when rezzed during a run on its server; loses credits per harmonic ice and ends the run unless a click is spent', () => {
    let s = newGame();
    const pulse = installIceForTest(s, P.pulse, 'hq', false);
    s.corp.credits = 20;
    s = run(s, 'hq');
    const clicks = s.runner.clicks;
    s = rezForTest(s, pulse);
    expect(s.runner.clicks).toBe(clicks - 1);
    const credits = s.runner.credits;
    s = fire(cont(s));
    expect(s.runner.credits).toBe(credits - 1);
    s = choose(s, 'end');
    expect(s.activeRun).toBeNull();
  });

  it('33108 Hafrún trashes from HQ to stop a Runner card breaking this run', () => {
    let s = newGame();
    const h = installIceForTest(s, P.hafrun, 'hq', false);
    const cleaver = rig(s, SG.cleaver, 'programs');
    s.corp.credits = 20;
    s = approachAndRez(s, 'hq', h);
    s = pick(s, [s.corp.hq[0].instanceId]);
    s = pick(s, [cleaver]);
    expect(breakBlocker(s, card(s, h), card(s, cleaver))).toBeTruthy();
  });

  it('33109 Vampyronassa: lose 2, gain 2, 2 net damage, may draw 1 or 2', () => {
    let s = newGame();
    installIceForTest(s, P.vampy, 'hq');
    s.runner.credits = 5;
    const corp = s.corp.credits;
    const hq = s.corp.hq.length;
    s = fire(cont(run(s, 'hq')));
    expect(s.runner.credits).toBe(3);
    expect(s.corp.credits).toBe(corp + 2);
    s = choose(s, '2');
    expect(s.corp.hq.length).toBe(hq + 2);
  });

  // Rules 9.1.9: a card that loses its abilities has none until the effect ends
  it('33116 Klevetnik gives the Runner 2 to blank a resource until the end of the Corp\'s next turn', () => {
    let s = newGame();
    const k = installIceForTest(s, P.klevetnik, 'hq', false);
    const res = rig(s, SG.telework, 'resources');
    s.corp.credits = 20;
    const credits = s.runner.credits;
    s = approachAndRez(s, 'hq', k);
    s = choose(s, 'yes');
    s = pick(s, [res]);
    expect(s.runner.credits).toBe(credits + 2);
    expect(abilitiesLost(s, card(s, res))).toBe(true);
  });

  it('33117 Unsmiling Tsarevna lets the Runner break at most 1 printed sub after the gift; tag, 2 net, may draw 2', () => {
    let s = newGame();
    const t = installIceForTest(s, P.tsarevna, 'hq', false);
    s.corp.credits = 20;
    s = approachAndRez(s, 'hq', t);
    s = choose(s, 'yes');
    s = cont(s);
    expect(iceSubroutines(s, card(s, t)).length).toBe(3);
    const hq = s.corp.hq.length;
    s = fire(s);
    expect(s.runner.tags).toBe(1);
    s = choose(s, 'yes');
    expect(s.corp.hq.length).toBe(hq + 2);
  });

  it('33124 Anvil may trash another Corp card so its printed subs cannot be broken; gain 1 / lose 1, Runner trashes a card', () => {
    let s = newGame();
    installIceForTest(s, P.anvil, 'hq');
    const nico = installCorpForTest(s, SG.nico, 'remote-1');
    const hw = rig(s, SG.smartware, 'resources');
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: P.anvil, step: 'trash' });
    s = pick(s, [nico]);
    const anvilIce = s.corp.servers.hq.ice[0];
    const breaker = card(s, rig(s, SG.cleaver, 'programs'));
    expect(getCardScript(P.anvil)?.ice?.breakRestriction?.(s, anvilIce, breaker, [0])).toBeTruthy();
    const corp = s.corp.credits;
    s = fire(s);
    expect(s.corp.credits).toBe(corp + 1);
    s = pick(s, [hw]);
    expect(s.runner.heap.some(c => c.instanceId === hw)).toBe(true);
  });
});

describe('Parhelion: Corp assets', () => {
  it('33097 Nightmare Archive: the Runner adds it as -1 point, or takes 1 core damage and it is removed from the game', () => {
    let s = newGame();
    emptyHQ(s);
    const n = installCorpForTest(s, P.nightmare, 'remote-1');
    s = cont(run(s, 'remote-1'));
    s = skipTo(s, P.nightmare);
    const t = choose(structuredClone(s), 'score');
    expect(t.runner.score).toBe(-1);
    expect(t.runner.scoreArea.some(c => c.instanceId === n)).toBe(true);
    s = choose(s, 'damage');
    expect(s.runner.coreDamage).toBe(1);
    expect(s.removedFromGame.some(c => c.instanceId === n)).toBe(true);
  });

  it('33106 Dr. Vientiane Keeling gives the Runner -1 hand size per hosted counter', () => {
    let s = newGame();
    const k = installCorpForTest(s, P.keeling, 'remote-1');
    const before = maxHandSize(s, 'runner');
    corpTurn(s);
    s = rezForTest(s, k);
    expect(card(s, k).tokens.power).toBe(1);
    expect(maxHandSize(s, 'runner')).toBe(before - 1);
  });

  it('33107 Reaper Function trashes itself at the start of the Corp turn to do 2 net damage', () => {
    let s = newGame();
    const r = installCorpForTest(s, P.reaper, 'remote-1', true);
    s = toCorpTurn(s);
    s = skipTo(s, P.reaper);
    const grip = s.runner.grip.length;
    s = choose(s, 'yes');
    expect(s.runner.grip.length).toBe(Math.max(0, grip - 2));
    expect(s.corp.archives.faceUp.some(c => c.instanceId === r)).toBe(true);
  });

  it('33114 Gaslight trashes itself to search R&D for an operation', () => {
    let s = newGame();
    installCorpForTest(s, P.gaslight, 'remote-1', true);
    const op = createCardInstance(s, SG.hedgeFund);
    s.corp.rd.push(op);
    s = toCorpTurn(s);
    s = skipTo(s, P.gaslight);
    s = choose(s, 'yes');
    s = pick(s, [op.instanceId]);
    expect(inHQ(s, op.instanceId)).toBe(true);
  });

  it('33115 Vera Ivanovna Shuyskaya reveals the grip on a score and trashes 1 card', () => {
    let s = newGame();
    installCorpForTest(s, P.vera, 'remote-1', true);
    s = scoreForTest(s, SG.offworld);
    s = skipTo(s, P.vera);
    s = choose(s, 'yes');
    const target = candidates(s)[0];
    s = pick(s, [target]);
    expect(s.runner.heap.some(c => c.instanceId === target)).toBe(true);
  });

  it('33122 Hostile Architecture does 2 meat damage the first time each turn the Runner trashes an installed Corp card', () => {
    let s = newGame();
    emptyHQ(s);
    installCorpForTest(s, P.hostile, 'remote-2', true);
    installCorpForTest(s, SG.nico, 'remote-1', true);
    s.runner.credits = 20;
    s = cont(run(s, 'remote-1'));
    const grip = s.runner.grip.length;
    s = trashAccess(s);
    expect(s.runner.grip.length).toBe(Math.max(0, grip - 2));
  });

  it('33123 Superdeep Borehole loads 6 bad publicity and the Corp wins when it is empty', () => {
    let s = newGame();
    const b = installCorpForTest(s, P.borehole, 'remote-1');
    corpTurn(s);
    s = rezForTest(s, b);
    expect(card(s, b).tokens['bad-publicity']).toBe(6);
    card(s, b).tokens['bad-publicity'] = 1;
    const bp = s.corp.badPublicity;
    s = toCorpTurn(s);
    expect(s.corp.badPublicity).toBe(bp + 1);
    expect(s.winner).toBe('corp');
  });
});

describe('Parhelion: Corp upgrades', () => {
  it('33102 Djupstad Grid does 1 core damage when an agenda is scored from its server', () => {
    let s = newGame();
    installCorpForTest(s, P.djupstad, 'remote-score', true);
    s = scoreForTest(s, SG.offworld, 'remote-score');
    expect(s.runner.coreDamage).toBe(1);
  });

  it('33103 Mr. Hendrik: pay 2 for 1 core damage, which the Runner may prevent by losing all clicks', () => {
    let s = newGame();
    emptyHQ(s);
    installCorpForTest(s, P.hendrik, 'remote-1', true);
    s.corp.credits = 10;
    s = cont(run(s, 'remote-1'));
    s = skipTo(s, P.hendrik);
    s = choose(s, 'yes');
    const t = choose(structuredClone(s), 'no');
    expect(t.runner.coreDamage).toBe(1);
    s = choose(s, 'lose');
    expect(s.runner.clicks).toBe(0);
    expect(s.runner.coreDamage).toBe(0);
  });

  it('33111 Nanisivik Grid turns a facedown Archives ice faceup and resolves 1 of its subroutines', () => {
    let s = newGame();
    installCorpForTest(s, P.nanisivik, 'hq', true);
    const ice = createCardInstance(s, SG.palisade);
    s.corp.archives.faceDown.push(ice);
    s = run(s, 'hq');
    for (let i = 0; i < 5 && source(s)?.cardCode !== P.nanisivik && s.activeRun; i++) s = cont(s);
    expect(source(s)).toMatchObject({ cardCode: P.nanisivik, step: 'ice' });
    s = pick(s, [ice.instanceId]);
    s = choose(s, '0');
    expect(s.corp.archives.faceUp.some(c => c.instanceId === ice.instanceId)).toBe(true);
    expect(s.activeRun).toBeNull(); // Palisade's "End the run."
  });

  // Rules 9.1.8g: a card that trashes itself still reacts to its own trashing
  it('33126 Yakov Erikovich Avdakov gains 2 when a card in its server is trashed, including itself', () => {
    let s = newGame();
    emptyHQ(s);
    const y = installCorpForTest(s, P.yakov, 'remote-1', true);
    const nico = installCorpForTest(s, SG.nico, 'remote-1', true);
    const corp = s.corp.credits;
    trashInstalledCard(s, card(s, nico));
    expect(s.corp.credits).toBe(corp + 2);
    s.runner.credits = 20;
    s = cont(run(s, 'remote-1'));
    s = trashAccess(s);
    expect(s.corp.archives.faceUp.some(c => c.instanceId === y)).toBe(true);
    expect(s.corp.credits).toBe(corp + 4);
  });

  it('33127 ZATO City Grid lets the Corp trash the encountered ice to resolve 1 of its subroutines', () => {
    let s = newGame();
    installCorpForTest(s, P.zato, 'remote-1', true);
    const pal = installIceForTest(s, SG.palisade, 'remote-1');
    s = cont(run(s, 'remote-1'));
    expect(source(s)).toMatchObject({ cardCode: P.zato, step: 'sub' });
    s = choose(s, '0');
    expect(s.corp.archives.faceUp.some(c => c.instanceId === pal)).toBe(true);
    expect(s.activeRun).toBeNull();
  });
});
