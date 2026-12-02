/**
 * R-D 3a (brief netrunner-ai/runner-rework/briefs/rd-3a-run-begins.md rev 1, section 10): runs begun by cards.
 *   R-210 (c2): a rig card the walk takes from the rig takes the cards installed on it (rules 1.13.13: "If a host card
 *   changes zones ... all objects hosted on that card (and all objects hosted on those objects, and so on) are trashed").
 *   R-174 (c3): a run begun by a card (Alarm Clock, Window of Opportunity, Hannah "Wheels") has no line held as it was
 *   picked, so at its run-begin prompt (6.9.1c: Knickknack's "the first time each turn a run begins") the walk is asked
 *   live from the run's start (the `begin` entry) and its line held.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { activePrompt, cardDef, executeAction, getLegalActions, type CardInstance, type GameState } from '../src/core';
import '../src/ai';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { runLine } from '../src/ai/runner/runLine';
import { rigHostsOf } from '../src/ai/walk/hosts';
import { serverHold } from '../src/ai/corp/hold';
import { createCardInstance } from '../src/core/engine/gameState';
import { installIceForTest, installProgramForTest, newGame, passTurn } from './helpers';
import { beginCard, gatherRun } from '../src/ai/runner/walkView';
import { inRunOptions, walkPromptStep, type LineHolder } from '../src/ai/runner/inRun';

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

const KNICKKNACK = '35033';
const SIDE_HUSTLE = '35034';
const ALARM_CLOCK = '34078';
const WINDOW = '34077';
const AGENDA = '30067';
const PALISADE = '30072'; // Barrier: End the run (no breaker installed below)
const put = (s: GameState, code: string, where: 'programs' | 'hardware' | 'resources'): string => {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[where].push(c);
  return c.instanceId;
};
const resolve = (s: GameState, pick: (choice: string) => boolean): GameState => {
  const p = activePrompt(s)!;
  const a = getLegalActions(s, p.side).find(x => x.type === 'RESOLVE_PROMPT' && pick(JSON.stringify(x)));
  return executeAction(s, a!);
};
/** Corp turn over, HQ behind one rezzed Palisade, Knickknack installed, the Runner at $0 (the rest by `setup`). */
function runnerTurn(setup: (s: GameState) => void): GameState {
  const s = newGame(3);
  s.corp.servers.hq.ice = [];
  installIceForTest(s, PALISADE, 'hq', true);
  put(s, KNICKKNACK, 'resources');
  setup(s);
  s.corp.clicks = 0;
  const t = passTurn(s);
  t.runner.credits = 0;
  return t;
}

describe('R-174: a run a card began is walked live at its run-begin prompt', () => {
  // Alarm Clock's run (its own prompt as the turn begins): no line was held. Its bypass is the only way past Palisade to
  // the agenda in HQ; trashing Alarm Clock to Knickknack pays 2 and loses the bypass with the card (9.1.7: its
  // abilities are active only while it is). Before c3 the walk refused (a prompt open) and the card's chain answered
  it('Alarm Clock + Knickknack: the walk answers from the run start, keeps Alarm Clock, and holds the line', () => {
    let s = runnerTurn(t => {
      put(t, ALARM_CLOCK, 'hardware');
      t.corp.hq = [createCardInstance(t, AGENDA)];
    });
    s = resolve(s, c => c.includes('"yes"'));
    expect(beginCard(s)).toBeDefined();
    const q = asRunner(s, () => gatherRun(s, 'hq', inRunOptions(s, undefined, false)));
    expect(typeof q === 'string' ? q : q.entry.kind).toBe('begin');
    if (typeof q !== 'string') expect(q.board.firstIce?.uses.length).toBeGreaterThan(0);
    const holder: LineHolder = {};
    const a = asRunner(s, () => walkPromptStep(s, undefined, false, holder));
    expect(a).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { cardInstanceIds: [] } });
    expect(holder.last?.key).toBe(`${s.turnNumber}|${s.runsThisTurn.length}|hq`);
    expect(holder.last?.at.line.some(x => x.kind === 'trashForCost')).toBe(false); // the step played is off the held line
  });

  // nrdb 1671 T11 again, at the prompt: Hannah "Wheels"'s run (a card's ability, no line held). The walk answers, not Muse
  it('nrdb 1671 T11 at the Knickknack prompt of Hannah\'s run: the walk answers, and not with Muse', () => {
    const s = fx('knick-muse-1671-T11-prompt');
    expect(beginCard(s)).toBeDefined();
    const a = asRunner(s, () => walkPromptStep(s, undefined, false, {}));
    expect(a?.type).toBe('RESOLVE_PROMPT');
    const ids = a?.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : ['?'];
    expect(ids.map(id => cardDef(rigOf(s).find(c => c.instanceId === id)!).title)).not.toContain('Muse');
  });

  it("Side Hustle + Knickknack: the begin entry acts Knickknack's trash only (Side Hustle's credit is on the board already)", () => {
    let s = runnerTurn(t => {
      put(t, ALARM_CLOCK, 'hardware');
      put(t, SIDE_HUSTLE, 'resources');
    });
    s = resolve(s, c => c.includes('"yes"'));
    const q = asRunner(s, () => gatherRun(s, 'hq', inRunOptions(s, undefined, false)));
    if (typeof q === 'string') throw new Error(q);
    expect(q.board.runBegins).toHaveLength(1);
    expect(q.board.runBegins[0]).toMatchObject({ trashForCost: { used: false } });
    expect(q.board.runBegins[0].credits).toBeUndefined();
  });

  // Window of Opportunity: Knickknack's prompt comes before the derez's (both as the run begins, 6.9.1c), so the walk at
  // the trash reads the derez still to come, once (the planned read); with the derez done it is the board's
  it("Window of Opportunity + Knickknack: the derez still queued is read once, as planned", () => {
    let s = runnerTurn(t => void put(t, SIDE_HUSTLE, 'resources'));
    const w = createCardInstance(s, WINDOW);
    s.runner.grip.push(w);
    s.runner.credits = 1;
    s = executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: w.instanceId });
    // Its install (none, where the grip has one to offer), then its server
    for (let i = 0; i < 2 && !beginCard(s); i++) s = resolve(s, c => c.includes('"cardInstanceIds":[]') || c.includes('"hq"'));
    expect(beginCard(s)).toBeDefined();
    const line = (b: GameState) => asRunner(b, () => runLine(b, 'hq', inRunOptions(b, undefined, false)));
    expect(line(s).reaches).toBe(true);
    const done = structuredClone(s);
    done.pendingPrompts = done.pendingPrompts.slice(0, 1);
    expect(line(done).reaches).toBe(false);
  });
});

