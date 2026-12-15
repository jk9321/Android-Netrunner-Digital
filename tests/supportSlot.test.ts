/**
 * The Corp planner's support slot (plan.supportSlot, corp/candidates.ts plannerIntake): a support play the credit test files
 * behind the credit click (an operation, ability or non-agenda advance whose one-step value is below its clicks' credits,
 * not econ) is always among the planner's candidates, so the look-ahead prices it. Board: High Speed Rail's sister list
 * butts in seats v KhusYUM, seed 101, the Corp's first main decision (support-builds/build1 board A): Nanomanagement is
 * legal and filed behind at about -8, and the first four plus the agenda slot leave it out.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { activePrompt, cardDef, createCardInstance, createInitialGameState, executeAction, getLegalActions, type GameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { asRanked, corpCandidates, plannerIntake, supportPlay } from '../src/ai/corp/candidates';
import { plan, withPricing } from '../src/ai/pricing';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { scoreNowLine } from '../src/ai/winNow';
import { clicksGivenOf } from '../src/ai/cards';

const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;

function firstCorpMain(): GameState {
  const gr = new GameRunner(createInitialGameState(deckGameSetup(101, deck('std-butts-in-seats'), deck('std-khusyum'))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let n = 0; n < 50; n++) {
    const s = gr.state;
    if (s.activePlayer === 'corp' && !activePrompt(s) && !s.activeRun && s.turnStep?.kind !== 'corp_turn_start' && s.corp.clicks === 3) return s;
    gr.step();
  }
  throw new Error('no Corp main decision');
}

const titleOf = (s: GameState, id?: string) => {
  const c = s.corp.hq.find(x => x.instanceId === id);
  return c ? cardDef(c).title : '';
};

function intake(s: GameState, supportSlot: boolean) {
  return withPricing({ plan: { ...plan(), supportSlot } }, () => {
    const order = corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false });
    const open = asRanked(s, order).filter(r => r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');
    return { order, ...plannerIntake(open, 4) };
  });
}

describe('support slot (plan.supportSlot)', () => {
  const s = firstCorpMain();

  it('marks Nanomanagement as a support play the credit test filed behind', () => {
    const { order } = intake(s, true);
    const nano = order.find(c => c.action.type === 'PLAY_OPERATION_OR_EVENT' && titleOf(s, (c.action as { cardInstanceId: string }).cardInstanceId) === 'Nanomanagement');
    expect(nano).toBeDefined();
    expect(nano!.behind).toBe(true);
    expect(nano!.support).toBe(true);
    // Econ cards and installs never take the slot
    for (const c of order.filter(x => x.support)) expect(['PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'ADVANCE_CARD']).toContain(c.action.type);
  });

  it('puts it among the planner candidates in the support slot, and leaves the intake as it was with the switch off', () => {
    const on = intake(s, true);
    const off = intake(s, false);
    const slotted = [...on.slots].find(([, slot]) => slot === 'support')?.[0];
    expect(slotted && titleOf(s, (slotted.action as { cardInstanceId: string }).cardInstanceId)).toBe('Nanomanagement');
    expect(on.picked.slice(0, off.picked.length).map(p => p.action)).toEqual(off.picked.map(p => p.action));
    expect(on.picked.length).toBe(off.picked.length + 1);
    expect([...off.slots.values()]).not.toContain('support');
  });

  it('judges money by what the play does on this board, not by the econ tag', () => {
    const b = structuredClone(s);
    const hedge = createCardInstance(b, '30075');
    b.corp.hq.push(hedge);
    const play = (id: string) => getLegalActions(b, 'corp').find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && a.cardInstanceId === id)!;
    // Hedge Fund: credits only, so money (Q6's), not support
    expect(cardDef(hedge).title).toBe('Hedge Fund');
    expect(supportPlay(b, play(hedge.instanceId), executeAction(b, play(hedge.instanceId)))).toBe(false);
    // Nanomanagement: the board is unchanged but it gives clicks, so support
    const nano = b.corp.hq.find(c => cardDef(c).title === 'Nanomanagement')!;
    expect(supportPlay(b, play(nano.instanceId), executeAction(b, play(nano.instanceId)))).toBe(true);
  });

  it('plays Nanomanagement when its extra click scores this turn, and spends the clicks it gives (Jeff 12-14)', () => {
    // Méliès (5) installed with 1 counter, 3 clicks, 10 credits: three advances leave it at 4; Nanomanagement nets a
    // click (4 credits, 1 click, gains 2), so the turn makes the four advances and scores (rules 1.17.3a)
    const mel = s.corp.hq.find(c => cardDef(c).title === 'Méliès City Luxury Line')!;
    let b = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === mel.instanceId && a.asNewRemote)!);
    while (activePrompt(b)) b = executeAction(b, getLegalActions(b, 'corp')[0]);
    b = structuredClone(b);
    b.corp.clicks = 3;
    b.corp.credits = 10;
    Object.values(b.corp.servers).flatMap(v => v.root).find(c => c.instanceId === mel.instanceId)!.advancementCounters = 1;
    const g = new GameRunner(b, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const played: string[] = [];
    for (let n = 0; n < 40 && g.state.activePlayer === 'corp'; n++) {
      const before = g.state;
      g.step();
      const a = g.last as { type: string; cardInstanceId?: string } | undefined;
      const card = a?.cardInstanceId ? [...before.corp.hq, ...Object.values(before.corp.servers).flatMap(v => v.root)].find(c => c.instanceId === a.cardInstanceId) : undefined;
      if (a) played.push(`${a.type} ${card ? cardDef(card).title : ''}`.trim());
    }
    expect(played).toContain('PLAY_OPERATION_OR_EVENT Nanomanagement');
    expect(played.filter(p => p === 'ADVANCE_CARD Méliès City Luxury Line')).toHaveLength(4);
    expect(g.state.corp.scoreArea.some(c => c.instanceId === mel.instanceId)).toBe(true);
  }, 120_000);
  it("counts a click a card gains in the score-this-turn bound (RD2, the entry's clicksGiven): Wage Workers' fourth click scores Offworld Office", () => {
    // The click gainers' entries (Nanomanagement nets 1; Otto Campaign's clicks come as the turn begins: tests/cardMarks.test.ts)
    const titles = ['Wage Workers', 'Otto Campaign', 'Petty Cash', 'Sudden Commandment', 'Red Level Clearance', 'Nanomanagement', 'Hedge Fund'];
    const codes: Record<string, string> = { 'Wage Workers': '34033', 'Otto Campaign': '35040', 'Petty Cash': '35081', 'Sudden Commandment': '34119', 'Red Level Clearance': '26037', Nanomanagement: '35043', 'Hedge Fund': '30075' };
    expect(titles.map(t => clicksGivenOf(codes[t]))).toEqual([1, 0, 1, 1, 1, 1, 0]);
    // Wage Workers rezzed, Offworld Office (4 to score) installed with no counters, 3 clicks, no operation in HQ: the
    // third advance gains the fourth click (Wage Workers), so the turn scores; before, the bound (3 clicks for 4
    // counters) cut the line and Q3 found none
    let b = s;
    const ww = b.corp.hq.find(c => cardDef(c).title === 'Wage Workers')!;
    b = executeAction(b, getLegalActions(b, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === ww.instanceId && a.asNewRemote)!);
    while (activePrompt(b)) b = executeAction(b, getLegalActions(b, 'corp')[0]);
    b = structuredClone(b);
    const office = createCardInstance(b, '30067');
    b.corp.hq.push(office);
    b = executeAction(b, getLegalActions(b, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === office.instanceId && a.asNewRemote)!);
    while (activePrompt(b)) b = executeAction(b, getLegalActions(b, 'corp')[0]);
    b = structuredClone(b);
    b.corp.clicks = 3;
    b.corp.credits = 15;
    b.corp.hq = b.corp.hq.filter(c => cardDef(c).type_code !== 'operation' && cardDef(c).type_code !== 'agenda');
    Object.values(b.corp.servers).flatMap(v => v.root).find(c => c.instanceId === ww.instanceId)!.isRezzed = true;
    expect(scoreNowLine(b)).toMatchObject({ type: 'ADVANCE_CARD', cardInstanceId: office.instanceId });
    const g = new GameRunner(b, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    for (let n = 0; n < 40 && g.state.activePlayer === 'corp'; n++) g.step();
    expect(g.state.corp.scoreArea.some(c => c.instanceId === office.instanceId)).toBe(true);
  }, 120_000);
});

describe('Neurospike after a score (tracker F260, valuation: known-failing)', () => {
  // Méliès installed at 4 of 5, 3 clicks, 10 credits, Neurospike in HQ: the turn scores Méliès (3 points), then on its
  // last click the support slot plays Neurospike out (3 net damage, the Runner's grip 5 -> 2) and the look-ahead prices it
  // 39.1 against a draw's 45.0, so the Corp draws. Routed after PF2 (the Runner's damage clock may move the grip price)
  it.fails('plays Neurospike for 3 once Méliès is scored', () => {
    let b = firstCorpMain();
    const mel = b.corp.hq.find(c => cardDef(c).title === 'Méliès City Luxury Line')!;
    b = executeAction(b, getLegalActions(b, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === mel.instanceId && a.asNewRemote)!);
    while (activePrompt(b)) b = executeAction(b, getLegalActions(b, 'corp')[0]);
    b = structuredClone(b);
    b.corp.clicks = 3;
    b.corp.credits = 10;
    Object.values(b.corp.servers).flatMap(v => v.root).find(c => c.instanceId === mel.instanceId)!.advancementCounters = 4;
    const neuro = createCardInstance(b, '30049');
    b.corp.hq.push(neuro);
    const g = new GameRunner(b, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const played: string[] = [];
    for (let n = 0; n < 40 && g.state.activePlayer === 'corp'; n++) {
      g.step();
      const a = g.last as { type: string; cardInstanceId?: string } | undefined;
      if (a?.cardInstanceId) played.push(a.cardInstanceId);
    }
    expect(g.state.corp.scoreArea.some(c => c.instanceId === mel.instanceId)).toBe(true);
    expect(played).toContain(neuro.instanceId);
  }, 120_000);
});

describe('forward boards (build 1: the support play won when played forward to a finish, 3 seeds each)', () => {
  const board = (n: number): GameState => JSON.parse(readFileSync(new URL(`./fixtures/support-forward-${n}.json`, import.meta.url), 'utf8'));
  const pick = (s: GameState) => {
    const a = createAgent('corp', 'normal').chooseAction(s) as { type: string; cardInstanceId?: string };
    const card = a.cardInstanceId ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => v.root)].find(c => c.instanceId === a.cardInstanceId) : undefined;
    return `${a.type} ${card ? cardDef(card).title : ''}`.trim();
  };
  // Board 4 (A Perfect Flag v Bling, seed 202, turn 2, 1 click): Spin Doctor's one sample (25.89) was above Logjam on
  // R&D (22.35) but outside the top 3 first samples. plan.supportPickable gives its line the extras, and its mean falls to
  // 20.62: the one-turn reply prices it below Logjam, while forward play to a finish won 3/3 with it v 1/3. Since the
  // Runner reads a facedown Archives card at the Archives agenda share (hiddenPool.ts archivesAgendaShare), its sampled
  // reply no longer spends its turn on this Spin Doctor (inferred, not traced), and every line that keeps the Spin Doctor installed falls
  // (first samples: Perfect Recall on Archives 24.99 -> 21.12, Logjam on R&D 22.35 -> 19.89; the Spin Doctor use 20.62,
  // unchanged), so the Corp uses it. The reply's valuation still does not see what forward play sees
  it('board 4: uses Spin Doctor', () => {
    expect(pick(board(4))).toBe('USE_ABILITY Spin Doctor');
  }, 180_000);
  // Board 7 (A Kingly Gift v Pop Sound, seed 101, turn 2, 3 clicks): the money step (Q6) played Petty Cash over the
  // look-ahead's Sudden Commandment; Q6 now keeps the click where the look-ahead's pick is a support play. Forward: 3/3 v 1/3
  it('board 7: plays Sudden Commandment (the money step keeps the look-ahead\'s support pick)', () => {
    expect(pick(board(7))).toBe('PLAY_OPERATION_OR_EVENT Sudden Commandment');
  }, 180_000);
  it('board 7, plan.supportMoneyYield off: the money step plays Petty Cash', () => {
    const saved = tuning.plan;
    try {
      applyPlanOff('supportMoneyYield');
      expect(pick(board(7))).toBe('PLAY_OPERATION_OR_EVENT Petty Cash');
    } finally {
      tuning.plan = saved;
    }
  }, 180_000);
});
