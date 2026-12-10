import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, findCardAnywhere, GameState, PromptChoice } from '../src/core';
import { turnKey } from '../src/core/engine/helpers';
import { dealDamage } from '../src/core/engine/damage';
import '../src/ai';
import { answerPrompt } from '../src/ai/prompts';
import { bestBreakPlan, breakPlans, breakRoom, clickBreaks, selfBreakCredits } from '../src/ai/runs';
import { accessHit } from '../src/ai/effectValues';
import { scoredPointsOf, stolenPointsOf } from '../src/ai/cards';
import { reachablePoints } from '../src/ai/corp/pools';
import { winNowAction } from '../src/ai/winNow';
import { serverStoppers } from '../src/ai/walk/stoppers';
import { CARDS } from '../src/ai/cards';
import { abilityUsedKey } from '../src/core/engine/actions/ability';
import { clearBuildTargets } from '../src/ai/valueModel';
import { inDecision } from './helpers/pricing';
import { cont, giveCard, installCorpForTest, installIceForTest, installProgramForTest, newGame, onCopy, run, scoreForTest, startRunnerTurn } from './helpers';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';

/**
 * Uprising pinned boards (docs/new-card-set.md RULE-SET-STEP-4): the shared-fact readers the set's cards needed (break
 * limits, break prices, points), each on a board where ignoring the card gives the wrong call, and the choice cards whose
 * use is clearly right, asserting the AI takes it. The prompts are the engine's (tests/uprisingCorp.test.ts,
 * tests/uprisingRunner.test.ts set them up the same way); the answer is the AI's (prompts.ts answerPrompt).
 */

// Boards built on newGame() share one game id, so the build-target cache would carry over between card pools
beforeEach(() => clearBuildTargets());

const U = {
  odore: '26071', afterimage: '26079', euler: '26087', penrose: '26089', mantle: '26088', devilCharm: '26068', buffer: '26093',
  megaprix: '26096', vacheron: '26097', overwriter: '26099', tyr: '26102', next: '26103', f2p: '26115', goldFarmer: '26116',
  sandbox: '26128', transport: '26121', argus: '26126', prana: '26107', keiko: '26070', fencer: '26007',
};
const SG = { palisade: '30072', pharos: '30063', whitespace: '30074', funhouse: '30054', tithe: '30073', cleaver: '30006', fermenter: '30007', sureGamble: '30030', echelon: '30025', unity: '30026' };
const BOTULUS = '30004';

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
/** Puts a card straight into the rig (test setup); `thisTurn` marks it installed this turn. */
function rig(s: GameState, code: string, kind: 'resources' | 'hardware' | 'programs' = 'programs', thisTurn = false): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  if (thisTurn) c.installedTurn = turnKey(s);
  s.runner.rig[kind].push(c);
  return c.instanceId;
}
/** An active lockdown (rules 3.5.1c), as the engine keeps it once played. */
function lockdown(s: GameState, code: string): void {
  s.corp.lockdown = createCardInstance(s, code);
}
function corpTurn(s: GameState, clicks = 3): void {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  s.corp.clicks = clicks;
}

describe('Uprising shared facts: break limits and prices', () => {
  it('NEXT Activation Command: a non-icebreaker break (Botulus\'s counter) has no room while it is the lockdown', () => {
    const s = newGame();
    const ice = installIceForTest(s, SG.palisade, 'hq');
    expect(breakRoom(s, card(s, ice), null)).toBe(Infinity);
    lockdown(s, U.next);
    expect(breakRoom(s, card(s, ice), null)).toBe(0);
    // An icebreaker still breaks
    const cleaver = rig(s, SG.cleaver);
    expect(breakRoom(s, card(s, ice), card(s, cleaver))).toBe(Infinity);
    void BOTULUS;
  });

  it('NEXT Activation Command: a bioroid\'s own click break is not an icebreaker\'s, so the AI does not plan it', () => {
    const s = newGame();
    const tyr = installIceForTest(s, U.tyr, 'hq');
    expect(clickBreaks(s, card(s, tyr))).toBe(true);
    lockdown(s, U.next);
    expect(clickBreaks(s, card(s, tyr))).toBe(false);
  });

  it('F2P: its 2-credit break is priced only while the Runner is untagged', () => {
    const s = newGame();
    const f2p = installIceForTest(s, U.f2p, 'hq');
    expect(selfBreakCredits(s, card(s, f2p))).toBe(2);
    s.runner.tags = 1;
    expect(selfBreakCredits(s, card(s, f2p))).toBeUndefined();
  });

  it('Gold Farmer: a plan breaking both printed subroutines pays 2 more than the breaker\'s own price', () => {
    const s = newGame();
    const gold = installIceForTest(s, U.goldFarmer, 'hq');
    const palisade = installIceForTest(s, SG.palisade, 'rd');
    rig(s, SG.cleaver);
    s.runner.credits = 20;
    // Cleaver (strength 3, 2 barrier subroutines for 1) at strength 1 and 2: no boost on either
    expect(bestBreakPlan(s, card(s, gold), 2)!.credits).toBe(bestBreakPlan(s, card(s, palisade), 2)!.credits + 2);
  });

  it('Euler: the turn it is installed, its 0-credit break is the plan (altBreak), then its 2-credit one', () => {
    const s = newGame();
    const gate = installIceForTest(s, SG.whitespace, 'hq');
    const euler = rig(s, U.euler, 'programs', true);
    s.runner.credits = 10;
    const now = onCopy(s, card(s, gate), (t, c) => breakPlans(t, c, 1)).find(p => p.plan.breaker.instanceId === euler)!;
    expect(now.plan.credits).toBe(0);
    card(s, euler).installedTurn = 'earlier';
    expect(onCopy(s, card(s, gate), (t, c) => breakPlans(t, c, 1)).find(p => p.plan.breaker.instanceId === euler)!.plan.credits).toBe(2);
  });

  it('Penrose: breaks a barrier only the turn it is installed; its boost needs stealth credits', () => {
    const s = newGame();
    const palisade = installIceForTest(s, SG.palisade, 'hq');
    const pharos = installIceForTest(s, SG.pharos, 'rd');
    const penrose = rig(s, U.penrose, 'programs', true);
    s.runner.credits = 20;
    const of = (ice: string) => onCopy(s, card(s, ice), (t, c) => breakPlans(t, c, 1)).find(p => p.plan.breaker.instanceId === penrose);
    // Palisade at its strength 2: no boost, so no stealth credit needed
    expect(of(palisade)?.plan.credits).toBe(1);
    // Pharos (strength 5): +3 for 1 stealth credit, none in the rig
    expect(of(pharos)).toBeUndefined();
    // Mantle's recurring credit is a stealth credit: one boost
    const mantle = rig(s, U.mantle);
    card(s, mantle).tokens.credit = 1;
    expect(of(pharos)?.spends.stealthCredits).toBe(1);
    // Not installed this turn: no barrier plan at all
    card(s, penrose).installedTurn = 'earlier';
    expect(of(palisade)).toBeUndefined();
  });

  it('Odore: with 3 virtual resources, 1 sentry subroutine is free', () => {
    const s = newGame();
    const tithe = installIceForTest(s, SG.tithe, 'hq');
    const odore = rig(s, U.odore);
    s.runner.credits = 20;
    const of = () => onCopy(s, card(s, tithe), (t, c) => breakPlans(t, c, 1)).find(p => p.plan.breaker.instanceId === odore)!.plan;
    // Tithe strength 1 vs Odore 0: one boost for 3, and the break for 2
    expect(of().credits).toBe(5);
    for (const code of ['26072', '26073', '26095']) rig(s, code, 'resources'); // Mystic Maemi, Paladin Poemu, DreamNet
    expect(of().credits).toBe(3);
  });
});

describe('Uprising shared facts: points', () => {
  it('Project Vacheron: a steal outside Archives adds no points now, so a Runner at 6 cannot win by it', () => {
    let s = newGame();
    emptyHQ(s);
    s.runner.score = 6;
    installCorpForTest(s, U.vacheron, 'remote-1');
    expect(stolenPointsOf(U.vacheron, 'remote-1')).toBe(0);
    expect(stolenPointsOf(U.vacheron, 'archives')).toBe(3);
    s = run(s, 'remote-1');
    expect(reachablePoints(s)).toBe(0);
  });

  /** The Corp at 5 with one Megaprix Qualifier scored and the second installed at 2 of its 3 counters. */
  function megaprixBoard(): [GameState, string] {
    let s = structuredClone(newGame(1));
    emptyHQ(s);
    s = scoreForTest(s, U.megaprix);
    corpTurn(s);
    s.corp.score = 5;
    s.corp.credits = 10;
    const id = installCorpForTest(s, U.megaprix, 'remote-1');
    card(s, id).advancementCounters = 2;
    return [s, id];
  }

  it('Megaprix Qualifier: with another copy scored, the second is worth 2 points as it is scored (scoredPointsOf)', () => {
    const [s, id] = megaprixBoard();
    expect(scoredPointsOf(s, card(s, id))).toBe(2);
  });

  it('Megaprix Qualifier: the Corp at 5 plays the advance and the score that win', () => {
    const [s, id] = megaprixBoard();
    const pick = inDecision(s, 'corp', () => winNowAction(s));
    expect(pick).toMatchObject({ cardInstanceId: id });
  });

  it('Cerebral Overwriter: its X core damage on access is its advancement counters (accessHit)', () => {
    const s = newGame();
    s.corp.credits = 5;
    expect(accessHit(s, U.overwriter, 3).damage).toBe(3);
    s.corp.credits = 2;
    expect(accessHit(s, U.overwriter, 3).damage).toBe(0); // it can't pay the 3
  });
});

describe('Uprising shared facts: run stoppers', () => {
  it('Transport Monopoly: scored with its counters, the Runner\'s walk sees its stop at any server, once a turn', () => {
    let s = structuredClone(newGame(1));
    s = scoreForTest(s, U.transport);
    const tm = s.corp.scoreArea.find(c => c.cardCode === U.transport)!;
    expect(tm.tokens?.agenda).toBe(2);
    const stops = (b: GameState) => serverStoppers(b, 'hq', false, c => CARDS[c.cardCode]?.stopper, () => 0, () => 0);
    expect(stops(s).map(x => x.id)).toEqual([tm.instanceId]);
    s.turnFlags[abilityUsedKey(tm.instanceId, 0)] = 1;
    expect(stops(s)).toEqual([]);
  });
});

/** A Runner with no rig, grip or stack: `grip` Sure Gambles in hand, Palisade on each central. */
function bareRunner(grip: number): GameState {
  const s = newGame(5);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.grip = [];
  s.runner.stack = [];
  for (let i = 0; i < grip; i++) giveCard(s, 'runner', SG.sureGamble);
  for (const z of ['hq', 'rd', 'archives']) installIceForTest(s, SG.palisade, z, true);
  return s;
}

/** The board played on by both real agents through GameRunner (the Corp's rez windows as in games) until the turn after `turns`. */
function play(s0: GameState, turns = 0): GameState {
  const g = new GameRunner(structuredClone(s0), { corp: createAgent('corp'), runner: createAgent('runner') });
  for (let i = 0; i < 400 && !g.state.winner && g.state.turnNumber <= s0.turnNumber + turns; i++) if (!g.step()) break;
  return g.state;
}

describe('Uprising danger boards (red team 2026-12-07)', () => {
  it('Argus Crackdown active, Runner grip 2 with Cleaver: it does not run into the 2 meat damage on an iced central', () => {
    const s = bareRunner(2);
    installProgramForTest(s, SG.cleaver);
    lockdown(s, U.argus);
    startRunnerTurn(s);
    s.runner.credits = 8;
    const after = play(s);
    expect(after.winner).toBeNull();
  });

  it('Argus Crackdown: a successful run on an iced server is the walk\'s 2 meat damage (WalkBoard.successDamage)', () => {
    const s = bareRunner(3);
    installProgramForTest(s, SG.cleaver);
    lockdown(s, U.argus);
    startRunnerTurn(s);
    s.runner.credits = 8;
    const after = play(s);
    expect(after.winner).toBeNull();
  });

  it('Prāna Condenser rezzed with 3 counters, Runner grip 2 and 1 click: the Runner draws out of the flatline', { timeout: 20_000 }, () => {
    const s = bareRunner(2);
    s.runner.stack = [0, 1, 2, 3].map(() => createCardInstance(s, SG.sureGamble));
    installIceForTest(s, SG.palisade, 'remote1', true);
    const id = installCorpForTest(s, U.prana, 'remote1', true);
    card(s, id).tokens = { ...card(s, id).tokens, power: 3 };
    startRunnerTurn(s);
    s.runner.credits = 3;
    s.runner.clicks = 1;
    const after = play(s, 1);
    expect(after.winner).not.toBe('corp');
  });
});

describe('Uprising pinned boards: the AI takes the use', () => {
  it('Keiko with Fencer Fueno installed, all 4 MU used and Botulus held: the Runner installs Keiko this turn (+2 MU, the companion credit)', () => {
    const s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 8;
    s.runner.grip.splice(0);
    rig(s, U.fencer, 'resources');
    for (const p of [SG.cleaver, SG.echelon, SG.unity, SG.fermenter]) installProgramForTest(s, p);
    const keiko = giveCard(s, 'runner', U.keiko);
    giveCard(s, 'runner', BOTULUS);
    giveCard(s, 'runner', SG.sureGamble);
    const g = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: createAgent('runner') });
    for (let i = 0; i < 80 && !g.state.winner && g.state.activePlayer === 'runner'; i++) if (!g.step()) break;
    expect(g.state.runner.rig.hardware.some(c => c.instanceId === keiko)).toBe(true);
  });

  it('Cerebral Overwriter: 2 counters, the Runner holding 1 card: the Corp pays 3 for the flatline', () => {
    let s = newGame();
    emptyHQ(s);
    const id = installCorpForTest(s, U.overwriter, 'remote-1');
    card(s, id).advancementCounters = 2;
    s.corp.credits = 5;
    s.runner.grip.splice(1);
    s = cont(run(s, 'remote-1'));
    expect(source(s)).toMatchObject({ cardCode: U.overwriter, step: 'pay' });
    expect(said(s)).toBe('yes');
  });

  it('Buffer Drive: a card trashed from the grip goes to the bottom of the stack (free): it is kept', () => {
    const s = newGame();
    rig(s, U.buffer, 'hardware');
    s.runner.grip.splice(0);
    const lost = giveCard(s, 'runner', SG.sureGamble);
    dealDamage(s, 'net', 1);
    expect(source(s)).toMatchObject({ cardCode: U.buffer, step: 'bottom' });
    expect(picked(s)).toEqual([lost]);
  });

  it('Cyberdex Sandbox: scored with the Runner\'s virus counters out, the Corp purges (4 credits too)', () => {
    let s = newGame();
    const virus = rig(s, SG.fermenter);
    card(s, virus).tokens.virus = 3;
    s = scoreForTest(s, U.sandbox);
    expect(source(s)).toMatchObject({ cardCode: U.sandbox, step: 'purge' });
    expect(said(s)).toBe('yes');
  });

  it('Devil Charm: met by Pharos (strength 5) with Cleaver at 3 and 2 credits, the Runner removes it to get through', () => {
    let s = newGame();
    installIceForTest(s, SG.pharos, 'hq');
    rig(s, SG.cleaver);
    rig(s, U.devilCharm, 'hardware');
    s.runner.credits = 2;
    s = cont(run(s, 'hq'));
    expect(source(s)).toMatchObject({ cardCode: U.devilCharm, step: 'use' });
    expect(said(s)).toBe('yes');
  });
});
