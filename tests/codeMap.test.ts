import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { INDEX_PATH, render } from '../scripts/code-map.mjs';

describe('code map index', () => {
  it('docs/code-map-index.md matches the shared helpers (regenerate with node scripts/code-map.mjs)', () => {
    expect(readFileSync(INDEX_PATH, 'utf8') === render(), 'docs/code-map-index.md is out of date: run node scripts/code-map.mjs').toBe(true);
  });
});
