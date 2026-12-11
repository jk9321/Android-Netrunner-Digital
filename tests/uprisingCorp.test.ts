import { describe, expect, it } from 'vitest';
import { checkInvariants } from '../scripts/engine-fuzz-check';
import { createCardInstance, executeAction, findCardAnywhere, GameState, isLegalAction, newViewIds, viewFor } from '../src/core';
import { counters } from '../src/core/engine/cardEffects';
import { dealDamage } from '../src/core/engine/damage';
import { iceStrength } from '../src/core/engine/ice';
import { stateFromView } from '../src/core/view/reconstruct';
import { getCardScript } from '../src/core/scripts';
import { answer, cont, giveCard, withPriority, installCorpForTest, installIceForTest, keepGoing, newGame, passTurn, play, run, scoreForTest, setIdentity, startRunnerTurn, useAbility } from './helpers';

const U = {
  megaprix: '26096', vacheron: '26097', bass: '26098', overwriter: '26099', vaporframe: '26100', drafter: '26101', tyr: '26102',
  next: '26103', scapenet: '26104', tranquility: '26105', flower: '26106', prana: '26107', engram: '26108', konjin: '26109',
  precog: '26110', kakurenbo: '26111', laCosta: '26112', gamenet: '26113', bellona: '26114', f2p: '26115', goldFarmer: '26116',
  drm: '26117', sync: '26118', ganked: '26119', earthStation: '26120', transport: '26121', wall: '26122', akhet: '26123',
  colossus: '26124', winchester: '26125', argus: '26126', cayambe: '26127', sandbox: '26128', falseLead: '26129', cordon: '26130',
  devilCharm: '26068', dreamNet: '26095',
};
const SG = { offworld: '30067', palisade: '30072', hedgeFund: '30075', nico: '30037', cleaver: '30006', fermenter: '30007', sureGamble: '30030', congrats: '26050' };

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const psi = (s: GameState, corp: number, runner: number) => choose(choose(s, String(corp)), String(runner));
const trace = (s: GameState, corp: number, runner: number) => choose(choose(s, String(corp)), String(runner));
const prompt = (s: GameState) => s.pendingPrompts[0];
const source = (s: GameState) => {
  const p = prompt(s);
  return p && 'source' in p ? p.source : undefined;
};
const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
function corpTurn(s: GameState, clicks = 3): void {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  s.corp.clicks = clicks;
}
function playCorp(s: GameState, code: string, clicks = 3): [GameState, string] {
  corpTurn(s, clicks);
  const id = giveCard(s, 'corp', code);
  s.corp.credits += 20;
  return [play(s, 'corp', id), id];
}
function toCorpTurn(s: GameState): GameState {
  startRunnerTurn(s);
  s = passTurn(s);
  if (s.turnStep?.kind === 'corp_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'corp' }));
  return s;
}
function rig(s: GameState, code: string, kind: 'programs' | 'resources' | 'hardware' = 'programs'): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[kind].push(c);
  return c.instanceId;
}
const fire = (s: GameState) => cont(s);
const inRunnerScore = (s: GameState, id: string) => s.runner.scoreArea.some(c => c.instanceId === id);

describe('Uprising: Corp identities', () => {
  it('26113 GameNET gains 1 [credit] whenever a Corp card ability makes the Runner lose credits during a run', () => {
    let s = newGame();
    setIdentity(s, 'corp', U.gamenet);
    installIceForTest(s, U.goldFarmer, 'hq');
    s.runner.credits = 5;
    const corp = s.corp.credits;
    s = fire(cont(run(s, 'hq')));
    s = choose(s, 'pay');
    expect(s.runner.credits).toBe(2);
    expect(s.corp.credits).toBe(corp + 1);
  });

  it('26120 Earth Station: HQ runs cost 1 [credit] more; flipped, remote runs cost 6 more and a successful HQ run flips it back', () => {
    let s = newGame();
    setIdentity(s, 'corp', U.earthStation);
    corpTurn(s);
    const id = s.corp.identity.instanceId;
    let t = structuredClone(s);
    startRunnerTurn(t);
    t.runner.credits = 5;
    t = run(t, 'hq');
    expect(t.runner.credits).toBe(4);
    s = useAbility(s, 'corp', id);
    expect(card(s, id).flipped).toBe(true);
    installCorpForTest(s, SG.nico, 'remote-1');
    startRunnerTurn(s);
    s.runner.credits = 5;
    expect(isLegalAction(structuredClone(s), { type: 'RUN', player: 'runner', serverId: 'remote-1' } as never)).toBe(false);
    emptyHQ(s);
    s = cont(run(s, 'hq'));
    expect(card(s, id).flipped).toBeFalsy();
  });
});

describe('Uprising: Corp agendas', () => {
  it('26096 Megaprix Qualifier is worth 1 more point if another copy is in a score area', () => {
    let s = newGame();
    s.runner.scoreArea.push(createCardInstance(s, U.megaprix));
    const before = s.corp.score;
    s = scoreForTest(s, U.megaprix);
    expect(s.corp.score).toBe(before + 2);
  });

  it('26096 Megaprix Qualifier: its extra point can win the game (rules 1.17.2)', () => {
    let s = newGame();
    s.corp.scoreArea.push(createCardInstance(s, U.megaprix));
    s.corp.score = 5; // Megaprix prints 1 point: 5 + 1 + 1
    s = scoreForTest(s, U.megaprix);
    expect(s.corp.score).toBe(7);
    expect(s.winner).toBe('corp');
  });

  it('26097 Project Vacheron: stolen with 4 agenda counters, worth 0 until the Runner removes them, 1 per turn', () => {
    let s = newGame();
    emptyHQ(s);
    const id = installCorpForTest(s, U.vacheron, 'remote-1');
    s = cont(run(s, 'remote-1'));
    expect(inRunnerScore(s, id)).toBe(true);
    expect(counters(card(s, id), 'agenda')).toBe(4);
    expect(s.runner.score).toBe(0);
    for (let i = 0; i < 4; i++) {
      s = toCorpTurn(s);
      s = keepGoing(passTurn(s));
      if (s.turnStep?.kind === 'runner_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'runner' }));
    }
    expect(counters(card(s, id), 'agenda')).toBe(0);
    expect(s.runner.score).toBe(3);
  });

  it('26097 Project Vacheron: the points it gains as its last counter comes off can win the game (rules 10.3.1c)', () => {
    let s = newGame();
    const v = createCardInstance(s, U.vacheron);
    v.tokens = { agenda: 1 };
    v.asAgendaPoints = 0;
    s.runner.scoreArea.push(v);
    s.runner.score = 4; // + Vacheron's 3 printed = 7
    s = toCorpTurn(s);
    s = keepGoing(passTurn(s));
    if (s.turnStep?.kind === 'runner_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'runner' }));
    expect(s.runner.score).toBe(7);
    expect(s.winner).toBe('runner');
  });

  it('26097 Project Vacheron sent back to HQ (Divested Trust) loses its counters: a new object (rules 1.12.1)', () => {
    let s = newGame();
    emptyHQ(s);
    const trust = createCardInstance(s, '26055');
    s.corp.scoreArea.push(trust);
    s.corp.score = 1;
    const id = installCorpForTest(s, U.vacheron, 'remote-1');
    s = cont(run(s, 'remote-1'));
    s = choose(s, 'yes');
    const v = card(s, id);
    expect(s.corp.hq).toContain(v);
    expect(v.tokens).toEqual({});
    expect(v.asAgendaPoints).toBeUndefined();
    expect(s.runner.score).toBe(0);
  });

  it('26106 Flower Sermon: hosted agenda counter reveals the top of R&D, draws 2 and puts 1 HQ card on top', () => {
    let s = newGame();
    s = scoreForTest(s, U.flower);
    corpTurn(s);
    const id = s.corp.scoreArea.find(c => c.cardCode === U.flower)!.instanceId;
    expect(counters(card(s, id), 'agenda')).toBe(5);
    const hq = s.corp.hq.length;
    s = useAbility(s, 'corp', id);
    expect(source(s)).toMatchObject({ cardCode: U.flower, step: 'top' });
    const back = s.corp.hq[0].instanceId;
    s = pick(s, [back]);
    expect(s.corp.hq.length).toBe(hq + 1);
    expect(s.corp.rd[0].instanceId).toBe(back);
    expect(counters(card(s, id), 'agenda')).toBe(4);
  });

  it('26114 Bellona costs 5 [credit] to steal and gains 5 [credit] when scored', () => {
    let s = newGame();
    const credits = s.corp.credits;
    s = scoreForTest(s, U.bellona);
    expect(s.corp.credits).toBe(credits + 5);
    let t = newGame();
    emptyHQ(t);
    const id = installCorpForTest(t, U.bellona, 'remote-1');
    t.runner.credits = 6;
    t = cont(run(t, 'remote-1'));
    t = choose(t, 'steal');
    expect(t.runner.credits).toBe(1);
    expect(inRunnerScore(t, id)).toBe(true);
  });

  it('26121 Transport Monopoly: a hosted agenda counter stops the run from being successful', () => {
    let s = newGame();
    s = scoreForTest(s, U.transport);
    const id = s.corp.scoreArea.find(c => c.cardCode === U.transport)!.instanceId;
    expect(counters(card(s, id), 'agenda')).toBe(2);
    installIceForTest(s, SG.congrats, 'hq');
    s = run(s, 'hq');
    s = useAbility(s, 'corp', id);
    expect(counters(card(s, id), 'agenda')).toBe(1);
    s = fire(cont(s));
    s = cont(s);
    expect(s.runsThisTurn.at(-1)?.successful).toBe(false);
  });

  it('26128 Cyberdex Sandbox may purge when scored and gains 4 [credit] the first time each turn virus counters are purged', () => {
    let s = newGame();
    const virus = rig(s, SG.fermenter);
    card(s, virus).tokens.virus = 2;
    s = scoreForTest(s, U.sandbox);
    expect(source(s)).toMatchObject({ cardCode: U.sandbox, step: 'purge' });
    const credits = s.corp.credits;
    s = choose(s, 'yes');
    expect(counters(card(s, virus), 'virus')).toBe(0);
    expect(s.corp.credits).toBe(credits + 4);
  });

  it('26129 False Lead is forfeited to make the Runner lose [click][click]', () => {
    let s = newGame();
    const lead = createCardInstance(s, U.falseLead);
    s.corp.scoreArea.push(lead);
    s.corp.score = 3;
    startRunnerTurn(s);
    s.runner.clicks = 4;
    s = withPriority(s, 'corp', { type: 'USE_ABILITY', player: 'corp', cardInstanceId: lead.instanceId, abilityIndex: 0 });
    expect(s.runner.clicks).toBe(2);
    expect(s.corp.scoreArea.length).toBe(0);
  });
});

describe('Uprising: Corp assets', () => {
  it('26098 Bass CH1R180G4: [click], trash it: gain [click][click]', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, U.bass, 'remote-1', true);
    s = useAbility(s, 'corp', id);
    expect(s.corp.clicks).toBe(4);
    expect(s.corp.archives.faceUp.some(c => c.instanceId === id)).toBe(true);
  });

  it('26099 Cerebral Overwriter: accessed while installed, the Corp may pay 3 to do core damage per advancement counter', () => {
    let s = newGame();
    emptyHQ(s);
    const id = installCorpForTest(s, U.overwriter, 'remote-1');
    card(s, id).advancementCounters = 2;
    s.corp.credits = 5;
    s = cont(run(s, 'remote-1'));
    expect(source(s)).toMatchObject({ cardCode: U.overwriter, step: 'pay' });
    s = choose(s, 'yes');
    expect(s.corp.credits).toBe(2);
    expect(s.runner.coreDamage).toBe(2);
  });

  it('26100 Vaporframe Fabricator installs from HQ ignoring costs once per turn, and again when trashed, not in its own root', () => {
    let s = newGame();
    corpTurn(s);
    emptyHQ(s);
    const id = installCorpForTest(s, U.vaporframe, 'remote-5', true);
    const nico = giveCard(s, 'corp', SG.nico);
    s = useAbility(s, 'corp', id);
    s = pick(s, [nico]);
    s = choose(s, 'new');
    expect(Object.values(s.corp.servers).some(sv => sv.root.some(c => c.instanceId === nico))).toBe(true);
    emptyHQ(s);
    giveCard(s, 'corp', SG.nico);
    startRunnerTurn(s);
    s.runner.credits = 10;
    s = cont(run(s, 'remote-5'));
    s = keepGoing(answer(s, { kind: 'access_trash', trash: true }));
    expect(source(s)).toMatchObject({ cardCode: U.vaporframe, step: 'take' });
    s = choose(s, 'yes');
    s = pick(s, [s.corp.hq[0].instanceId]);
    expect((prompt(s) as { options: { id: string }[] }).options.map(o => o.id)).not.toContain('remote-5');
  });

  it('26107 Prāna Condenser prevents 1 net damage for a power counter and 3 [credit]; [click][click], trash: net damage per counter', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, U.prana, 'remote-1', true);
    dealDamage(s, 'net', 2);
    expect(source(s)).toMatchObject({ cardCode: U.prana, step: 'prevent_damage' });
    const credits = s.corp.credits;
    const grip = s.runner.grip.length;
    s = choose(s, '1');
    expect(s.corp.credits).toBe(credits + 3);
    expect(s.runner.grip.length).toBe(grip - 1);
    s = useAbility(s, 'corp', id);
    expect(s.runner.grip.length).toBe(grip - 2);
  });

  it('26107 Prāna Condenser is still asked after the Runner\'s AirbladeX answers (each preventer in turn)', () => {
    let s = newGame();
    installCorpForTest(s, U.prana, 'remote-1', true);
    const air = rig(s, '34022', 'hardware'); // AirbladeX
    card(s, air).tokens.power = 3;
    startRunnerTurn(s);
    s = run(s, 'hq');
    dealDamage(s, 'net', 2);
    expect(source(s)).toMatchObject({ cardCode: '34022', step: 'prevent_damage' });
    s = choose(s, '0');
    expect(source(s)).toMatchObject({ cardCode: U.prana, step: 'prevent_damage' });
    const grip = s.runner.grip.length;
    s = choose(s, '1');
    expect(s.runner.grip.length).toBe(grip - 1);
  });

  it('26122 Wall to Wall resolves up to 3 options as the Corp turn begins (1 with another rezzed asset)', () => {
    let s = newGame();
    installCorpForTest(s, U.wall, 'remote-1', true);
    const credits = s.corp.credits;
    s = toCorpTurn(s);
    expect(source(s)).toMatchObject({ cardCode: U.wall, step: 'pick' });
    s = choose(s, 'credit');
    s = choose(s, 'hq');
    expect(s.corp.credits).toBe(credits + 1);
    expect(s.corp.hq.some(c => c.cardCode === U.wall)).toBe(true);
  });
});

describe('Uprising: Corp ice', () => {
  it('26101 Drafter adds a card from Archives to HQ and installs from Archives or HQ ignoring all costs', () => {
    let s = newGame();
    installIceForTest(s, U.drafter, 'hq');
    const old = createCardInstance(s, SG.hedgeFund);
    const asset = createCardInstance(s, SG.nico);
    s.corp.archives.faceUp.push(old, asset);
    s = fire(cont(run(s, 'hq')));
    expect(source(s)).toMatchObject({ cardCode: U.drafter, step: 'hq' });
    s = pick(s, [old.instanceId]);
    expect(s.corp.hq.some(c => c.instanceId === old.instanceId)).toBe(true);
    s = pick(s, [asset.instanceId]);
    s = choose(s, 'new');
    expect(Object.values(s.corp.servers).some(sv => sv.root.some(c => c.instanceId === asset.instanceId))).toBe(true);
  });

  it('26102 Týr: breaking a subroutine with its click ability gives the Corp +1 allotted [click] next turn', () => {
    let s = newGame();
    installIceForTest(s, U.tyr, 'hq');
    s = cont(run(s, 'hq'));
    s = executeAction(s, { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 0 });
    expect(s.corp.bonusClicksNextTurn).toBe(1);
  });

  it('26108 Engram Flush: the chosen card type may be trashed from the revealed grip', () => {
    let s = newGame();
    installIceForTest(s, U.engram, 'hq');
    s.runner.grip.splice(0);
    const gamble = giveCard(s, 'runner', SG.sureGamble);
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: U.engram, step: 'type' });
    s = choose(s, 'event');
    s = fire(s);
    expect(source(s)).toMatchObject({ cardCode: U.engram, step: 'trash' });
    s = pick(s, [gamble]);
    expect(s.runner.heap.some(c => c.instanceId === gamble)).toBe(true);
  });

  it('26109 Konjin: on different psi bids, the Runner encounters another rezzed piece of ice, then finishes Konjin', () => {
    let s = newGame();
    const konjin = installIceForTest(s, U.konjin, 'hq');
    const other = installIceForTest(s, SG.congrats, 'rd');
    s = cont(run(s, 'hq'));
    s = psi(s, 0, 1);
    expect(source(s)).toMatchObject({ cardCode: U.konjin, step: 'ice' });
    s = pick(s, [other]);
    expect(s.activeRun?.encounter?.iceId).toBe(other);
    // Both seats see the stacked encounter and get the same state back
    for (const side of ['corp', 'runner'] as const) {
      const { view } = viewFor(s, side, newViewIds(), 'g');
      expect(view.activeRun?.encounterStack?.length, side).toBe(1);
      expect(stateFromView(view).activeRun?.encounterStack?.length, side).toBe(1);
    }
    const corp = s.corp.credits;
    s = fire(s);
    expect(s.corp.credits).toBe(corp + 2);
    expect(s.activeRun?.encounterStack).toBeUndefined();
    expect(s.activeRun?.encounter?.iceId ?? konjin).toBe(konjin);
  });

  it('26115 F2P: its 2 [credit] break works only while the Runner is untagged; subs bounce a card and give a tag', () => {
    let s = newGame();
    installIceForTest(s, U.f2p, 'hq');
    s.runner.credits = 5;
    s = cont(run(s, 'hq'));
    const t = structuredClone(s);
    t.runner.tags = 1;
    expect(isLegalAction(t, { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 0 })).toBe(false);
    s = executeAction(s, { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 0 });
    expect(s.runner.credits).toBe(3);
    s = fire(s);
    expect(s.runner.tags).toBe(1);
  });

  it('26116 Gold Farmer: each broken printed subroutine costs the Runner 1 [credit]', () => {
    let s = newGame();
    const id = installIceForTest(s, U.goldFarmer, 'hq');
    const breaker = rig(s, SG.cleaver);
    s.runner.credits = 10;
    s = cont(run(s, 'hq'));
    expect(iceStrength(s, card(s, id))).toBe(1);
    const cost = getCardScript(SG.cleaver)!.breaker!.breakCost(s, card(s, breaker));
    s = executeAction(s, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: breaker, subroutineIndices: [0, 1] });
    expect(s.runner.credits).toBe(10 - cost - 2);
  });

  it('26123 Akhet: with 3 counters, +3 strength and only 1 printed subroutine broken per encounter; its sub places a counter', () => {
    let s = newGame();
    const id = installIceForTest(s, U.akhet, 'hq');
    card(s, id).advancementCounters = 3;
    expect(iceStrength(s, card(s, id))).toBe(5);
    s = cont(run(s, 'hq'));
    const breaker = rig(s, SG.cleaver);
    s.runner.credits = 20;
    expect(isLegalAction(structuredClone(s), { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: breaker, subroutineIndices: [0, 1] })).toBe(false);
    const credits = s.corp.credits;
    s = fire(s);
    expect(s.corp.credits).toBe(credits + 1);
    s = pick(s, [id]);
    expect(card(s, id).advancementCounters).toBe(4);
  });

  it('26124 Colossus: +1 strength per counter; with 3 it gives 2 tags and trashes a program and a resource', () => {
    let s = newGame();
    const id = installIceForTest(s, U.colossus, 'hq');
    card(s, id).advancementCounters = 3;
    expect(iceStrength(s, card(s, id))).toBe(7);
    const program = rig(s, SG.fermenter);
    const resource = rig(s, U.dreamNet, 'resources');
    s = fire(cont(run(s, 'hq')));
    expect(s.runner.tags).toBe(2);
    s = pick(s, [program]);
    s = pick(s, [resource]);
    expect(s.runner.rig.programs.length + s.runner.rig.resources.length).toBe(0);
  });

  it('26125 Winchester traces to trash a program; protecting HQ it gains a Trace[3] end-the-run subroutine', () => {
    let s = newGame();
    installIceForTest(s, U.winchester, 'hq');
    const program = rig(s, SG.fermenter);
    s = fire(cont(run(s, 'hq')));
    expect(s.activeRun!.encounter!.broken.length).toBe(3);
    s = trace(s, 0, 0);
    s = pick(s, [program]);
    expect(s.runner.rig.programs.length).toBe(0);
    s = trace(s, 0, 0);
    s = trace(s, 0, 0);
    expect(s.activeRun).toBeNull();
  });

  // Fuzz finding 12-08: a trace's prompts carry the card's own step after their prefix (rules 10.8.6), and the fuzzer's
  // prompt-step-declared invariant reads past it
  it("26125 Winchester's trace asks under 'trace-corp:programTrace', a step the fuzz invariant accepts", () => {
    let s = newGame();
    installIceForTest(s, U.winchester, 'hq');
    rig(s, SG.fermenter);
    s = fire(cont(run(s, 'hq')));
    expect(s.pendingPrompts[0]).toMatchObject({ source: { cardCode: U.winchester, step: 'trace-corp:programTrace' } });
    expect(checkInvariants(s, null, new Set()).failures.filter(f => f.check === 'prompt-step-declared')).toEqual([]);
  });
});

describe('Uprising: Corp operations', () => {
  it('26103 NEXT Activation Command: a lockdown (+2 ice strength, only icebreakers break) until the Corp turn begins', () => {
    let s = newGame();
    const ice = installIceForTest(s, SG.palisade, 'hq');
    const base = iceStrength(s, card(s, ice));
    let id: string;
    [s, id] = playCorp(s, U.next);
    expect(s.corp.lockdown?.instanceId).toBe(id);
    expect(iceStrength(s, card(s, ice))).toBe(base + 2);
    corpTurn(s);
    const second = giveCard(s, 'corp', U.cordon);
    expect(isLegalAction(structuredClone(s), { type: 'PLAY_OPERATION', player: 'corp', cardInstanceId: second } as never)).toBe(false);
    for (const side of ['corp', 'runner'] as const) {
      const { view } = viewFor(s, side, newViewIds(), 'g');
      expect(view.corp.lockdown?.cardCode, side).toBe(U.next);
      expect(stateFromView(view).corp.lockdown?.cardCode, side).toBe(U.next);
    }
    s = toCorpTurn(s);
    expect(s.corp.lockdown).toBeUndefined();
    expect(s.corp.archives.faceUp.some(c => c.instanceId === id)).toBe(true);
  });

  it('26103 NEXT Activation Command: a bioroid\'s own click break is not an icebreaker, so it cannot break (NSG ruling)', () => {
    let s = newGame();
    installIceForTest(s, U.tyr, 'hq');
    [s] = playCorp(s, U.next);
    startRunnerTurn(s);
    s = cont(run(s, 'hq'));
    expect(isLegalAction(structuredClone(s), { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 0 })).toBe(false);
  });

  it('26104 Scapenet: after a successful run last turn, Trace[7] removes a chip or virtual card from the game', () => {
    let s = newGame();
    const chip = rig(s, U.devilCharm, 'hardware');
    s.runnerLastTurnRuns = [{ server: 'hq', successful: true }];
    [s] = playCorp(s, U.scapenet);
    s = trace(s, 0, 0);
    s = pick(s, [chip]);
    expect(s.removedFromGame.some(c => c.instanceId === chip)).toBe(true);
  });

  it('26110 Hyoubu Precog Manifold: a successful run on the chosen server plays a psi game; different bids end the run', () => {
    let s = newGame();
    emptyHQ(s);
    [s] = playCorp(s, U.precog);
    s = choose(s, 'hq');
    startRunnerTurn(s);
    s = cont(run(s, 'hq'));
    s = psi(s, 0, 1);
    expect(s.activeRun).toBeNull();
    expect(s.runsThisTurn.at(-1)?.successful).toBe(true);
    expect(s.log.some(l => l.message.includes('accessed'))).toBe(false);
  });

  it('26111 Kakurenbo trashes HQ cards, turns Archives facedown, installs 1 from Archives with 2 counters, then leaves the game', () => {
    let s = newGame();
    const agenda = createCardInstance(s, SG.offworld);
    s.corp.archives.faceUp.push(agenda);
    let id: string;
    [s, id] = playCorp(s, U.kakurenbo);
    s = pick(s, [s.corp.hq[0].instanceId]);
    expect(s.corp.archives.faceUp.map(c => c.instanceId)).toEqual([id]);
    s = pick(s, [agenda.instanceId]);
    s = choose(s, 'new');
    expect(card(s, agenda.instanceId).advancementCounters).toBe(2);
    expect(s.removedFromGame.some(c => c.instanceId === id)).toBe(true);
    expect(s.corp.clicks).toBe(0);
  });

  it('26117 Digital Rights Management finds an agenda, may install from HQ, and stops scoring this turn', () => {
    let s = newGame();
    const agenda = createCardInstance(s, SG.offworld);
    s.corp.rd.push(agenda);
    [s] = playCorp(s, U.drm);
    s = pick(s, [agenda.instanceId]);
    expect(s.corp.hq.some(c => c.instanceId === agenda.instanceId)).toBe(true);
    s = pick(s, [agenda.instanceId]);
    s = choose(s, 'new');
    const installed = card(s, agenda.instanceId);
    installed.advancementCounters = 5;
    expect(isLegalAction(structuredClone(s), { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: agenda.instanceId })).toBe(false);
  });

  it('26118 SYNC Rerouting: whenever a run begins, the Runner takes 1 tag unless they pay 4', () => {
    let s = newGame();
    [s] = playCorp(s, U.sync);
    startRunnerTurn(s);
    s.runner.credits = 2;
    s = run(s, 'archives');
    expect(s.runner.tags).toBe(1);
  });

  it('26126 Argus Crackdown: a successful run on an iced server does 2 meat damage', () => {
    let s = newGame();
    installIceForTest(s, SG.congrats, 'hq');
    [s] = playCorp(s, U.argus);
    startRunnerTurn(s);
    const grip = s.runner.grip.length;
    s = cont(fire(cont(run(s, 'hq'))));
    expect(s.runner.grip.length).toBeLessThanOrEqual(grip - 2);
  });

  it('26130 NAPD Cordon: stealing costs 4 [credit] plus 2 per advancement counter', () => {
    let s = newGame();
    emptyHQ(s);
    const id = installCorpForTest(s, SG.offworld, 'remote-1');
    card(s, id).advancementCounters = 1;
    [s] = playCorp(s, U.cordon);
    startRunnerTurn(s);
    s.runner.credits = 7;
    s = cont(run(s, 'remote-1'));
    s = choose(s, 'steal');
    expect(s.runner.credits).toBe(1);
    expect(inRunnerScore(s, id)).toBe(true);
  });
});

describe('Uprising: Corp upgrades', () => {
  it('26105 Tranquility Home Grid: the first install in its root each turn gains 2 [credit] or draws 1', () => {
    let s = newGame();
    corpTurn(s);
    installCorpForTest(s, U.tranquility, 'remote-1', true);
    const id = giveCard(s, 'corp', SG.nico);
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, targetServerId: 'remote-1' });
    expect(source(s)).toMatchObject({ cardCode: U.tranquility, step: 'pick' });
    const credits = s.corp.credits;
    s = choose(s, 'credits');
    expect(s.corp.credits).toBe(credits + 2);
  });

  it('26112 La Costa Grid places 1 advancement counter in its root as the Corp turn begins', () => {
    let s = newGame();
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    installCorpForTest(s, U.laCosta, 'remote-1', true);
    s = toCorpTurn(s);
    s = pick(s, [agenda]);
    expect(card(s, agenda).advancementCounters).toBe(1);
  });

  it('26119 Ganked!: accessed, it may be trashed to make the Runner encounter a rezzed piece of ice protecting its server', () => {
    let s = newGame();
    emptyHQ(s);
    const ice = installIceForTest(s, SG.congrats, 'remote-1');
    const id = installCorpForTest(s, U.ganked, 'remote-1');
    s = cont(fire(cont(run(s, 'remote-1'))));
    expect(source(s)).toMatchObject({ cardCode: U.ganked, step: 'trash' });
    s = choose(s, 'yes');
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: [ice] });
    expect(s.activeRun?.encounter?.iceId).toBe(ice);
    expect(s.activeRun?.encounterStack?.length).toBe(1);
    expect([...s.corp.archives.faceUp, ...s.corp.archives.faceDown].some(c => c.instanceId === id)).toBe(true);
    const corp = s.corp.credits;
    s = fire(s);
    expect(s.corp.credits).toBe(corp + 2);
    expect(s.activeRun).toBeNull();
  });

  it('26127 Cayambe Grid advances its ice each turn and taxes the Runner 2 [credit] per advanced ice on approach', () => {
    let s = newGame();
    const ice = installIceForTest(s, SG.congrats, 'remote-1');
    installCorpForTest(s, U.cayambe, 'remote-1', true);
    s = toCorpTurn(s);
    s = pick(s, [ice]);
    expect(card(s, ice).advancementCounters).toBe(1);
    startRunnerTurn(s);
    s.runner.credits = 10;
    s = cont(fire(cont(run(s, 'remote-1'))));
    expect(source(s)).toMatchObject({ cardCode: U.cayambe, step: 'pay' });
    s = choose(s, 'no');
    expect(s.activeRun).toBeNull();
  });
});
