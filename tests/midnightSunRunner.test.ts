import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, findCardAnywhere, GameState, isLegalAction } from '../src/core';
import { counters, currentMark, maxHandSize, memoryLimit, rezCost } from '../src/core/engine/cardEffects';
import { breakerStrength } from '../src/core/engine/ice';
import { playCost } from '../src/core/engine/actions/play';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, passTurn, play, run, runnerInstall, scoreForTest, setIdentity, startRunnerTurn, useAbility } from './helpers';

const M = {
  esa: '33001', chastushka: '33002', runningHot: '33003', steelskin: '33004', ghosttongue: '33005', marrow: '33006', begemot: '33007',
  avgustina: '33008', lightTheFire: '33009', twinning: '33010', nyusha: '33011', carpeDiem: '33012', pinhole: '33013', panWeave: '33014',
  virtuoso: '33015', catsCradle: '33016', cezve: '33017', revolver: '33018', backstitching: '33019', noFreeLunch: '33020', padma: '33021',
  deepDive: '33022', intoTheDepths: '33023', riggingUp: '33024', endurance: '33025', hyperbaric: '33026', propeller: '33027', daeg: '33028',
  envTesting: '33029', stoneship: '33030',
};
const SG = { offworld: '30067', palisade: '30072', nico: '30037', sureGamble: '30030' };
const LIB = { heliamphora: '34072' };
const MS_CORP = { wave: '33037', maskirovka: '33061', bathynomus: '33044' };

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const declineAccess = (s: GameState) => keepGoing(answer(s, { kind: 'access_trash', trash: false }));
const prompt = (s: GameState) => s.pendingPrompts[0];
const source = (s: GameState) => {
  const p = prompt(s);
  return p && 'source' in p ? p.source : undefined;
};
const candidates = (s: GameState) => (prompt(s) as { candidateIds: string[] }).candidateIds;
const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
/** Puts a card straight into the rig (test setup). */
function rig(s: GameState, code: string, kind: 'resources' | 'hardware' | 'programs'): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[kind].push(c);
  return c.instanceId;
}
/** Gives the Runner an event and plays it with clicks and credits to spare. */
function playRunner(s: GameState, code: string): [GameState, string] {
  startRunnerTurn(s);
  const id = giveCard(s, 'runner', code);
  s.runner.credits += 10;
  return [play(s, 'runner', id), id];
}
/** Ends the Corp's turn and starts the Runner's (through the pre-turn paid window). */
function toRunnerTurn(s: GameState): GameState {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  s = passTurn(s);
  if (s.turnStep?.kind === 'runner_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'runner' }));
  return s;
}
/** Sets the Runner's mark this turn (test setup). */
const setMark = (s: GameState, server: string) => {
  s.turnFlags[`mark:${server}`] = 1;
};

describe('Midnight Sun: Runner identities', () => {
  it('33001 Esâ Afontov: the first core damage each turn may draw 1 and sabotage 2', () => {
    let s = newGame();
    setIdentity(s, 'runner', M.esa);
    emptyHQ(s);
    let id: string;
    [s, id] = playRunner(s, M.runningHot);
    void id;
    expect(source(s)).toMatchObject({ cardCode: M.esa, step: 'use' });
    const grip = s.runner.grip.length;
    const archives = s.corp.archives.faceDown.length;
    s = choose(s, 'yes');
    expect(s.runner.grip.length).toBe(grip + 1);
    expect(s.corp.archives.faceDown.length).toBe(archives + 2); // HQ is empty: both from R&D
  });

  it('33011 Nyusha "Sable" Sintashta identifies the mark and gains [click] on the first successful run there', () => {
    let s = newGame();
    setIdentity(s, 'runner', M.nyusha);
    s = toRunnerTurn(s);
    const mark = currentMark(s)!;
    expect(mark).toBeTruthy();
    emptyHQ(s);
    const clicks = s.runner.clicks;
    s = cont(run(s, mark));
    while (s.pendingPrompts.length) s = s.pendingPrompts[0].kind === 'access_trash' ? declineAccess(s) : pick(s, []);
    expect(s.runner.clicks).toBe(clicks - 1 + 1);
  });

  it('33021 Captain Padma Isbister may charge a card the first time each turn a run on R&D begins', () => {
    let s = newGame();
    setIdentity(s, 'runner', M.padma);
    const prop = rig(s, M.propeller, 'programs');
    card(s, prop).tokens.power = 1;
    s = run(s, 'rd');
    expect(source(s)).toMatchObject({ cardCode: M.padma, step: 'charge' });
    s = pick(s, [prop]);
    expect(counters(card(s, prop), 'power')).toBe(2);
  });
});

describe('Midnight Sun: Runner events', () => {
  it('33002 Chastushka runs HQ and sabotages 4 instead of breaching', () => {
    let s = newGame();
    emptyHQ(s);
    const archives = s.corp.archives.faceDown.length;
    [s] = playRunner(s, M.chastushka);
    s = cont(s);
    expect(s.corp.archives.faceDown.length).toBe(archives + 4);
    expect(s.activeRun).toBeNull();
  });

  // Rules 1.16.1a: a damage cost can't be prevented
  it('33003 Running Hot costs 1 core damage and gains [click][click][click]', () => {
    let s = newGame();
    startRunnerTurn(s);
    const clicks = s.runner.clicks;
    [s] = playRunner(s, M.runningHot);
    expect(s.runner.coreDamage).toBe(1);
    expect(s.runner.clicks).toBe(clicks - 1 + 3);
  });

  it('33004 Steelskin Scarring draws 3, and 2 more when trashed from the grip', () => {
    let s = newGame();
    const grip = s.runner.grip.length;
    [s] = playRunner(s, M.steelskin);
    expect(s.runner.grip.length).toBe(grip + 3);
    let t = newGame();
    startRunnerTurn(t);
    while (t.runner.grip.length < 5) t.runner.grip.push(t.runner.stack.shift()!);
    const scar = giveCard(t, 'runner', M.steelskin);
    t.runner.clicks = 0;
    t = executeAction(t, { type: 'END_TURN', player: 'runner' });
    expect(prompt(t)?.kind).toBe('discard');
    t = answer(t, { kind: 'discard', cardInstanceIds: [scar] });
    expect(source(t)).toMatchObject({ cardCode: M.steelskin, step: 'draw' });
    const before = t.runner.grip.length;
    t = choose(t, 'yes');
    expect(t.runner.grip.length).toBe(before + 2);
  });

  it('33012 Carpe Diem identifies the mark, gains 4 [credit] and may run the mark', () => {
    let s = newGame();
    const credits = s.runner.credits;
    [s] = playRunner(s, M.carpeDiem);
    expect(s.runner.credits).toBe(credits + 10 - 1 + 4);
    expect(source(s)).toMatchObject({ cardCode: M.carpeDiem, step: 'run' });
    s = choose(s, currentMark(s)!);
    expect(s.activeRun?.server).toBe(currentMark(s));
  });

  it('33013 Pinhole Threading accesses a card in the root of another server instead of breaching', () => {
    let s = newGame();
    emptyHQ(s);
    const asset = installCorpForTest(s, SG.nico, 'remote-1');
    const agenda = installCorpForTest(s, SG.offworld, 'remote-2');
    [s] = playRunner(s, M.pinhole);
    s = choose(s, 'archives');
    s = cont(s);
    expect(source(s)).toMatchObject({ cardCode: M.pinhole, step: 'access' });
    expect(candidates(s)).toEqual(expect.arrayContaining([asset, agenda]));
    s = pick(s, [agenda]);
    expect(s.runner.scoreArea.length).toBe(0); // an agenda can't be stolen this way
    expect(card(s, agenda).runnerKnows).toBe(true);
  });

  it('33022 Deep Dive: after runs on all three centrals, access 1 of the top 8 (and another for [click]), then R&D is shuffled', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runsThisTurn = (['hq', 'rd', 'archives'] as const).map(server => ({ server, successful: true })) as GameState['runsThisTurn'];
    const agenda = createCardInstance(s, SG.offworld);
    s.corp.rd.unshift(agenda);
    const rd = s.corp.rd.length;
    [s] = playRunner(s, M.deepDive);
    expect(source(s)).toMatchObject({ cardCode: M.deepDive, step: 'first' });
    expect(candidates(s).length).toBe(8);
    s = pick(s, [agenda.instanceId]);
    expect(source(s)).toMatchObject({ cardCode: M.deepDive, step: 'second' });
    s = pick(s, []);
    expect(s.runner.scoreArea.some(c => c.instanceId === agenda.instanceId)).toBe(true);
    expect(s.corp.rd.length).toBe(rd - 1);
    const t = newGame();
    startRunnerTurn(t);
    const id = giveCard(t, 'runner', M.deepDive);
    expect(isLegalAction(t, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id })).toBe(false);
  });

  it('33023 Into the Depths resolves 1 option for each piece of ice passed', () => {
    let s = newGame();
    emptyHQ(s);
    installIceForTest(s, SG.palisade, 'archives', false);
    [s] = playRunner(s, M.intoTheDepths);
    s = choose(s, 'archives');
    s = cont(cont(s));
    expect(source(s)).toMatchObject({ cardCode: M.intoTheDepths, step: 'mode' });
    const credits = s.runner.credits;
    s = choose(s, 'credits');
    expect(s.runner.credits).toBe(credits + 4);
    while (s.pendingPrompts.length) s = s.pendingPrompts[0].kind === 'access_trash' ? declineAccess(s) : pick(s, []);
  });

  it('33024 Rigging Up installs a program or hardware 3 [credit] cheaper and may charge it', () => {
    let s = newGame();
    startRunnerTurn(s);
    const prop = giveCard(s, 'runner', M.propeller);
    s.runner.credits = 0;
    const id = giveCard(s, 'runner', M.riggingUp);
    s = play(s, 'runner', id);
    s = pick(s, [prop]);
    expect(s.runner.rig.programs.some(c => c.instanceId === prop)).toBe(true);
    expect(source(s)).toMatchObject({ cardCode: M.riggingUp, step: 'charge' });
    s = choose(s, 'yes');
    expect(counters(card(s, prop), 'power')).toBe(5);
  });
});

describe('Midnight Sun: Runner hardware', () => {
  it('33005 Ghosttongue: 1 core damage on install, events cost 1 [credit] less', () => {
    let s = newGame();
    [s] = runnerInstall(s, M.ghosttongue);
    expect(s.runner.coreDamage).toBe(1);
    const ev = createCardInstance(s, SG.sureGamble);
    expect(playCost(s, ev)).toBe(4);
  });

  it('33006 Marrow: +1 MU, +3 hand size, 1 core damage on install, sabotage 1 when the Corp scores', () => {
    let s = newGame();
    const mu = memoryLimit(s);
    [s] = runnerInstall(s, M.marrow);
    expect(s.runner.coreDamage).toBe(1);
    expect(memoryLimit(s)).toBe(mu + 1);
    expect(maxHandSize(s, 'runner')).toBe(5 + 3 - 1);
    s = scoreForTest(s, SG.offworld);
    expect(source(s)).toMatchObject({ cardCode: M.marrow, step: 'sabotage' });
  });

  it('33014 PAN-Weave: 1 meat damage on install; the first successful HQ run each turn takes 1 [credit] from the Corp', () => {
    let s = newGame();
    const grip = s.runner.grip.length;
    [s] = runnerInstall(s, M.panWeave);
    expect(s.runner.grip.length).toBe(grip - 1 - 1 + 1);
    emptyHQ(s);
    const corp = s.corp.credits;
    const runner = s.runner.credits;
    s = cont(run(s, 'hq'));
    expect(s.corp.credits).toBe(corp - 1);
    expect(s.runner.credits).toBe(runner + 1);
  });

  it('33015 Virtuoso: first successful run on the mark breaches HQ after it (or accesses 1 more card in HQ)', () => {
    let s = newGame();
    rig(s, M.virtuoso, 'hardware');
    startRunnerTurn(s);
    setMark(s, 'archives');
    s.corp.archives.faceDown.splice(0);
    s = cont(run(s, 'archives'));
    while (s.pendingPrompts.length) s = s.pendingPrompts[0].kind === 'access_trash' ? declineAccess(s) : choose(s, (prompt(s) as { options: { id: string }[] }).options[0].id);
    expect(s.runsThisTurn.length).toBe(1);
    // Archives was empty, so every access came from the HQ breach after the run
    expect(s.log.some(l => /Runner accessed/.test(l.message))).toBe(true);
  });

  it('33025 Endurance: +2 MU, 3 counters, +1 on the first successful run each turn; 2 counters break up to 2 subroutines', () => {
    let s = newGame();
    s.runner.credits = 20;
    [s] = runnerInstall(s, M.endurance);
    const id = s.runner.rig.hardware[s.runner.rig.hardware.length - 1].instanceId;
    expect(counters(card(s, id), 'power')).toBe(3);
    installIceForTest(s, MS_CORP.maskirovka, 'hq');
    s = cont(run(s, 'hq'));
    s = useAbility(s, 'runner', id);
    s = choose(s, '0,1');
    expect(s.activeRun?.encounter?.broken).toEqual([true, true]);
    expect(counters(card(s, id), 'power')).toBe(1);
  });
});

describe('Midnight Sun: Runner programs', () => {
  it('33007 Begemot: 1 core damage on install, +1 strength per core damage taken, breaks any number of barrier subroutines', () => {
    let s = newGame();
    [s] = runnerInstall(s, M.begemot);
    const id = s.runner.rig.programs[s.runner.rig.programs.length - 1].instanceId;
    expect(s.runner.coreDamage).toBe(1);
    expect(breakerStrength(s, card(s, id))).toBe(3);
  });

  it("33016 Cat's Cradle raises code gate rez costs by 1 and breaks code gates", () => {
    const s = newGame();
    const wave = installIceForTest(s, MS_CORP.wave, 'hq', false);
    expect(rezCost(s, card(s, wave))).toBe(2);
    rig(s, M.catsCradle, 'programs');
    expect(rezCost(s, card(s, wave))).toBe(3);
  });

  it('33017 Cezve: 2 recurring credits, spendable during runs on central servers', () => {
    let s = newGame();
    [s] = runnerInstall(s, M.cezve);
    const id = s.runner.rig.programs[s.runner.rig.programs.length - 1].instanceId;
    expect(counters(card(s, id), 'credit')).toBe(2);
  });

  it('33018 Revolver: 6 counters; each breaks a sentry subroutine; trashing it breaks one once they are gone', () => {
    let s = newGame();
    [s] = runnerInstall(s, M.revolver);
    const id = s.runner.rig.programs[s.runner.rig.programs.length - 1].instanceId;
    expect(counters(card(s, id), 'power')).toBe(6);
    installIceForTest(s, MS_CORP.bathynomus, 'hq'); // a strength 1 sentry
    s = cont(run(s, 'hq'));
    card(s, id).tokens.power = 0;
    s = executeAction(s, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: id, subroutineIndices: [0] });
    expect(s.activeRun?.encounter?.broken[0]).toBe(true);
    expect(s.runner.heap.some(c => c.instanceId === id)).toBe(true);
  });

  it('33026 Hyperbaric: +1 strength per power counter; 2 [credit] adds a counter', () => {
    let s = newGame();
    [s] = runnerInstall(s, M.hyperbaric);
    const id = s.runner.rig.programs[s.runner.rig.programs.length - 1].instanceId;
    expect(breakerStrength(s, card(s, id))).toBe(1);
    s.runner.credits += 2;
    s = useAbility(s, 'runner', id);
    expect(breakerStrength(s, card(s, id))).toBe(2);
  });

  it('33027 Propeller: 4 counters; a counter gives +2 strength', () => {
    let s = newGame();
    [s] = runnerInstall(s, M.propeller);
    const id = s.runner.rig.programs[s.runner.rig.programs.length - 1].instanceId;
    installIceForTest(s, SG.palisade, 'hq');
    s = cont(run(s, 'hq'));
    s = executeAction(s, { type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: id });
    expect(breakerStrength(s, card(s, id))).toBe(2);
    expect(counters(card(s, id), 'power')).toBe(3);
  });
});

describe('Midnight Sun: Runner resources', () => {
  it('33008 Avgustina Ivanovskaya: the first virus program installed each turn sabotages 1', () => {
    let s = newGame();
    rig(s, M.avgustina, 'resources');
    emptyHQ(s);
    const archives = s.corp.archives.faceDown.length;
    [s] = runnerInstall(s, LIB.heliamphora);
    expect(s.corp.archives.faceDown.length).toBe(archives + 1);
  });

  it('33009 Light the Fire!: [click], trash, 1 core damage: run a remote; on success its root cards are trashed', () => {
    let s = newGame();
    const id = rig(s, M.lightTheFire, 'resources');
    const asset = installCorpForTest(s, SG.nico, 'remote-1', true);
    startRunnerTurn(s);
    s = useAbility(s, 'runner', id);
    expect(s.runner.coreDamage).toBe(1);
    s = choose(s, 'remote-1');
    s = cont(s);
    expect(s.corp.archives.faceUp.some(c => c.instanceId === asset)).toBe(true);
  });

  it('33010 The Twinning: a counter the first time each turn hosted credits are spent; counters access more on HQ/R&D', () => {
    let s = newGame();
    const id = rig(s, M.twinning, 'resources');
    const cezve = rig(s, M.cezve, 'programs');
    card(s, cezve).tokens.credit = 2;
    s.runner.credits = 0;
    installIceForTest(s, SG.palisade, 'rd', false);
    card(s, id).tokens.power = 1;
    emptyHQ(s);
    const gate = installIceForTest(s, MS_CORP.wave, 'hq');
    void gate;
    s = cont(run(s, 'hq'));
    // Wave is a code gate the Runner can't break here: pay from Cezve through a 2-credit spend (the engine's own payment)
    s.runner.rig.programs.push(createCardInstance(s, M.catsCradle));
    s.runner.rig.programs[s.runner.rig.programs.length - 1].isRezzed = true;
    const cradle = s.runner.rig.programs[s.runner.rig.programs.length - 1].instanceId;
    s = executeAction(s, { type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: cradle });
    expect(counters(card(s, id), 'power')).toBe(2);
    s = newGame();
    const tw = rig(s, M.twinning, 'resources');
    card(s, tw).tokens.power = 2;
    emptyHQ(s);
    s = run(s, 'rd');
    s = cont(s);
    expect(source(s)).toMatchObject({ cardCode: M.twinning, step: 'breach' });
    s = choose(s, '2');
    expect(counters(card(s, tw), 'power')).toBe(0);
  });

  it('33019 Backstitching: during a run on the mark, trash it to bypass the encountered ice', () => {
    let s = newGame();
    const id = rig(s, M.backstitching, 'resources');
    installIceForTest(s, MS_CORP.maskirovka, 'hq');
    startRunnerTurn(s);
    setMark(s, 'hq');
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: M.backstitching, step: 'bypass' });
    s = choose(s, 'yes');
    expect(s.runner.heap.some(c => c.instanceId === id)).toBe(true);
    expect(s.activeRun?.encounter ?? null).toBeNull();
  });

  it('33020 No Free Lunch: trash for 3 [credit] or to remove a tag', () => {
    let s = newGame();
    const id = rig(s, M.noFreeLunch, 'resources');
    const credits = s.runner.credits;
    startRunnerTurn(s);
    s = useAbility(s, 'runner', id, 0);
    expect(s.runner.credits).toBe(credits + 3);
  });

  it('33028 Daeg, First Net-Cat may charge a card whenever an agenda is scored or stolen', () => {
    let s = newGame();
    rig(s, M.daeg, 'resources');
    const prop = rig(s, M.propeller, 'programs');
    card(s, prop).tokens.power = 1;
    s = scoreForTest(s, SG.offworld);
    expect(source(s)).toMatchObject({ cardCode: M.daeg, step: 'charge' });
    s = pick(s, [prop]);
    expect(counters(card(s, prop), 'power')).toBe(2);
  });

  it('33029 Environmental Testing: a counter per program or hardware installed; at 4 it is trashed for 9 [credit]', () => {
    let s = newGame();
    const id = rig(s, M.envTesting, 'resources');
    card(s, id).tokens.power = 3;
    const credits = s.runner.credits;
    [s] = runnerInstall(s, M.cezve);
    expect(s.runner.heap.some(c => c.instanceId === id)).toBe(true);
    expect(s.runner.credits).toBe(credits - 2 + 9);
  });

  it('33029 Environmental Testing pays out when a charge brings it to 4 (rules 9.6.7, 10.10)', () => {
    let s = newGame();
    setIdentity(s, 'runner', M.padma);
    const id = rig(s, M.envTesting, 'resources');
    card(s, id).tokens.power = 3;
    const credits = s.runner.credits;
    s = run(s, 'rd');
    expect(source(s)).toMatchObject({ cardCode: M.padma, step: 'charge' });
    s = pick(s, [id]);
    expect(s.runner.heap.some(c => c.instanceId === id)).toBe(true);
    expect(s.runner.credits).toBe(credits + 9);
    expect(s.log.some(l => l.message.includes('Environmental Testing has 4 power counters'))).toBe(true);
  });

  it('33030 Stoneship Chart Room: trash to draw 2 or to charge a card', () => {
    let s = newGame();
    const id = rig(s, M.stoneship, 'resources');
    const grip = s.runner.grip.length;
    startRunnerTurn(s);
    s = useAbility(s, 'runner', id, 0);
    expect(s.runner.grip.length).toBe(grip + 2);
    expect(s.runner.heap.some(c => c.instanceId === id)).toBe(true);
  });
});
