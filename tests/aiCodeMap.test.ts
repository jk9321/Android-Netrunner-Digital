import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { MAP_PATH, render } from '../scripts/ai-code-map.mjs';

describe('AI code map', () => {
  it('docs/ai-code-map.md matches src/ai (regenerate with node scripts/ai-code-map.mjs)', () => {
    expect(readFileSync(MAP_PATH, 'utf8') === render(), 'docs/ai-code-map.md is out of date: run node scripts/ai-code-map.mjs').toBe(true);
  });
});
