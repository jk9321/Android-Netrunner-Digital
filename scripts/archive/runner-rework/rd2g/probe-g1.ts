/**
 * R-D 2g, Corp co-read G1 (r-d/2g/corp-coread-rev0.md): does the deck average V4 `cardRate(state, 'corp', 'later')` that
 * trashedWorth reads inside the Runner's real prompt decision read the dealt R&D (the Runner's view) or the real one?
 * Needs a temporary hook in trashedWorth: `(globalThis as any).__g1?.(state, cardRate(state, 'corp', 'later'))` on the R&D
 * branch (not committed). For each pin board: the R&D codes the decision saw against the real ones, and the decision's
 * cardRate against the same call on that view in a fresh frame and on the real board.
 *   npx vite-node scripts/archive/runner-rework/rd2g/probe-g1.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import type { GameState } from '../../../../src/core';
import { createAgent } from '../../../../src/ai';
import { cardRate } from '../../../../src/ai/valueModel';
import { inDecision } from '../../../../src/ai/handValues';

const f2 = (n: number) => n.toFixed(4);
const codes = (s: GameState) => s.corp.rd.map(c => c.cardCode);
const multi = (a: string[]) => [...a].sort().join(',');
for (const name of ['trash-1053-t2-manegarm-rd', 'trash-1171-t1-urtica-rd', 'trash-1211-t2-nico-rd', 'trash-1001-t1-urtica-rd']) {
  const real: GameState = JSON.parse(readFileSync(`tests/fixtures/rd2g/${name}.json`, 'utf8'));
  const seen: { view: GameState; rate: number }[] = [];
  (globalThis as any).__g1 = (view: GameState, rate: number) => seen.push({ view, rate });
  createAgent('runner', 'normal').chooseAction(structuredClone(real));
  (globalThis as any).__g1 = undefined;
  const realRate = inDecision(real, 'runner', () => cardRate(real, 'corp', 'later'));
  console.log(`${name}: ${seen.length} reads; real R&D ${real.corp.rd.length} cards, cardRate on the real board ${f2(realRate)}`);
  for (const { view, rate } of seen.slice(0, 3)) {
    const fresh = inDecision(view, 'runner', () => cardRate(view, 'corp', 'later'));
    const same = codes(view).join(',') === codes(real).join(',');
    const sameMulti = multi(codes(view)) === multi(codes(real));
    console.log(`  view R&D ${view.corp.rd.length}: same order ${same}, same multiset ${sameMulti}, top ${view.corp.rd[0]?.cardCode} (real ${real.corp.rd[0]?.cardCode}); decision ${f2(rate)}, fresh frame on the view ${f2(fresh)}`);
  }
}
