import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BADPUB_STAGGER_MS,
  badPubLandMs,
  clearTableFx,
  emitTableFx,
  TAG_LOCK_STAGGER_MS,
  useHeldStat,
  useTokenHops,
} from '../src/ui/tableFx';
import { SpendableTally, SPENDABLE_CHIP_STAGGER_MS } from '../src/ui/components/SpendableTally';
import { newGame } from './helpers';

function readHook<T>(hook: () => T): T {
  let out!: T;
  const Probe = () => {
    out = hook();
    return null;
  };
  renderToStaticMarkup(<Probe />);
  return out;
}

afterEach(() => {
  clearTableFx();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const animate = () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
};

describe('bad publicity gather, per-tag lock-ons and the spendable tally', () => {
  it('two tags at once hold the counter at the old count and tick it once per lock-on', () => {
    animate();
    const s = newGame();
    s.turnNumber = 2;
    const prev = structuredClone(s);
    s.runner.tags = 2;
    emitTableFx(prev, s, 'runner');
    expect(readHook(() => useHeldStat('runner-tags'))).toBe(0);
    const seen: (number | undefined)[] = [];
    for (let t = 0; t < 3000; t += 50) {
      vi.advanceTimersByTime(50);
      const v = readHook(() => useHeldStat('runner-tags'));
      if (seen[seen.length - 1] !== v) seen.push(v);
    }
    // 0 -> 1 (first ring) -> the real value 2 (second ring)
    expect(seen.filter(v => v !== undefined)).toEqual([0, 1]);
    expect(seen[seen.length - 1]).toBeUndefined();
    expect(TAG_LOCK_STAGGER_MS).toBe(250);
  });

  it('bad publicity carries its amount and ticks once per big token', () => {
    animate();
    const s = newGame();
    s.turnNumber = 2;
    const prev = structuredClone(s);
    s.corp.badPublicity = 2;
    const fx = emitTableFx(prev, s, 'corp');
    expect(fx.tokenHops).toContainEqual(expect.objectContaining({ kind: 'badpub', amount: 2 }));
    expect(readHook(() => useHeldStat('corp-badpub'))).toBe(0);
    vi.advanceTimersByTime(badPubLandMs(0) + 10);
    expect(readHook(() => useHeldStat('corp-badpub'))).toBe(1);
    expect(readHook(() => useTokenHops())).toHaveLength(1);
    vi.advanceTimersByTime(BADPUB_STAGGER_MS);
    expect(readHook(() => useHeldStat('corp-badpub')) ?? s.corp.badPublicity).toBe(2);
    vi.advanceTimersByTime(1000);
    expect(readHook(() => useHeldStat('corp-badpub'))).toBeUndefined();
  });

  it('the spendable tally shows every source at once with reduced motion', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    const html = renderToStaticMarkup(
      <SpendableTally
        runKey="a"
        total={7}
        pool={3}
        poolLocked={false}
        sources={[
          { label: 'bad publicity', amount: 1 },
          { label: 'Overclock', amount: 3 },
        ]}
      />,
    );
    expect(html).toContain('SPENDABLE');
    expect(html.match(/data-testid="spendable-chip"/g)).toHaveLength(2);
    expect(html).toContain('Overclock');
    expect(html).not.toContain('fx-spend-chip');
  });

  it('with animations on, the tally starts at the pool and chips count in later', () => {
    animate();
    const html = renderToStaticMarkup(
      <SpendableTally runKey="b" total={5} pool={2} poolLocked={false} sources={[{ label: 'Overclock', amount: 3 }]} />,
    );
    expect(html).toContain('>2<');
    expect(html).not.toContain('spendable-chip');
    expect(SPENDABLE_CHIP_STAGGER_MS).toBeGreaterThan(0);
  });
});
