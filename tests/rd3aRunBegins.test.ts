/**
 * R-D 3a (brief netrunner-ai/runner-rework/briefs/rd-3a-run-begins.md rev 1, section 10): runs begun by cards.
 *   R-210 (c2): a rig card the walk takes from the rig takes the cards installed on it (rules 1.13.13: "If a host card
 *   changes zones ... all objects hosted on that card (and all objects hosted on those objects, and so on) are trashed").
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardDef, type CardInstance, type GameState } from '../src/core';
import '../src/ai';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { runLine } from '../src/ai/runner/runLine';
import { rigHostsOf } from '../src/ai/walk/hosts';

const fx = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/rd3a/${name}.json`, import.meta.url), 'utf8'));
const asRunner = <T>(s: GameState, fn: () => T): T => asSide('runner', () => inDecision(s, 'runner', fn));
const rigOf = (s: GameState): CardInstance[] => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const titleAt = (s: GameState, i: number | null) => (i === null ? 'none' : cardDef(rigOf(s)[i]).title);

describe('R-210: a host takes its hosted cards (rules 1.13.13)', () => {
  it('rigHostsOf: by rig index, the installed cards hosted on each, recursively', () => {
    const c = (id: string, host?: string) => ({ instanceId: id, ...(host ? { hostedOnId: host } : {}) }) as CardInstance;
    expect(rigHostsOf([c('a'), c('b')])).toBeUndefined();
    // GAMEDRAGON on Principia on Muse: trashing Muse takes both (1.13.13 "and so on")
    expect(rigHostsOf([c('muse'), c('principia', 'muse'), c('dragon', 'principia'), c('unity')])).toEqual([[1, 2], [2], [], []]);
  });

  // nrdb 1671 T11 (beta 84e894d2, Normal agents; r-d/3a/replay-1671-1771-1101.txt): Bright Eyes before Hannah's remote
  // run, Knickknack installed, Principia (the only barrier breaker) installed on Muse, remote-1 behind two Tatu-Bola. The
  // walk priced Muse's trash as Muse alone (+2 credits, a card) and picked it; Principia goes with it
  it("nrdb 1671 T11: the run's Knickknack trash is not Muse while Muse hosts Principia", () => {
    const s = fx('knick-muse-1671-T11-pre');
    const muse = rigOf(s).find(c => cardDef(c).title === 'Muse')!;
    expect(rigOf(s).find(c => cardDef(c).title === 'Principia')!.hostedOnId).toBe(muse.instanceId);
    const a = asRunner(s, () => runLine(s, 'remote-1'));
    const step = a.line.find(x => x.kind === 'trashForCost');
    expect(step).toBeDefined();
    expect(titleAt(s, step!.kind === 'trashForCost' ? step!.card : null)).not.toBe('Muse');
  });
});
