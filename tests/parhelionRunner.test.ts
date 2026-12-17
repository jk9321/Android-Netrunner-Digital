import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, findCardAnywhere, GameState, isLegalAction, newViewIds, stateFromView, viewFor } from '../src/core';
import { breakerStrength, encounteredIce, markSubroutinesBroken } from '../src/core/engine/ice';
import { currentMark, maxHandSize, rezCost } from '../src/core/engine/cardEffects';
import { cannotBreakKey, setRunFlag } from '../src/core/engine/flags';
import { uninstallRunnerCard } from '../src/core/engine/damage';
import { iceHushed } from '../src/core/engine/lostAbilities';
import { getCardScript } from '../src/core/scripts';
import { validateDeck } from '../src/core/deckValidation';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, passTurn, play, run, runnerInstall, startRunnerTurn, useAbility } from './helpers';

const P = {
  finality: '33066', katorga: '33067', raindrops: '33068', timeBomb: '33069', abaasy: '33070', hush: '33071', nga: '33072',
  num: '33073', tsakhia: '33074', concerto: '33075', reprise: '33076', vial: '33077', wake: '33078', zenit: '33079',
  tremolo: '33080', tunnel: '33081', asmund: '33082', bounty: '33083', spark: '33084', hippo: '33085', basilar: '33086',
  flux: '33087', nanuq: '33088', orca: '33089', k2cp: '33090', worldTree: '33091', nuka: '33092', nova: '33093',
  matryoshka: '33094',
  // Corp cards from the set used as targets
  pulse: '33099',
};
const SG = {
  cleaver: '30006', carmen: '30015', tranquilizer: '30017', telework: '30027', smartware: '30033', docklands: '30013',
  sureGamble: '30030', palisade: '30072', diviner: '30046', karuna: '30047', offworld: '30067', nico: '30037',
};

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
const inGrip = (s: GameState, id: string) => s.runner.grip.some(c => c.instanceId === id);
const inHeap = (s: GameState, id: string) => s.runner.heap.some(c => c.instanceId === id);
const installed = (s: GameState, id: string) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].some(c => c.instanceId === id);
/** Gives the Runner a card and plays it (with clicks and credits to spare). */
function playRunner(s: GameState, code: string, clicks = 1): [GameState, string] {
  if (s.activePlayer !== 'runner') startRunnerTurn(s);
  const id = giveCard(s, 'runner', code);
  s.runner.clicks = Math.max(s.runner.clicks, clicks);
  s.runner.credits += 10;
  return [play(s, 'runner', id), id];
}
/** Puts a Runner card (by code) in the rig, bypassing costs. */
function rig(s: GameState, code: string, zone: 'hardware' | 'resources' | 'programs'): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[zone].push(c);
  return c.instanceId;
}
/** Declines every access prompt until the breach is over. */
function finishBreach(s: GameState): GameState {
  for (let i = 0; i < 20 && prompt(s)?.kind === 'access_trash'; i++) s = declineAccess(s);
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
/** Ends the Corp's turn and starts the Runner's. */
function toRunnerTurn(s: GameState): GameState {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  return passTurn(s);
}
/** Cards the Runner may access in this breach of HQ or R&D (call at the first access prompt). */
const breachTotal = (s: GameState) => {
  const b = s.activeRun?.breach;
  return b ? b.zoneLeft + b.chosen.length : 0;
};
/** Puts n Nico Campaigns (trash cost 2, so each access asks) on top of R&D. */
const nicosOnRD = (s: GameState, n = 4) => s.corp.rd.unshift(...Array.from({ length: n }, () => createCardInstance(s, SG.nico)));
const breakWith = (s: GameState, breaker: string, indices: number[]) =>
  keepGoing(executeAction(s, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: breaker, subroutineIndices: indices } as never));
const boost = (s: GameState, breaker: string) => keepGoing(executeAction(s, { type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: breaker } as never));

describe('Parhelion: Runner events', () => {
  // Rules 1.16.1a: paying a cost cannot be modified by optional interrupts (no prevention offered)
  it('33066 Finality costs 1 core damage and accesses 3 more cards from R&D', () => {
    let s = newGame();
    nicosOnRD(s);
    [s] = playRunner(s, P.finality);
    expect(s.runner.coreDamage).toBe(1);
    expect(s.activeRun?.server).toBe('rd');
    s = cont(s);
    expect(breachTotal(s)).toBe(4);
  });

  it('33067 Katorga Breakout adds a heap card to the grip on a successful run', () => {
    let s = newGame();
    emptyHQ(s);
    const old = createCardInstance(s, SG.sureGamble);
    s.runner.heap.push(old);
    [s] = playRunner(s, P.katorga);
    s = choose(s, 'archives');
    s = skipTo(cont(s), P.katorga);
    expect(source(s)).toMatchObject({ cardCode: P.katorga, step: 'heap' });
    s = pick(s, [old.instanceId]);
    expect(inGrip(s, old.instanceId)).toBe(true);
  });

  it('33068 Raindrops Cut Stone draws 1 per subroutine resolved during the run (even one that ends it) and gains 3', () => {
    let s = newGame();
    installIceForTest(s, SG.palisade, 'hq');
    [s] = playRunner(s, P.raindrops);
    s = choose(s, 'hq');
    const grip = s.runner.grip.length;
    const credits = s.runner.credits;
    s = cont(cont(s));
    expect(s.activeRun).toBeNull();
    expect(s.runner.grip.length).toBe(grip + 1);
    expect(s.runner.credits).toBe(credits + 3);
  });

  it('33075 Concerto places credits equal to the top card\'s printed cost, adds it to the grip, and the run can spend them', () => {
    let s = newGame();
    const top = createCardInstance(s, SG.cleaver); // install cost 3
    s.runner.stack.unshift(top);
    let ev: string;
    [s, ev] = playRunner(s, P.concerto);
    expect(card(s, ev).tokens.credit).toBe(3);
    expect(inGrip(s, top.instanceId)).toBe(true);
    s = choose(s, 'hq');
    expect(s.activeRun?.creditHosts).toContain(ev);
  });

  it('33076 Reprise needs a steal this turn, returns an installed Corp card to HQ and may run', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = giveCard(s, 'runner', P.reprise);
    s.runner.credits = 10;
    expect(isLegalAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id })).toBe(false);
    s = structuredClone(s);
    s.turnFlags.agendas_stolen = 1;
    const nico = installCorpForTest(s, SG.nico, 'remote-1', true);
    s = play(s, 'runner', id);
    s = pick(s, [nico]);
    expect(s.corp.hq.some(c => c.instanceId === nico)).toBe(true);
    expect(card(s, nico).isRezzed).toBe(false);
    s = choose(s, 'no');
    expect(s.activeRun).toBeNull();
  });

  it('33084 Spark of Inspiration installs the first program in the stack 10 cheaper and shuffles the rest back', () => {
    let s = newGame();
    const cleaver = createCardInstance(s, SG.cleaver);
    s.runner.stack.unshift(createCardInstance(s, SG.sureGamble), cleaver);
    const stack = s.runner.stack.length;
    [s] = playRunner(s, P.spark);
    const credits = s.runner.credits;
    s = pick(s, [cleaver.instanceId]);
    expect(installed(s, cleaver.instanceId)).toBe(true);
    expect(s.runner.credits).toBe(credits); // 3 - 10: free
    expect(s.runner.stack.length).toBe(stack - 1);
  });
});

describe('Parhelion: Runner hardware', () => {
  it('33069 Time Bomb needs a successful central run, gains a counter each turn and sabotages 3 at 3 counters', () => {
    let s = newGame();
    startRunnerTurn(s);
    const id = giveCard(s, 'runner', P.timeBomb);
    s.runner.credits = 10;
    const install = { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: id } as never;
    expect(isLegalAction(s, install)).toBe(false);
    s = structuredClone(s);
    s.runsThisTurn.push({ server: 'hq', successful: true });
    s = keepGoing(executeAction(s, install));
    expect(card(s, id).tokens.power).toBe(1);
    card(s, id).tokens.power = 3;
    s = toRunnerTurn(s);
    s = skipTo(s, P.timeBomb);
    expect(inHeap(s, id)).toBe(true);
    const corpCards = s.corp.hq.length + s.corp.rd.length;
    s = pick(s, candidates(s).slice(0, 3));
    expect(s.corp.hq.length + s.corp.rd.length).toBe(corpCards - 3);
  });

  it('33077 Poison Vial loads 3 and spends a counter to break 2 more after the Runner broke one', () => {
    let s = newGame();
    s.runsThisTurn = [];
    installIceForTest(s, SG.karuna, 'hq');
    const [s1, vial] = runnerInstall(s, P.vial);
    s = s1;
    expect(card(s, vial).tokens.power).toBe(3);
    s = cont(run(s, 'hq'));
    expect(encounteredIce(s)).toBeTruthy();
    markSubroutinesBroken(s, [0], card(s, rig(s, SG.carmen, 'programs')));
    s = structuredClone(s);
    s = useAbility(s, 'runner', vial);
    s = choose(s, '1');
    expect(card(s, vial).tokens.power).toBe(2);
    expect(s.activeRun?.encounter?.broken.every(Boolean)).toBe(true);
  });

  it('33078 WAKE Implant does 1 meat damage on install, gains counters on HQ runs and spends them to access more of R&D', () => {
    let s = newGame();
    const grip = s.runner.grip.length;
    const [s1, wake] = runnerInstall(s, P.wake);
    s = s1;
    expect(s.runner.grip.length).toBe(grip - 1); // 1 meat damage
    emptyHQ(s);
    s = finishBreach(cont(run(s, 'hq')));
    expect(card(s, wake).tokens.power).toBe(1);
    nicosOnRD(s);
    s = cont(run(s, 'rd'));
    s = skipTo(s, P.wake);
    s = choose(s, '1');
    expect(card(s, wake).tokens.power ?? 0).toBe(0);
    expect(breachTotal(s)).toBe(2);
  });

  it('33079 Zenit Chip does 1 core damage on install and draws on the first successful central run each turn', () => {
    let s = newGame();
    [s] = runnerInstall(s, P.zenit);
    expect(s.runner.coreDamage).toBe(1);
    emptyHQ(s);
    const grip = s.runner.grip.length;
    s = finishBreach(cont(run(s, 'hq')));
    expect(s.runner.grip.length).toBe(grip + 1);
  });

  it('33085 Hippocampic Mechanocytes: 2 counters, 1 meat damage, +1 hand size per counter', () => {
    let s = newGame();
    const before = maxHandSize(s, 'runner');
    const [s1, h] = runnerInstall(s, P.hippo);
    s = s1;
    expect(card(s, h).tokens.power).toBe(2);
    expect(maxHandSize(s, 'runner')).toBe(before + 2);
  });

  // Rules 1.11.2: allotted clicks for each turn
  it('33086 Basilar Synthgland does 2 core damage on install and gives +1 allotted click', () => {
    let s = newGame();
    [s] = runnerInstall(s, P.basilar);
    expect(s.runner.coreDamage).toBe(2);
    s = toRunnerTurn(s);
    expect(s.runner.clicks).toBe(5);
  });
});

describe('Parhelion: Runner programs', () => {
  it('33070 Abaasy breaks code gates for 1 and loots the first time each turn it fully breaks a piece of ice', () => {
    let s = newGame();
    installIceForTest(s, SG.diviner, 'hq');
    const a = rig(s, P.abaasy, 'programs');
    s.runner.credits = 20;
    s = cont(run(s, 'hq'));
    s = boost(s, a);
    expect(breakerStrength(s, card(s, a))).toBe(3);
    s = breakWith(s, a, [0]);
    s = skipTo(s, P.abaasy);
    expect(source(s)).toMatchObject({ cardCode: P.abaasy, step: 'loot' });
    const grip = s.runner.grip.length;
    s = pick(s, [s.runner.grip[0].instanceId]);
    expect(s.runner.grip.length).toBe(grip);
  });

  // Rules 9.1.9: the host ice loses all abilities except its printed subroutines
  it('33071 Hush blanks its host ice, so Pulse takes no click when rezzed', () => {
    let s = newGame();
    const pulse = installIceForTest(s, P.pulse, 'hq', false);
    const [s1, hush] = runnerInstall(s, P.hush, pulse);
    s = s1;
    expect(card(s, hush).hostedOnId).toBe(pulse);
    expect(iceHushed(s, card(s, pulse))).toBe(true);
  });

  it('33072 Nga loads 3 and may spend one to sabotage 1 on the first successful run each turn', () => {
    let s = newGame();
    const [s1, nga] = runnerInstall(s, P.nga);
    s = s1;
    expect(card(s, nga).tokens.power).toBe(3);
    emptyHQ(s);
    s.corp.hq.push(createCardInstance(s, SG.nico));
    s = cont(run(s, 'archives'));
    s = skipTo(s, P.nga);
    s = choose(s, 'yes');
    expect(card(s, nga).tokens.power).toBe(2);
    s = pick(s, candidates(s).slice(0, 1));
    expect(s.corp.archives.faceUp.length + s.corp.archives.faceDown.length).toBeGreaterThan(0);
  });

  it('33073 Num breaks 1 sentry subroutine for 2', () => {
    const breaker = getCardScript(P.num)!.breaker!;
    expect(breaker.breaks).toBe('sentry');
    expect(breaker.breakMax).toBe(1);
    expect(breaker.breakCost(newGame(), undefined as never)).toBe(2);
  });

  it('33080 Tremolo costs 1 less to break per installed cybernetic hardware', () => {
    const s = newGame();
    const cost = () => getCardScript(P.tremolo)!.breaker!.breakCost(s, undefined as never);
    expect(cost()).toBe(3);
    rig(s, P.zenit, 'hardware');
    rig(s, P.wake, 'hardware');
    expect(cost()).toBe(1);
  });

  // Rules 10.11: the mark is identified when the turn begins, a random central with none
  it('33081 Tunnel Vision identifies the mark and breaks only ice protecting it', () => {
    let s = newGame();
    const tv = rig(s, P.tunnel, 'programs');
    s = toRunnerTurn(s);
    const mark = currentMark(s)!;
    expect(['hq', 'rd', 'archives']).toContain(mark);
    const other = ['hq', 'rd', 'archives'].find(m => m !== mark)!;
    const on = installIceForTest(s, SG.palisade, mark);
    const off = installIceForTest(s, SG.palisade, other);
    const canInterface = getCardScript(P.tunnel)!.breaker!.canInterface!;
    expect(canInterface(s, card(s, tv), card(s, on))).toBeNull();
    expect(canInterface(s, card(s, tv), card(s, off))).toBeTruthy();
  });

  // Rules 10.10: charging adds a power counter only to a card that has one
  it('33087 Flux Capacitor charges a card the first time a subroutine on its host is broken each encounter', () => {
    let s = newGame();
    const pal = installIceForTest(s, SG.palisade, 'hq');
    const cleaver = rig(s, SG.cleaver, 'programs');
    const nga = rig(s, P.nga, 'programs');
    card(s, nga).tokens.power = 1;
    const [s1] = runnerInstall(s, P.flux, pal);
    s = s1;
    s.runner.credits = 20;
    s = cont(run(s, 'hq'));
    s = breakWith(s, cleaver, [0]);
    expect(source(s)).toMatchObject({ cardCode: P.flux, step: 'charge' });
    s = pick(s, [nga]);
    expect(card(s, nga).tokens.power).toBe(2);
  });

  it('33088 Nanuq is removed from the game when uninstalled or when an agenda is stolen', () => {
    let s = newGame();
    const nanuq = rig(s, P.nanuq, 'programs');
    emptyHQ(s);
    installCorpForTest(s, SG.offworld, 'remote-1');
    s = finishBreach(cont(run(s, 'remote-1')));
    expect(s.runner.score).toBe(2);
    expect(s.removedFromGame.some(c => c.instanceId === nanuq)).toBe(true);
  });

  it('33089 Orca breaks any number of sentry subroutines and charges the first time each turn it fully breaks', () => {
    let s = newGame();
    installIceForTest(s, SG.karuna, 'hq');
    const orca = rig(s, P.orca, 'programs');
    const nga = rig(s, P.nga, 'programs');
    card(s, nga).tokens.power = 1;
    s.runner.credits = 20;
    s = cont(run(s, 'hq'));
    const subs = s.activeRun!.encounter!.broken.map((_, i) => i);
    s = breakWith(s, orca, subs);
    s = skipTo(s, P.orca);
    expect(source(s)).toMatchObject({ cardCode: P.orca, step: 'charge' });
    s = pick(s, [nga]);
    expect(card(s, nga).tokens.power).toBe(2);
  });

  it('33090 K2CP Turbine gives non-AI icebreakers +2 strength', () => {
    const s = newGame();
    const cleaver = rig(s, SG.cleaver, 'programs');
    const tv = rig(s, P.tunnel, 'programs');
    const before = [breakerStrength(s, card(s, cleaver)), breakerStrength(s, card(s, tv))];
    rig(s, P.k2cp, 'programs');
    expect(breakerStrength(s, card(s, cleaver))).toBe(before[0] + 2);
    expect(breakerStrength(s, card(s, tv))).toBe(before[1]);
  });

  it('33091 World Tree trashes another installed card on the first successful run to install one of the same type 3 cheaper', () => {
    let s = newGame();
    rig(s, P.worldTree, 'programs');
    const old = rig(s, SG.telework, 'resources');
    const found = createCardInstance(s, SG.smartware);
    s.runner.stack.push(found);
    emptyHQ(s);
    s = cont(run(s, 'archives'));
    s = skipTo(s, P.worldTree);
    s = pick(s, [old]);
    expect(inHeap(s, old)).toBe(true);
    s = pick(s, [found.instanceId]);
    expect(installed(s, found.instanceId)).toBe(true);
  });

  it('33094 Matryoshka hosts copies from the grip and turns one facedown to break X subroutines for X', () => {
    let s = newGame();
    installIceForTest(s, SG.palisade, 'hq');
    const m = rig(s, P.matryoshka, 'programs');
    giveCard(s, 'runner', P.matryoshka);
    startRunnerTurn(s);
    s = useAbility(s, 'runner', m, 0);
    const copy = candidates(s)[0];
    s = pick(s, [copy]);
    expect(card(s, m).hostedCards?.map(c => c.instanceId)).toEqual([copy]);
    s.runner.credits = 20;
    s = cont(run(s, 'hq'));
    s = structuredClone(s);
    s = useAbility(s, 'runner', m, 1);
    s = choose(s, '1');
    expect(s.activeRun?.encounter?.broken.every(Boolean)).toBe(true);
    expect(card(s, m).hostedCards?.[0].tokens.facedown).toBe(1);
  });

  // Rules 1.15.1 (Cleaver's example: the subroutines a break ability breaks are its targets, chosen by its controller) and
  // 9.8.6 (only unbroken subroutines): X = 1 on Whitespace breaks the subroutine the Runner picks, not the first
  it('33094 Matryoshka breaks the X subroutines the Runner chooses (rules 1.15.1, 9.8.6)', () => {
    let s = newGame();
    installIceForTest(s, '30074', 'hq'); // Whitespace: lose 3 credits; end the run if 6 credits or less
    const m = rig(s, P.matryoshka, 'programs');
    giveCard(s, 'runner', P.matryoshka);
    startRunnerTurn(s);
    s = useAbility(s, 'runner', m, 0);
    s = pick(s, [candidates(s)[0]]);
    s.runner.credits = 20;
    s = cont(run(s, 'hq'));
    s = structuredClone(s);
    s = useAbility(s, 'runner', m, 1);
    s = choose(s, '1');
    const p = s.pendingPrompts[0];
    expect(p?.kind === 'effect_choice' && p.options.map(o => o.id)).toEqual(['0', '1']);
    s = choose(s, '1');
    expect(s.activeRun?.encounter?.broken).toEqual([false, true]);
    expect(s.runner.credits).toBe(19);
    expect(card(s, m).hostedCards?.[0].tokens.facedown).toBe(1);
  });
});

describe('Parhelion: Runner resources and identity', () => {
  // Rules 9.8.9: Tsakhia's replacement still counts as a subroutine resolving from that ice
  it('33074 Tsakhia "Bankhar" Gantulga turns the first encounter\'s subroutines on the chosen server into 1 net damage', () => {
    let s = newGame();
    rig(s, P.tsakhia, 'resources');
    installIceForTest(s, SG.palisade, 'hq');
    s = toRunnerTurn(s);
    s = skipTo(s, P.tsakhia);
    s = choose(s, 'hq');
    const grip = s.runner.grip.length;
    s = cont(cont(run(s, 'hq')));
    expect(s.runner.grip.length).toBe(grip - 1);
    expect(s.activeRun).not.toBeNull(); // Palisade's "End the run." was replaced
  });

  it('33082 Asmund Pudlat hosts up to 2 virus or weapon cards and hands one over each turn, then is trashed', () => {
    let s = newGame();
    const virus = createCardInstance(s, SG.tranquilizer);
    const copy = createCardInstance(s, SG.tranquilizer);
    s.runner.stack.push(virus, copy);
    const [s1, a] = runnerInstall(s, P.asmund);
    s = s1;
    // Both copies are offered, but not together (rules 2.1.5)
    expect(s.pendingPrompts[0]).toMatchObject({ differentNames: true, candidateIds: expect.arrayContaining([virus.instanceId, copy.instanceId]) });
    const twoCopies = { type: 'RESOLVE_PROMPT' as const, player: 'runner' as const, promptId: s.pendingPrompts[0].id, choice: { kind: 'effect_cards' as const, cardInstanceIds: [virus.instanceId, copy.instanceId] } };
    expect(isLegalAction(s, twoCopies)).toBe(false);
    // An online seat's rebuilt board keeps the rule, so its panel dims the other copy
    expect(stateFromView(viewFor(s, 'runner', newViewIds(), 'g').view).pendingPrompts[0]).toMatchObject({ differentNames: true });
    s = pick(s, [virus.instanceId]);
    expect(card(s, a).hostedCards?.map(c => c.instanceId)).toEqual([virus.instanceId]);
    s = toRunnerTurn(s);
    s = skipTo(s, P.asmund);
    s = pick(s, [virus.instanceId]);
    expect(inGrip(s, virus.instanceId)).toBe(true);
    expect(inHeap(s, a)).toBe(true);
  });

  it('33083 Info Bounty gains 2 the first time each turn a run on the mark ends after breaching it', () => {
    let s = newGame();
    rig(s, P.bounty, 'resources');
    emptyHQ(s);
    s = toRunnerTurn(s);
    const mark = currentMark(s)!;
    s = skipTo(s, 'none');
    const credits = s.runner.credits;
    s = finishBreach(cont(run(s, mark)));
    expect(s.runner.credits).toBe(credits + 2);
  });

  it('33092 Dr. Nuka Vrolyck loads 2 and spends a click and a counter to draw 3', () => {
    let s = newGame();
    const [s1, n] = runnerInstall(s, P.nuka);
    s = s1;
    expect(card(s, n).tokens.power).toBe(2);
    const grip = s.runner.grip.length;
    s = useAbility(s, 'runner', n);
    expect(s.runner.grip.length).toBe(grip + 3);
    expect(card(s, n).tokens.power).toBe(1);
  });

  it('33093 Nova Initiumia allows 1 copy of each card', () => {
    expect(validateDeck({ identity: P.nova, cards: [SG.sureGamble, SG.sureGamble] }).join(' ')).toMatch(/Sure Gamble/);
  });
});

describe('Parhelion: what each seat sees', () => {
  // Rules 9.1.9: Klevetnik's choice is open and resources are faceup, so both seats see that the resource lost its abilities
  it('33116 Klevetnik\'s blank on a resource reaches both views and the rebuilt state, where its ability is not legal', () => {
    const s = newGame();
    startRunnerTurn(s);
    const nuka = rig(s, P.nuka, 'resources');
    card(s, nuka).tokens.power = 2;
    card(s, nuka).losesAbilitiesThroughCorpTurn = s.turnNumber + 1;
    for (const side of ['corp', 'runner'] as const) {
      const view = viewFor(s, side, newViewIds(), 'g').view;
      const shown = view.runner.rig.resources.find(c => c.cardCode === P.nuka)!;
      expect(shown.losesAbilitiesThroughCorpTurn).toBe(s.turnNumber + 1);
      const rebuilt = stateFromView(view);
      const r = rebuilt.runner.rig.resources.find(c => c.cardCode === P.nuka)!;
      expect(r.losesAbilitiesThroughCorpTurn).toBe(s.turnNumber + 1);
      if (side === 'runner') {
        expect(isLegalAction(rebuilt, { type: 'USE_ABILITY', player: 'runner', cardInstanceId: r.instanceId, abilityIndex: 0 })).toBe(false);
        const unblanked = structuredClone(rebuilt);
        delete unblanked.runner.rig.resources.find(c => c.cardCode === P.nuka)!.losesAbilitiesThroughCorpTurn;
        expect(isLegalAction(unblanked, { type: 'USE_ABILITY', player: 'runner', cardInstanceId: r.instanceId, abilityIndex: 0 })).toBe(true);
      }
    }
  });
});

describe('Parhelion: engine review follow-ups', () => {
  const useLegal = (s: GameState, id: string) => isLegalAction(s, { type: 'USE_ABILITY', player: 'runner', cardInstanceId: id, abilityIndex: 0 });

  // Hafrún: "That card's abilities cannot break subroutines" covers every ability of the card, not only interface ones
  it('33108 Hafrún stops Lobisomem\'s counter ability and Botulus too', () => {
    let s = newGame();
    const pal = installIceForTest(s, SG.palisade, 'archives');
    const lob = rig(s, '34090', 'programs');
    card(s, lob).tokens.power = 1;
    const bot = rig(s, '30004', 'programs');
    card(s, bot).hostedOnId = pal;
    card(s, pal).hostedCardIds.push(bot);
    card(s, bot).tokens.virus = 1;
    s.runner.credits = 10;
    s = cont(run(s, 'archives'));
    s = boost(s, lob);
    expect(useLegal(s, lob)).toBe(true);
    expect(useLegal(s, bot)).toBe(true);
    s = structuredClone(s);
    setRunFlag(s.activeRun!, cannotBreakKey(lob));
    setRunFlag(s.activeRun!, cannotBreakKey(bot));
    expect(useLegal(s, lob)).toBe(false);
    expect(useLegal(s, bot)).toBe(false);
  });

  // Rules 9.8.9: during Tsakhia's encounter every subroutine the Corp resolves is replaced, ZATO City Grid's included
  it('33074 Tsakhia also replaces the subroutine ZATO City Grid resolves', () => {
    let s = newGame();
    rig(s, P.tsakhia, 'resources');
    installCorpForTest(s, '33127', 'remote-1', true);
    installIceForTest(s, SG.palisade, 'remote-1');
    s = toRunnerTurn(s);
    s = skipTo(s, P.tsakhia);
    s = choose(s, 'remote-1');
    const grip = s.runner.grip.length;
    s = cont(run(s, 'remote-1'));
    s = skipTo(s, '33127');
    expect(source(s)).toMatchObject({ cardCode: '33127', step: 'sub' });
    s = choose(s, '0');
    expect(s.runner.grip.length).toBe(grip - 1);
    expect(s.activeRun).not.toBeNull();
  });

  // Rules 1.12.1-2: a card that leaves play is a new object, so Klevetnik's lasting effect ends
  it('33116 Klevetnik\'s blank ends when the resource is uninstalled', () => {
    const s = newGame();
    const res = rig(s, P.nuka, 'resources');
    card(s, res).losesAbilitiesThroughCorpTurn = s.turnNumber + 1;
    uninstallRunnerCard(s, card(s, res), 'grip');
    expect(card(s, res).losesAbilitiesThroughCorpTurn).toBeUndefined();
  });

  // Rules 9.1.8d, 9.1.9a: Reverb's own rez discount works while unrezzed, but not once Hush took its abilities
  it('33071 Hush removes Reverb\'s own rez discount', () => {
    let s = newGame();
    const reverb = installIceForTest(s, '36029', 'hq', false);
    installIceForTest(s, SG.palisade, 'rd', false);
    expect(rezCost(s, card(s, reverb))).toBe(3);
    [s] = runnerInstall(s, P.hush, reverb);
    expect(rezCost(s, card(s, reverb))).toBe(4);
  });
});
