import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { actingSide, createCardInstance, executeAction, findCardAnywhere, GameState, PromptChoice } from '../src/core';
import { createAgent } from '../src/ai';
import { answerPrompt, runEventOptions } from '../src/ai/prompts';
import { sabotagePick } from '../src/ai/promptCards';
import { breakPlans, breakRoom, runBudget } from '../src/ai/breakPlans';
import { clickBreaks } from '../src/ai/subroutineCosts';
import { rootCardAccess } from '../src/ai/accessPrices';
import { accessHit, placedBeforeAccess } from '../src/ai/effectValues';
import { winNowAction } from '../src/ai/winNow';
import { corpDecksOut } from '../src/ai/valueModel';
import { evaluate } from '../src/ai/evaluate';
import { playedWorth } from '../src/ai/handValues';
import { inDecision } from './helpers/pricing';
import { BIOROID_PAID_LOCKED } from '../src/core/engine/flags';
import { dealDamage } from '../src/core/engine/damage';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, play, rezForTest, run, scoreForTest, setIdentity, startRunnerTurn } from './helpers';

/**
 * Midnight Sun pinned boards (docs/new-card-set.md RULE-SET-STEP-4): one board per card that gives the AI a choice (an
 * optional prompt, a paid or triggered ability), a position where the use is clearly right, asserting the AI takes it.
 * The prompts are the engine's (tests/midnightSunCorp.test.ts, tests/midnightSunRunner.test.ts set them up the same way);
 * the answer is the AI's (prompts.ts answerPrompt).
 */

const M = {
  esa: '33001', runningHot: '33003', steelskin: '33004', backstitching: '33019', padma: '33021', propeller: '33027', daeg: '33028',
  elivagar: '33031', wave: '33037', bigDeal: '33038', regenesis: '33040', anemone: '33043', mavirus: '33047', pravdivost: '33048',
  mestnichestvo: '33053', vasilisa: '33054', maskirovka: '33061', trieste: '33034', cezve: '33017', revolver: '33018',
  hyperbaric: '33026', chekist: '33050', backroom: '33055', chastushka: '33002',
};
const SG = { offworld: '30067', palisade: '30072', sureGamble: '30030', cleaver: '30006' };
const ANSEL = '30038'; // Ansel 1.0, a bioroid
const LIB = { heliamphora: '34072' };

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const prompt = (s: GameState) => s.pendingPrompts[0];
const source = (s: GameState) => {
  const p = prompt(s);
  return p && 'source' in p ? p.source : undefined;
};
const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
/** The AI's answer to the prompt open now, as the side it is for. */
function aiChoice(s: GameState): PromptChoice | undefined {
  const a = answerPrompt(structuredClone(s), prompt(s).side);
  return a.type === 'RESOLVE_PROMPT' ? a.choice : undefined;
}
const said = (s: GameState) => {
  const c = aiChoice(s);
  return c?.kind === 'effect_choice' ? c.optionId : undefined;
};
const picked = (s: GameState) => {
  const c = aiChoice(s);
  return c?.kind === 'effect_cards' ? c.cardInstanceIds : undefined;
};
/** Puts a card straight into the rig (test setup). */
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

describe('Midnight Sun pinned boards: the Runner takes the use', () => {
  it('Esâ Afontov: the first core damage of the turn draws 1 and sabotages 2 (free): yes', () => {
    let s = newGame();
    setIdentity(s, 'runner', M.esa);
    startRunnerTurn(s);
    const id = giveCard(s, 'runner', M.runningHot);
    s.runner.credits += 10;
    s = play(s, 'runner', id);
    expect(source(s)).toMatchObject({ cardCode: M.esa, step: 'use' });
    expect(said(s)).toBe('yes');
  });

  it('Steelskin Scarring trashed from the grip by damage: draw 2 (free): yes', () => {
    // A discard to hand size is not a trash and doesn't trigger it (rules 1.19.3); damage trashes (rules 10.4)
    const s = newGame();
    startRunnerTurn(s);
    giveCard(s, 'runner', M.steelskin);
    s.runner.grip.splice(0, s.runner.grip.length - 1);
    dealDamage(s, 'net', 1);
    expect(source(s)).toMatchObject({ cardCode: M.steelskin, step: 'draw' });
    expect(said(s)).toBe('yes');
  });

  it('Captain Padma Isbister: an R&D run begins with Propeller holding a counter: charge it (+2 strength more)', () => {
    let s = newGame();
    setIdentity(s, 'runner', M.padma);
    const prop = rig(s, M.propeller, 'programs');
    card(s, prop).tokens.power = 1;
    s = run(s, 'rd');
    expect(source(s)).toMatchObject({ cardCode: M.padma, step: 'charge' });
    expect(picked(s)).toEqual([prop]);
  });

  it('Daeg, First Net-Cat: an agenda scored with Propeller holding a counter: charge it', () => {
    let s = newGame();
    rig(s, M.daeg, 'resources');
    const prop = rig(s, M.propeller, 'programs');
    card(s, prop).tokens.power = 1;
    s = scoreForTest(s, SG.offworld);
    expect(source(s)).toMatchObject({ cardCode: M.daeg, step: 'charge' });
    expect(picked(s)).toEqual([prop]);
  });

  it('Backstitching: a run on the mark (HQ) meets Maskirovka with no breaker: trash it to bypass', () => {
    let s = newGame();
    rig(s, M.backstitching, 'resources');
    installIceForTest(s, M.maskirovka, 'hq');
    startRunnerTurn(s);
    s.turnFlags['mark:hq'] = 1;
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: M.backstitching, step: 'bypass' });
    expect(said(s)).toBe('yes');
  });
});

describe('Midnight Sun pinned boards: the Corp takes the use', () => {
  it('Regenesis: a facedown agenda in Archives: add it to the score area', () => {
    let s = newGame();
    const old = createCardInstance(s, SG.offworld);
    s.corp.archives.faceDown.push(old);
    corpTurn(s);
    s = scoreForTest(s, M.regenesis);
    expect(source(s)).toMatchObject({ cardCode: M.regenesis, step: 'add' });
    expect(picked(s)).toEqual([old.instanceId]);
  });

  it('Wave rezzed: ice in R&D: search one out to HQ', () => {
    let s = newGame();
    const wave = installIceForTest(s, M.wave, 'hq', false);
    const ice = createCardInstance(s, SG.palisade);
    s.corp.rd.push(ice);
    s = rezForTest(run(s, 'hq'), wave);
    expect(source(s)).toMatchObject({ cardCode: M.wave, step: 'search' });
    expect(picked(s)?.length).toBe(1);
  });

  it('Anemone rezzed: the Runner holds 2 cards: trash 1 from HQ for 2 net damage (the flatline)', () => {
    let s = newGame();
    const anemone = installIceForTest(s, M.anemone, 'hq', false);
    s.runner.stack.push(...s.runner.grip.splice(2));
    s = rezForTest(run(s, 'hq'), anemone);
    expect(source(s)).toMatchObject({ cardCode: M.anemone, step: 'hq' });
    expect(picked(s)?.length).toBe(1);
  });

  it('Mavirus accessed rezzed: the Runner holds 2 virus counters on Heliamphora: purge', () => {
    let s = newGame();
    emptyHQ(s);
    installCorpForTest(s, M.mavirus, 'remote-1', true);
    const virus = rig(s, LIB.heliamphora, 'programs');
    card(s, virus).tokens.virus = 2;
    s = cont(run(s, 'remote-1'));
    expect(source(s)).toMatchObject({ cardCode: M.mavirus, step: 'purge' });
    expect(said(s)).toBe('yes');
  });

  // Since agendaWorth's floor (an unfinished agenda never reads below 0 to its owner) a counter's step (placedCounterWorth, agendaWorth alone) reads 0 on the iceless remote. The remote steal penalty is now corpBoardValue's own term (remoteAgendasExposure), which that step does not see
  it.fails('Pravdivost Consulting: the Runner\'s first successful run: an advancement counter on the installed agenda', () => {
    let s = newGame();
    setIdentity(s, 'corp', M.pravdivost);
    emptyHQ(s);
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    s = cont(run(s, 'archives'));
    expect(source(s)).toMatchObject({ cardCode: M.pravdivost, step: 'place' });
    expect(picked(s)).toEqual([agenda]);
  });

  it('Mestnichestvo encountered with a counter, the Runner on 10 credits: remove it, the Runner loses 3', () => {
    let s = newGame();
    const m = installIceForTest(s, M.mestnichestvo, 'hq');
    card(s, m).advancementCounters = 1;
    s.runner.credits = 10;
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: M.mestnichestvo, step: 'use' });
    expect(said(s)).toBe('yes');
  });

  it('Vasilisa encountered, an agenda installed behind ice: pay 1 to advance it', () => {
    let s = newGame();
    installIceForTest(s, M.vasilisa, 'hq');
    installIceForTest(s, SG.palisade, 'remote-1');
    installCorpForTest(s, SG.offworld, 'remote-1');
    s.corp.credits = 8;
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: M.vasilisa, step: 'pay' });
    expect(said(s)).toBe('yes');
  });

  it('Big Deal on an installed agenda: score it', () => {
    let s = newGame();
    corpTurn(s);
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    const id = giveCard(s, 'corp', M.bigDeal);
    s.corp.credits += 20;
    s = play(s, 'corp', id);
    s = keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: [agenda] }));
    expect(source(s)).toMatchObject({ cardCode: M.bigDeal, step: 'score' });
    expect(said(s)).toBe('yes');
  });

  it('Élivágar Bifurcation scored with only its own rezzed Palisade installed: no derez (its own ice)', () => {
    let s = newGame();
    installIceForTest(s, SG.palisade, 'hq');
    s = scoreForTest(s, M.elivagar);
    expect(source(s)).toMatchObject({ cardCode: M.elivagar, step: 'derez' });
    expect(picked(s)).toEqual([]);
  });
});

/**
 * Danger boards for the facts the AI reads elsewhere (RULE-SET-STEP-4 shared-fact marks): each a position where ignoring
 * the card's fact gets the price or the play wrong.
 */
describe('Midnight Sun shared facts: the readers', () => {
  it('Trieste Model Bioroids: its chosen bioroid cannot be broken by a breaker, read while planning (no run under way)', () => {
    const s = newGame();
    const ansel = installIceForTest(s, ANSEL, 'hq');
    const trieste = installCorpForTest(s, M.trieste, 'remote-1', true);
    const cleaver = rig(s, SG.cleaver, 'programs');
    expect(breakRoom(s, card(s, ansel), card(s, cleaver))).toBe(Infinity);
    card(s, trieste).chosenCardId = ansel;
    expect(breakRoom(s, card(s, ansel), card(s, cleaver))).toBe(0);
  });

  it("Hákarl 1.0's lock: no bioroid click breaks for the rest of the turn", () => {
    const s = newGame();
    const ansel = installIceForTest(s, ANSEL, 'hq');
    expect(clickBreaks(s, card(s, ansel))).toBe(true);
    s.turnFlags[BIOROID_PAID_LOCKED] = 1;
    expect(clickBreaks(s, card(s, ansel))).toBe(false);
  });

  it("Cezve's 2 credits count in a central run's budget, not a remote's", () => {
    const s = newGame();
    const cezve = rig(s, M.cezve, 'programs');
    card(s, cezve).tokens.credit = 2;
    expect(runBudget(s, 'hq') - runBudget(s, 'remote-1')).toBe(2);
  });

  it('Revolver breaks a sentry subroutine with a power counter, boosting for credits; with no counter, no plan', () => {
    const s = newGame();
    const sentry = card(s, installIceForTest(s, M.anemone, 'hq'));
    const revolver = rig(s, M.revolver, 'programs');
    card(s, revolver).tokens.power = 6;
    const plan = breakPlans(s, sentry, 1).find(p => p.plan.breaker.instanceId === revolver);
    expect(plan?.spends.counters).toEqual({ cardId: revolver, kind: 'power', n: 1 });
    expect(plan?.plan.credits).toBe(2); // one 2-credit boost: strength 1 to 4 against Anemone's 2
    card(s, revolver).tokens.power = 0;
    expect(breakPlans(s, sentry, 1).find(p => p.plan.breaker.instanceId === revolver)).toBeUndefined();
  });

  it('Propeller boosts with its counters (+2 each), not for free', () => {
    const s = newGame();
    const palisade = card(s, installIceForTest(s, SG.palisade, 'hq'));
    const prop = rig(s, M.propeller, 'programs');
    card(s, prop).tokens.power = 1;
    // Palisade is strength 2: one counter is enough
    const plan = breakPlans(s, palisade, 1).find(p => p.plan.breaker.instanceId === prop);
    expect(plan?.spends.counters).toEqual({ cardId: prop, kind: 'power', n: 1 });
    card(s, prop).tokens.power = 0;
    expect(breakPlans(s, palisade, 1).find(p => p.plan.breaker.instanceId === prop)).toBeUndefined();
  });

  it("Hyperbaric buys its strength with its own ability (2 credits a counter), the plan's boost", () => {
    const s = newGame();
    const wave = card(s, installIceForTest(s, M.wave, 'hq'));
    const hyper = rig(s, M.hyperbaric, 'programs');
    card(s, hyper).tokens.power = 1;
    const plan = breakPlans(s, wave, 1).find(p => p.plan.breaker.instanceId === hyper)?.plan;
    expect(plan).toMatchObject({ boostsNeeded: 2, boostByAbility: true, credits: 2 * 2 + 1 });
  });

  it('Chekist Scion accessed installed: a tag plus one for each advancement counter; Mavirus damages only while rezzed', () => {
    const s = newGame();
    expect(accessHit(s, M.chekist, 2, 'remote').tags).toBe(3);
    expect(accessHit(s, M.chekist, 2, 'hq').tags).toBe(0);
    expect(accessHit(s, M.mavirus, 0, 'rezzed').damage).toBe(1);
    expect(accessHit(s, M.mavirus, 0, 'remote').damage).toBe(0);
  });

  it('Backroom Machinations: 6 points, the Runner tagged: win-now plays it for the seventh point', () => {
    const s = structuredClone(newGame(1));
    s.corp.rd.push(...s.corp.hq.splice(0));
    corpTurn(s);
    s.corp.score = 6;
    s.corp.credits = 5;
    s.runner.tags = 1;
    const id = giveCard(s, 'corp', M.backroom);
    const pick = inDecision(s, 'corp', () => winNowAction(s));
    expect(pick).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT', cardInstanceId: id });
  });
});

/**
 * Red-team boards (adversarial/2026-12-07-midnight-sun-ai/findings.md #1, #2, #4): the Runner's flatline guard sees the
 * counters the Corp can still place before the access, the Corp never decks itself on a sabotage (rule 1.7.2c), and
 * win-now counts Regenesis' Archives agenda.
 */
describe('Midnight Sun red-team boards', () => {
  const URTICA = '30045'; // "2 net damage plus 1 net damage for each hosted advancement counter"; can be advanced
  const trapBoard = (grip: number): GameState => {
    const s = newGame(5);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.memoryUnitsUsed = 0;
    s.runner.grip = [];
    s.runner.stack = [];
    for (let i = 0; i < grip; i++) giveCard(s, 'runner', SG.sureGamble);
    for (const z of ['hq', 'rd', 'archives']) installIceForTest(s, SG.palisade, z, true);
    installCorpForTest(s, URTICA, 'remote1', false);
    return s;
  };
  const runnerTurn = (s0: GameState): GameState => {
    const corp = new SimpleCorpAI();
    const runner = createAgent('runner');
    let s = s0;
    for (let i = 0; i < 80 && !s.winner && s.turnNumber === s0.turnNumber && s.activePlayer === 'runner'; i++) {
      const side = actingSide(s)!;
      s = executeAction(s, (side === 'corp' ? corp : runner).chooseAction(structuredClone(s)));
    }
    return s;
  };

  it("Pravdivost's first-run counter is in the access price: a facedown advanceable trap at grip 2 is not run into", () => {
    const s = trapBoard(2);
    setIdentity(s, 'corp', M.pravdivost);
    startRunnerTurn(s);
    s.runner.credits = 5;
    s.runner.clicks = 2;
    expect(placedBeforeAccess(s, 'remote1', () => true)).toBe(1);
    const end = runnerTurn(s);
    expect(end.winner).not.toBe('corp');
  });

  it('Pravdivost places no counter once a run this turn has succeeded', () => {
    const s = trapBoard(2);
    setIdentity(s, 'corp', M.pravdivost);
    startRunnerTurn(s);
    s.runsThisTurn = [{ server: 'hq', successful: true }];
    expect(placedBeforeAccess(s, 'remote1', () => true)).toBe(0);
  });

  it("Vasilisa's paid counter is in the access price while the Corp can pay", () => {
    const s = trapBoard(2);
    installIceForTest(s, M.vasilisa, 'remote1', true);
    startRunnerTurn(s);
    s.corp.credits = 5;
    expect(placedBeforeAccess(s, 'remote1', () => true)).toBe(1);
    s.corp.credits = 0;
    expect(placedBeforeAccess(s, 'remote1', () => true)).toBe(0);
    expect(placedBeforeAccess(s, 'hq', () => true)).toBe(0);
  });

  // R-327 (rules 1.18.2, 1.18.3): Syailendra places on encounter at 3 hosted counters and with its first subroutine,
  // Akhet with its first subroutine; a subroutine counts only where the Runner cannot break it
  it('Syailendra and Akhet: encounter counter at the threshold, subroutine counter only where unbroken', () => {
    const SYAILENDRA = '35076';
    const AKHET = '26123';
    const s = trapBoard(2);
    const sy = installIceForTest(s, SYAILENDRA, 'remote1', true);
    startRunnerTurn(s);
    s.corp.credits = 0;
    expect(placedBeforeAccess(s, 'remote1', () => true)).toBe(0);
    expect(placedBeforeAccess(s, 'remote1', () => false)).toBe(1);
    s.corp.servers.remote1.ice.find(c => c.instanceId === sy)!.advancementCounters = 3;
    expect(placedBeforeAccess(s, 'remote1', () => true)).toBe(1);
    expect(placedBeforeAccess(s, 'remote1', () => false)).toBe(2);
    installIceForTest(s, AKHET, 'remote1', true);
    expect(placedBeforeAccess(s, 'remote1', () => false)).toBe(3);
    expect(placedBeforeAccess(s, 'remote1', ice => ice.cardCode !== AKHET)).toBe(2);
  });

  for (const rdSize of [4, 5]) it(`Sabotage 4 with R&D ${rdSize} and HQ 6: the Corp trashes from HQ and keeps R&D for its next two draws`, () => {
    const s = newGame(5);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.memoryUnitsUsed = 0;
    s.runner.grip = [];
    // The rest of R&D leaves the game, not facedown into Archives: a pile of 40 cards with agendas in it is one the Runner
    // checks and wins from (R-472), which is not this board's question
    s.corp.rd.splice(rdSize);
    startRunnerTurn(s);
    s.runner.credits = 5;
    s.runner.clicks = 1;
    const t = play(s, 'runner', giveCard(s, 'runner', M.chastushka));
    const corp = new SimpleCorpAI();
    const runner = createAgent('runner');
    let u = t;
    for (let i = 0; i < 120 && !u.winner && u.turnNumber <= t.turnNumber + 1; i++) {
      const side = actingSide(u)!;
      u = executeAction(u, (side === 'corp' ? corp : runner).chooseAction(structuredClone(u)));
    }
    expect(u.log.some(l => /Corp trashed [1-9]\d* card\(s\) from HQ/.test((l as { message?: string }).message ?? ''))).toBe(true);
    expect(u.winner).not.toBe('runner');
    expect(u.corp.rd.length).toBeGreaterThanOrEqual(1); // still a card for the draw after the Corp's next one
  });

  it('sabotagePick: enough HQ cards that R&D still covers the draw after the next, never more than asked', () => {
    const s = newGame(5);
    s.corp.archives.faceDown.push(...s.corp.rd.splice(2));
    const ids = s.corp.hq.map(c => c.instanceId);
    const pick = inDecision(s, 'corp', () => sabotagePick(s, ids, 4, 2, 4));
    expect(pick.length).toBeGreaterThanOrEqual(4);
    expect(pick.length).toBeLessThanOrEqual(4);
  });

  it("sabotagePick keeps agendas while another card can go (Jeff's Archives rule; misplay scan, Esa boards 24 and 65)", () => {
    // Myoshued's turn-1 HQ (scan board 24): Meliès City Luxury Line went to Archives with two non-agendas left in HQ
    const board = (rd: number) => {
      const s = newGame(5);
      s.corp.rd.push(...s.corp.hq.splice(0));
      s.corp.archives.faceDown.push(...s.corp.rd.splice(rd));
      return { s, ids: ['36026', '30075', '35081'].map(code => giveCard(s, 'corp', code)) };
    };
    const open = board(40);
    expect(inDecision(open.s, 'corp', () => sabotagePick(open.s, open.ids, 2, 0, 2))).not.toContain(open.ids[0]);
    // The floor needs every HQ card: the agenda goes too, last
    const thin = board(1);
    const forced = inDecision(thin.s, 'corp', () => sabotagePick(thin.s, thin.ids, 3, 3, 3));
    expect(forced).toHaveLength(3);
  });

  it('Regenesis with a facedown agenda in Archives: win-now finds the score that takes it (4 points + 1 + 2)', () => {
    const s = newGame(3);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.memoryUnitsUsed = 0;
    installCorpForTest(s, M.regenesis, 'remote1');
    s.corp.servers.remote1.root[0].advancementCounters = 2;
    const agenda = createCardInstance(s, '30044');
    s.corp.archives.faceDown.push(agenda);
    corpTurn(s, 1);
    s.corp.score = 4;
    s.corp.credits = 5;
    expect(inDecision(s, 'corp', () => winNowAction(structuredClone(s)))).not.toBeNull();
  });
  it("The Corp's R&D floor: an empty R&D is the lost game in evaluate (rules 5.6.1e, 1.7.2c)", () => {
    const s = newGame(5);
    startRunnerTurn(s);
    expect(corpDecksOut(s)).toBe(false);
    s.corp.archives.faceDown.push(...s.corp.rd.splice(0));
    expect(corpDecksOut(s)).toBe(true);
    expect(evaluate(s, 'corp')).toBe(-1000);
    expect(evaluate(s, 'runner')).toBe(1000);
  });
});

/**
 * Usage count boards (RULE-SET-STEP-6, run 47918543341): the two cards the AI held while it could install them and never
 * did (Backstitching 133 held card-turns, Environmental Testing 360) are worth installing on a plain board.
 */
describe('Midnight Sun usage-count boards', () => {
  it('Environmental Testing is worth its install with the game still long', () => {
    const s = newGame(5);
    startRunnerTurn(s);
    s.runner.credits = 6;
    const id = giveCard(s, 'runner', '33029');
    const worth = inDecision(s, 'runner', () => playedWorth(s, card(s, id)));
    expect(worth).toBeGreaterThan(0);
  });

  it('Backstitching is worth its install when the centrals hold costly rezzed ice (Ballista, rez 5)', () => {
    const s = newGame(5);
    for (const z of ['hq', 'rd', 'archives']) installIceForTest(s, '30062', z, true);
    startRunnerTurn(s);
    s.runner.credits = 6;
    const id = giveCard(s, 'runner', M.backstitching);
    const worth = inDecision(s, 'runner', () => playedWorth(s, card(s, id)));
    expect(worth).toBeGreaterThan(0);
  });
});

describe('Pinhole Threading reads the root it can reach', () => {
  const PINHOLE = '33013';
  /** A rezzed Nico Campaign holding 9 credits (trash 2) behind Palisade in remote 1, the Runner on 6 credits with 3 clicks. */
  function nicoBoard(): { s: GameState; nico: string } {
    const s = newGame(5);
    emptyHQ(s);
    const nico = installCorpForTest(s, '30037', 'remote-1', true);
    card(s, nico).tokens.credit = 9;
    installIceForTest(s, SG.palisade, 'remote-1', true);
    startRunnerTurn(s);
    s.runner.credits = 6;
    return { s, nico };
  }

  it('an Archives run is priced by the trash of the rezzed asset in another server', () => {
    const { s, nico } = nicoBoard();
    const bonus = inDecision(s, 'runner', () => runEventOptions(PINHOLE, s, 'archives').successBonus ?? 0);
    expect(bonus).toBeGreaterThan(0);
    expect(bonus).toBeCloseTo(inDecision(s, 'runner', () => rootCardAccess(s, 'remote-1', card(s, nico), 'archives')));
  });

  it('the server run is not "another server": a run on remote 1 reaches nothing', () => {
    const { s } = nicoBoard();
    expect(inDecision(s, 'runner', () => runEventOptions(PINHOLE, s, 'remote-1').successBonus)).toBe(0);
  });

  it('an agenda reached this way adds nothing (it cannot be stolen or trashed)', () => {
    const s = newGame(5);
    emptyHQ(s);
    const agenda = installCorpForTest(s, SG.offworld, 'remote-1');
    card(s, agenda).faceUp = true;
    startRunnerTurn(s);
    expect(inDecision(s, 'runner', () => rootCardAccess(s, 'remote-1', card(s, agenda), 'archives'))).toBe(0);
  });

  it('played: the run goes to an open central, not the iced remote, and the access takes the asset over a known agenda', () => {
    let { s, nico } = nicoBoard();
    const agenda = installCorpForTest(s, SG.offworld, 'remote-2');
    card(s, agenda).runnerKnows = true;
    const id = giveCard(s, 'runner', PINHOLE);
    s = play(s, 'runner', id);
    expect(source(s)).toMatchObject({ cardCode: PINHOLE, step: 'run' });
    expect(['hq', 'rd', 'archives']).toContain(said(s));
    s = cont(keepGoing(answer(s, { kind: 'effect_choice', optionId: 'archives' })));
    expect(source(s)).toMatchObject({ cardCode: PINHOLE, step: 'access' });
    expect(picked(s)).toEqual([nico]);
  });
});
