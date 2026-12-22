/**
 * Untangle U8 (brief netrunner-ai/untangle/briefs/u8-stopper-entries.md): the Corp's run stoppers are card entries
 * (CardAI.stopper: cost, effect, where) read by one policy keyed by the cost (corp/rez.ts STOPPER_POLICY), play-identical
 * to the five card-coded branches it replaced. These pin the entries and the policy's text; the boards that played the
 * old Corp's stopper decision went with it.
 *
 * Card text (Comprehensive Rules v26.03 1.13 paid abilities, 9.2.8 hosted counters as a cost):
 *  - LEO Construction (35035): "Once per turn -> Trash 1 rezzed bioroid card in the root of or protecting the attacked
 *    server: End the run."
 *  - The Red Room (36045): "Hosted power counter: End the run. Use this ability only during a run against another server."
 *  - Event Horizon (36058): "[trash]: End the run. Use this ability only during a run against this server."
 *  - Perfect Recall (36035): "Hosted power counter: Reveal 1 card in HQ. The Runner cannot steal or trash copies of that
 *    card for the remainder of this run."
 *  - Proprionegation (35048): "Hosted agenda counter: The Runner moves to the outermost position of Archives."
 *  - M.I.C. (34036): "[trash]: End the run unless the Runner spends [click]. Use this ability only during a run on this server."
 *  - B-1001 (34065): "Remove 1 tag: End the run. Use this ability only during a run against another server."
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CARDS } from '../src/ai/cards';

const C = {
  LEO: '35035', PROPRIONEGATION: '35048', RED_ROOM: '36045', PERFECT_RECALL: '36035', EVENT_HORIZON: '36058',
  B1001: '34065', ANOETIC_VOID: '30050', SPIN_DOCTOR: '30053', BRAN: '30039', OFFWORLD: '30067', SAM: '30069', TRANSPORT_MONOPOLY: '26121', MIC: '34036',
};

describe('U8: the run stoppers as card entries', () => {
  it('every stopper has its entry: cost and effect by the card text', () => {
    const facts = (c: string) => CARDS[c]?.stopper;
    expect(facts(C.LEO)).toEqual({ cost: { kind: 'trashBioroid', n: 1 }, effect: { kind: 'endRun' }, where: 'any' });
    expect(facts(C.PROPRIONEGATION)).toEqual({ cost: { kind: 'counter', counter: 'agenda', n: 1 }, effect: { kind: 'redirect', to: 'archives' }, where: 'any' });
    expect(facts(C.RED_ROOM)).toEqual({ cost: { kind: 'counter', counter: 'power', n: 1 }, effect: { kind: 'endRun' }, where: 'anotherServer' });
    expect(facts(C.PERFECT_RECALL)).toEqual({ cost: { kind: 'counter', counter: 'power', n: 1 }, effect: { kind: 'protectedTitles' }, where: 'any' });
    expect(facts(C.EVENT_HORIZON)).toEqual({ cost: { kind: 'trashSelf' }, effect: { kind: 'endRun' }, where: 'thisServer' });
    expect(facts(C.B1001)).toEqual({ cost: { kind: 'removeTag', n: 1 }, effect: { kind: 'endRun' }, where: 'anotherServer' });
    expect(facts(C.SPIN_DOCTOR)).toEqual({ cost: { kind: 'removeSelf' }, effect: { kind: 'shuffleArchives', n: 2 }, where: 'any' });
    expect(facts(C.ANOETIC_VOID)).toEqual({ cost: { kind: 'creditsAndHq', credits: 2, hqCards: 2 }, effect: { kind: 'endRun' }, where: 'thisServer' });
    expect(facts(C.MIC)).toEqual({ cost: { kind: 'trashSelf' }, effect: { kind: 'endRun', unless: { clicks: 1 } }, where: 'thisServer' });
    // "This run cannot be declared successful": no breach, read as the run's end
    expect(facts(C.TRANSPORT_MONOPOLY)).toEqual({ cost: { kind: 'counter', counter: 'agenda', n: 1 }, effect: { kind: 'endRun' }, where: 'any' });
    expect(Object.entries(CARDS).filter(([, e]) => e.stopper).map(([c]) => c).sort()).toEqual(Object.values(C).filter(c => facts(c)).sort());
  });

  it('the stopper policy holds no card code (a new stopper is a card entry)', () => {
    const text = readFileSync(new URL('../src/ai/corp/rez.ts', import.meta.url), 'utf8');
    // Part 2: the policy and stopGain, up to the let-in owner's placeholder card (a non-agenda, not a stopper)
    const path = text.slice(text.indexOf('const STOP_IMPORTANCE'), text.indexOf('const NOT_AN_AGENDA'));
    expect(path).toContain('function stopGain');
    expect(path.match(/['"`]\d{5}['"`]/g) ?? []).toEqual([]);
  });
});
