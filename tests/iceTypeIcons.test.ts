import { describe, expect, it } from 'vitest';
import { createCardInstance } from '../src/core/engine/gameState';
import { hasKeyword, subtypes } from '../src/core/cards';
import { breakerTypes, scriptBreakerTypes } from '../src/ui/components/IceTypeIcons';

const card = (code: string) => createCardInstance({ nextInstanceId: 1 }, code);

describe('icebreaker type icons', () => {
  it('show every printed breaker subtype, not only the one the interface break covers', () => {
    // Lobisomem (34090) and Penrose (26089) are Icebreaker - Decoder - Fracter: barriers via an ability / install turn
    for (const code of ['34090', '26089']) {
      expect(breakerTypes(card(code))).toEqual(['barrier', 'code gate']);
      expect(scriptBreakerTypes(card(code))).toEqual(['code gate']);
    }
  });

  it('keep single-subtype and AI breakers unchanged', () => {
    expect(breakerTypes(card('30006'))).toEqual(['barrier']); // Cleaver, Fracter
    expect(breakerTypes(card('30032'))).toEqual(['barrier', 'code gate', 'sentry']); // Mayfly, AI
  });
});

describe('card subtypes (core/cards.ts)', () => {
  it('parse the card data keywords into a lower-case list and match whole subtypes only', () => {
    const lob = card('34090');
    expect(subtypes(lob)).toEqual(['icebreaker', 'decoder', 'fracter']);
    expect(hasKeyword(lob, 'Fracter')).toBe(true);
    expect(hasKeyword(lob, 'frac')).toBe(false);
    expect(hasKeyword(card('30072'), 'code gate')).toBe(false); // Palisade, a barrier
  });
});
