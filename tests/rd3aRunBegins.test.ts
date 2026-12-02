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
import { serverHold } from '../src/ai/corp/hold';
import { createCardInstance } from '../src/core/engine/gameState';
import { installIceForTest, installProgramForTest, newGame } from './helpers';

const fx = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/rd3a/${name}.json`, import.meta.url), 'utf8'));
const asRunner = <T>(s: GameState, fn: () => T): T => asSide('runner', () => inDecision(s, 'runner', fn));
const rigOf = (s: GameState): CardInstance[] => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const inCorp = <T>(s: GameState, fn: () => T): T => asSide('corp', () => inDecision(s, 'corp', fn));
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

  // c2b (Corp co-read C1): the Corp's hold reads the same host fact. Thunderbolt Armaments: Tithe (AP) rezzed during the
  // run gains "End the run unless the Runner trashes 1 of their installed cards"; Ping inside is a barrier only Principia
  // breaks. Trashing Muse takes Principia (1.13.13) and trashing Principia leaves Ping unbroken: one run, held. Without the
  // fact the hold had the Runner trash Muse and keep Principia: gets in
  it('the Corp hold: Thunderbolt Armaments, Muse hosting Principia, one click: held', () => {
    const s = newGame(3);
    s.corp.hq = [];
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.turnNumber = 7;
    s.corp.credits = 20;
    s.corp.identity = createCardInstance(s, '34096');
    installIceForTest(s, '30055', 'remote1', true);
    installIceForTest(s, '30073', 'remote1', false);
    const muse = installProgramForTest(s, '34091');
    const principia = installProgramForTest(s, '35032');
    s.runner.rig.programs.find(c => c.instanceId === principia)!.hostedOnId = muse;
    s.runner.grip = s.runner.grip.slice(0, 5);
    s.runner.credits = 3;
    s.runner.maxClicks = 1;
    expect(inCorp(s, () => serverHold(s, 'remote1', { when: 'runnerTurn', corpCredits: s.corp.credits })).holds).toBe(true);
    // The mirror: Principia not hosted (installed on its own), trashing Muse keeps it: gets in
    const free = structuredClone(s);
    delete free.runner.rig.programs.find(c => c.instanceId === principia)!.hostedOnId;
    expect(inCorp(free, () => serverHold(free, 'remote1', { when: 'runnerTurn', corpCredits: free.corp.credits })).holds).toBe(false);
  });
});
