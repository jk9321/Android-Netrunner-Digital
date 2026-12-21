
import { describe, expect, it } from 'vitest';
import { activePrompt, cardDef, createCardInstance, createInitialGameState, executeAction, getLegalActions, type GameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { scoreNowLine } from '../src/ai/winNow';
import { clicksGivenOf } from '../src/ai/cards';

const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;

function firstCorpMain(): GameState {
  const gr = new GameRunner(createInitialGameState(deckGameSetup(101, deck('std-butts-in-seats'), deck('std-khusyum'))), { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
  for (let n = 0; n < 50; n++) {
    const s = gr.state;
    if (s.activePlayer === 'corp' && !activePrompt(s) && !s.activeRun && s.turnStep?.kind !== 'corp_turn_start' && s.corp.clicks === 3) return s;
    gr.step();
  }
  throw new Error('no Corp main decision');
}

describe('support slot', () => {
  const s = firstCorpMain();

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
    const g = new GameRunner(b, { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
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
    const g = new GameRunner(b, { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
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
    const g = new GameRunner(b, { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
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
