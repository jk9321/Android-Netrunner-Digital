/**
 * Build 1 part 1b (plan.linePlacers): the counted two-turn line (corp/lines.ts scoreInTwo) counts a card that places
 * advancement counters on the agenda this turn, played on an engine copy after the advances (1b red team S1, S3, S4).
 * Board (the support red team's repro, adversarial/2026-12-14-support-gate/repro-q5flood.test.ts): Send a Message
 * (5 to score) installed with no counters in remote-1 behind two Whitespace, Nico Campaigns behind Palisade in remotes 2
 * and 3, Flood the Market and Hedge Fund in HQ, 2 clicks, 15 credits. Flood places 3 (three iced remotes with a root
 * card) for its 2 clicks (a double) and 3 credits, where two advances place 2: the line becomes Flood now, 2 next turn.
 */
import { describe, expect, it } from 'vitest';
import { GameState, cardDef, executeAction } from '../src/core';
import { createAgent } from '../src/ai';
import { lineStep, scoreInTwoPick } from '../src/ai/corp/placement';
import { scoreInTwo } from '../src/ai/corp/lines';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { giveCard, installCorpForTest, installIceForTest, newGame } from './helpers';
import { inDecision } from './helpers/pricing';

const SEND = '30069', WHITESPACE = '30074', PALISADE = '30072', NICO = '30037', FLOOD = '36053', HEDGE = '30075';
function board(): GameState {
  const s = structuredClone(newGame(1));
  s.corp.rd.push(...s.corp.hq.splice(0));
  s.corp.credits = 15;
  s.corp.clicks = 2;
  s.corp.score = 2;
  installCorpForTest(s, SEND, 'remote-1');
  installIceForTest(s, WHITESPACE, 'remote-1', true);
  installIceForTest(s, WHITESPACE, 'remote-1', false);
  for (const r of ['remote-2', 'remote-3']) {
    installCorpForTest(s, NICO, r);
    installIceForTest(s, PALISADE, r, true);
  }
  giveCard(s, 'corp', FLOOD);
  giveCard(s, 'corp', HEDGE);
  s.runner.credits = 1;
  return s;
}
const title = (s: GameState, id?: string) => {
  const c = [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => v.root)].find(x => x.instanceId === id);
  return c ? cardDef(c).title : '';
};
const off = <T>(fn: () => T): T => {
  const was = tuning.plan;
  try {
    applyPlanOff('linePlacers');
    return fn();
  } finally {
    tuning.plan = was;
  }
};

const LA_COSTA = '26112', OFFWORLD = '30067';
const sam = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.cardCode === SEND)!;

describe('part 1b: a this-turn placer in the two-turn line (plan.linePlacers)', () => {
  it('counts Flood the Market: Flood now, 2 advances next turn (off: 2 advances now, 3 next), and plays it', () => {
    const s = board();
    const on = inDecision(s, 'corp', () => scoreInTwo(s));
    expect(on).toMatchObject({ agenda: 'Send a Message', form: 'installed', advanceNow: 0, advanceNext: 2, placer: { type: 'PLAY_OPERATION_OR_EVENT', placed: 3 } });
    expect(title(s, on!.placer!.id)).toBe('Flood the Market');
    expect(off(() => inDecision(s, 'corp', () => scoreInTwo(s)))).toMatchObject({ advanceNow: 2, advanceNext: 3 });
    expect(off(() => inDecision(s, 'corp', () => scoreInTwo(s)))?.placer).toBeUndefined();
    // Q5 plays the placer, and the held line records it
    const step = inDecision(s, 'corp', () => lineStep(s, null));
    expect(step && title(s, (step as { cardInstanceId?: string }).cardInstanceId)).toBe('Flood the Market');
    const { action, held } = inDecision(s, 'corp', () => scoreInTwoPick(s, step!, null));
    expect(held?.placed).toBe(true);
    let after = executeAction(s, action);
    for (let i = 0; i < 3 && after.pendingPrompts.length; i++) after = executeAction(after, createAgent('corp', 'normal', {}).chooseAction(after));
    expect(sam(after).advancementCounters).toBe(3);
    expect(createAgent('corp', 'normal', {}).chooseAction(s)).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT', cardInstanceId: on!.placer!.id });
  }, 120_000);

  it("counts a placer only where its counters go on the line's agenda (a second agenda and an advanceable ice elsewhere)", () => {
    for (const extra of [OFFWORLD, 'tree']) {
      const s = board();
      if (extra === OFFWORLD) {
        installCorpForTest(s, OFFWORLD, 'remote-4');
        installIceForTest(s, PALISADE, 'remote-4', true);
      } else installIceForTest(s, '34059', 'remote-2', true);
      const line = inDecision(s, 'corp', () => scoreInTwo(s));
      // With Offworld Office (4 to score) iced elsewhere, the Corp's own answer puts Flood's 4 on it (a score this turn,
      // Q3's), so the line counts no placer; with Tree Line on remote-2, the 3 go on Send a Message
      if (extra === OFFWORLD) {
        expect(line?.placer).toBeUndefined();
        continue;
      }
      expect(line?.placer?.placed).toBe(3);
      if (!line?.placer) continue;
      let after = executeAction(s, inDecision(s, 'corp', () => lineStep(s, null))!);
      for (let i = 0; i < 3 && after.pendingPrompts.length; i++) after = executeAction(after, createAgent('corp', 'normal', {}).chooseAction(after));
      const target = Object.values(after.corp.servers).flatMap(v => v.root).find(c => c.instanceId === line.agendaId)!;
      const was = Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === line.agendaId)!;
      expect(target.advancementCounters - was.advancementCounters, extra).toBe(line.placer.placed);
    }
  }, 120_000);

  it("counts La Costa Grid's counter as the next turn begins (rezzed, in the agenda's root)", () => {
    const s = board();
    s.corp.hq = s.corp.hq.filter(c => c.cardCode !== FLOOD);
    installCorpForTest(s, LA_COSTA, 'remote-1', true);
    // 5 to score, 3 clicks next turn: one advance now, three next with La Costa's one (off: two now)
    expect(inDecision(s, 'corp', () => scoreInTwo(s))).toMatchObject({ advanceNow: 1, advanceNext: 3 });
    expect(off(() => inDecision(s, 'corp', () => scoreInTwo(s)))).toMatchObject({ advanceNow: 2, advanceNext: 3 });
  }, 120_000);
});
