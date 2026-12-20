// F310: an encounter walks only the break sets the row 3/3b cut keeps (breakSets), so an ice that gains many "End the
// run." subroutines (Starlit Knight's X at X tags) is a few sets, not 2^n. Board: Standard pool deal 2192 (The Man Who
// Seeks Pleasure v Up in Arms, g3 shard 38/64), turn 12, the Corp's first decision: the Runner has 23 tags and 0 credits,
// Starlit Knight is in HQ; that decision took 272 s before (the shard never ended).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import '../src/ai';
import { breakSets } from '../src/ai/walk/traversal';
import { serverHold } from '../src/ai/corp/hold';
import { inDecision } from '../src/ai/handValues';

const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/f310/board-2192-t12.json', import.meta.url), 'utf8')) as GameState;

// The cut as breaks applies it to each set of all 2^n (bit k: open subroutine k broken)
const cutKeeps = (set: number, n: number, ends: number, cut: 'none' | 'after' | 'all'): boolean => {
  if (cut === 'none') return true;
  const first = [...Array(n).keys()].find(k => ends & (1 << k) && !(set & (1 << k)));
  if (first === undefined) return true;
  return cut === 'after' && set >> (first + 1) === 0;
};

describe('F310 break sets', () => {
  it('breakSets is the sets the cut keeps, ascending, for every ending mask up to 8 subroutines', () => {
    for (let n = 0; n <= 8; n++)
      for (let ends = 0; ends < 1 << n; ends++)
        for (const cut of ['none', 'after', 'all'] as const) {
          const want = [...Array(1 << n).keys()].filter(set => cutKeeps(set, n, ends, cut));
          expect([...breakSets(n, ends, cut)], `${n} ${ends} ${cut}`).toEqual(want);
        }
  });

  it('Starlit Knight with 23 gained "End the run." subroutines: 2 printed ones free, so 4 sets per first unbroken end', () => {
    const ends = ((1 << 25) - 1) & ~3;
    expect(breakSets(25, ends, 'after')).toHaveLength(4 * 24);
    expect(breakSets(25, ends, 'all')).toHaveLength(4);
  });

  it('the Corp walks a Runner turn into Starlit Knight at 23 tags in seconds (deal 2192 T12)', () => {
    const s = structuredClone(board());
    expect(s.runner.tags).toBe(23);
    const i = s.corp.hq.findIndex(c => c.instanceId === 'inst-29');
    expect(s.corp.hq[i].cardCode).toBe('34053');
    const [knight] = s.corp.hq.splice(i, 1);
    s.corp.servers['remote-7'].ice.push({ ...knight, isRezzed: true });
    const t0 = Date.now();
    const hold = inDecision(s, 'corp', () => serverHold(s, 'remote-7', { when: 'runnerTurn' }));
    expect(Date.now() - t0).toBeLessThan(10_000);
    // 0 credits against an End the run on each subroutine past the 2 tags: no way in
    expect(hold.holds).toBe(true);
  });
});
