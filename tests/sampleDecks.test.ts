import { describe, expect, it } from 'vitest';
import { sampleDecks } from '../src/data/sampleDecks';
import { NSG_SAMPLE_DECKS } from '../src/data/testDecks/nsgSamples';

describe('starter decks in the import window', () => {
  it('offers every Null Signal sample deck, all legal, the System Gateway ones first', () => {
    const decks = sampleDecks();
    expect(decks.map(d => d.id).sort()).toEqual(NSG_SAMPLE_DECKS.map(d => d.id).sort());
    expect(decks.flatMap(d => d.result.problems)).toEqual([]);
    expect(decks.map(d => d.note === 'System Gateway only')).toEqual(decks.map((_, i) => i < 7));
    expect(new Set(decks.map(d => d.url)).size).toBe(28);
  });
});
