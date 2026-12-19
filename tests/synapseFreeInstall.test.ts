import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, cardDef, executeAction } from '../src/core';
import { createAgent } from '../src/ai';


/**
 * Jeff's bug report #13 (2026-11-04; Synapse Global vs Sebastião, Hard Corp): on turn 1 the Runner
 * removed a tag with Friend of a Friend. Synapse Global ("The first time each turn a tag is removed,
 * you may reveal and install 1 card from HQ, ignoring all costs") fired, but the Corp installed
 * nothing, with Doomscroll in HQ and R&D bare. The board score priced a card leaving HQ above
 * unrezzed ice the Corp can't rez yet (2 credits, Doomscroll costs 3).
 *
 * The fixture is the report's end state with the tag put back and removed again, so the Synapse
 * prompt is open (HQ: Doomscroll, Offworld Office).
 */
const fixture = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/bug-report-13-synapse.json', import.meta.url), 'utf8'));
/**
 * The report's claim, a free install is taken, asked with the Runner out of clicks: with clicks left, installing the hand
 * copy leaves Offworld Office alone in HQ, where one random access takes it for sure (rule 7.3.4a), and the board prices
 * that for the clicks the Runner has left (evaluate.ts hqAgendasExposure; the last pin below).
 */
const outOfClicks = (): GameState => {
  const s = fixture();
  s.runner.clicks = 0;
  return s;
};

function answerAll(s: GameState, agent = createAgent('corp', 'normal')): GameState {
  for (let i = 0; i < 4 && s.pendingPrompts[0]?.side === 'corp'; i++) s = executeAction(s, agent.chooseAction(s));
  return s;
}

describe('Synapse Global free install (bug report #13; untangle U-M commit 5, D7: the chain answers, agendas left out)', () => {
  // Bug report #13's placement, as the model can state it (untangle U4 fix 3 rev 1 ruling, Q4, 2026-12-02; tracker F163):
  // Doomscroll goes on a central the Runner can reach for agendas, HQ or R&D, not Archives or the asset remote. Which of
  // HQ and R&D is the look-ahead's call (the old pin's "bare R&D" alone was not a rule the model holds). Under round 0
  // the hand copy went to a remote (remote-2, protects' clamp ties the servers); under the shipped Corp table it goes on a
  // central. Since the Corp's run gate reads the Runner's own breach worth, a new remote's ice is a safer home for
  // Offworld Office (the hand price's safest remote): new 2.76, the asset remote 2.60, HQ and R&D 2.47, Archives 1.58, so
  // the hand copy starts a scoring remote. Never Archives or the asset remote
  it('installs Doomscroll on HQ, R&D or a new scoring remote, not Archives or the asset remote', () => {
    for (const agent of [createAgent('corp', 'normal')]) {
      const s0 = outOfClicks();
      // The hand copy (HQ's ice already holds a rezzed Doomscroll, so the installed card is found by its instance)
      const id = s0.corp.hq.find(c => cardDef(c).title === 'Doomscroll')!.instanceId;
      const s = answerAll(s0, agent);
      const at = Object.values(s.corp.servers).find(v => v.ice.some(c => c.instanceId === id))?.id;
      expect(['hq', 'rd', 'remote-2']).toContain(at);
    }
  });

  // The rev 2 pin: an agenda in HQ is never the free install's card, as the install reveals it (the price of the reveal
  // is hidden information the score cannot see; L-48, Blind)
  it('never reveals the agenda: Doomscroll goes in, Offworld Office stays in HQ', () => {
    for (const agent of [createAgent('corp', 'normal')]) {
      const s = answerAll(outOfClicks(), agent);
      expect(s.corp.hq.map(c => cardDef(c).title)).toEqual(['Offworld Office']);
      expect(Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]).some(c => cardDef(c).title === 'Doomscroll')).toBe(true);
    }
  });

  // With the Runner's last click to come, neither Doomscroll rezzable (Corp 2 credits, Doomscroll 3) and no breaker in the
  // rig, the install doubles the odds that an HQ access takes Offworld Office: priced, the Corp keeps Doomscroll in HQ.
  // The free ice's own worth is about 0 on this board (install minus decline -0.13 without the HQ price), a gap of its own
  it('with the Runner on 1 click, keeps Doomscroll in HQ beside the agenda', () => {
    for (const agent of [createAgent('corp', 'normal')]) {
      const s0 = fixture();
      expect(s0.runner.clicks).toBe(1);
      const s = answerAll(s0, agent);
      expect(s.corp.hq.map(c => cardDef(c).title).sort()).toEqual(['Doomscroll', 'Offworld Office']);
    }
  });

  it('with only an agenda in HQ, installs nothing', () => {
    const s0 = fixture();
    s0.corp.hq = s0.corp.hq.filter(c => cardDef(c).type_code === 'agenda');
    const pick = s0.pendingPrompts[0];
    if (pick.kind === 'effect_cards') pick.candidateIds = pick.candidateIds.filter(id => s0.corp.hq.some(c => c.instanceId === id));
    const s = answerAll(s0);
    expect(s.corp.hq.map(c => cardDef(c).title)).toEqual(['Offworld Office']);
  });
});
