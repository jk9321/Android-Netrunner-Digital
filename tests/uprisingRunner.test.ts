import { describe, expect, it } from 'vitest';
import { cardDef } from '../src/core/cards';
import { createCardInstance, executeAction, findCardAnywhere, GameState, getLegalActions, isLegalAction } from '../src/core';
import { counters, trashInstalledCard, turnFlag, TurnFlag } from '../src/core/engine/cardEffects';
import { dealDamage } from '../src/core/engine/damage';
import { breakerStrength, breakUseCost, iceStrength } from '../src/core/engine/ice';
import { planBreakerEncounter } from '../src/ui/encounterPlan';
import { linkValue } from '../src/core/scripts/effects';
import { answer, cont, giveCard, installIceForTest, keepGoing, newGame, passTurn, play, run, runnerInstall, setIdentity, startRunnerTurn, useAbility } from './helpers';

const U = {
  hoshiko: '26066', moshing: '26067', devilCharm: '26068', gachapon: '26069', keiko: '26070', odore: '26071', maemi: '26072',
  poemu: '26073', bravado: '26074', boomerang: '26075', mu: '26076', qLoop: '26077', swift: '26078', afterimage: '26079',
  makler: '26080', penumbral: '26081', theBack: '26082', harmony: '26083', aniccam: '26084', simulchip: '26085', cordyceps: '26086',
  euler: '26087', mantle: '26088', penrose: '26089', smc: '26090', talut: '26091', paule: '26092', buffer: '26093', dailyCasts: '26094',
  dreamNet: '26095', f2p: '26115', engram: '26108',
};
const SG = { palisade: '30072', tithe: '30073', whitespace: '30074', nico: '30037', cleaver: '30006', fermenter: '30007', sureGamble: '30030', congrats: '26050' };

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const prompt = (s: GameState) => s.pendingPrompts[0];
const source = (s: GameState) => {
  const p = prompt(s);
  return p && 'source' in p ? p.source : undefined;
};
const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
const inHeap = (s: GameState, id: string) => s.runner.heap.some(c => c.instanceId === id);
function rig(s: GameState, code: string, kind: 'programs' | 'resources' | 'hardware'): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[kind].push(c);
  return c.instanceId;
}
function playRunner(s: GameState, code: string): [GameState, string] {
  startRunnerTurn(s);
  const id = giveCard(s, 'runner', code);
  s.runner.credits += 10;
  return [play(s, 'runner', id), id];
}
function toRunnerTurn(s: GameState): GameState {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  s = passTurn(s);
  if (s.turnStep?.kind === 'runner_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'runner' }));
  return s;
}
/** Ends the Runner's turn (through the discard step). */
const endRunnerTurn = (s: GameState) => keepGoing(passTurn(s));
/** Continues until the run is over (test shorthand). */
function finish(s: GameState): GameState {
  for (let i = 0; i < 8 && s.activeRun && s.pendingPrompts.length === 0; i++) s = cont(s);
  return s;
}
const breakSubs = (s: GameState, breaker: string, indices: number[]) =>
  keepGoing(executeAction(s, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: breaker, subroutineIndices: indices }));
const boost = (s: GameState, breaker: string) => executeAction(s, { type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: breaker });

describe('Uprising: Runner identity', () => {
  it('26066 Hoshiko Shiro flips after a turn with an access (gaining 2), draws and loses 1 as the turn begins, and flips back after one without', () => {
    let s = newGame();
    setIdentity(s, 'runner', U.hoshiko);
    emptyHQ(s);
    startRunnerTurn(s);
    s = cont(run(s, 'rd'));
    expect(turnFlag(s, TurnFlag.cardsAccessed)).toBeGreaterThan(0);
    const credits = s.runner.credits;
    s = endRunnerTurn(s);
    expect(s.runner.credits).toBe(credits + 2);
    expect(s.runner.identity.flipped).toBe(true);
    const grip = s.runner.grip.length;
    s = toRunnerTurn(s);
    expect(s.runner.grip.length).toBe(grip + 1);
    s = endRunnerTurn(s);
    expect(s.runner.identity.flipped).toBeFalsy();
  });
});

describe('Uprising: Runner events', () => {
  it('26067 Moshing trashes 3 cards from the grip to gain 3 [credit] and draw 3', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.grip.splice(0);
    const ids = [giveCard(s, 'runner', SG.sureGamble), giveCard(s, 'runner', SG.sureGamble), giveCard(s, 'runner', SG.sureGamble)];
    const credits = s.runner.credits;
    let id: string;
    [s, id] = playRunner(s, U.moshing);
    expect(source(s)).toMatchObject({ cardCode: U.moshing, step: 'cost' });
    s = pick(s, ids);
    expect(s.runner.credits).toBe(credits + 10 + 3);
    expect(s.runner.grip.length).toBe(3);
    expect(inHeap(s, id)).toBe(true);
  });

  it('26074 Bravado runs an iced server and gains 6 plus 1 per ice passed when the run ends', () => {
    let s = newGame();
    installIceForTest(s, SG.congrats, 'archives');
    [s] = playRunner(s, U.bravado);
    const credits = s.runner.credits;
    s = finish(choose(s, 'archives'));
    expect(s.activeRun).toBeNull();
    // 6 + 1 passed, and Congratulations! gave the Runner 1 [credit]
    expect(s.runner.credits).toBe(credits + 7 + 1);
  });

  it('26083 Harmony AR Therapy shuffles up to 5 differently named heap cards into the stack and leaves the game', () => {
    let s = newGame();
    const a = createCardInstance(s, SG.sureGamble);
    const b = createCardInstance(s, SG.sureGamble);
    const c = createCardInstance(s, SG.cleaver);
    s.runner.heap.push(a, b, c);
    let id: string;
    [s, id] = playRunner(s, U.harmony);
    // Two copies of Sure Gamble can't both be chosen (rules 2.1.5): not legal, not listed, refused by the engine
    const p = prompt(s);
    expect(p).toMatchObject({ kind: 'effect_cards', differentNames: true });
    const both = { type: 'RESOLVE_PROMPT' as const, player: 'runner' as const, promptId: p.id, choice: { kind: 'effect_cards' as const, cardInstanceIds: [a.instanceId, b.instanceId, c.instanceId] } };
    expect(isLegalAction(s, both)).toBe(false);
    expect(() => executeAction(s, both)).toThrow(/different names/);
    const listed = getLegalActions(s, 'runner').flatMap(x => (x.type === 'RESOLVE_PROMPT' && x.choice.kind === 'effect_cards' ? [x.choice.cardInstanceIds] : []));
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.some(ids => ids.includes(a.instanceId) && ids.includes(b.instanceId))).toBe(false);
    s = pick(s, [a.instanceId, c.instanceId]);
    expect(inHeap(s, b.instanceId)).toBe(true);
    expect(s.runner.stack.some(x => x.instanceId === a.instanceId)).toBe(true);
    expect(s.runner.stack.some(x => x.instanceId === c.instanceId)).toBe(true);
    expect(s.removedFromGame.some(x => x.instanceId === id)).toBe(true);
  });
});

describe('Uprising: Runner hardware', () => {
  it('26068 Devil Charm can leave the game to give the encountered ice −6 strength for the run', () => {
    let s = newGame();
    const ice = installIceForTest(s, SG.palisade, 'hq');
    const id = rig(s, U.devilCharm, 'hardware');
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: U.devilCharm, step: 'use' });
    s = choose(s, 'yes');
    expect(iceStrength(s, card(s, ice))).toBe(2 - 6);
    expect(s.removedFromGame.some(c => c.instanceId === id)).toBe(true);
  });

  it('26069 Gachapon sets aside 6, installs a program 2 cheaper, shuffles 3 back and removes the rest', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = rig(s, U.gachapon, 'hardware');
    const top = Array.from({ length: 6 }, (_, i) => createCardInstance(s, i === 0 ? SG.cleaver : SG.sureGamble));
    s.runner.stack.unshift(...top);
    const stack = s.runner.stack.length;
    s.runner.credits = 10;
    s = useAbility(s, 'runner', id);
    s = pick(s, [top[0].instanceId]);
    expect(s.runner.rig.programs.some(c => c.instanceId === top[0].instanceId)).toBe(true);
    s = pick(s, [top[1].instanceId, top[2].instanceId, top[3].instanceId]);
    expect(s.runner.stack.length).toBe(stack - 6 + 3);
    expect(s.removedFromGame.map(c => c.instanceId)).toEqual(expect.arrayContaining([top[4].instanceId, top[5].instanceId]));
    expect(inHeap(s, id)).toBe(true);
  });

  it('26070 Keiko gives +2 MU and 1 [credit] the first time each turn a companion is installed', () => {
    let s = newGame();
    startRunnerTurn(s);
    rig(s, U.keiko, 'hardware');
    const credits = s.runner.credits;
    [s] = runnerInstall(s, U.maemi);
    expect(s.runner.credits).toBe(credits - (cardDef(card(s, s.runner.rig.resources[0].instanceId)).cost ?? 0) + 1);
  });

  it('26075 Boomerang breaks up to 2 subroutines on its chosen ice, and may shuffle back in after a successful run', () => {
    let s = newGame();
    emptyHQ(s);
    const ice = installIceForTest(s, SG.tithe, 'hq');
    let id: string;
    [s, id] = runnerInstall(s, U.boomerang);
    s = pick(s, [ice]);
    expect(card(s, id).chosenCardId).toBe(ice);
    s = cont(run(s, 'hq'));
    s = useAbility(s, 'runner', id);
    s = choose(s, '0,1');
    expect(s.activeRun!.encounter!.broken).toEqual([true, true]);
    s = cont(cont(s));
    expect(source(s)).toMatchObject({ cardCode: U.boomerang, step: 'again' });
    s = pick(s, [id]);
    expect(s.runner.stack.some(c => c.instanceId === id)).toBe(true);
  });

  it('26075 Boomerang is dead once its chosen ice leaves play, even if that card is installed again (rules 1.12.1, 1.12.2)', () => {
    let s = newGame();
    emptyHQ(s);
    const ice = installIceForTest(s, SG.tithe, 'hq');
    installIceForTest(s, SG.tithe, 'rd');
    let id: string;
    [s, id] = runnerInstall(s, U.boomerang);
    s = pick(s, [ice]);
    trashInstalledCard(s, card(s, ice));
    expect(card(s, id).chosenCardId).toBeUndefined();
    const use = { type: 'USE_ABILITY' as const, player: 'runner' as const, cardInstanceId: id, abilityIndex: 0 };
    let r = cont(run(s, 'rd'));
    expect(r.activeRun?.phase).toBe('encounter_ice');
    expect(isLegalAction(r, use)).toBe(false);
    // NISEI Uprising ruling: an uninstalled and reinstalled piece of ice is a new card to Boomerang
    const back = card(s, ice);
    s.corp.archives.faceUp = s.corp.archives.faceUp.filter(c => c !== back);
    s.corp.archives.faceDown = s.corp.archives.faceDown.filter(c => c !== back);
    back.isRezzed = true;
    s.corp.servers.hq.ice = [back];
    r = cont(run(s, 'hq'));
    expect(r.activeRun?.encounter).toBeTruthy();
    expect(isLegalAction(r, use)).toBe(false);
  });

  it('26076 Mu Safecracker pays from stealth cards for 1 more access on HQ', () => {
    let s = newGame();
    rig(s, U.mu, 'hardware');
    const toolkit = rig(s, U.penumbral, 'resources');
    card(s, toolkit).tokens.credit = 3;
    s = run(s, 'hq');
    s = cont(s);
    expect(source(s)).toMatchObject({ cardCode: U.mu, step: 'pay' });
    s = choose(s, 'yes');
    expect(counters(card(s, toolkit), 'credit')).toBe(2);
  });

  it('26077 Prognostic Q-Loop looks at the top 2 on the first run, and once per turn reveals and may install the top card', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = rig(s, U.qLoop, 'hardware');
    s = run(s, 'archives');
    expect(source(s)).toMatchObject({ cardCode: U.qLoop, step: 'look' });
    s = cont(choose(s, 'yes'));
    const top = createCardInstance(s, SG.cleaver);
    s.runner.stack.unshift(top);
    s.runner.credits = 10;
    s = useAbility(s, 'runner', id);
    s = pick(s, [top.instanceId]);
    expect(s.runner.rig.programs.some(c => c.instanceId === top.instanceId)).toBe(true);
  });

  it('26078 Swift gives +1 MU and [click] the first time each turn a run event is played', () => {
    let s = newGame();
    rig(s, U.swift, 'hardware');
    installIceForTest(s, SG.congrats, 'archives');
    startRunnerTurn(s);
    const clicks = s.runner.clicks;
    [s] = playRunner(s, U.bravado);
    expect(s.runner.clicks).toBe(clicks);
  });

  it('26084 Aniccam draws 1 the first time each turn an event is trashed', () => {
    let s = newGame();
    rig(s, U.aniccam, 'hardware');
    startRunnerTurn(s);
    const grip = s.runner.grip.length;
    [s] = playRunner(s, SG.sureGamble);
    expect(s.runner.grip.length).toBe(grip + 1);
  });

  // Rules 8.6.7f-g: a played event is trashed after its play abilities resolve; 8.6.5: a run event stays in the play
  // area until its run ends; 8.6.6a: one that removed itself from the game is not trashed (NSG Aniccam rulings)
  it('26084 Aniccam: a run event is trashed, and Aniccam draws, only once its run has ended', () => {
    let s = newGame();
    rig(s, U.aniccam, 'hardware');
    startRunnerTurn(s);
    const grip = s.runner.grip.length;
    [s] = playRunner(s, '30012'); // Tread Lightly: run any server
    if (!s.activeRun) s = choose(s, 'archives');
    expect(s.activeRun).toBeTruthy();
    expect(s.runner.grip.length).toBe(grip);
    s = finish(s);
    for (let i = 0; i < 4 && s.pendingPrompts.length > 0; i++) {
      const p = s.pendingPrompts[0];
      s = keepGoing(answer(s, p.kind === 'access_trash' ? { kind: 'access_trash', trash: false } : { kind: 'effect_choice', optionId: (p as { options: { id: string }[] }).options[0].id }));
    }
    expect(s.activeRun).toBeNull();
    expect(s.runner.grip.length).toBe(grip + 1);
  });

  it('26084 Aniccam: an event that removes itself from the game is not trashed, so no draw (Ashen Epilogue)', () => {
    let s = newGame();
    rig(s, U.aniccam, 'hardware');
    startRunnerTurn(s);
    [s] = playRunner(s, '34094');
    expect(s.log.some(l => l.message.includes('Aniccam'))).toBe(false);
  });

  it('26085 Simulchip, trashing a program as its extra cost, installs a program from the heap 3 cheaper', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = rig(s, U.simulchip, 'hardware');
    const old = rig(s, SG.fermenter, 'programs');
    const back = createCardInstance(s, SG.cleaver);
    s.runner.heap.push(back);
    s.runner.credits = 0;
    s = useAbility(s, 'runner', id);
    s = pick(s, [old]);
    s = pick(s, [back.instanceId]);
    expect(s.runner.rig.programs.map(c => c.instanceId)).toEqual([back.instanceId]);
    expect(s.runner.credits).toBe(0);
  });

  it('26085 Simulchip with no program in the heap installs the one trashed as its extra cost again (rules 9.5.7b-c)', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = rig(s, U.simulchip, 'hardware');
    const old = rig(s, SG.cleaver, 'programs');
    s.runner.heap.splice(0);
    s.runner.credits = 0;
    s = useAbility(s, 'runner', id);
    s = pick(s, [old]);
    s = pick(s, [old]);
    expect(s.runner.rig.programs.map(c => c.instanceId)).toEqual([old]);
    // The cost is waived once a program was trashed this turn, so an empty heap leaves nothing to install
    const second = rig(s, U.simulchip, 'hardware');
    expect(getLegalActions(s, 'runner').some(a => a.type === 'USE_ABILITY' && a.cardInstanceId === second)).toBe(false);
  });

  it('26093 Buffer Drive puts a card trashed from the grip on the bottom of the stack, or leaves the game to top-deck a heap card', () => {
    let s = newGame();
    const id = rig(s, U.buffer, 'hardware');
    s.runner.grip.splice(0);
    const lost = giveCard(s, 'runner', SG.sureGamble);
    dealDamage(s, 'net', 1);
    expect(source(s)).toMatchObject({ cardCode: U.buffer, step: 'bottom' });
    s = pick(s, [lost]);
    expect(s.runner.stack.at(-1)?.instanceId).toBe(lost);
    const heap = createCardInstance(s, SG.cleaver);
    s.runner.heap.push(heap);
    startRunnerTurn(s);
    s = useAbility(s, 'runner', id);
    s = pick(s, [heap.instanceId]);
    expect(s.runner.stack[0].instanceId).toBe(heap.instanceId);
  });
});

describe('Uprising: Runner programs', () => {
  it('26071 Odore breaks any number of sentry subroutines for 2, or 1 for free with 3 virtual resources', () => {
    let s = newGame();
    installIceForTest(s, U.f2p, 'hq');
    const id = rig(s, U.odore, 'programs');
    s.runner.credits = 20;
    s = cont(run(s, 'hq'));
    for (let i = 0; i < 3; i++) s = boost(s, id);
    for (let i = 0; i < 3; i++) rig(s, U.dreamNet, 'resources');
    const credits = s.runner.credits;
    s = breakSubs(s, id, [0]);
    expect(s.runner.credits).toBe(credits);
  });

  it('26079 Afterimage may pay 2 stealth credits to bypass a sentry once per turn; its boost uses only stealth credits', () => {
    let s = newGame();
    installIceForTest(s, SG.tithe, 'hq');
    const id = rig(s, U.afterimage, 'programs');
    const toolkit = rig(s, U.penumbral, 'resources');
    card(s, toolkit).tokens.credit = 4;
    s = run(s, 'hq');
    s = cont(s);
    expect(source(s)).toMatchObject({ cardCode: U.afterimage, step: 'bypass' });
    const t = choose(structuredClone(s), 'no');
    t.runner.credits = 10;
    card(t, toolkit).tokens.credit = 0;
    expect(isLegalAction(t, { type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: id })).toBe(false);
    s = choose(s, 'yes');
    expect(counters(card(s, toolkit), 'credit')).toBe(2);
    expect(s.activeRun?.encounter).toBeFalsy();
  });

  it('26080 Makler breaks up to 2 barrier subroutines and gains 1 the first time each turn it fully breaks a piece of ice', () => {
    let s = newGame();
    installIceForTest(s, SG.palisade, 'hq');
    const id = rig(s, U.makler, 'programs');
    s.runner.credits = 10;
    s = cont(run(s, 'hq'));
    s = breakSubs(s, id, [0]);
    expect(s.runner.credits).toBe(10 - 2 + 1);
  });

  it('26086 Cordyceps swaps ice protecting a central with another installed piece after a successful run, for a virus counter', () => {
    let s = newGame();
    emptyHQ(s);
    const a = installIceForTest(s, SG.congrats, 'hq');
    const b = installIceForTest(s, SG.palisade, 'rd');
    let id: string;
    [s, id] = runnerInstall(s, U.cordyceps);
    expect(counters(card(s, id), 'virus')).toBe(2);
    s = finish(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: U.cordyceps, step: 'pick' });
    s = pick(s, [a]);
    s = pick(s, [b]);
    expect(s.corp.servers.hq.ice[0].instanceId).toBe(b);
    expect(counters(card(s, id), 'virus')).toBe(1);
  });

  it('26087 Euler breaks 1 code gate subroutine for free the turn it was installed', () => {
    let s = newGame();
    installIceForTest(s, SG.whitespace, 'hq');
    let id: string;
    [s, id] = runnerInstall(s, U.euler);
    s.runner.credits = 5;
    s = cont(run(s, 'hq'));
    s = breakSubs(s, id, [0]);
    expect(s.runner.credits).toBe(5);
  });

  it('26087 Euler installed mid-run by Self-modifying Code breaks every subroutine for free that turn, and the encounter panel prices it so', () => {
    // Card text: "0[credit]: Break 1 code gate subroutine. Use this ability only if this program was installed this turn."
    // Interface abilities are used at step 6.9.3b (rule 3.9.5f), any number of times in a paid ability window (9.2.7f):
    // one free use per subroutine the turn it was installed, an install during the run included.
    let s = newGame();
    installIceForTest(s, SG.whitespace, 'hq');
    startRunnerTurn(s);
    const smc = rig(s, U.smc, 'programs');
    const euler = createCardInstance(s, U.euler);
    s.runner.stack.push(euler);
    s.runner.credits = 10;
    s = cont(run(s, 'hq'));
    s = useAbility(s, 'runner', smc);
    s = pick(s, [euler.instanceId]);
    const ice = s.corp.servers.hq.ice[0];
    const installed = card(s, euler.instanceId);
    expect(installed.installedTurn).toBeDefined();
    const credits = s.runner.credits;
    // The panel's labels and "Break all" read the same cost the engine charges
    expect(breakUseCost(s, installed, 1)).toBe(0);
    expect(breakUseCost(s, installed, 2)).toBe(2);
    const plan = planBreakerEncounter(s, ice, installed)!;
    expect(plan.breakSteps).toEqual([[0], [1]]);
    expect(plan.breakCredits).toBe(0);
    for (const step of plan.breakSteps) s = breakSubs(s, euler.instanceId, step);
    expect(s.activeRun?.encounter?.broken.every(Boolean)).toBe(true);
    expect(s.runner.credits).toBe(credits);
  });

  it('26088 Mantle has 1 recurring credit for hardware and program abilities', () => {
    let s = newGame();
    installIceForTest(s, SG.whitespace, 'hq');
    const mantle = rig(s, U.mantle, 'programs');
    card(s, mantle).tokens.credit = 1;
    const breaker = rig(s, U.euler, 'programs');
    s.runner.credits = 0;
    s = cont(run(s, 'hq'));
    const before = breakerStrength(s, card(s, breaker));
    s = boost(s, breaker);
    expect(counters(card(s, mantle), 'credit')).toBe(0);
    expect(breakerStrength(s, card(s, breaker))).toBe(before + 1);
  });

  it('26089 Penrose breaks barriers only the turn it was installed; its boost uses stealth credits', () => {
    let s = newGame();
    installIceForTest(s, SG.palisade, 'hq');
    let id: string;
    [s, id] = runnerInstall(s, U.penrose);
    const mantle = rig(s, U.mantle, 'programs');
    card(s, mantle).tokens.credit = 1;
    s.runner.credits = 5;
    s = cont(run(s, 'hq'));
    s = boost(s, id);
    expect(counters(card(s, mantle), 'credit')).toBe(0);
    expect(s.runner.credits).toBe(5);
    const old = structuredClone(s);
    card(old, id).installedTurn = 'old';
    const breakAction = { type: 'BREAK_SUBROUTINE' as const, player: 'runner' as const, breakerInstanceId: id, subroutineIndices: [0] };
    expect(isLegalAction(old, breakAction)).toBe(false);
    expect(isLegalAction(structuredClone(s), breakAction)).toBe(true);
  });

  it('26090 Self-modifying Code: 2 [credit], trash: search the stack for a program and install it', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = rig(s, U.smc, 'programs');
    const target = createCardInstance(s, SG.cleaver);
    s.runner.stack.push(target);
    s.runner.credits = 10;
    s = useAbility(s, 'runner', id);
    s = pick(s, [target.instanceId]);
    expect(s.runner.rig.programs.some(c => c.instanceId === target.instanceId)).toBe(true);
    expect(inHeap(s, id)).toBe(true);
  });
});

describe('Uprising: Runner resources', () => {
  it('26072 Mystic Maemi gets a credit each turn, pays for events, and taxes the grip with 3 or more', () => {
    let s = newGame();
    const id = rig(s, U.maemi, 'resources');
    card(s, id).tokens.credit = 2;
    startRunnerTurn(s);
    s.runner.credits = 3;
    const gamble = giveCard(s, 'runner', SG.sureGamble);
    s = play(s, 'runner', gamble);
    expect(counters(card(s, id), 'credit')).toBe(0);
    expect(s.runner.credits).toBe(9);
    card(s, id).tokens.credit = 3;
    s = endRunnerTurn(s);
    expect(source(s)).toMatchObject({ cardCode: U.maemi, step: 'upkeep' });
  });

  it('26073 Paladin Poemu pays to install non-connection cards; with 3 or more credits the Runner trashes an installed card', () => {
    let s = newGame();
    const id = rig(s, U.poemu, 'resources');
    card(s, id).tokens.credit = 2;
    startRunnerTurn(s);
    s.runner.credits = 1;
    const program = giveCard(s, 'runner', SG.cleaver);
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: program });
    expect(counters(card(s, id), 'credit')).toBe(0);
    card(s, id).tokens.credit = 3;
    s = endRunnerTurn(s);
    expect(source(s)).toMatchObject({ cardCode: U.poemu, step: 'upkeep' });
    s = pick(s, [program]);
    expect(inHeap(s, program)).toBe(true);
  });

  it('26081 Penumbral Toolkit costs 2 less after a successful HQ run and loads 4 [credit] spendable during runs', () => {
    let s = newGame();
    emptyHQ(s);
    startRunnerTurn(s);
    s = cont(run(s, 'hq'));
    const credits = s.runner.credits;
    let id: string;
    [s, id] = runnerInstall(s, U.penumbral);
    expect(s.runner.credits).toBe(credits - 0);
    expect(counters(card(s, id), 'credit')).toBe(4);
  });

  it('26082 The Back gets a power counter for hardware used during a run, then shuffles back trash-ability cards', () => {
    let s = newGame();
    const back = rig(s, U.theBack, 'resources');
    const charm = rig(s, U.buffer, 'hardware');
    const target = createCardInstance(s, U.smc);
    s.runner.heap.push(target);
    startRunnerTurn(s);
    s = run(s, 'archives');
    s = executeAction(s, { type: 'USE_ABILITY', player: 'runner', cardInstanceId: charm, abilityIndex: 0 });
    s = pick(s, [s.runner.heap[0].instanceId]);
    expect(counters(card(s, back), 'power')).toBe(1);
    s = cont(s);
    s.runner.heap.push(card(s, target.instanceId) ?? target);
    s = useAbility(s, 'runner', back);
    s = pick(s, [target.instanceId]);
    expect(s.runner.stack.some(c => c.instanceId === target.instanceId)).toBe(true);
  });

  it('26091 Cybertrooper Talut gives +1 link and +2 strength for the turn to each non-AI icebreaker installed', () => {
    let s = newGame();
    rig(s, U.talut, 'resources');
    expect(linkValue(s)).toBe(1);
    let id: string;
    [s, id] = runnerInstall(s, SG.cleaver);
    expect(breakerStrength(s, card(s, id))).toBe(3 + 2);
  });

  it('26092 Pauleʼs Café hosts programs or hardware from the grip and installs them, cheaper by unique connections', () => {
    let s = newGame();
    const id = rig(s, U.paule, 'resources');
    rig(s, U.talut, 'resources');
    startRunnerTurn(s);
    const program = giveCard(s, 'runner', SG.cleaver);
    s = useAbility(s, 'runner', id, 0);
    s = pick(s, [program]);
    expect(card(s, id).hostedCards?.some(c => c.instanceId === program)).toBe(true);
    s.runner.credits = 10;
    s = useAbility(s, 'runner', id, 1);
    s = pick(s, [program]);
    expect(s.runner.rig.programs.some(c => c.instanceId === program)).toBe(true);
    expect(s.runner.credits).toBe(10 - 1 - 2);
  });

  it('26094 Daily Casts loads 8 [credit] and gives 2 as each Runner turn begins', () => {
    let s = newGame();
    let id: string;
    [s, id] = runnerInstall(s, U.dailyCasts);
    expect(counters(card(s, id), 'credit')).toBe(8);
    const credits = s.runner.credits;
    s = toRunnerTurn(s);
    expect(s.runner.credits).toBe(credits + 2);
  });

  it('26095 DreamNet draws 1 on the first successful run each turn, and gains 1 with 2 link', () => {
    let s = newGame();
    emptyHQ(s);
    setIdentity(s, 'runner', '26019'); // Lat: 1 link
    rig(s, U.dreamNet, 'resources');
    rig(s, U.talut, 'resources'); // unique: 1 link more
    startRunnerTurn(s);
    const grip = s.runner.grip.length;
    const credits = s.runner.credits;
    s = cont(run(s, 'archives'));
    expect(s.runner.grip.length).toBe(grip + 1);
    expect(s.runner.credits).toBe(credits + 1);
  });
});
