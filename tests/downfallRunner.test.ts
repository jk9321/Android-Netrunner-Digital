import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, findCardAnywhere, GameAction, GameState, isLegalAction } from '../src/core';
import { getCardScript } from '../src/core/scripts';
import { counters, trashCost, turnFlag, TurnFlag } from '../src/core/engine/cardEffects';
import { RunFlag } from '../src/core/engine/flags';
import { abilitiesLost } from '../src/core/engine/lostAbilities';
import { breakerStrength, iceStrength, iceSubtypes } from '../src/core/engine/ice';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, passTurn, play, run, runnerInstall, setIdentity, startRunnerTurn, useAbility } from './helpers';

const D = {
  isolation: '26001', demolisher: '26002', chisel: '26003', stargate: '26004', utae: '26005', climactic: '26006', fencer: '26007',
  nihilist: '26008', taka: '26009', az: '26010', backup: '26011', blueberry: '26012', flip: '26013', lucky: '26014', masterwork: '26015',
  bukhgalter: '26016', baklan: '26017', classAct: '26018', lat: '26019', groove: '26020', khusyuk: '26021', specWork: '26022',
  supercorridor: '26023', gauss: '26024', pelangi: '26025', rezeki: '26026', artist: '26027', directAccess: '26028', rejig: '26029',
  whistleblower: '26030',
};
const SG = {
  offworld: '30067', palisade: '30072', ping: '30055', tithe: '30073', whitespace: '30074', nico: '30037', hedgeFund: '30075',
  cleaver: '30006', fermenter: '30007', leech: '30008', cookbook: '30009', telework: '30027', dzmz: '30022', t400: '30031', sureGamble: '30030',
};
const DF_CORP = { trebuchet: '26060' };

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const trashAccessed = (s: GameState) => keepGoing(answer(s, { kind: 'access_trash', trash: true }));
const prompt = (s: GameState) => s.pendingPrompts[0];
const source = (s: GameState) => {
  const p = prompt(s);
  return p && 'source' in p ? p.source : undefined;
};
const candidates = (s: GameState) => (prompt(s) as { candidateIds: string[] }).candidateIds;
const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
const inHeap = (s: GameState, id: string) => s.runner.heap.some(c => c.instanceId === id);
/** Puts a card straight into the rig (test setup). */
function rig(s: GameState, code: string, kind: 'programs' | 'resources' | 'hardware'): string {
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
const breakSubs = (s: GameState, breaker: string, indices: number[]) =>
  keepGoing(executeAction(s, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: breaker, subroutineIndices: indices }));

describe('Downfall: Runner identities', () => {
  it('26010 Az McCaffrey: the first job, connection or hardware installed each turn costs 1 less', () => {
    let s = newGame();
    setIdentity(s, 'runner', D.az);
    startRunnerTurn(s);
    const credits = s.runner.credits;
    [s] = runnerInstall(s, SG.dzmz);
    expect(s.runner.credits).toBe(credits - 1);
    [s] = runnerInstall(s, SG.t400);
    expect(s.runner.credits).toBe(credits - 3);
  });

  it('26019 Lat: when the discard phase ends with as many cards in the grip as in HQ, may draw 1', () => {
    let s = newGame();
    setIdentity(s, 'runner', D.lat);
    startRunnerTurn(s);
    s.runner.grip.splice(3);
    s.corp.rd.push(...s.corp.hq.splice(3));
    const grip = s.runner.grip.length;
    s = passTurn(s);
    expect(source(s)).toMatchObject({ cardCode: D.lat, step: 'draw' });
    s = choose(s, 'yes');
    expect(s.runner.grip.length).toBe(grip + 1);
  });
});

describe('Downfall: Runner programs', () => {
  it('26003 Chisel gives host ice -1 strength per virus counter, adds one each encounter, and trashes it at 0 or less', () => {
    let s = newGame();
    const ice = installIceForTest(s, SG.ping, 'hq');
    let chisel: string;
    [s, chisel] = runnerInstall(s, D.chisel, ice);
    const t = structuredClone(s);
    s = cont(run(s, 'hq'));
    expect(counters(card(s, chisel), 'virus')).toBe(1);
    expect(iceStrength(s, card(s, ice))).toBe(0);
    card(t, chisel).tokens.virus = 1;
    const u = cont(run(t, 'hq'));
    expect(u.corp.servers.hq.ice.some(c => c.instanceId === ice)).toBe(false);
  });

  // Issue #89 (Jeff's beta game): Chisel and Devil Charm both trigger as the Runner encounters Chisel's host. Rules 9.2.8d:
  // "The player with priority during a reaction window may trigger their pending abilities in any order". Chisel resolves
  // without a question, so before it triggers the Runner is asked which goes first.
  it('26003 Chisel with Devil Charm (rules 9.2.8d): the Runner picks the order; Devil Charm first lets Chisel trash the ice', () => {
    let s = newGame();
    const ice = installIceForTest(s, SG.palisade, 'hq');
    let chisel: string;
    [s, chisel] = runnerInstall(s, D.chisel, ice);
    const charm = rig(s, '26068', 'hardware');
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: D.chisel, step: 'ability-order' });
    expect((prompt(s) as { options: { id: string }[] }).options.map(o => o.id)).toEqual([chisel, charm]);
    expect(counters(card(s, chisel), 'virus')).toBe(0);
    const t = structuredClone(s);
    // Devil Charm first: Palisade 2 - 6 = -4, so Chisel trashes it
    s = choose(s, charm);
    expect(source(s)).toMatchObject({ cardCode: '26068', step: 'use' });
    s = choose(s, 'yes');
    expect(s.corp.servers.hq.ice.some(c => c.instanceId === ice)).toBe(false);
    // Chisel first (option 0, the engine's order): a counter at strength 2, then Devil Charm; Palisade stays
    let u = choose(t, chisel);
    expect(counters(card(u, chisel), 'virus')).toBe(1);
    expect(source(u)).toMatchObject({ cardCode: '26068', step: 'use' });
    u = choose(u, 'yes');
    expect(u.corp.servers.hq.ice.some(c => c.instanceId === ice)).toBe(true);
    expect(iceStrength(u, card(u, ice))).toBe(2 - 1 - 6);
  });

  it('26004 Stargate runs R&D once per turn and, instead of breaching, trashes 1 of the top 3 cards', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = rig(s, D.stargate, 'programs');
    const top = s.corp.rd.slice(0, 3).map(c => c.instanceId);
    s = cont(useAbility(s, 'runner', id));
    expect(source(s)).toMatchObject({ cardCode: D.stargate, step: 'trash' });
    expect(candidates(s)).toEqual(top);
    s = pick(s, [top[1]]);
    expect(s.corp.rd.some(c => c.instanceId === top[1])).toBe(false);
    expect([...s.corp.archives.faceUp, ...s.corp.archives.faceDown].some(c => c.instanceId === top[1])).toBe(true);
    expect(isLegalAction(structuredClone(s), { type: 'USE_ABILITY', player: 'runner', cardInstanceId: id, abilityIndex: 0 })).toBe(false);
  });

  it('26005 Utae breaks code gate subroutines in only one encounter each run, unless there are 3 virtual resources', () => {
    let s = newGame();
    installIceForTest(s, SG.whitespace, 'hq');
    const utae = rig(s, D.utae, 'programs');
    s.runner.credits = 10;
    s = cont(run(s, 'hq'));
    s = executeAction(s, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: utae, subroutineIndices: [0] });
    expect(s.activeRun?.encounter?.broken[0]).toBe(true);
    s.activeRun!.runFlags = { ...s.activeRun!.runFlags, [RunFlag.encounters]: (s.activeRun!.runFlags?.[RunFlag.encounters] ?? 1) + 1 };
    s.activeRun!.encounter!.broken = s.activeRun!.encounter!.broken.map(() => false);
    const breakAgain: GameAction = { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: utae, subroutineIndices: [1] };
    expect(isLegalAction(structuredClone(s), breakAgain)).toBe(false);
    for (let i = 0; i < 3; i++) rig(s, SG.cookbook, 'resources');
    expect(isLegalAction(structuredClone(s), breakAgain)).toBe(true);
  });

  it('26016 Bukhgalter gains 2 [credit] the first time each turn it fully breaks a piece of ice', () => {
    let s = newGame();
    installIceForTest(s, SG.tithe, 'hq');
    const id = rig(s, D.bukhgalter, 'programs');
    s.runner.credits = 5;
    s = cont(run(s, 'hq'));
    s = breakSubs(breakSubs(s, id, [0]), id, [1]);
    expect(s.runner.credits).toBe(5 - 2 + 2);
  });

  it('26024 Gauss gets +3 strength for the rest of the turn it is installed', () => {
    let s = newGame();
    let id: string;
    [s, id] = runnerInstall(s, D.gauss);
    expect(breakerStrength(s, card(s, id))).toBe(4);
    s = toRunnerTurn(s);
    expect(breakerStrength(s, card(s, id))).toBe(1);
  });

  it('26025 Pelangi gets 2 virus counters on install; spends one to give the encountered ice a subtype', () => {
    let s = newGame();
    const ice = installIceForTest(s, SG.palisade, 'hq');
    let id: string;
    [s, id] = runnerInstall(s, D.pelangi);
    expect(counters(card(s, id), 'virus')).toBe(2);
    s = cont(run(s, 'hq'));
    s = useAbility(s, 'runner', id);
    expect(source(s)).toMatchObject({ cardCode: D.pelangi, step: 'subtype' });
    s = answer(s, { kind: 'effect_choice', optionId: 'sentry' });
    expect(iceSubtypes(card(s, ice), s)).toContain('sentry');
    expect(counters(card(s, id), 'virus')).toBe(1);
  });

  it('26026 Rezeki gains 1 [credit] when the Runner turn begins', () => {
    let s = newGame();
    rig(s, D.rezeki, 'programs');
    const credits = s.runner.credits;
    s = toRunnerTurn(s);
    expect(s.runner.credits).toBe(credits + 1);
  });
});

describe('Downfall: Runner hardware', () => {
  it('26002 Demolisher lowers trash costs by 1 and gains 1 [credit] the first time each turn the Runner trashes a Corp card', () => {
    let s = newGame();
    emptyHQ(s);
    rig(s, D.demolisher, 'hardware');
    const nico = installCorpForTest(s, SG.nico, 'remote-1');
    expect(trashCost(s, card(s, nico))).toBe(1);
    s.runner.credits = 5;
    s = trashAccessed(cont(run(s, 'remote-1')));
    expect(s.runner.credits).toBe(5);
  });

  it('26013 Flip Switch: [trash] to remove a tag, or to reduce a trace base strength to 0 on the Runner turn', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = rig(s, D.flip, 'hardware');
    s.runner.tags = 1;
    const t = useAbility(structuredClone(s), 'runner', id, 1);
    expect(t.runner.tags).toBe(0);
    expect(inHeap(t, id)).toBe(true);
    installIceForTest(s, DF_CORP.trebuchet, 'hq');
    const job = rig(s, SG.telework, 'resources');
    s = cont(cont(run(s, 'hq')));
    s = pick(s, [job]);
    expect(source(s)?.step).toBe('trace-flip:trace');
    s = choose(s, id);
    expect(inHeap(s, id)).toBe(true);
    s = choose(choose(s, '0'), '0');
    expect(s.activeRun?.runFlags?.[RunFlag.cannotStealOrTrash] ?? 0).toBe(0);
  });

  it('26014 Lucky Charm is removed from the game to stop a Corp card ending the run, after a successful HQ run this turn', () => {
    let s = newGame();
    const id = rig(s, D.lucky, 'hardware');
    installIceForTest(s, SG.palisade, 'rd');
    startRunnerTurn(s);
    s.runsThisTurn = [{ server: 'hq', successful: true }];
    s = cont(cont(run(s, 'rd')));
    expect(source(s)).toMatchObject({ cardCode: D.lucky, step: 'prevent-end-run' });
    s = choose(s, 'yes');
    expect(s.activeRun).not.toBeNull();
    expect(s.removedFromGame.some(c => c.instanceId === id)).toBe(true);
  });

  it('26015 Masterwork (v37) may install hardware from the grip for 1 more when a run begins, and draws 1 the first time each turn hardware is installed', () => {
    let s = newGame();
    rig(s, D.masterwork, 'hardware');
    const hw = giveCard(s, 'runner', SG.dzmz);
    s.runner.credits = 5;
    const grip = s.runner.grip.length;
    s = run(s, 'archives');
    expect(source(s)).toMatchObject({ cardCode: D.masterwork, step: 'install' });
    s = pick(s, [hw]);
    expect(s.runner.rig.hardware.some(c => c.instanceId === hw)).toBe(true);
    expect(s.runner.credits).toBe(2);
    expect(s.runner.grip.length).toBe(grip);
  });

  it('26023 Supercorridor gives +1 hand size and may gain 2 [credit] at turn end when both players have the same credits', () => {
    let s = newGame();
    startRunnerTurn(s);
    rig(s, D.supercorridor, 'hardware');
    s.runner.credits = s.corp.credits;
    const credits = s.runner.credits;
    s = passTurn(s);
    expect(source(s)).toMatchObject({ cardCode: D.supercorridor, step: 'gain' });
    s = choose(s, 'yes');
    expect(s.runner.credits).toBe(credits + 2);
  });
});

describe('Downfall: Runner resources', () => {
  it('26006 Climactic Showdown: removed at turn start; if the Corp trashes no ice, the first central breach accesses 2 more', () => {
    let s = newGame();
    const id = rig(s, D.climactic, 'resources');
    installIceForTest(s, SG.palisade, 'hq');
    s = toRunnerTurn(s);
    expect(s.runner.rig.resources.some(c => c.instanceId === id)).toBe(false);
    expect(source(s)).toMatchObject({ cardCode: D.climactic, step: 'server' });
    s = pick(choose(s, 'hq'), []);
    expect(turnFlag(s, TurnFlag.firstCentralBreachBonus)).toBe(2);
  });

  it('26007 Fencer Fueno gets 1 [credit] when the turn begins, and must be paid 1 or trashed at turn end with 3 or more', () => {
    let s = newGame();
    const id = rig(s, D.fencer, 'resources');
    s = toRunnerTurn(s);
    expect(counters(card(s, id), 'credit')).toBe(1);
    card(s, id).tokens.credit = 3;
    s.runner.credits = 2;
    s = passTurn(s);
    expect(source(s)).toMatchObject({ cardCode: D.fencer, step: 'upkeep' });
    s = choose(s, 'pay');
    expect(s.runner.credits).toBe(1);
    expect(s.runner.rig.resources.some(c => c.instanceId === id)).toBe(true);
  });

  it('26008 The Nihilist gets 2 virus counters on the first virus install; spends 2 at turn start to draw 2 unless the Corp mills', () => {
    let s = newGame();
    const id = rig(s, D.nihilist, 'resources');
    [s] = runnerInstall(s, SG.leech);
    expect(counters(card(s, id), 'virus')).toBe(2);
    s = toRunnerTurn(s);
    expect(source(s)).toMatchObject({ cardCode: D.nihilist, step: 'start' });
    s = pick(pick(choose(s, 'yes'), [id]), [id]);
    expect(source(s)).toMatchObject({ cardCode: D.nihilist, step: 'corp' });
    const grip = s.runner.grip.length;
    s = choose(s, 'draw');
    expect(s.runner.grip.length).toBe(grip + 2);
  });

  it('26009 Trickster Taka gets 1 [credit] when the turn begins, spendable on programs during runs', () => {
    let s = newGame();
    const id = rig(s, D.taka, 'resources');
    s = toRunnerTurn(s);
    expect(counters(card(s, id), 'credit')).toBe(1);
    const breaker = createCardInstance(s, SG.cleaver);
    const paysFor = getCardScript(D.taka)!.paysFor!;
    expect(paysFor(s, card(s, id), { kind: 'program', card: breaker })).toBe(false);
    s = run(s, 'archives');
    expect(paysFor(s, card(s, id), { kind: 'program', card: breaker })).toBe(true);
  });

  it('26017 “Baklan” Bochkin gets a power counter on the first encounter each run; [trash] derezzes ice of strength X or less and gives a tag', () => {
    let s = newGame();
    const ice = installIceForTest(s, SG.ping, 'hq');
    const id = rig(s, D.baklan, 'resources');
    s = cont(run(s, 'hq'));
    expect(counters(card(s, id), 'power')).toBe(1);
    s = useAbility(s, 'runner', id);
    expect(card(s, ice).isRezzed).toBe(false);
    expect(s.runner.tags).toBe(1);
    expect(inHeap(s, id)).toBe(true);
  });

  it('26018 The Class Act draws 4 when the discard phase ends the turn it was installed, and bottoms 1 card on the first draw each turn', () => {
    let s = newGame();
    startRunnerTurn(s);
    [s] = runnerInstall(s, D.classAct);
    const grip = s.runner.grip.length;
    const fifth = s.runner.stack[4].instanceId;
    s = passTurn(s);
    expect(source(s)).toMatchObject({ cardCode: D.classAct, step: 'bottom' });
    expect(candidates(s)).toContain(fifth);
    s = pick(s, [fifth]);
    expect(s.runner.grip.length).toBe(grip + 4);
    expect(s.runner.stack[s.runner.stack.length - 1].instanceId).toBe(fifth);
  });

  it('26027 The Artist gains 2 once per turn and installs a program or hardware for 1 less once per turn', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = rig(s, D.artist, 'resources');
    const breaker = giveCard(s, 'runner', SG.cleaver);
    s.runner.credits = 2;
    s = useAbility(s, 'runner', id, 0);
    expect(s.runner.credits).toBe(4);
    s = useAbility(s, 'runner', id, 1);
    s = pick(s, [breaker]);
    expect(s.runner.rig.programs.some(c => c.instanceId === breaker)).toBe(true);
    expect(s.runner.credits).toBe(2);
  });

  it('26030 Whistleblower: trash on a successful run to name an agenda; the next one accessed this run is stolen ignoring costs', () => {
    let s = newGame();
    emptyHQ(s);
    const id = rig(s, D.whistleblower, 'resources');
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    s = cont(run(s, 'remote-1'));
    expect(source(s)).toMatchObject({ cardCode: D.whistleblower, step: 'use' });
    s = choose(s, 'yes');
    expect(inHeap(s, id)).toBe(true);
    s = choose(s, 'Offworld Office');
    expect(s.runner.scoreArea.some(c => c.instanceId === agenda)).toBe(true);
  });
});

describe('Downfall: Runner events', () => {
  it('26001 Isolation trashes an installed resource as an additional cost and gains 7 [credit]', () => {
    let s = newGame();
    startRunnerTurn(s);
    const blocked = giveCard(s, 'runner', D.isolation);
    expect(isLegalAction(structuredClone(s), { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: blocked })).toBe(false);
    const res = rig(s, SG.telework, 'resources');
    [s] = playRunner(s, D.isolation);
    const credits = s.runner.credits;
    s = pick(s, [res]);
    expect(s.runner.credits).toBe(credits + 7);
    expect(inHeap(s, res)).toBe(true);
  });

  it('26011 Always Have a Backup Plan: after an unsuccessful run, may run again, bypassing the last ice encountered', () => {
    let s = newGame();
    installIceForTest(s, SG.palisade, 'archives');
    [s] = playRunner(s, D.backup);
    s = choose(s, 'archives');
    s = cont(cont(s));
    expect(source(s)).toMatchObject({ cardCode: D.backup, step: 'again' });
    s = choose(s, 'yes');
    expect(s.activeRun?.server).toBe('archives');
    s = cont(s);
    expect(s.activeRun?.phase).toBe('approach_server');
  });

  it('26012 Blueberry!™ Diesel may bottom 1 of the top 2 stack cards, then draws 2', () => {
    let s = newGame();
    const [a, b, c] = s.runner.stack.slice(0, 3).map(x => x.instanceId);
    [s] = playRunner(s, D.blueberry);
    expect(source(s)).toMatchObject({ cardCode: D.blueberry, step: 'bottom' });
    s = pick(s, [a]);
    expect(s.runner.stack[s.runner.stack.length - 1].instanceId).toBe(a);
    expect(s.runner.grip.map(x => x.instanceId)).toEqual(expect.arrayContaining([b, c]));
  });

  it('26020 In the Groove: only as the first [click]; then each install costing 1 or more draws 1 or gains 1', () => {
    let s = newGame();
    startRunnerTurn(s);
    const late = structuredClone(s);
    const lateId = giveCard(late, 'runner', D.groove);
    const after = executeAction(late, { type: 'GAIN_CREDIT', player: 'runner' });
    expect(isLegalAction(after, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: lateId })).toBe(false);
    [s] = playRunner(s, D.groove);
    [s] = runnerInstall(s, SG.cleaver);
    expect(source(s)).toMatchObject({ cardCode: D.groove, step: 'reward' });
    const credits = s.runner.credits;
    s = choose(s, 'credit');
    expect(s.runner.credits).toBe(credits + 1);
  });

  it('26021 Khusyuk: instead of breaching R&D, chooses a cost; accesses 1 of the top X cards, X the installed cards with that printed cost', () => {
    let s = newGame();
    rig(s, SG.fermenter, 'programs');
    rig(s, SG.leech, 'programs');
    const agenda = createCardInstance(s, SG.offworld);
    s.corp.rd.splice(1, 0, agenda);
    [s] = playRunner(s, D.khusyuk);
    s = cont(s);
    expect(source(s)).toMatchObject({ cardCode: D.khusyuk, step: 'cost' });
    s = choose(s, '1');
    expect(candidates(s)).toEqual(s.corp.rd.slice(0, 2).map(c => c.instanceId));
    s = pick(s, [agenda.instanceId]);
    expect(s.runner.scoreArea.some(c => c.instanceId === agenda.instanceId)).toBe(true);
  });

  it('26022 Spec Work trashes an installed program as an additional cost, gains 4 [credit] and draws 2', () => {
    let s = newGame();
    const program = rig(s, SG.cleaver, 'programs');
    [s] = playRunner(s, D.specWork);
    const credits = s.runner.credits;
    const grip = s.runner.grip.length;
    s = pick(s, [program]);
    expect(s.runner.credits).toBe(credits + 4);
    expect(s.runner.grip.length).toBe(grip + 2);
  });

  it('26028 Direct Access runs a server while identities lose their abilities; may shuffle itself into the stack after', () => {
    let s = newGame();
    let id: string;
    [s, id] = playRunner(s, D.directAccess);
    s = answer(s, { kind: 'effect_choice', optionId: 'archives' });
    expect(abilitiesLost(s, s.corp.identity)).toBe(true);
    expect(abilitiesLost(s, s.runner.identity)).toBe(true);
    s = cont(keepGoing(s));
    expect(source(s)).toMatchObject({ cardCode: D.directAccess, step: 'shuffle' });
    s = choose(s, 'yes');
    expect(s.runner.stack.some(c => c.instanceId === id)).toBe(true);
  });

  it('26028 Direct Access: identities are already blank as the run begins (Captain Padma does not trigger; rules 6.1.2a)', () => {
    let s = newGame();
    setIdentity(s, 'runner', '33021');
    card(s, rig(s, '33027', 'programs')).tokens.power = 2;
    [s] = playRunner(s, D.directAccess);
    s = answer(s, { kind: 'effect_choice', optionId: 'rd' });
    expect(source(s)).not.toMatchObject({ cardCode: '33021' });
    expect(abilitiesLost(s, s.runner.identity)).toBe(true);
  });

  it('26029 Rejig returns an installed program or hardware to the grip, then installs one paying its printed cost less', () => {
    let s = newGame();
    const old = rig(s, SG.dzmz, 'hardware');
    const next = giveCard(s, 'runner', SG.t400);
    [s] = playRunner(s, D.rejig);
    const credits = s.runner.credits;
    s = pick(s, [old]);
    expect(s.runner.grip.some(c => c.instanceId === old)).toBe(true);
    s = pick(s, [next]);
    expect(s.runner.rig.hardware.some(c => c.instanceId === next)).toBe(true);
    expect(s.runner.credits).toBe(credits);
  });
});
