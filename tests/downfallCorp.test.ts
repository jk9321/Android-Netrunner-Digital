import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, findCardAnywhere, GameState, isLegalAction, newViewIds, viewFor } from '../src/core';
import { getCardScript } from '../src/core/scripts';
import { counters } from '../src/core/engine/cardEffects';
import { trashInstalledRunnerCard } from '../src/core/engine/damage';
import { RunFlag, runFlagOf } from '../src/core/engine/flags';
import { iceStrength } from '../src/core/engine/ice';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, passTurn, play, rezForTest, run, scoreForTest, setIdentity, startRunnerTurn, useAbility } from './helpers';

const D = {
  mirror: '26031', architect: '26032', calvin: '26033', nano: '26034', hagen: '26035', fully: '26036', rlc: '26037', coldSite: '26038',
  hyoubu: '26039', yagi: '26040', sting: '26041', php: '26042', storgotic: '26043', saisentan: '26044', completeImage: '26045',
  letheia: '26046', remastered: '26047', dailyQuest: '26048', tiered: '26049', congrats: '26050', lootBox: '26051', focus: '26052',
  gameOver: '26053', dropRates: '26054', divested: '26055', sds: '26056', roughneck: '26057', afshar: '26058', sandstone: '26059',
  trebuchet: '26060', secure: '26061', reduced: '26062', audit: '26063', csr: '26064', rime: '26065',
};
const SG = { offworld: '30067', palisade: '30072', hedgeFund: '30075', nico: '30037', cleaver: '30006', fermenter: '30007', loup: '30001', telework: '30027', smartware: '30033', sureGamble: '30030' };

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const trashAccessed = (s: GameState) => keepGoing(answer(s, { kind: 'access_trash', trash: true }));
const psi = (s: GameState, corp: number, runner: number) => choose(choose(s, String(corp)), String(runner));
const prompt = (s: GameState) => s.pendingPrompts[0];
const source = (s: GameState) => {
  const p = prompt(s);
  return p && 'source' in p ? p.source : undefined;
};
const candidates = (s: GameState) => (prompt(s) as { candidateIds: string[] }).candidateIds;
const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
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
  s.corp.credits += 20;
  return [play(s, 'corp', id), id];
}
/** Ends the Runner's turn and starts the Corp's (through the pre-turn paid window). */
function toCorpTurn(s: GameState): GameState {
  startRunnerTurn(s);
  s = passTurn(s);
  if (s.turnStep?.kind === 'corp_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'corp' }));
  return s;
}
/** Puts a card straight into the Runner's rig (test setup). */
function rig(s: GameState, code: string, kind: 'programs' | 'resources' | 'hardware' = 'programs'): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[kind].push(c);
  return c.instanceId;
}
/** Replaces the Runner's grip with new copies of a card (test setup). */
function gripOf(s: GameState, code: string, n: number): void {
  s.runner.grip.splice(0);
  for (let i = 0; i < n; i++) giveCard(s, 'runner', code);
}
const approachAndRez = (s: GameState, server: string, iceId: string) => rezForTest(run(s, server), iceId);
/** Lets the encountered ice's subroutines fire (continue with nothing broken). */
const fire = (s: GameState) => cont(s);

describe('Downfall: Corp identities', () => {
  it('26031 MirrorMorph: three different first actions may gain [click] (or 1 [credit]); a repeated action does not', () => {
    let s = newGame();
    setIdentity(s, 'corp', D.mirror);
    corpTurn(s);
    s = executeAction(s, { type: 'GAIN_CREDIT', player: 'corp' });
    s = executeAction(s, { type: 'DRAW_CARD', player: 'corp' });
    const repeat = executeAction(structuredClone(s), { type: 'GAIN_CREDIT', player: 'corp' });
    expect(repeat.pendingPrompts.length).toBe(0);
    s.corp.credits += 10;
    s = play(s, 'corp', giveCard(s, 'corp', SG.hedgeFund));
    expect(source(s)).toMatchObject({ cardCode: D.mirror, step: 'reward' });
    s = choose(s, 'click');
    expect(s.corp.clicks).toBe(1);
  });

  it('26039 Hyoubu Institute reveals the top of the stack for [click] and gains 1 [credit] the first time each turn it reveals', () => {
    let s = newGame();
    setIdentity(s, 'corp', D.hyoubu);
    corpTurn(s);
    const id = s.corp.identity.instanceId;
    s = useAbility(s, 'corp', id);
    expect(source(s)).toMatchObject({ cardCode: D.hyoubu, step: 'reveal' });
    const credits = s.corp.credits;
    s = choose(s, 'stack');
    expect(s.corp.credits).toBe(credits + 1);
    s = choose(useAbility(s, 'corp', id), 'grip');
    expect(s.corp.credits).toBe(credits + 1);
  });

  it('26039 Hyoubu Institute also gains on a reveal by an older Corp card (Peer Review)', () => {
    let s = newGame();
    setIdentity(s, 'corp', D.hyoubu);
    const hidden = createCardInstance(s, SG.hedgeFund);
    s.corp.hq = [hidden, createCardInstance(s, SG.hedgeFund)];
    const credits = s.corp.credits + 20;
    [s] = playCorp(s, '35055', 1);
    s = pick(s, [hidden.instanceId]);
    expect(s.corp.credits).toBe(credits - 4 + 7 + 1);
  });
});

describe('Downfall: Corp agendas', () => {
  it('26032 Architect Deployment Test may install and rez 1 of the top 5 cards of R&D, ignoring all costs', () => {
    let s = newGame();
    const ice = createCardInstance(s, D.hagen);
    s.corp.rd.unshift(ice);
    s.corp.credits = 0;
    s = scoreForTest(s, D.architect);
    expect(source(s)).toMatchObject({ cardCode: D.architect, step: 'pick' });
    s = pick(s, [ice.instanceId]);
    s = choose(s, 'hq');
    expect(s.corp.servers.hq.ice.some(c => c.instanceId === ice.instanceId)).toBe(true);
    expect(card(s, ice.instanceId).isRezzed).toBe(true);
    expect(s.corp.credits).toBe(0);
  });

  it('26040 Project Yagi-Uda gets an agenda counter per advancement past 3, spent during a run to swap a card from HQ; the Runner may jack out', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, D.yagi, 'remote-1');
    card(s, id).advancementCounters = 5;
    s = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id });
    expect(counters(card(s, id), 'agenda')).toBe(2);
    const outer = installIceForTest(s, SG.palisade, 'hq');
    const incoming = giveCard(s, 'corp', D.hagen);
    s = run(s, 'hq');
    s = useAbility(s, 'corp', id);
    expect(source(s)).toMatchObject({ cardCode: D.yagi, step: 'out' });
    s = pick(s, [outer]);
    s = pick(s, [incoming]);
    expect(s.corp.servers.hq.ice.map(c => c.instanceId)).toEqual([incoming]);
    expect(s.corp.hq.some(c => c.instanceId === outer)).toBe(true);
    expect(source(s)).toMatchObject({ cardCode: D.yagi, step: 'jack' });
    s = choose(s, 'yes');
    expect(s.activeRun).toBeNull();
    expect(counters(card(s, id), 'agenda')).toBe(1);
  });

  it('26040 Project Yagi-Uda swapping out the encountered ice: the incoming ice is not passed (rules 6.2.7c, 8.5.10)', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, D.yagi, 'remote-1');
    card(s, id).advancementCounters = 5;
    s = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id });
    const outer = installIceForTest(s, SG.palisade, 'hq');
    installIceForTest(s, SG.palisade, 'rd');
    const incoming = giveCard(s, 'corp', SG.palisade);
    rig(s, '36023'); // Sipa: may act the first time each turn the Runner passes an ice
    s = run(s, 'hq');
    for (let i = 0; i < 4 && s.activeRun?.phase !== 'encounter_ice'; i++) s = cont(s);
    s = structuredClone(s);
    const enc = s.activeRun!.encounter!;
    enc.fullyBroken = true;
    enc.broken = enc.broken.map(() => true);
    s = useAbility(s, 'corp', id);
    s = pick(s, [outer]);
    s = pick(s, [incoming]);
    s = choose(s, 'no');
    for (let i = 0; i < 4 && s.activeRun; i++) {
      expect(source(s)).not.toMatchObject({ cardCode: '36023' });
      s = cont(s);
    }
  });

  it('26040 Project Yagi-Uda only offers upgrades the root may hold (rules 8.5.12; 3.6.5e: 1 region per server)', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, D.yagi, 'remote-1');
    card(s, id).advancementCounters = 5;
    s = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id });
    emptyHQ(s);
    const region = installCorpForTest(s, '33102', 'remote-2', true); // Djupstad Grid (region)
    const asset = installCorpForTest(s, SG.nico, 'remote-2', true);
    const otherRegion = giveCard(s, 'corp', '33111'); // Nanisivik Grid (region)
    giveCard(s, 'corp', '36045'); // The Red Room: central servers only
    s = run(s, 'remote-2');
    s = useAbility(s, 'corp', id);
    // Nothing in HQ may replace the asset: a second region is not allowed beside Djupstad Grid
    expect(candidates(s)).toEqual([region]);
    expect(candidates(s)).not.toContain(asset);
    s = pick(s, [region]);
    expect(candidates(s)).toEqual([otherRegion]);
  });

  it('26041 Sting! does 1 net damage plus 1 per Sting! in the other score area', () => {
    let s = newGame();
    s.runner.scoreArea.push(createCardInstance(s, D.sting));
    const grip = s.runner.grip.length;
    s = scoreForTest(s, D.sting);
    expect(s.runner.grip.length).toBe(grip - 2);
  });

  it('26047 Remastered Edition gets 1 agenda counter, spent to place 1 advancement counter on an installed card', () => {
    let s = newGame();
    const target = installCorpForTest(s, SG.nico, 'remote-1');
    s = scoreForTest(s, D.remastered);
    const id = s.corp.scoreArea.find(c => c.cardCode === D.remastered)!.instanceId;
    expect(counters(card(s, id), 'agenda')).toBe(1);
    s = useAbility(s, 'corp', id);
    expect(source(s)).toMatchObject({ cardCode: D.remastered, step: 'place' });
    s = pick(s, [target]);
    expect(card(s, target).advancementCounters).toBe(1);
  });

  it('26055 Divested Trust may be forfeited when the Runner steals another agenda, to gain 5 [credit] and add it to HQ', () => {
    let s = newGame();
    emptyHQ(s);
    const trust = createCardInstance(s, D.divested);
    s.corp.scoreArea.push(trust);
    s.corp.score = 1;
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    s = cont(run(s, 'remote-1'));
    expect(source(s)).toMatchObject({ cardCode: D.divested, step: 'forfeit' });
    const credits = s.corp.credits;
    s = choose(s, 'yes');
    expect(s.corp.credits).toBe(credits + 5);
    expect(s.corp.hq.some(c => c.instanceId === agenda)).toBe(true);
    expect(s.runner.score).toBe(0);
    expect(s.corp.scoreArea.some(c => c.instanceId === trust.instanceId)).toBe(false);
  });

  it('26056 SDS Drone Deployment costs an installed program to steal, and trashes 1 when scored', () => {
    let s = newGame();
    emptyHQ(s);
    const program = rig(s, SG.cleaver);
    const id = installCorpForTest(s, D.sds, 'remote-1');
    s = cont(run(s, 'remote-1'));
    expect(s.pendingPrompts[0]).toMatchObject({ kind: 'effect_choice', side: 'runner' });
    s = choose(s, 'steal');
    expect(candidates(s)).toEqual([program]);
    s = pick(s, [program]);
    expect(s.runner.scoreArea.some(c => c.instanceId === id)).toBe(true);
    expect(s.runner.rig.programs.length).toBe(0);
    let t = newGame();
    const other = rig(t, SG.fermenter);
    t = scoreForTest(t, D.sds);
    expect(source(t)).toMatchObject({ cardCode: D.sds, step: 'trash' });
    t = pick(t, [other]);
    expect(t.runner.rig.programs.length).toBe(0);
  });

  it('26063 Vulnerability Audit cannot be scored the turn it was installed', () => {
    let s = newGame();
    corpTurn(s);
    const id = giveCard(s, 'corp', D.audit);
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, asNewRemote: true });
    card(s, id).advancementCounters = 4;
    expect(isLegalAction(structuredClone(s), { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id })).toBe(false);
    const old = installCorpForTest(s, D.audit, 'remote-9');
    card(s, old).advancementCounters = 4;
    expect(isLegalAction(structuredClone(s), { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: old })).toBe(true);
  });
});

describe('Downfall: Corp assets', () => {
  it('26033 Calvin B4L3Y draws 2 once per turn, and may draw 2 when the Runner trashes it', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, D.calvin, 'remote-1', true);
    const hq = s.corp.hq.length;
    s = useAbility(s, 'corp', id);
    expect(s.corp.hq.length).toBe(hq + 2);
    expect(isLegalAction(structuredClone(s), { type: 'USE_ABILITY', player: 'corp', cardInstanceId: id, abilityIndex: 0 })).toBe(false);
    s.runner.credits = 10;
    s = trashAccessed(cont(run(s, 'remote-1')));
    expect(source(s)).toMatchObject({ cardCode: D.calvin, step: 'take' });
    s = choose(s, 'yes');
    expect(s.corp.hq.length).toBe(hq + 4);
  });

  it('26034 Nanoetching Matrix gains 2 once per turn, and may gain 2 when the Runner trashes it', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, D.nano, 'remote-1', true);
    const credits = s.corp.credits;
    s = useAbility(s, 'corp', id);
    expect(s.corp.credits).toBe(credits + 2);
    s.runner.credits = 10;
    s = trashAccessed(cont(run(s, 'remote-1')));
    s = choose(s, 'yes');
    expect(s.corp.credits).toBe(credits + 4);
  });

  it('26042 Public Health Portal reveals the top of R&D and gains 2 [credit] when the Corp turn begins', () => {
    let s = newGame();
    installCorpForTest(s, D.php, 'remote-1', true);
    const credits = s.corp.credits;
    s = toCorpTurn(s);
    expect(s.corp.credits).toBe(credits + 2);
    expect(s.log.some(l => l.message.includes('Public Health Portal: Corp revealed'))).toBe(true);
  });

  it('26043 Storgotic Resonator gets 1 power counter the first time each turn the Corp trashes a card of the Runner faction; spent for 1 net damage', () => {
    let s = newGame();
    setIdentity(s, 'runner', SG.loup);
    corpTurn(s);
    const id = installCorpForTest(s, D.storgotic, 'remote-1', true);
    const a = rig(s, SG.cleaver);
    const b = rig(s, SG.fermenter);
    trashInstalledRunnerCard(s, s.runner.rig.programs.find(c => c.instanceId === a)!);
    trashInstalledRunnerCard(s, s.runner.rig.programs.find(c => c.instanceId === b)!);
    expect(counters(card(s, id), 'power')).toBe(1);
    const grip = s.runner.grip.length;
    s = useAbility(s, 'corp', id);
    expect(s.runner.grip.length).toBe(grip - 1);
  });

  it('26048 Daily Quest: rez only in the Corp action phase; a successful run on it gives the Runner 2, none last turn gives the Corp 3', () => {
    let s = newGame();
    emptyHQ(s);
    const off = installCorpForTest(s, D.dailyQuest, 'remote-2');
    startRunnerTurn(s);
    expect(isLegalAction(structuredClone(s), { type: 'REZ_CARD', player: 'corp', cardInstanceId: off })).toBe(false);
    installCorpForTest(s, D.dailyQuest, 'remote-1', true);
    const runner = s.runner.credits;
    s = cont(run(s, 'remote-1'));
    expect(s.runner.credits).toBe(runner + 2);
    let t = newGame();
    installCorpForTest(t, D.dailyQuest, 'remote-1', true);
    const corp = t.corp.credits;
    t = toCorpTurn(t);
    expect(t.corp.credits).toBe(corp + 3);
  });

  it('26048 Daily Quest: its action-phase rez still needs the 1 [credit] rez cost (rules 1.16.1; nightly fuzz 2026-12-11, seed 2079801108)', () => {
    const s = newGame();
    const dq = installCorpForTest(s, D.dailyQuest, 'remote-1');
    s.corp.credits = 0;
    expect(isLegalAction(structuredClone(s), { type: 'REZ_CARD', player: 'corp', cardInstanceId: dq })).toBe(false);
    s.corp.credits = 1;
    expect(isLegalAction(structuredClone(s), { type: 'REZ_CARD', player: 'corp', cardInstanceId: dq })).toBe(true);
  });

  it('26049 Tiered Subscription gains 1 [credit] the first time each turn a run begins', () => {
    let s = newGame();
    installCorpForTest(s, D.tiered, 'remote-1', true);
    const credits = s.corp.credits;
    s = cont(run(s, 'archives'));
    expect(s.activeRun).toBeNull();
    s = cont(run(s, 'archives'));
    expect(s.corp.credits).toBe(credits + 1);
  });

  it('26057 Roughneck Repair Squad gains 6 [credit] for [click][click][click] and may remove 1 bad publicity', () => {
    let s = newGame();
    corpTurn(s);
    s.corp.badPublicity = 1;
    const id = installCorpForTest(s, D.roughneck, 'remote-1', true);
    const credits = s.corp.credits;
    s = useAbility(s, 'corp', id);
    expect(s.corp.credits).toBe(credits + 6);
    expect(s.corp.clicks).toBe(0);
    s = choose(s, 'yes');
    expect(s.corp.badPublicity).toBe(0);
  });

  it('26064 CSR Campaign may draw 1 card when the Corp turn begins', () => {
    let s = newGame();
    installCorpForTest(s, D.csr, 'remote-1', true);
    s = toCorpTurn(s);
    expect(source(s)).toMatchObject({ cardCode: D.csr, step: 'draw' });
    const no = choose(structuredClone(s), 'no');
    s = choose(s, 'yes');
    expect(s.corp.hq.length).toBe(no.corp.hq.length + 1);
  });
});

describe('Downfall: Corp upgrades', () => {
  it('26038 Cold Site Server: each power counter adds [click] and 1 [credit] to run its server; cleared when the Corp turn begins', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, D.coldSite, 'remote-1', true);
    s = useAbility(s, 'corp', id);
    expect(counters(card(s, id), 'power')).toBe(1);
    const t = structuredClone(s);
    startRunnerTurn(s);
    s.runner.credits = 5;
    s = run(s, 'remote-1');
    expect(s.runner.clicks).toBe(2);
    expect(s.runner.credits).toBe(4);
    const u = toCorpTurn(t);
    expect(counters(card(u, id), 'power')).toBe(0);
  });

  it('26046 Letheia Nisei plays a psi game on approach; on different bids it may be trashed to move the Runner outermost, who may jack out', () => {
    let s = newGame();
    emptyHQ(s);
    installIceForTest(s, SG.palisade, 'remote-1', false);
    const id = installCorpForTest(s, D.letheia, 'remote-1', true);
    s = run(s, 'remote-1');
    s = cont(cont(s));
    expect(source(s)).toMatchObject({ cardCode: D.letheia });
    // The Corp's bid stays out of every signal until both bids are in (rules 10.14.2)
    const midway = choose(s, '0');
    expect((midway.signals ?? []).filter(sg => sg.type === 'psi')).toEqual([expect.objectContaining({ stage: 'start', sourceCode: D.letheia })]);
    expect(JSON.stringify(viewFor(midway, 'runner', newViewIds(), 'g').view.signals)).not.toMatch(/corpBid/);
    s = psi(s, 0, 1);
    expect((s.signals ?? []).filter(sg => sg.type === 'psi')).toMatchObject([
      { stage: 'start', sourceCode: D.letheia, sourceId: id },
      { stage: 'resolve', sourceCode: D.letheia, sourceId: id, corpBid: 0, runnerBid: 1, match: false },
    ]);
    expect(source(s)).toMatchObject({ cardCode: D.letheia, step: 'trash' });
    s = choose(s, 'yes');
    expect(s.corp.servers['remote-1'].root.some(c => c.instanceId === id)).toBe(false);
    expect(source(s)).toMatchObject({ cardCode: D.letheia, step: 'jack' });
    s = choose(s, 'yes');
    expect(s.activeRun).toBeNull();
  });

  it('26054 Increased Drop Rates: on access the Runner takes 1 tag or the Corp removes 1 bad publicity', () => {
    let s = newGame();
    emptyHQ(s);
    s.corp.badPublicity = 1;
    installCorpForTest(s, D.dropRates, 'remote-1');
    s = cont(run(s, 'remote-1'));
    expect(source(s)).toMatchObject({ cardCode: D.dropRates, step: 'tag' });
    const t = choose(structuredClone(s), 'tag');
    expect(t.runner.tags).toBe(1);
    s = choose(s, 'bp');
    expect(s.corp.badPublicity).toBe(0);
  });

  it('26062 Reduced Service: pay up to 4 on rez for power counters; each adds 2 [credit] to run its server; a central success removes 1', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, D.reduced, 'remote-1');
    s = rezForTest(s, id);
    expect(source(s)).toMatchObject({ cardCode: D.reduced, step: 'pay' });
    s = choose(s, '2');
    expect(counters(card(s, id), 'power')).toBe(2);
    startRunnerTurn(s);
    s.runner.credits = 10;
    const t = run(structuredClone(s), 'remote-1');
    expect(t.runner.credits).toBe(6);
    s = cont(run(s, 'archives'));
    expect(counters(card(s, id), 'power')).toBe(1);
  });
});

describe('Downfall: Corp ice', () => {
  it('26035 Hagen gets -1 strength per installed icebreaker and trashes a program that is not a decoder, fracter or killer', () => {
    let s = newGame();
    const hagen = installIceForTest(s, D.hagen, 'hq');
    expect(iceStrength(s, card(s, hagen))).toBe(6);
    rig(s, SG.cleaver);
    const virus = rig(s, SG.fermenter);
    expect(iceStrength(s, card(s, hagen))).toBe(5);
    s = fire(cont(run(s, 'hq')));
    expect(source(s)).toMatchObject({ cardCode: D.hagen, step: 'trash' });
    expect(candidates(s)).toEqual([virus]);
    s = pick(s, [virus]);
    expect(s.runner.rig.programs.length).toBe(1);
    expect(s.activeRun).toBeNull();
  });

  it('26044 Saisentan: each card of the chosen type its net damage trashes does 1 more net damage', () => {
    let s = newGame();
    installIceForTest(s, D.saisentan, 'hq');
    gripOf(s, SG.cleaver, 10);
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: D.saisentan, step: 'type' });
    s = fire(choose(s, 'program'));
    expect(s.runner.grip.length).toBe(4);
  });

  it('26050 Congratulations!: its subroutine gains the Corp 2 and the Runner 1; passing it gains the Corp 1', () => {
    let s = newGame();
    installIceForTest(s, D.congrats, 'hq');
    s = cont(run(s, 'hq'));
    const corp = s.corp.credits;
    const runner = s.runner.credits;
    s = fire(s);
    expect(s.runner.credits).toBe(runner + 1);
    expect(s.corp.credits).toBe(corp + 3);
  });

  it('26051 Loot Box ends the run unless the Runner pays 2, then adds a top-3 stack card to the grip for its cost and trashes itself', () => {
    let s = newGame();
    const box = installIceForTest(s, D.lootBox, 'hq');
    const gamble = createCardInstance(s, SG.sureGamble);
    s.runner.stack.unshift(gamble);
    s.runner.credits = 5;
    s = fire(cont(run(s, 'hq')));
    expect(source(s)).toMatchObject({ cardCode: D.lootBox, step: 'pay' });
    s = choose(s, 'pay');
    expect(s.runner.credits).toBe(3);
    expect(source(s)).toMatchObject({ cardCode: D.lootBox, step: 'pick' });
    const corp = s.corp.credits;
    s = pick(s, [gamble.instanceId]);
    expect(s.runner.grip.some(c => c.instanceId === gamble.instanceId)).toBe(true);
    expect(s.corp.credits).toBe(corp + 5);
    expect(s.corp.servers.hq.ice.some(c => c.instanceId === box)).toBe(false);
  });

  it('26058 Afshar: protecting HQ, only 1 printed subroutine can be broken each encounter', () => {
    let s = newGame();
    const afshar = installIceForTest(s, D.afshar, 'hq');
    const other = installIceForTest(s, D.afshar, 'rd');
    s = cont(run(s, 'hq'));
    const restrict = getCardScript(D.afshar)!.ice!.breakRestriction!;
    const breaker = createCardInstance(s, SG.cleaver);
    expect(restrict(s, card(s, afshar), breaker, [0, 1])).toMatch(/Only 1/);
    expect(restrict(s, card(s, afshar), breaker, [0])).toBeNull();
    expect(restrict(s, card(s, other), breaker, [0, 1])).toBeNull();
    s.runner.credits = 5;
    s = fire(s);
    expect(s.runner.credits).toBe(3);
    expect(s.activeRun).toBeNull();
  });

  it('26059 Sandstone gets a virus counter on each encounter and -1 strength per virus counter', () => {
    let s = newGame();
    const id = installIceForTest(s, D.sandstone, 'hq');
    s = cont(run(s, 'hq'));
    expect(counters(card(s, id), 'virus')).toBe(1);
    expect(iceStrength(s, card(s, id))).toBe(5);
  });

  it('26060 Trebuchet takes 1 bad publicity on rez, trashes an installed Runner card, and its Trace[6] stops stealing and trashing for the run', () => {
    let s = newGame();
    const id = installIceForTest(s, D.trebuchet, 'hq', false);
    const program = rig(s, SG.cleaver);
    s.corp.credits = 10;
    s = approachAndRez(s, 'hq', id);
    expect(s.corp.badPublicity).toBe(1);
    s = fire(cont(s));
    expect(source(s)).toMatchObject({ cardCode: D.trebuchet, step: 'trash' });
    s = pick(s, [program]);
    expect(source(s)?.step).toBe('trace-corp:trace');
    s = choose(s, '0');
    expect(source(s)?.step).toBe('trace-runner:trace');
    s = answer(s, { kind: 'effect_choice', optionId: '0' });
    expect(runFlagOf(s.activeRun!, RunFlag.cannotStealOrTrash)).toBeTruthy();
    const traces = (s.signals ?? []).filter(sg => sg.type === 'trace');
    expect(traces).toMatchObject([
      { stage: 'start', sourceCode: D.trebuchet, sourceId: id, base: 6 },
      { stage: 'boost', sourceCode: D.trebuchet, sourceId: id, base: 6, strength: 6 },
      { stage: 'resolve', sourceCode: D.trebuchet, sourceId: id, base: 6, strength: 6, link: 0, success: true },
    ]);
    // Both seats see the trace on rezzed ice, with the ice's id in their own view ids
    for (const side of ['corp', 'runner'] as const) {
      const { view } = viewFor(s, side, newViewIds(), 'g');
      const seen = view.signals!.filter(sg => sg.type === 'trace');
      expect(seen.map(sg => sg.type === 'trace' && sg.sourceId), side).toEqual([view.corp.servers.hq.ice[0].instanceId, view.corp.servers.hq.ice[0].instanceId, view.corp.servers.hq.ice[0].instanceId]);
    }
  });

  it('26065 Rime gives +1 strength to ice on its server and can be rezzed during runs on it when non-ice cards could be', () => {
    let s = newGame();
    const rime = installIceForTest(s, D.rime, 'hq', false);
    const palisade = installIceForTest(s, SG.palisade, 'hq');
    const base = iceStrength(s, card(s, palisade));
    s = run(s, 'hq');
    expect(s.activeRun?.encounter).toBeFalsy();
    s = rezForTest(s, rime);
    expect(card(s, rime).isRezzed).toBe(true);
    expect(iceStrength(s, card(s, palisade))).toBe(base + 1);
  });
});

describe('Downfall: Corp operations', () => {
  it('26036 Fully Operational gains 2 or draws 2, once more per iced remote with a card in its root', () => {
    let s = newGame();
    installCorpForTest(s, SG.nico, 'remote-1');
    installIceForTest(s, SG.palisade, 'remote-1');
    [s] = playCorp(s, D.fully);
    expect(source(s)).toMatchObject({ cardCode: D.fully, step: 'pick' });
    const credits = s.corp.credits;
    const hq = s.corp.hq.length;
    s = choose(choose(s, 'credits'), 'draw');
    expect(s.corp.credits).toBe(credits + 2);
    expect(s.corp.hq.length).toBe(hq + 2);
    expect(s.pendingPrompts.length).toBe(0);
  });

  it('26036 Fully Operational counts only remotes with both ice and a root card, plus the base resolution (issue #87)', () => {
    // Issue #87 board: one iced remote with a card, two unprotected remotes: 2 resolutions, not 0 or 3.
    const s = newGame();
    const live = () => getCardScript(D.fully)!.liveValue!(s, createCardInstance(s, D.fully));
    expect(live()).toBe('1 time: once + 0 remotes with ice and a card in its root');
    installCorpForTest(s, SG.nico, 'remote-1');
    installIceForTest(s, SG.palisade, 'remote-1');
    installCorpForTest(s, SG.offworld, 'remote-2');
    installCorpForTest(s, SG.hedgeFund, 'remote-3');
    installIceForTest(s, SG.palisade, 'remote-4');
    expect(live()).toBe('2 times: once + 1 remote with ice and a card in its root');
  });

  it('26037 Red Level Clearance resolves 2 different options', () => {
    let s = newGame();
    [s] = playCorp(s, D.rlc);
    const credits = s.corp.credits;
    s = choose(s, 'click');
    expect((prompt(s) as { options: { id: string }[] }).options.map(o => o.id)).not.toContain('click');
    s = choose(s, 'credits');
    expect(s.corp.clicks).toBe(3);
    expect(s.corp.credits).toBe(credits + 2);
    expect(s.pendingPrompts.length).toBe(0);
  });

  it('26045 Complete Image: name a card, 1 net damage, repeat while it trashes the named card; ends the action phase', () => {
    let s = newGame();
    corpTurn(s);
    const blocked = giveCard(s, 'corp', D.completeImage);
    s.corp.credits += 10;
    expect(isLegalAction(structuredClone(s), { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: blocked })).toBe(false);
    s.runner.score = 3;
    s.runnerLastTurnRuns = [{ server: 'hq', successful: true }];
    gripOf(s, SG.sureGamble, 3);
    [s] = playCorp(s, D.completeImage);
    expect(source(s)).toMatchObject({ cardCode: D.completeImage, step: 'name' });
    s = choose(s, 'Sure Gamble');
    s = choose(s, 'Sure Gamble');
    expect(s.runner.grip.length).toBe(1);
    expect(source(s)).toMatchObject({ cardCode: D.completeImage, step: 'name' });
    expect(s.corp.clicks).toBe(0);
  });

  it('26052 Focus Group: choose a type, reveal the grip, pay X to place X advancement counters', () => {
    let s = newGame();
    s.runnerLastTurnRuns = [{ server: 'hq', successful: true }];
    gripOf(s, SG.sureGamble, 2);
    const target = installCorpForTest(s, SG.offworld, 'remote-1');
    [s] = playCorp(s, D.focus);
    s = choose(s, 'event');
    expect(source(s)).toMatchObject({ cardCode: D.focus, step: 'x' });
    const credits = s.corp.credits;
    s = pick(choose(s, '2'), [target]);
    expect(card(s, target).advancementCounters).toBe(2);
    expect(s.corp.credits).toBe(credits - 2);
  });

  it('26053 Game Over trashes installed non-icebreakers of a type unless the Runner pays 3 each, and gives 1 bad publicity', () => {
    let s = newGame();
    s.runnerLastTurnStole = true;
    const saved = rig(s, SG.telework, 'resources');
    rig(s, SG.smartware, 'resources');
    s.runner.credits = 4;
    [s] = playCorp(s, D.gameOver);
    s = choose(s, 'resource');
    expect(prompt(s)).toMatchObject({ side: 'runner', max: 1 });
    s = pick(s, [saved]);
    expect(s.runner.rig.resources.map(c => c.instanceId)).toEqual([saved]);
    expect(s.runner.credits).toBe(1);
    expect(s.corp.badPublicity).toBe(1);
  });

  it('26061 Secure and Protect costs an extra [click], finds ice in R&D and installs it protecting a central server for 3 less', () => {
    let s = newGame();
    const ice = createCardInstance(s, D.hagen);
    s.corp.rd.push(ice);
    [s] = playCorp(s, D.secure);
    expect(s.corp.clicks).toBe(1);
    expect(source(s)).toMatchObject({ cardCode: D.secure, step: 'search' });
    s = pick(s, [ice.instanceId]);
    const options = (prompt(s) as { options: { id: string }[] }).options.map(o => o.id);
    expect(options.every(o => ['hq', 'rd', 'archives'].includes(o))).toBe(true);
    const credits = s.corp.credits;
    s = choose(s, 'rd');
    expect(s.corp.servers.rd.ice.some(c => c.instanceId === ice.instanceId)).toBe(true);
    expect(s.corp.credits).toBe(credits - (s.corp.servers.rd.ice.length - 1));
  });
});
