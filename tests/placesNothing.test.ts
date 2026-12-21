/**
 * A play that does nothing here is not offered (corp/candidates.ts placesNothing): an operation or ability whose only
 * effect is advancement counters worth nothing where they land, by their owner (effectValues.ts placedCounterWorth).
 * Boards: A Perfect Flag v KhusYUM, seed 101, beta b118e32f (the combined batch's SHA), the Corp's main decisions at T4
 * with 2 clicks and T6 with 3 (netrunner-ai/fixes/corp-1215/laneE/trace.md): no agenda installed, Seamless Launch's only
 * targets are Flywheel (ice that hosts no counter use), Flyswatter and Perfect Recall. The look-ahead picked Seamless on
 * both boards (T4 through the support slot, T6 through the first K) and its 2 counters added nothing to the leaf.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardDef, type GameState } from '../src/core';
import { placedCounterWorth } from '../src/ai/effectValues';
import '../src/ai';

const board = (name: string): GameState => JSON.parse(readFileSync(`tests/fixtures/lane-e/${name}.json`, 'utf8'));

describe('a play that does nothing here is not offered (placesNothing)', () => {

  it('counters on a card the Runner sees that cannot be advanced are worth 0; facedown they keep the bluff (placedOneWorth)', () => {
    const s = board('apf-khusyum-101-t4c2');
    const recall = s.corp.servers['remote-1'].root.find(c => cardDef(c).title === 'Perfect Recall')!;
    expect(recall.isRezzed).toBe(true);
    expect(placedCounterWorth(s, recall, 2)).toBe(0);
    const facedown = { ...recall, isRezzed: false, runnerKnows: false };
    expect(placedCounterWorth(s, facedown, 2)).toBeGreaterThan(0);
  });
});
