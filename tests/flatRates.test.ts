import { describe, expect, it } from 'vitest';
import { GameState, cardDef, createCardInstance } from '../src/core';
import { accessWorth, agendaOdds } from '../src/ai/effectValues';
import { coreSlotWorth, coreStep, damageWorth, handSlotGain, handSlots, handSlotTurn } from '../src/ai/damageClock';
import { CARDS } from '../src/ai/cards';
import { playedWorth } from '../src/ai/handValues';
import { sideStrength } from '../src/ai/evaluate';
import { cardRate, flatlineWorth, pointGain, pointValue, turnsLeft } from '../src/ai/valueModel';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';


describe('the last flat rates from the model (Jeff, 2026-10-28; plan.flatRates)', () => {
  it('a card drawn or lost is worth the deck’s average card, not a flat 1.6', () => {
    let s = newGame();
    const runner = cardRate(s, 'runner', 'now');
    expect(runner).not.toBe(P(K.drawnCard));
    expect(runner).toBeGreaterThan(0.5);
    expect(runner).toBeLessThan(4);
    // Damage at a roomy grip loses about one average card
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    s.runner.grip = [...s.runner.grip.slice(0, 5), ...s.runner.stack.slice(0, 3)];
    expect(damageWorth(s, 1)).toBeCloseTo(cardRate(s, 'runner', 'now'));
  });

  it('accesses are priced on the point clock: a point near the win is worth more', () => {
    let s = newGame();
    const early = accessWorth(s, 'any');
    s = structuredClone(s); // asked boards are frozen (askedFreeze): edit a copy
    s.runner.score = 5;
    expect(accessWorth(s, 'any')).toBeGreaterThan(early);
    const { odds, points } = agendaOdds(s);
    // The Corp's view: the Runner's points alone. The Runner's adds what the steal denies (tests/accessWorthDeny.test.ts)
    expect(accessWorth(s, 'any', 'corp')).toBeCloseTo(agendaOdds(s, 'corp').odds * pointGain(5, agendaOdds(s, 'corp').points));
    expect(accessWorth(s, 'any')).toBeGreaterThan(odds * pointGain(5, points));
    expect(pointGain(5, 1.5)).toBeCloseTo(15 + 0.5 * 15);
    expect(pointGain(0, 2)).toBe(pointValue(2));
  });

  it('a flatline is worth the whole game: the Corp’s points to come and the Runner’s lost', () => {
    const s = newGame();
    expect(flatlineWorth(s)).toBe(pointValue(7));
    s.corp.score = 3;
    s.runner.score = 3;
    expect(flatlineWorth(s)).toBe(pointValue(7));
    s.runner.grip = s.runner.grip.slice(0, 1);
    expect(damageWorth(s, 2)).toBe(flatlineWorth(s));
  });

  it('core damage: a hand slot for the rest of the game, and the grip and the clock at the lower hand size (rules 5.5.3b, 1.7.2b)', () => {
    const s = newGame();
    // No T400 Memory Diamond in the deck: worth more once core damage is taken, it lifts the deck's average card, which prices
    // the slot, so the board with the damage taken reads the slots a little dearer than the step
    const full = s.runner.grip.length;
    const cards = [...s.runner.grip, ...s.runner.stack].filter(c => c.cardCode !== '30031');
    s.runner.grip = cards.slice(0, full);
    s.runner.stack = cards.slice(full);
    // A price for good: a slot's worth a turn over the turns left, so a slot lost early costs more than one lost late
    expect(coreSlotWorth(s)).toBeCloseTo(handSlotTurn(s) * turnsLeft(s));
    const late = structuredClone(s);
    late.corp.score = 6;
    expect(coreSlotWorth(late)).toBeLessThan(coreSlotWorth(s) / 2);
    // Inside one decision a score doesn't reprice the core damage already taken
    expect(inDecision(s, 'runner', () => coreSlotWorth(late) / handSlotTurn(late))).toBeCloseTo(turnsLeft(s));
    expect(coreStep(s, 0)).toBe(0);
    // The step is the board's: the Runner's side less the same board with the core damage taken (evaluate.ts sideStrength)
    const hit = (g: GameState, k: number): GameState => ({ ...g, runner: { ...g.runner, coreDamage: g.runner.coreDamage + k, handSizeLimit: g.runner.handSizeLimit - k } });
    const board = (g: GameState, k: number) => sideStrength(g, 'runner', 'runner') - sideStrength(hit(g, k), 'runner', 'runner');
    const small = { ...s, runner: { ...s.runner, grip: s.runner.grip.slice(0, 2) } };
    expect(coreStep(small, 1)).toBeCloseTo(board(small, 1));
    expect(coreStep(s, 2)).toBeCloseTo(board(s, 2));
    // A full grip loses a card's worth over the lower hand size (a filter, not a card); a small one doesn't
    expect(coreStep(s, 1) - coreStep(small, 1)).toBeGreaterThan(0.5);
    // Below 0 the Runner is flatlined at its discard step
    const low = { ...s, runner: { ...s.runner, coreDamage: 4, handSizeLimit: 1 } };
    expect(coreStep(low, 2, 0)).toBe(flatlineWorth(low));
  });

  it('a hand slot above the starting hand holds one card more, not one a turn (rules 5.5.3a, 5.5.3b)', () => {
    const s = newGame();
    const [slot, turn] = [coreSlotWorth(s), handSlotTurn(s)];
    expect(handSlots(s, 5, 8)).toBeCloseTo(3 * turn);
    expect(handSlots(s, 4, 8)).toBeCloseTo(slot + 3 * turn);
    expect(handSlots(s, 2, 5)).toBeCloseTo(3 * slot);
    // Three slots more (Marrow) win back the ones core damage took first
    const hurt: GameState = { ...s, runner: { ...s.runner, coreDamage: 2, handSizeLimit: 3 } };
    expect(handSlotGain(hurt, 3)).toBeCloseTo(2 * coreSlotWorth(hurt) + handSlotTurn(hurt));
  });

  it('core damage and a card that adds hand size add up to the hand size’s own worth: coreStep is the board’s step with Marrow out', () => {
    const s = newGame();
    s.runner.grip = s.runner.grip.slice(0, 2);
    s.runner.rig.hardware.push(createCardInstance(s, '33006'));
    s.runner.handSizeLimit = 8;
    const hit: GameState = { ...s, runner: { ...s.runner, coreDamage: 1, handSizeLimit: 7 } };
    const board = inDecision(s, 'runner', () => sideStrength(s, 'runner', 'runner') - sideStrength(hit, 'runner', 'runner'));
    expect(board).toBeCloseTo(inDecision(s, 'runner', () => coreStep(s, 1)));
    expect(board).toBeLessThan(inDecision(s, 'runner', () => coreSlotWorth(s)));
  });

  it('T400 Memory Diamond and Hackerspace: the slots core damage took are won back at their own price, none taken: the flat share of a card', () => {
    const at = (g: GameState, code: string) => inDecision(g, 'runner', () => CARDS[code].runner!(g, code));
    const wonBack = (g: GameState, n: number) => inDecision(g, 'runner', () => n * (coreSlotWorth(g) - handSlotTurn(g)));
    const flat = (g: GameState) => inDecision(g, 'runner', () => 0.6 * cardRate(g, 'runner', 'now'));
    const hurt = (k: number, set: (g: GameState) => void = () => {}): GameState => {
      const g = newGame();
      set(g);
      g.runner.coreDamage = k;
      g.runner.handSizeLimit -= k;
      return g;
    };
    expect(at(hurt(0), '30031')).toBe(flat(hurt(0)));
    for (const k of [1, 2]) expect(at(hurt(k), '30031')).toBeCloseTo(flat(hurt(k)) + wonBack(hurt(k), 1)); // +1 hand size: one slot

    // Hackerspace's +2 is there only while a companion (Trickster Taka) and a connection (Nurse Hạnh) are hosted
    const space = (hosted: boolean) => (g: GameState) => {
      const [host, ...guests] = ['36006', '26009', '36007'].map(code => createCardInstance(g, code));
      if (hosted) for (const c of guests) c.hostedOnId = host.instanceId;
      g.runner.rig.resources = [host, ...guests];
      if (hosted) g.runner.handSizeLimit += 2;
    };
    const beyondFlat = (g: GameState) => at(g, '36006') - flat(g);
    expect(beyondFlat(hurt(2, space(false)))).toBeCloseTo(beyondFlat(hurt(0, space(false))));
    const full = hurt(2, space(true));
    expect(beyondFlat(full)).toBeCloseTo(beyondFlat(hurt(0, space(true))) + wonBack(full, 2));
  });

  it('a breaker in hand is worth what it adds to the rig: nothing more for a type already covered', () => {
    const s = newGame();
    s.runner.rig.programs = [createCardInstance(s, '30006')]; // Cleaver installed
    const second = createCardInstance(s, '30006');
    const buzzsaw = createCardInstance(s, '30005'); // Buzzsaw, a decoder: a new type (made before the board is priced)
    expect(playedWorth(s, second)).toBeCloseTo(-(cardDef(second).cost ?? 0) - P(K.click));
    expect(playedWorth(s, buzzsaw)).toBeGreaterThan(playedWorth(s, second));
  });

  it('a breaker hosted on Bling is priced once, not again inside the rig it joins', () => {
    const s = newGame();
    const bling = createCardInstance(s, '35006');
    const hosted = createCardInstance(s, '30006');
    bling.hostedCards = [hosted];
    s.runner.rig.hardware = [bling];
    expect(Number.isFinite(playedWorth(s, hosted))).toBe(true);
  });
});
