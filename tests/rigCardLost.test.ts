/**
 * rigCardLost (evaluate.ts): the Runner's loss of one rig card, priced on the terms of runnerRigValue that move when the
 * card goes (its coverage, its own term and hosted cards, the board plans), equals the full rebuild (runnerRigValue with
 * the card less without it, and for a trojan what its rezzed host's price, iceWorth, gets back: it carries Botulus's worth; for a breaker what all the ice
 * gets back, less what paidOnIce takes back of it: paid once with its cover) within 15% (at least 0.5) on real rigs: the saved tag-clock board (seed 104, Corp turn 18, a rig of
 * 11 cards) and the run-answers board.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { rigCardLost, runnerRigValue } from '../src/ai/evaluate';
import { iceWorth, paidOnIce } from '../src/ai/iceValues';
import { findInstalledCorpCard } from '../src/core/engine/helpers';
import { breakerScript } from '../src/core/engine/ice';
import { inDecision } from './helpers/pricing'; // the side set, as in play: the average draw is the decision root's on both boards
import { cardDef } from '../src/core';
import type { CardInstance, GameState } from '../src/core';

const saved = (path: string): GameState => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const without = (s: GameState, c: CardInstance): GameState => {
  const rig = s.runner.rig;
  const gone = (x: CardInstance) => x.instanceId !== c.instanceId;
  return { ...s, runner: { ...s.runner, rig: { ...rig, programs: rig.programs.filter(gone), hardware: rig.hardware.filter(gone), resources: rig.resources.filter(gone) } } };
};
const icePrice = (s: GameState, c: CardInstance): number => {
  if (breakerScript(c)) return Object.values(s.corp.servers).flatMap(v => v.ice).reduce((n, i) => n + iceWorth(s, i, 'corp'), 0) + paidOnIce(s, 'corp');
  const host = c.hostedOnId ? findInstalledCorpCard(s, c.hostedOnId)?.card : undefined;
  return host?.isRezzed ? iceWorth(s, host, 'corp') : 0;
};

describe('rigCardLost: the moving terms of the rig owner', () => {
  for (const [name, path] of [['tag clock seed 104 T18', './fixtures/tag-loss-time/t18-corp.json'], ['run answers deal 1601 T12', './fixtures/run-answers/deal-1601-t12-30062.json']] as const)
    it(`equals the full rebuild on every rig card (${name})`, () => {
      const s = saved(path);
      const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
      expect(rig.length).toBeGreaterThan(3);
      for (const c of rig) {
        const t = structuredClone(s);
        const own = [...t.runner.rig.programs, ...t.runner.rig.hardware, ...t.runner.rig.resources].find(x => x.instanceId === c.instanceId)!;
        const fast = inDecision(t, 'corp', () => rigCardLost(t, [own]));
        const full = inDecision(s, 'corp', () => Math.max(0, runnerRigValue(structuredClone(s)) - runnerRigValue(without(structuredClone(s), c)) + icePrice(without(structuredClone(s), c), c) - icePrice(structuredClone(s), c)));
        // The neighbours' own terms are read as staying: exact for most cards; a breaker another card's term reads moves it
        // a little (measured: Rising Tide 11.04 v 12.46, Sang Kancil 9.32 v 9.67, Marjanah 7.34 v 7.39, the rest equal)
        expect([cardDef(c).title, Math.abs(fast - full) <= Math.max(0.5, 0.15 * full)]).toEqual([cardDef(c).title, true]);
      }
    });
});
