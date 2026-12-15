import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GameState, getCardDefinition } from '../src/core';
import '../src/ai';
import { createAgent } from '../src/ai';
import { flatlineOdds, handThreatOdds, lifeGrip, payableHit } from '../src/ai/effectValues';
import { hqKnown, hqMaybe, zoneAgendaOdds } from '../src/ai/hiddenPool';
import { inDecision } from './helpers/pricing';
import { clearBuildTargets } from '../src/ai/valueModel';

/**
 * The damage clock reads a damage operation the Runner saw in HQ but no longer surely knows is there (effectValues
 * flatlineOdds' mix over hiddenPool hqMaybe's subsets; registry V18): each seen card's own chance p0 = h / (h + L) to still
 * be there (rules 10.2.2b, 1.12.3: a card that left the hand unseen could have been it), the cards competing for HQ's
 * unseen cards. Measured Response 35078: play
 * only after a successful run during the Runner's last turn, 4 meat damage unless the Runner pays 8; flatline: more
 * damage than cards in the grip (10.4.4).
 */

const MR = '35078';

beforeEach(() => clearBuildTargets());

/**
 * Game 19 of the R-322 MR count (seed 1019), the Runner's turn 14 start: grip 3 at a hand size of 3, 8 credits, 4 clicks;
 * HQ is one card, which the Runner saw as a Measured Response with one card leaving HQ unseen since (p0 = 1/2); it also
 * saw Tucana 34064 (L 4) and 26117 (L 3) there, which compete for the same card.
 */
const game19 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r338/game19-t14.json', import.meta.url), 'utf8'));

/** The board after the line lands on HQ (the gate open) with `credits` and 3 clicks left, as openedStep and creditClock read it. */
const landed = (s: GameState, credits: number): GameState =>
  structuredClone({ ...s, runsThisTurn: [{ server: 'hq', successful: true }] as GameState['runsThisTurn'], runner: { ...s.runner, credits, clicks: 3 } });
const odds = (s: GameState) => flatlineOdds(s, lifeGrip(s, s.runner.grip.length, false), false);
type Marks = { knownToRunner: { id: string; code: string; lost?: Record<string, number> }[] };
const withMark = (s: GameState, edit: (m: Marks['knownToRunner']) => Marks['knownToRunner']): GameState => {
  const t = structuredClone(s);
  const corp = t.corp as unknown as Marks;
  corp.knownToRunner = edit(corp.knownToRunner);
  return t;
};
const sureMr = (s: GameState) => withMark(s, m => m.map(e => (e.code === MR ? { id: e.id, code: e.code } : e)));
const noMr = (s: GameState) => withMark(s, m => m.filter(e => e.code !== MR));

describe('R-338: the clock weighs a Measured Response seen in HQ but no longer sure (game 19 T14)', () => {
  it('the board: the MR mark is seen, one unseen departure since, HQ one card', () => {
    const s = game19();
    expect(s.corp.hq.length).toBe(1);
    expect((s.corp as unknown as Marks).knownToRunner.find(e => e.code === MR)?.lost).toEqual({ any: 1 });
  });

  it('the owner: the three seen cards share HQ\'s one unseen card (MR 12/31), never more than it holds', () => {
    const s = game19();
    const { entries, masks } = hqMaybe(s);
    expect(entries.map(e => e.code)).toEqual([MR, '26117', '34064']);
    expect(entries[0].p).toBeCloseTo(12 / 31, 9);
    expect(masks.reduce((x, k) => x + k.w, 0)).toBeCloseTo(1, 12);
    expect(Math.max(...masks.map(k => k.there.length))).toBeLessThanOrEqual(hqKnown(s).unseen);
  });

  it('below the pay-off the clock reads the MR as there at its chance; at 8 credits the pay-off clears it', () => {
    const s = game19();
    const low = odds(landed(s, 2));
    expect(low).toBeCloseTo(0.4435, 3);
    expect(low).toBeGreaterThan(hqMaybe(s).entries[0].p);
    expect(odds(landed(s, 8))).toBeLessThan(0.2);
    // creditClock reads the pay-off only where one is payable
    expect(payableHit(landed(s, 2))).toBe(true);
  });

  it('control: the mark made sure reads as before (a certain hit past the grip below 8 credits)', () => {
    const s = sureMr(game19());
    expect(odds(landed(s, 2))).toBe(1);
    expect(odds(landed(s, 8))).toBeLessThan(0.2);
  });

  it('control: with no MR mark the credits do not move the clock (no payable use)', () => {
    const s = noMr(game19());
    expect(payableHit(landed(s, 2))).toBe(false);
    expect(odds(landed(s, 2))).toBe(odds(landed(s, 8)));
  });

  it('a card read as still there is a certain use, so the hand chance reads one fresh card fewer for it', () => {
    const b = landed(game19(), 2);
    expect(hqMaybe(b).room).toBe(1);
    expect(handThreatOdds(b, false, 0)).toBeLessThan(handThreatOdds(b, false, 1));
    expect(handThreatOdds(b, false)).toBe(handThreatOdds(b, false, 1));
  });

  it('aln815-T14: a sure count matched across codes is not read a second time (room = HQ less the cards sure by code)', () => {
    // HQ 5 cards; sureCount says 2 of the 6 seen ice entries are surely there, no code is sure (certainInHand []), so
    // hqKnown reads known 2, unseen 3. The entries compete for all 5 cards (room 5), at least 2 of them there
    const s = (JSON.parse(readFileSync(new URL('./fixtures/rd-cp/aln815-T14-n.json', import.meta.url), 'utf8')) as { state: GameState }).state;
    const { entries, masks, room } = hqMaybe(s);
    expect([hqKnown(s).known, hqKnown(s).unseen, room, entries.length]).toEqual([2, 3, 5, 6]);
    expect(Math.min(...masks.map(k => k.there.length))).toBe(2);
    expect(Math.max(...masks.map(k => k.there.length))).toBe(5);
    expect(masks.reduce((x, k) => x + k.w, 0)).toBeCloseTo(1, 12);
  });

  it('aln815-T14: an ice install counts against a seen ice card over HQ\'s expected ice, a remote-root install not at all', () => {
    // Both Bumi entries lost {any 3, ice 1, root 3}: p0 = 5/8 x n_ice/(n_ice + 1), n_ice = the 6 open ice entries (no
    // fresh card left beside them). The other entries lost only any and root departures, so read 5/(5 + any) as before.
    const s = (JSON.parse(readFileSync(new URL('./fixtures/rd-cp/aln815-T14-n.json', import.meta.url), 'utf8')) as { state: GameState }).state;
    const { entries, masks } = hqMaybe(s);
    const bumi = entries.filter(e => getCardDefinition(e.code).title === 'Bumi 1.0');
    expect(bumi.map(e => e.p.toFixed(3))).toEqual(['0.512', '0.512']);
    // E|there| read 3.806 with p0 = h/(h + L) (the ice install over the whole hand); truth on the board is 2
    expect(masks.reduce((x, k) => x + k.w * k.there.length, 0)).toBeCloseTo(3.779, 3);
  });
});

describe('R-341: the HQ belief conditions a seen-not-sure card on its seen code (game 19 T14)', () => {
  // HQ's one card was seen as a Measured Response, with Tucana and 26117 also seen there, none sure. Read as a fresh card,
  // HQ's one card was an agenda at 0.865 (zoneAgendaOdds hq), and the walk, weighting a line's costs by 1 - win, paid 3 at
  // Event Horizon's first subroutine and ended below MR's pay-off with the gate open (flatlined T15). zoneAgendas now
  // mixes over hqMaybe's subsets: a subset's cards condition as sure cards do, the rest of HQ's unseen cards are fresh.
  // All three are non-agendas and HQ holds one card, so only the empty subset leaves a fresh card: 0.387 x 0.865
  const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r338/game19-t14-event-horizon.json', import.meta.url), 'utf8'));
  it('the HQ belief reads the one card as an agenda only in the subset where none of the seen cards is there', () => {
    const s = board();
    const none = inDecision(s, 'runner', () => hqMaybe(s).masks.find(m => m.there.length === 0)!.w);
    expect(none).toBeCloseTo(12 / 31, 6);
    expect(inDecision(s, 'runner', () => zoneAgendaOdds(s).hq)).toBeCloseTo(none * 0.8648, 3);
    expect(inDecision(s, 'runner', () => zoneAgendaOdds(s).hq)).toBeCloseTo(0.3348, 3);
  });
  it('a card seen as an agenda: HQ reads it at least at its chance to be there, and the controls read as sure or as fresh', () => {
    const s = board();
    const agenda = [...s.corp.rd, ...s.corp.hq].find(c => getCardDefinition(c.cardCode).type_code === 'agenda')!.cardCode;
    const asAgenda = withMark(s, m => m.map(e => (e.code === MR ? { ...e, code: agenda } : e)));
    const p = inDecision(asAgenda, 'runner', () => hqMaybe(asAgenda).entries.find(e => e.code === agenda)!.p);
    expect(p).toBeCloseTo(12 / 31, 6);
    expect(inDecision(asAgenda, 'runner', () => zoneAgendaOdds(asAgenda).hq)).toBeGreaterThanOrEqual(p);
    // Every mark sure: HQ's one card is known (no unseen card, the pooled odds); no mark: the fresh card's 0.865
    const allSure = withMark(s, m => m.map(e => ({ id: e.id, code: e.code })));
    expect(inDecision(allSure, 'runner', () => hqKnown(allSure).unseen)).toBe(0);
    const none = withMark(s, () => []);
    expect(inDecision(none, 'runner', () => zoneAgendaOdds(none).hq)).toBeCloseTo(0.8648, 3);
  });
  it('the Runner does not pay at Event Horizon\'s first subroutine', () => {
    const pick = createAgent('runner', 'normal').chooseAction(structuredClone(board()));
    expect(pick).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_choice', optionId: 'no' } });
  }, 300_000);
});
