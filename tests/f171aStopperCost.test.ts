/**
 * F171a (brief netrunner-ai/untangle/briefs/f171-stopper-cost-priced.md, rev 1 ruling; red team
 * adversarial/2026-12-02-f171/findings.md): where a run stakes nothing (runLoss 0), a Corp run stopper's answer is
 * scored on its paid board (promptChain.ts stopperPaidScore), so Anoetic Void's stop is declined when its cost buys nothing.
 * Card text (src/data): Anoetic Void 30050 "Whenever the Runner approaches this server, you may pay 2 credits and trash
 * 2 cards from HQ. If you do, end the run." Regolith Mining License 30071 "When you rez this asset, load 15 credits onto
 * it. When it is empty, trash it." Rules (Comprehensive Rules v26.03): 6.9.4g (the approach to the server, when Anoetic
 * Void's trigger is met); 1.16.1 (a cost is paid in full or not at all); 4.4.6b (a card trashed from HQ goes to Archives
 * facedown, where the Runner can access it); 7.3.1 (the Runner breaches the server and accesses its cards).
 * Boards: the joint checkpoint hunt's saved states (adversarial/2026-12-02-joint-cp-hunt/states/av-*.json), each at the
 * Corp's Anoetic Void approach prompt. Every pin asks the Normal Corp's decision (createAgent, as the batches play).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameAction, GameState, activePrompt, cardDef } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { CARDS } from '../src/ai/cards';
import { runLoss } from '../src/ai/corp/pools';
import { stopperStats } from '../src/ai/promptChain';

const T = 60_000;
const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f171/av-${name}.json`, import.meta.url), 'utf8')) as GameState;
const answer = (s: GameState): string => {
  const a = new SimpleCorpAI().chooseAction(structuredClone(s)) as GameAction & { choice?: { optionId?: string } };
  return a.choice?.optionId ?? JSON.stringify(a);
};
const avPrompt = (s: GameState) => {
  const p = activePrompt(s) as unknown as { side: string; source: { cardCode: string; step: string } };
  return [p.side, p.source.cardCode, p.source.step];
};
const titles = (cs: { cardCode: string }[]) => cs.map(c => cardDef(c as never).title);

describe('F171a: Anoetic Void at runLoss 0 is priced on its paid board', () => {
  // a651 T2 (hunt: 4 fires on this remote, the Corp to 0 credits, lost 0-7): remote-1 holds Anoetic Void alone; HQ is
  // Send a Message, Seamless Launch, Manegarm Skunkworks. Paid yes trashes Seamless Launch + Manegarm Skunkworks
  // (the Corp's own trash answer keeps the agenda), and still loses to "no" by 9.8 (in the decision's hand frame).
  it('a651 T2: AV-only remote, no agenda anywhere on it: no', { timeout: T }, () => {
    const s = board('a651-T2');
    expect(avPrompt(s)).toEqual(['corp', '30050', 'approach']);
    expect(s.corp.servers['remote-1'].root.map(c => c.cardCode)).toEqual(['30050']);
    expect(runLoss(s)).toBe(0);
    expect(answer(s)).toBe('no');
  });

  // a699 T5 (hunt: trashed Orbital Superiority and Offworld Office to stop a run on an empty server): HQ is three agendas,
  // so the cost is two of them to Archives facedown (4.4.6b) for nothing.
  it('a699 T5: empty server, three agendas in HQ: no', { timeout: T }, () => {
    const s = board('a699-T5');
    expect(avPrompt(s)).toEqual(['corp', '30050', 'approach']);
    expect(runLoss(s)).toBe(0);
    expect(titles(s.corp.hq)).toEqual(['Orbital Superiority', 'Offworld Office', 'Send a Message']);
    expect(answer(s)).toBe('no');
  });

  // Guards: runLoss > 0 is F171b's (waits on F173); runPrice is unchanged, and these answers stay today's.
  it('n633 T12 (guard): HQ run, Runner on 0, runLoss > 0: yes, as today', { timeout: T }, () => {
    const s = board('n633-T12');
    expect(s.activeRun?.server).toBe('hq');
    expect(runLoss(s)).toBeGreaterThan(0);
    expect(answer(s)).toBe('yes');
  });
  // Red team S2: Archives holds 6 points facedown with no ice and the Runner is on 2: "no" loses the game on this run.
  // "Yes" is right; the hunt's it.fails pin ("answers no") was wrong.
  it('n633 T13 (guard): Archives run, 6 points facedown there, runLoss > 0: yes, as today', { timeout: T }, () => {
    const s = board('n633-T13');
    expect(s.activeRun?.server).toBe('archives');
    expect(runLoss(s)).toBeGreaterThan(0);
    expect(answer(s)).toBe('yes');
  });

  // The stopper answer is found by the card's entry (CardAI.stopper, U8) and its board, never by card code or option id:
  // without the entry, the answer is today's (yes and no tie on the one-step board; yes is listed first).
  it('keyed by the stopper entry: without it the a651 T2 answer is today\'s yes', { timeout: T }, () => {
    const s = board('a651-T2');
    const entry = CARDS['30050'];
    const was = entry.stopper;
    try {
      delete entry.stopper;
      expect(answer(s)).toBe('yes');
    } finally {
      entry.stopper = was;
    }
  });

  it('counts each paid board it priced (stopperStats)', { timeout: T }, () => {
    const s = board('a651-T2');
    stopperStats.on = true;
    const before = { ...stopperStats };
    try {
      answer(s);
      expect(stopperStats.paid).toBeGreaterThan(before.paid);
      expect(stopperStats.refused).toBe(before.refused);
    } finally {
      stopperStats.on = false;
    }
  });

  // Red team M1 (accepted knowingly in F171a; tracker F176, owner corp/pools.ts: runLoss pricing a root trash): runLoss
  // reads agendas only, so a loaded asset the Runner will trash is not at stake to it. a651 T2 with a rezzed Regolith
  // Mining License holding 15 credits beside Anoetic Void and 3 more cards in HQ: the fix answers no, and the Runner
  // trashes Regolith (and the Void) on access (7.3.1). "Yes" (2 credits, Scatter Field + Flyswatter) is right here.
  it.fails('M1, tracker F176 (known-failing, root trash not in runLoss): Regolith with 15 credits beside AV: yes', { timeout: T }, () => {
    const s = board('a651-T2');
    const regolith = { ...createCardInstance(s, '30071'), isRezzed: true, tokens: { credit: 15 } };
    s.corp.servers['remote-1'].root.push(regolith);
    s.corp.hq.push(...s.corp.rd.splice(0, 3));
    expect(titles(s.corp.hq).slice(3)).toEqual(['Scatter Field', 'Flyswatter', 'Brân 1.0']);
    expect(runLoss(s)).toBe(0);
    expect(answer(s)).toBe('yes');
  });
});
