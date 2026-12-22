import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { render, select } from '../scripts/ai-code-map.mjs';

/** Every .ts file under src/ai (no tests), as the map names them. */
const aiFiles = (dir = 'src/ai'): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? aiFiles(join(dir, e.name)) : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') && !e.name.endsWith('.d.ts') ? [join(dir, e.name).replace(/\\/g, '/')] : [],
  );

describe('AI code map (node scripts/ai-code-map.mjs, printed on demand)', () => {
  const map: string = render();

  it('has a section for every src/ai file', () => {
    const sections = new Set([...map.matchAll(/^## (.+)$/gm)].map(m => m[1]));
    expect(aiFiles().filter(f => !sections.has(f))).toEqual([]);
  });

  it("marks a registry owner and lists an export's importers", () => {
    const line: string = select(map, 'sideCreditValue');
    expect(line).toContain('src/ai/valueModel.ts');
    expect(line).toMatch(/\*\*owner\*\*: V1\. A credit/);
    expect(line).toMatch(/Used by: .*evaluate\.ts/);
  });
});
