import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, cardDef, createCardInstance, executeAction, findCardAnywhere } from '../src/core';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { createAgent } from '../src/ai';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { inDecision } from './helpers/pricing';

/**
 * Jeff (2026-11-04, playing Sebastião Souza Pessoa against the Hard Corp): the Corp never trashed any of his
 * connection resources while he was tagged. Three things kept it from the basic trash action (rule 4.4.1):
 * - plan.tagTrashNow: a tag was worth this turn's trash, so holding the tag looked as good as using it;
 * - plan.ownTrashRisk: the Corp priced a tagged Runner's resources with the risk of its own trash action;
 * - plan.hqTrashCost: Sebastião's extra cost (a card from HQ) was priced at the flat worth of a card in hand.
 *
 * Position: bug report #13's game moved to a Corp turn (Corp identity Jinteki: Restoring Humanity): Sebastião tagged with Manuel Lattes de Moura,
 * Lago Paranoá Shelter and Arruaceiras Crew installed; the Corp has 8 credits and HQ Doomscroll,
 * Offworld Office and two Pings, 2 clicks left.
 */
function position(): GameState {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/bug-report-13-synapse.json', import.meta.url), 'utf8'));
  s.pendingPrompts = [];
  s.activePlayer = 'corp';
  s.turnStep = undefined;
  s.corp.clicks = 2;
  s.corp.credits = 8;
  s.runner.tags = 1;
  s.turnNumber = 3;
  // Synapse Global's own tag ability (remove 1 tag: gain 2 credits) is a different choice; a plain Corp identity here
  const id = createCardInstance(s, '30043'); // Jinteki: Restoring Humanity
  id.isRezzed = true;
  s.corp.identity = id;
  for (const code of ['30055', '30055']) s.corp.hq.push(createCardInstance(s, code)); // two spare Pings to pay Sebastião with
  for (const code of ['34075', '34009', '34073']) {
    const c = createCardInstance(s, code);
    c.isRezzed = true;
    c.faceUp = true;
    s.runner.rig.resources.push(c);
  }
  return s;
}

const title = (s: GameState, id: string) => cardDef(findCardAnywhere(s, id)!).title;

/** The Corp's main actions, best first, as the deck-aware rule-based AI ranks them. */
function ranked(s: GameState): string[] {
  return inDecision(s, 'corp', () => new HeuristicCorpAI({ planner: false }).rankMainActions(s)).map(r =>
    r.action.type === 'TRASH_RESOURCE' ? `trash ${title(s, r.action.cardInstanceId)}` : r.action.type,
  );
}

// ownTrashRisk is deleted (F108, 2026-11-25: the tagged rate it switched off for the deciding Corp is gone for both sides)
const PLANS = ['tagTrashNow', 'hqTrashCost'] as const;
const before = (list: string[], a: string, b: string) => list.indexOf(a) >= 0 && list.indexOf(a) < list.indexOf(b);

describe('the Corp trashes a tagged Sebastião’s connections (plan.tagTrashNow, hqTrashCost)', () => {
  it('trashing Manuel Lattes de Moura beats a click for a credit or a card', () => {
    const s = position();
    const list = ranked(s);
    expect(before(list, 'trash Manuel Lattes de Moura', 'GAIN_CREDIT')).toBe(true);
    expect(before(list, 'trash Manuel Lattes de Moura', 'DRAW_CARD')).toBe(true);
    let after = executeAction(s, { type: 'TRASH_RESOURCE', player: 'corp', cardInstanceId: s.runner.rig.resources[0].instanceId });
    after = executeAction(after, createAgent('corp', 'normal').chooseAction(after));
    expect(after.runner.rig.resources.map(c => cardDef(c).title)).not.toContain('Manuel Lattes de Moura');
  });

  // F120 (tracker): the HQ-payment pick pays Sebastião's cost with Doomscroll, not a spare Ping. Since F114 part P, Doomscroll
  // (an ice) is no tag punisher in the Corp's view, and nothing else in the pick keeps it over a Ping. The spare Ping is the
  // card to pay with (ruling 3); this pin turns green when the pick is fixed
  it.fails('F120: pays Sebastião with a spare Ping', () => {
    const s = position();
    let after = executeAction(s, { type: 'TRASH_RESOURCE', player: 'corp', cardInstanceId: s.runner.rig.resources[0].instanceId });
    after = executeAction(after, createAgent('corp', 'normal').chooseAction(after));
    expect(after.corp.hq.map(c => cardDef(c).title).sort()).toEqual(['Doomscroll', 'Offworld Office', 'Ping']);
  });

  // What the two plans change on this board. Under the re-counted run pace Manuel's trash ranks above a credit and a card
  // on its own price; without the plans Arruaceiras Crew and Lago still rank first
  it('without tagTrashNow and hqTrashCost, Manuel ranks above a credit and a card, and Arruaceiras Crew and Lago rank first', () => {
    for (const p of PLANS) tuning.plan[p] = false;
    try {
      const list = ranked(position());
      expect(before(list, 'trash Manuel Lattes de Moura', 'GAIN_CREDIT')).toBe(true);
      expect(before(list, 'trash Manuel Lattes de Moura', 'DRAW_CARD')).toBe(true);
      expect(list.slice(0, 2).sort()).toEqual(['trash Arruaceiras Crew', 'trash Lago Paranoá Shelter']);
    } finally {
      for (const p of PLANS) tuning.plan[p] = true;
    }
  });
});

/**
 * Pin for plan.hqTrashCost on Jeff's game #22 (Step 4 Stage C7 leave-one-out, AI Coordinator 18:26Z). Position
 * (tests/fixtures/report-22-t10-trash.json): turn 10, the Corp with 3 clicks and 9 credits, HQ two Brân 1.0, Sleipnir
 * and Caveat Emptor; Sebastião tagged twice with Arruaceiras Crew installed (take a tag: the encountered ice gets -2
 * strength; trash it, 2 credits: trash that ice at strength 0 or less, so Flyswatter on remote-1 at once).
 * Why the trash is the better play: the basic trash needs the Runner tagged (rule 5.2.6g), which the Runner can clear
 * on its turn, while Caveat Emptor is just as good next turn; and Sebastião's extra cost is one card from HQ, here a
 * spare Brân 1.0 (6 to rez, with a second copy in HQ and one already on remote-3), worth far less than a card in hand.
 * With hqTrashCost left out (Stage C7 leave-one-out) the Corp played Caveat Emptor and leaves the crew in place.
 * The trash here comes from plan.corpDebts.tagFirst (an L-48 debt since untangle U3-del: the look-ahead alone plays
 * Caveat Emptor, the second test). It goes when the learned rounds price a tag's use (tracker: the tag's price).
 */
describe('the Corp pays Sebastião’s HQ cost with its least useful card (plan.hqTrashCost, report-22)', () => {
  it('turn 10: trashes Arruaceiras Crew, paying a spare Brân 1.0', () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/report-22-t10-trash.json', import.meta.url), 'utf8'));
    const corp = createAgent('corp', 'normal');
    const a = corp.chooseAction(s);
    expect(a.type === 'TRASH_RESOURCE' ? title(s, a.cardInstanceId) : a.type).toBe('Arruaceiras Crew');
    let after = executeAction(s, a);
    for (let i = 0; i < 3 && after.pendingPrompts.length; i++) after = executeAction(after, corp.chooseAction(after));
    expect(after.runner.rig.resources.map(c => cardDef(c).title)).not.toContain('Arruaceiras Crew');
    expect(after.corp.hq.map(c => cardDef(c).title).sort()).toEqual(['Brân 1.0', 'Caveat Emptor', 'Sleipnir']);
  }, 120000);

  // Off is the deletion (U3-del commit 2, a31d1c7) on this tree: fe06b59, the branch with tagFirst deleted, plays Caveat
  // Emptor here too. a31d1c7's own tree purges instead; it has the money step deleted (ad3768f, since reverted) and
  // predates beta's U1d, R-146 and I83.
  // Build 1 (plan.corpDebts.moneyStep off by default) on the re-counted odds: with the money step off as well, the Corp
  // purges here, as a31d1c7's tree did (the support slot changes nothing); fe06b59 had the money step, so this arm turns it on
  it('plan.corpDebts.tagFirst off plays as tagFirst deleted (fe06b59): Caveat Emptor', () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/report-22-t10-trash.json', import.meta.url), 'utf8'));
    const saved = tuning.plan;
    try {
      applyPlanOff('corpDebts.tagFirst');
      applyPlanOff('+corpDebts.moneyStep');
      const a = createAgent('corp', 'normal').chooseAction(s);
      expect(a.type === 'PLAY_OPERATION_OR_EVENT' ? title(s, a.cardInstanceId) : a.type).toBe('Caveat Emptor');
    } finally {
      tuning.plan = saved;
    }
  }, 120000);
});
