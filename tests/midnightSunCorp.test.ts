import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, findCardAnywhere, GameState, isLegalAction, newViewIds, viewFor } from '../src/core';
import { stateFromView } from '../src/core/view/reconstruct';
import { advancementRequirement, counters, rezCost, trashInstalledCard, turnFlag, TurnFlag } from '../src/core/engine/cardEffects';
import { noteArchived } from '../src/core/engine/helpers';
import { breakBlocker, iceStrength, iceSubroutines } from '../src/core/engine/ice';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, passTurn, play, rezForTest, run, scoreForTest, setIdentity, startRunnerTurn, useAbility } from './helpers';

const M = {
  elivagar: '33031', midnight3: '33032', refuge: '33033', trieste: '33034', echo: '33035', hakarl: '33036', wave: '33037',
  bigDeal: '33038', blood: '33039', regenesis: '33040', bladderwort: '33041', moonPool: '33042', anemone: '33043',
  bathynomus: '33044', ivik: '33045', mitosis: '33046', mavirus: '33047', pravdivost: '33048', cryptocrash: '33049',
  chekist: '33050', drago: '33051', vig: '33052', mestnichestvo: '33053', vasilisa: '33054', backroom: '33055',
  vlad: '33056', ob: '33057', azef: '33058', svyatogor: '33059', envelopment: '33060', maskirovka: '33061',
  stavka: '33062', extract: '33063', mad: '33064', trust: '33065',
};
const SG = { offworld: '30067', palisade: '30072', hedgeFund: '30075', nico: '30037', unity: '30026', telework: '30027', cleaver: '30006' };
const LIB = { heliamphora: '34072' };
const PH = { pulse: '33099' };
/** A bioroid ice. */
const VP_ANSEL = '30038'; // Ansel 1.0 (System Gateway)

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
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
/** Ends the Runner's turn and starts the Corp's (through the pre-turn paid window, rules 5.6.1b). */
function toCorpTurn(s: GameState): GameState {
  startRunnerTurn(s);
  s = passTurn(s);
  if (s.turnStep?.kind === 'corp_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'corp' }));
  return s;
}
/** Puts a program straight into the Runner's rig (test setup). */
function rig(s: GameState, code: string): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig.programs.push(c);
  return c.instanceId;
}
/** Starts a run and rezzes the approached ice. */
const approachAndRez = (s: GameState, server: string, iceId: string) => rezForTest(run(s, server), iceId);
/** Lets the encountered ice's subroutines fire (continue with nothing broken). */
const fire = (s: GameState) => cont(s);

describe('Midnight Sun: Corp agendas', () => {
  it('33031 Élivágar Bifurcation may derez 1 installed card when scored', () => {
    let s = newGame();
    const ice = installIceForTest(s, SG.palisade, 'hq');
    s = scoreForTest(s, M.elivagar);
    expect(source(s)).toMatchObject({ cardCode: M.elivagar, step: 'derez' });
    s = pick(s, [ice]);
    expect(card(s, ice).isRezzed).toBe(false);
  });

  // Rules 5.5.4d: a skipped discard step does not check hand size
  it('33032 Midnight-3 Arcology draws 3 and skips the discard step', () => {
    let s = newGame();
    const hq = s.corp.hq.length;
    s = scoreForTest(s, M.midnight3);
    expect(s.corp.hq.length).toBe(hq + 3);
    expect(turnFlag(s, TurnFlag.skipDiscard)).toBe(1);
    s.corp.clicks = 0;
    s = executeAction(s, { type: 'END_TURN', player: 'corp' });
    expect(s.pendingPrompts.find(p => p.kind === 'discard')).toBeUndefined();
  });

  it('33039 Blood in the Water needs as many advancement counters as the Runner has cards in the grip', () => {
    const s = newGame();
    const id = installCorpForTest(s, M.blood, 'remote-1');
    expect(advancementRequirement(s, card(s, id))).toBe(s.runner.grip.length);
    s.runner.grip.splice(0);
    expect(advancementRequirement(s, card(s, id))).toBe(0);
  });

  it('33040 Regenesis adds a facedown agenda from Archives to the score area, only if no Corp card went to Archives this turn', () => {
    let s = newGame();
    const old = createCardInstance(s, SG.offworld);
    s.corp.archives.faceDown.push(old);
    corpTurn(s);
    const t = structuredClone(s);
    s = scoreForTest(s, M.regenesis);
    expect(source(s)).toMatchObject({ cardCode: M.regenesis, step: 'add' });
    s = pick(s, [old.instanceId]);
    expect(s.corp.scoreArea.some(c => c.instanceId === old.instanceId)).toBe(true);
    expect(s.corp.score).toBe(1 + 2); // Regenesis and Offworld Office
    // A card trashed from HQ this turn turns it off
    let u = t;
    const hqCard = u.corp.hq[0].instanceId;
    u = keepGoing(executeAction(u, { type: 'DRAW_CARD', player: 'corp' }));
    u.corp.archives.faceDown.push(...u.corp.hq.splice(u.corp.hq.findIndex(c => c.instanceId === hqCard), 1));
    noteArchived(u);
    expect(u.turnFlags.corp_cards_archived).toBe(1);
    u = scoreForTest(u, M.regenesis);
    expect(u.pendingPrompts.length).toBe(0);
  });

  it('33049 Artificial Cryptocrash makes the Runner lose 7 [credit] when scored', () => {
    let s = newGame();
    s.runner.credits = 9;
    s = scoreForTest(s, M.cryptocrash);
    expect(s.runner.credits).toBe(2);
  });

  it('33058 Azef Protocol costs trashing another installed card to score, then does 2 meat damage', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, M.azef, 'remote-1');
    card(s, id).advancementCounters = 3;
    expect(isLegalAction(structuredClone(s), { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id })).toBe(false);
    const other = installCorpForTest(s, SG.nico, 'remote-2');
    s = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id });
    expect(source(s)).toMatchObject({ cardCode: M.azef, step: 'cost' });
    expect(candidates(s)).toEqual([other]);
    const grip = s.runner.grip.length;
    s = pick(s, [other]);
    expect(s.corp.scoreArea.some(c => c.instanceId === id)).toBe(true);
    expect(s.corp.archives.faceDown.some(c => c.instanceId === other) || s.corp.archives.faceUp.some(c => c.instanceId === other)).toBe(true);
    expect(s.runner.grip.length).toBe(Math.max(0, grip - 2));
  });
});

describe('Midnight Sun: Corp assets', () => {
  it('33033 Refuge Campaign gains 2 [credit] when the Corp turn begins', () => {
    let s = newGame();
    installCorpForTest(s, M.refuge, 'remote-1', true);
    const credits = s.corp.credits;
    s = toCorpTurn(s);
    expect(s.corp.credits).toBe(credits + 2);
  });

  it('33034 Trieste Model Bioroids stops Runner card abilities breaking the chosen bioroid ice', () => {
    let s = newGame();
    const ansel = installIceForTest(s, VP_ANSEL, 'hq');
    const trieste = installCorpForTest(s, M.trieste, 'remote-1');
    corpTurn(s);
    s = rezForTest(s, trieste);
    expect(source(s)).toMatchObject({ cardCode: M.trieste, step: 'ice' });
    s = pick(s, [ansel]);
    const breaker = createCardInstance(s, SG.cleaver);
    expect(breakBlocker(s, card(s, ansel), breaker)).toMatch(/cannot break/);
    expect(breakBlocker(s, card(s, ansel), null)).toBeNull(); // the bioroid's own click break is the ice's ability
  });

  it('33034 Trieste Model Bioroids forgets its ice once that ice leaves play, even if it is installed again (rules 1.12.1, 1.12.2)', () => {
    let s = newGame();
    const ansel = installIceForTest(s, VP_ANSEL, 'hq');
    const trieste = installCorpForTest(s, M.trieste, 'remote-1');
    corpTurn(s);
    s = rezForTest(s, trieste);
    s = pick(s, [ansel]);
    const ice = card(s, ansel);
    trashInstalledCard(s, ice);
    expect(card(s, trieste).chosenCardId).toBeUndefined();
    s.corp.archives.faceUp = s.corp.archives.faceUp.filter(c => c !== ice);
    s.corp.archives.faceDown = s.corp.archives.faceDown.filter(c => c !== ice);
    ice.isRezzed = true;
    s.corp.servers.rd.ice.push(ice);
    expect(breakBlocker(s, ice, createCardInstance(s, SG.cleaver))).toBeNull();
  });

  it('33034 Trieste Model Bioroids: both seats see the chosen ice, and a Runner rebuilt from its view cannot break it with a card', () => {
    let s = newGame();
    const ansel = installIceForTest(s, VP_ANSEL, 'hq');
    const trieste = installCorpForTest(s, M.trieste, 'remote-1');
    corpTurn(s);
    s = rezForTest(s, trieste);
    s = pick(s, [ansel]);
    for (const side of ['corp', 'runner'] as const) {
      const { view } = viewFor(s, side, newViewIds(), 'g');
      const triesteView = view.corp.servers['remote-1'].root.find(c => c.cardCode === M.trieste)!;
      expect(triesteView.chosenCardId, side).toBe(view.corp.servers.hq.ice[0].instanceId);
      const rebuilt = stateFromView(view);
      const breaker = createCardInstance(rebuilt, SG.cleaver);
      expect(breakBlocker(rebuilt, rebuilt.corp.servers.hq.ice[0], breaker), side).toMatch(/cannot break/);
    }
  });

  it('33041 Bladderwort gains 1 [credit] and does 1 net damage while the Corp has 4 [credit] or less', () => {
    let s = newGame();
    installCorpForTest(s, M.bladderwort, 'remote-1', true);
    s.corp.credits = 2;
    const grip = s.runner.grip.length;
    s = toCorpTurn(s);
    expect(s.corp.credits).toBe(3);
    expect(s.runner.grip.length).toBe(grip - 1);
  });

  it('33042 Moon Pool trashes from HQ, shuffles facedown Archives cards into R&D and advances for each agenda', () => {
    let s = newGame();
    corpTurn(s);
    const pool = installCorpForTest(s, M.moonPool, 'remote-1', true);
    const target = installCorpForTest(s, SG.offworld, 'remote-2');
    const agenda = createCardInstance(s, SG.offworld);
    s.corp.archives.faceDown.push(agenda);
    const hqCard = s.corp.hq[0].instanceId;
    s = useAbility(s, 'corp', pool);
    expect(s.corp.archives.faceDown.length + s.corp.archives.faceUp.length).toBeGreaterThan(0);
    s = pick(s, [hqCard]);
    expect(source(s)).toMatchObject({ cardCode: M.moonPool, step: 'reveal' });
    s = pick(s, [agenda.instanceId]);
    expect(s.corp.rd.some(c => c.instanceId === agenda.instanceId)).toBe(true);
    expect(source(s)).toMatchObject({ cardCode: M.moonPool, step: 'place' });
    s = pick(s, [target]);
    expect(card(s, target).advancementCounters).toBe(1);
    expect(s.corp.servers['remote-1']?.root.some(c => c.instanceId === pool) ?? false).toBe(false);
  });

  it('33042 Moon Pool with 2 agendas revealed asks twice, numbered, and may put both counters on one card (issue #109)', () => {
    // Card text: "For each agenda revealed this way, you may place 1 advancement counter on an installed card."
    let s = newGame();
    corpTurn(s);
    const pool = installCorpForTest(s, M.moonPool, 'remote-1', true);
    const target = installCorpForTest(s, SG.offworld, 'remote-2');
    const a1 = createCardInstance(s, SG.offworld);
    const a2 = createCardInstance(s, SG.offworld);
    s.corp.archives.faceDown.push(a1, a2);
    s = useAbility(s, 'corp', pool);
    s = pick(s, []);
    s = pick(s, [a1.instanceId, a2.instanceId]);
    expect(s.pendingPrompts[0]).toMatchObject({ source: { step: 'place' }, min: 0, max: 1 });
    expect(s.pendingPrompts[0].message).toContain('(1 of 2');
    s = pick(s, [target]);
    expect(s.pendingPrompts[0].message).toContain('(2 of 2');
    expect((s.pendingPrompts[0] as { candidateIds: string[] }).candidateIds).toContain(target);
    s = pick(s, [target]);
    expect(card(s, target).advancementCounters).toBe(2);
    expect(s.pendingPrompts.length).toBe(0);
  });

  it('33050 Chekist Scion gives 1 tag plus 1 per advancement counter when accessed installed', () => {
    let s = newGame();
    emptyHQ(s);
    const id = installCorpForTest(s, M.chekist, 'remote-1');
    card(s, id).advancementCounters = 2;
    s = cont(run(s, 'remote-1'));
    expect(s.runner.tags).toBe(3);
  });

  it('33051 Drago Ivanov spends 2 advancement counters to give 1 tag, only on the Corp turn', () => {
    let s = newGame();
    corpTurn(s);
    const id = installCorpForTest(s, M.drago, 'remote-1', true);
    card(s, id).advancementCounters = 2;
    s = useAbility(s, 'corp', id);
    expect(s.runner.tags).toBe(1);
    expect(card(s, id).advancementCounters).toBe(0);
  });

  it('33052 Ubiquitous Vig gains 1 [credit] per hosted advancement counter when the Corp turn begins', () => {
    let s = newGame();
    const id = installCorpForTest(s, M.vig, 'remote-1', true);
    card(s, id).advancementCounters = 3;
    const credits = s.corp.credits;
    s = toCorpTurn(s);
    expect(s.corp.credits).toBe(credits + 3);
  });

  it('33059 Svyatogor Excavator may trash another installed card to gain 3 [credit] when the Corp turn begins', () => {
    let s = newGame();
    installCorpForTest(s, M.svyatogor, 'remote-1', true);
    const other = installCorpForTest(s, SG.nico, 'remote-2');
    s = toCorpTurn(s);
    expect(source(s)).toMatchObject({ cardCode: M.svyatogor, step: 'trash' });
    const credits = s.corp.credits;
    s = pick(s, [other]);
    expect(s.corp.credits).toBe(credits + 3);
  });
});

describe('Midnight Sun: Corp ice', () => {
  it('33035 Echo gets a power counter whenever harmonic ice is rezzed, and an "End the run." for each', () => {
    let s = newGame();
    const echo = installIceForTest(s, M.echo, 'hq', false);
    const pulse = installIceForTest(s, PH.pulse, 'hq', false);
    corpTurn(s);
    card(s, echo).isRezzed = true;
    s.corp.credits += 10;
    s = approachAndRez(s, 'hq', pulse);
    s = keepGoing(s);
    expect(counters(card(s, echo), 'power')).toBe(1);
    expect(iceSubroutines(s, card(s, echo)).map(x => x.label)).toEqual(['End the run.']);
  });

  it('33036 Hákarl 1.0 may derez another card on rez; then bioroid paid abilities are locked for the turn', () => {
    let s = newGame();
    const hakarl = installIceForTest(s, M.hakarl, 'hq', false);
    const asset = installCorpForTest(s, SG.nico, 'remote-1', true);
    s = approachAndRez(s, 'hq', hakarl);
    expect(source(s)).toMatchObject({ cardCode: M.hakarl, step: 'derez' });
    s = pick(s, [asset]);
    expect(card(s, asset).isRezzed).toBe(false);
    s = cont(s);
    expect(s.activeRun?.encounter?.iceId).toBe(hakarl);
    expect(isLegalAction(structuredClone(s), { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 0 })).toBe(false);
  });

  it('33037 Wave may search R&D for ice on rez and gains 1 [credit] per rezzed harmonic ice', () => {
    let s = newGame();
    const wave = installIceForTest(s, M.wave, 'hq', false);
    const ice = createCardInstance(s, SG.palisade);
    s.corp.rd.push(ice);
    s = approachAndRez(s, 'hq', wave);
    expect(source(s)).toMatchObject({ cardCode: M.wave, step: 'search' });
    s = pick(s, [ice.instanceId]);
    expect(s.corp.hq.some(c => c.instanceId === ice.instanceId)).toBe(true);
    s = cont(s);
    const credits = s.corp.credits;
    s = fire(s);
    expect(s.corp.credits).toBe(credits + 1);
  });

  it('33043 Anemone may trash 1 card from HQ on rez for 2 net damage', () => {
    let s = newGame();
    const anemone = installIceForTest(s, M.anemone, 'hq', false);
    const grip = s.runner.grip.length;
    s = approachAndRez(s, 'hq', anemone);
    expect(source(s)).toMatchObject({ cardCode: M.anemone, step: 'hq' });
    s = pick(s, [s.corp.hq[0].instanceId]);
    expect(s.runner.grip.length).toBe(grip - 2);
  });

  it('33044 Bathynomus gets +3 strength protecting Archives', () => {
    const s = newGame();
    const a = installIceForTest(s, M.bathynomus, 'archives');
    const h = installIceForTest(s, M.bathynomus, 'hq');
    expect(iceStrength(s, card(s, a))).toBe(4);
    expect(iceStrength(s, card(s, h))).toBe(1);
  });

  it('33045 Ivik costs 1 [credit] less to rez for each rezzed code gate', () => {
    const s = newGame();
    const ivik = installIceForTest(s, M.ivik, 'hq', false);
    expect(rezCost(s, card(s, ivik))).toBe(7);
    installIceForTest(s, M.wave, 'rd');
    installIceForTest(s, M.mestnichestvo, 'archives');
    expect(rezCost(s, card(s, ivik))).toBe(5);
  });

  it('33053 Mestnichestvo can be advanced, and spends a counter on encounter to make the Runner lose 3 [credit]', () => {
    let s = newGame();
    const m = installIceForTest(s, M.mestnichestvo, 'hq');
    card(s, m).advancementCounters = 1;
    s.runner.credits = 10;
    s = run(s, 'hq');
    s = cont(s);
    expect(source(s)).toMatchObject({ cardCode: M.mestnichestvo, step: 'use' });
    s = choose(s, 'yes');
    expect(s.runner.credits).toBe(7);
    expect(card(s, m).advancementCounters).toBe(0);
  });

  it('33054 Vasilisa: pay 1 [credit] on encounter to place an advancement counter; its subroutine gives a tag', () => {
    let s = newGame();
    installIceForTest(s, M.vasilisa, 'hq');
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: M.vasilisa, step: 'pay' });
    s = choose(s, 'yes');
    s = pick(s, [agenda]);
    expect(card(s, agenda).advancementCounters).toBe(1);
    s = fire(s);
    expect(s.runner.tags).toBe(1);
  });

  it('33060 Envelopment: 4 counters on rez, 1 less each Corp turn, an "End the run." before its trash subroutine for each', () => {
    let s = newGame();
    const env = installIceForTest(s, M.envelopment, 'hq', false);
    s = approachAndRez(s, 'hq', env);
    expect(counters(card(s, env), 'power')).toBe(4);
    expect(iceSubroutines(s, card(s, env)).map(x => x.label)).toEqual(['End the run.', 'End the run.', 'End the run.', 'End the run.', 'Trash this ice.']);
    let t = newGame();
    const other = installIceForTest(t, M.envelopment, 'hq');
    card(t, other).tokens.power = 4;
    t = toCorpTurn(t);
    expect(counters(card(t, other), 'power')).toBe(3);
  });

  it('33061 Maskirovka gains 2 [credit] and ends the run', () => {
    let s = newGame();
    installIceForTest(s, M.maskirovka, 'hq');
    s = cont(run(s, 'hq'));
    const credits = s.corp.credits;
    s = fire(s);
    expect(s.corp.credits).toBe(credits + 2);
    expect(s.activeRun).toBeNull();
  });

  it('33062 Stavka may trash another card when rezzed for +5 strength this run; its subroutines trash programs', () => {
    let s = newGame();
    const stavka = installIceForTest(s, M.stavka, 'hq', false);
    const other = installCorpForTest(s, SG.nico, 'remote-1');
    const program = rig(s, SG.unity);
    s = approachAndRez(s, 'hq', stavka);
    expect(source(s)).toMatchObject({ cardCode: M.stavka, step: 'trash' });
    s = pick(s, [other]);
    expect(iceStrength(s, card(s, stavka))).toBe(7);
    s = fire(cont(s));
    expect(source(s)).toMatchObject({ cardCode: M.stavka, step: 'program' });
    s = pick(s, [program]);
    expect(s.runner.rig.programs.some(c => c.instanceId === program)).toBe(false);
  });
});

describe('Midnight Sun: Corp operations', () => {
  it('33038 Big Deal places 4 advancement counters, may score, ends the action phase and is removed from the game', () => {
    let s = newGame();
    corpTurn(s);
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    let id: string;
    [s, id] = playCorp(s, M.bigDeal);
    s = pick(s, [agenda]);
    expect(source(s)).toMatchObject({ cardCode: M.bigDeal, step: 'score' });
    s = choose(s, 'yes');
    expect(s.corp.scoreArea.some(c => c.instanceId === agenda)).toBe(true);
    expect(s.corp.archives.faceUp.some(c => c.instanceId === id)).toBe(false);
    expect(s.corp.clicks).toBe(0);
  });

  it('33046 Mitosis installs 2 cards from HQ in new remotes with 2 counters each; they cannot be scored or rezzed this turn', () => {
    let s = newGame();
    emptyHQ(s);
    const a = giveCard(s, 'corp', SG.offworld);
    const b = giveCard(s, 'corp', SG.nico);
    [s] = playCorp(s, M.mitosis);
    s = pick(s, [a, b]);
    expect(card(s, a).advancementCounters).toBe(2);
    expect(card(s, b).advancementCounters).toBe(2);
    s.corp.credits += 10;
    expect(isLegalAction(structuredClone(s), { type: 'REZ_CARD', player: 'corp', cardInstanceId: b })).toBe(false);
    card(s, a).advancementCounters = 4;
    expect(isLegalAction(structuredClone(s), { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: a })).toBe(false);
  });

  it('33055 Backroom Machinations removes a tag as a cost and becomes a 1-point agenda', () => {
    let s = newGame();
    corpTurn(s);
    const id = giveCard(s, 'corp', M.backroom);
    expect(isLegalAction(structuredClone(s), { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: id })).toBe(false);
    s.runner.tags = 1;
    s = play(s, 'corp', id);
    expect(s.runner.tags).toBe(0);
    expect(s.corp.score).toBe(1);
  });

  it('33063 Extract gains 6 [credit], and 3 more for trashing an installed card', () => {
    let s = newGame();
    const other = installCorpForTest(s, SG.nico, 'remote-1');
    corpTurn(s);
    const id = giveCard(s, 'corp', M.extract);
    const credits = s.corp.credits;
    s = play(s, 'corp', id);
    s = pick(s, [other]);
    expect(s.corp.credits).toBe(credits - 3 + 6 + 3);
  });

  it('33064 Mutually Assured Destruction costs 2 extra clicks and gives 1 tag per rezzed card trashed', () => {
    let s = newGame();
    const a = installCorpForTest(s, SG.nico, 'remote-1', true);
    const b = installIceForTest(s, SG.palisade, 'hq');
    [s] = playCorp(s, M.mad);
    expect(s.corp.clicks).toBe(0);
    s = pick(s, [a, b]);
    expect(s.runner.tags).toBe(2);
  });

  it('33065 Trust Operation: only while tagged; trashes a resource, installs and rezzes a card from Archives free', () => {
    let s = newGame();
    corpTurn(s);
    const id = giveCard(s, 'corp', M.trust);
    expect(isLegalAction(structuredClone(s), { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: id })).toBe(false);
    s.runner.tags = 1;
    const res = createCardInstance(s, SG.telework);
    res.isRezzed = true;
    s.runner.rig.resources.push(res);
    const ice = createCardInstance(s, SG.palisade);
    s.corp.archives.faceUp.push(ice);
    s.corp.credits = 0;
    s = play(s, 'corp', id);
    s = pick(s, [res.instanceId]);
    expect(s.runner.rig.resources.length).toBe(0);
    s = pick(s, [ice.instanceId]);
    s = choose(s, 'hq');
    expect(card(s, ice.instanceId).isRezzed).toBe(true);
    expect(s.corp.servers.hq.ice.some(c => c.instanceId === ice.instanceId)).toBe(true);
  });
});

describe('Midnight Sun: Corp upgrades and identities', () => {
  it('33047 Mavirus is revealed on R&D access, may purge, and does 1 net damage if rezzed', () => {
    let s = newGame();
    emptyHQ(s);
    const id = installCorpForTest(s, M.mavirus, 'remote-1', true);
    const virus = rig(s, LIB.heliamphora);
    card(s, virus).tokens.virus = 2;
    const grip = s.runner.grip.length;
    s = cont(run(s, 'remote-1'));
    expect(source(s)).toMatchObject({ cardCode: M.mavirus, step: 'purge' });
    s = choose(s, 'yes');
    expect(counters(card(s, virus), 'virus')).toBe(0);
    expect(s.runner.grip.length).toBe(grip - 1);
    void id;
  });

  it('33056 Vladisibirsk City Grid moves 2 advancement counters onto another advanceable card in its root, once per turn', () => {
    let s = newGame();
    corpTurn(s);
    const grid = installCorpForTest(s, M.vlad, 'remote-1', true);
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    card(s, grid).advancementCounters = 4;
    s = useAbility(s, 'corp', grid);
    s = pick(s, [agenda]);
    expect(card(s, agenda).advancementCounters).toBe(2);
    expect(card(s, grid).advancementCounters).toBe(2);
    expect(isLegalAction(structuredClone(s), { type: 'USE_ABILITY', player: 'corp', cardInstanceId: grid, abilityIndex: 0 })).toBe(false);
  });

  it('33048 Pravdivost Consulting places 1 advancement counter on the first successful run each turn', () => {
    let s = newGame();
    setIdentity(s, 'corp', M.pravdivost);
    emptyHQ(s);
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    s = cont(run(s, 'archives'));
    expect(source(s)).toMatchObject({ cardCode: M.pravdivost, step: 'place' });
    s = pick(s, [agenda]);
    expect(card(s, agenda).advancementCounters).toBe(1);
  });

  it('33057 Ob Superheavy Logistics: trashing a rezzed card finds a card costing 1 less in R&D to install and rez free', () => {
    let s = newGame();
    setIdentity(s, 'corp', M.ob);
    corpTurn(s);
    const nico = installCorpForTest(s, SG.nico, 'remote-1', true); // rez cost 2
    const found = s.corp.rd.find(c => (c.cardCode === SG.palisade)) ?? createCardInstance(s, SG.hedgeFund);
    const oneCost = createCardInstance(s, M.bladderwort); // rez cost 1
    s.corp.rd.push(oneCost);
    void found;
    const id = giveCard(s, 'corp', M.extract);
    s.corp.credits += 10;
    s = play(s, 'corp', id);
    s = pick(s, [nico]);
    expect(source(s)).toMatchObject({ cardCode: M.ob, step: 'search' });
    expect(candidates(s)).toContain(oneCost.instanceId);
    s = pick(s, [oneCost.instanceId]);
    s = choose(s, 'new');
    expect(card(s, oneCost.instanceId).isRezzed).toBe(true);
  });
});
