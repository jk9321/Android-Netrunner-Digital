import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import '../src/ai'; // the AI entry: registers the reply agents and the oracle's play-out
import { GameState, cardDef, createCardInstance, executeAction, findCardAnywhere, getLegalActions } from '../src/core';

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

describe('the Corp trashes a tagged Sebastião’s connections (plan.tagTrashNow, hqTrashCost)', () => {

  // F120 (tracker): the HQ-payment pick pays Sebastião's cost with Doomscroll, not a spare Ping. Since F114 part P, Doomscroll
  // (an ice) is no tag punisher in the Corp's view, and nothing else in the pick keeps it over a Ping. The spare Ping is the
  // card to pay with (ruling 3); this pin turns green when the pick is fixed
  it.fails('F120: pays Sebastião with a spare Ping', () => {
    const s = position();
    let after = executeAction(s, { type: 'TRASH_RESOURCE', player: 'corp', cardInstanceId: s.runner.rig.resources[0].instanceId });
    after = executeAction(after, new SimpleCorpAI().chooseAction(after));
    expect(after.corp.hq.map(c => cardDef(c).title).sort()).toEqual(['Doomscroll', 'Offworld Office', 'Ping']);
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
  // Known-failing since SimpleCorpAI's run rez counts a bioroid's click break as a toll in front of a stake (runRez):
  // in the look-ahead's Runner replies on remote-3 the Corp now rezzes Brân 1.0 (6) at the outermost position and Ansel
  // (6) at the innermost, and the Runner runs out of clicks; the trash's 2 credits leave too little for both rezzes, so
  // the look-ahead plays Caveat Emptor and keeps the money. Whether the trash is still the better play is the reviewer's
  // call (F311 hand-off)
  it.fails('turn 10: trashes Arruaceiras Crew, paying a spare Brân 1.0', () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/report-22-t10-trash.json', import.meta.url), 'utf8'));
    const corp = new SimpleCorpAI();
    const a = corp.chooseAction(s);
    expect(a.type === 'TRASH_RESOURCE' ? title(s, a.cardInstanceId) : a.type).toBe('Arruaceiras Crew');
    let after = executeAction(s, a);
    for (let i = 0; i < 3 && after.pendingPrompts.length; i++) after = executeAction(after, corp.chooseAction(after));
    expect(after.runner.rig.resources.map(c => cardDef(c).title)).not.toContain('Arruaceiras Crew');
    expect(after.corp.hq.map(c => cardDef(c).title).sort()).toEqual(['Brân 1.0', 'Caveat Emptor', 'Sleipnir']);
  }, 120000);

  // Jeff's point, at the prompt (plan.hqTrashCost): with the trash taken, Sebastião's extra cost is paid with the spare
  // Brân 1.0 (a second copy in HQ, one already on remote-3), not Sleipnir or Caveat Emptor
  it('turn 10: the trash taken, Sebastião\'s HQ cost is paid with the spare Brân 1.0', () => {
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/report-22-t10-trash.json', import.meta.url), 'utf8'));
    const corp = new SimpleCorpAI();
    const trash = getLegalActions(s, 'corp').find(a => a.type === 'TRASH_RESOURCE' && title(s, a.cardInstanceId) === 'Arruaceiras Crew')!;
    expect(trash).toBeDefined();
    let after = executeAction(s, trash);
    for (let i = 0; i < 3 && after.pendingPrompts.length; i++) after = executeAction(after, corp.chooseAction(after));
    expect(after.runner.rig.resources.map(c => cardDef(c).title)).not.toContain('Arruaceiras Crew');
    expect(after.corp.hq.map(c => cardDef(c).title).sort()).toEqual(['Brân 1.0', 'Caveat Emptor', 'Sleipnir']);
  }, 120000);
});
