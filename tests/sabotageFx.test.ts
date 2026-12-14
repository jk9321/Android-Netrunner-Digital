import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { GameState } from '../src/core';
import { newViewIds, viewFor } from '../src/core/view';
import { clearTableFx, detectTableFx, emitTableFx, sabotageCharges, SABOTAGE_BLAST_MS, useCardFlights, useSabotageFx } from '../src/ui/tableFx';
import { answer, cont, giveCard, keepGoing, newGame, play, startRunnerTurn } from './helpers';

const CHASTUSHKA = '33002'; // Run HQ. If successful, instead of breaching HQ, sabotage 4.

afterEach(() => {
  clearTableFx();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function readHook<T>(hook: () => T): T {
  let out!: T;
  const Probe = () => {
    out = hook();
    return null;
  };
  renderToStaticMarkup(createElement(Probe));
  return out;
}

/** Chastushka up to the Corp's sabotage choice: [the state before the choice, the HQ card ids]. */
function toSabotageChoice(): GameState {
  let s = newGame();
  startRunnerTurn(s);
  const id = giveCard(s, 'runner', CHASTUSHKA);
  s.runner.credits += 10;
  s = play(s, 'runner', id);
  for (let i = 0; i < 6 && s.pendingPrompts[0]?.side !== 'corp'; i++) s = cont(s);
  return s;
}

describe('sabotage demolition charges', () => {
  it('the engine signals the HQ / R&D split and the UI blows those cards out of HQ and R&D', () => {
    const before = toSabotageChoice();
    const prompt = before.pendingPrompts[0];
    expect(prompt?.side).toBe('corp');
    const hqId = before.corp.hq[0].instanceId;
    const after = keepGoing(answer(before, { kind: 'effect_cards', cardInstanceIds: [hqId] }));
    const sg = after.signals?.find(x => x.type === 'sabotage');
    expect(sg).toMatchObject({ type: 'sabotage', fromHq: 1, fromRd: 3, sourceCode: CHASTUSHKA });

    const fx = detectTableFx(before, after);
    expect(fx.sabotage).toMatchObject({ fromHq: 1, fromRd: 3 });
    const blown = fx.cardFlights.filter(f => f.badge === 'Sabotaged');
    expect(blown.map(f => f.from)).toEqual(['server:hq', 'pile-rd', 'pile-rd', 'pile-rd']);
    expect(fx.cardFlights.filter(f => f.badge === 'Discard' || f.badge === 'Milled')).toEqual([]);
  });

  it("the Runner's view keeps the split and the source code but not which HQ card went", () => {
    const before = toSabotageChoice();
    const hqId = before.corp.hq[0].instanceId;
    const after = keepGoing(answer(before, { kind: 'effect_cards', cardInstanceIds: [hqId] }));
    const v = viewFor(after, 'runner', newViewIds(), 'g').view;
    const sg = v.signals?.find(x => x.type === 'sabotage');
    expect(sg).toMatchObject({ fromHq: 1, fromRd: 3, sourceCode: CHASTUSHKA });
    expect(JSON.stringify(sg)).not.toContain(hqId);
  });

  it('the charges go off before the cards are blown to Archives; reduced motion shows no charges', () => {
    const before = toSabotageChoice();
    const after = keepGoing(answer(before, { kind: 'effect_cards', cardInstanceIds: [before.corp.hq[0].instanceId] }));
    vi.useFakeTimers();
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    emitTableFx(before, after, 'corp');
    expect(readHook(() => useSabotageFx())).toHaveLength(1);
    expect(readHook(() => useCardFlights()).filter(f => f.badge === 'Sabotaged')).toHaveLength(0);
    vi.advanceTimersByTime(SABOTAGE_BLAST_MS + 40);
    expect(readHook(() => useCardFlights()).filter(f => f.badge === 'Sabotaged')).toHaveLength(4);

    clearTableFx();
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    emitTableFx(before, after, 'corp');
    expect(readHook(() => useSabotageFx())).toHaveLength(0);
  });

  it('draws one charge per card, HQ first, at most 4', () => {
    expect(sabotageCharges(1, 3)).toEqual({ hq: 1, rd: 3 });
    expect(sabotageCharges(5, 2)).toEqual({ hq: 4, rd: 0 });
    expect(sabotageCharges(0, 6)).toEqual({ hq: 0, rd: 4 });
  });
});
