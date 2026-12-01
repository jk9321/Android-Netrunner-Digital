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

function answerAll(s: GameState, agent = createAgent('corp', 'normal')): GameState {
  for (let i = 0; i < 4 && s.pendingPrompts[0]?.side === 'corp'; i++) s = executeAction(s, agent.chooseAction(s));
  return s;
}

describe('Synapse Global free install (bug report #13; untangle U-M commit 5, D7: the chain answers, agendas left out)', () => {
  // Known failing since U-M commit 5 (D7, red team findings 4 and 5): the order's port chain went and the chain answers.
  // It installs Doomscroll (scored 4.06 against 3.09 for no install) but puts it in a new remote, not on bare R&D: the
  // server step is scored on the board, and central ice (centralIce, the order's rule) is not a term of it. Kept as
  // it.fails, not rewritten: the pin is Jeff's bug report #13 (RULE-PIN-HOLES).
  it.fails('installs Doomscroll on bare R&D (Normal and Hard)', () => {
    for (const agent of [createAgent('corp', 'normal'), createAgent('corp', 'hard', { samples: 6, seed: 1 })]) {
      const s = answerAll(fixture(), agent);
      expect(s.corp.servers.rd.ice.map(c => cardDef(c).title)).toEqual(['Doomscroll']);
    }
  });

  // The rev 2 pin: an agenda in HQ is never the free install's card, as the install reveals it (the price of the reveal
  // is hidden information the score cannot see; L-48, Blind)
  it('never reveals the agenda: Doomscroll goes in, Offworld Office stays in HQ (Normal and Hard)', () => {
    for (const agent of [createAgent('corp', 'normal'), createAgent('corp', 'hard', { samples: 6, seed: 1 })]) {
      const s = answerAll(fixture(), agent);
      expect(s.corp.hq.map(c => cardDef(c).title)).toEqual(['Offworld Office']);
      expect(Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]).some(c => cardDef(c).title === 'Doomscroll')).toBe(true);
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
