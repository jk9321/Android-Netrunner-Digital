/**
 * R-D 3a (brief netrunner-ai/runner-rework/briefs/rd-3a-run-begins.md rev 1, section 10): runs begun by cards.
 *   R-210 (c2): a rig card the walk takes from the rig takes the cards installed on it (rules 1.13.13: "If a host card
 *   changes zones ... all objects hosted on that card (and all objects hosted on those objects, and so on) are trashed").
 *   R-174 (c3): a run begun by a card (Alarm Clock, Window of Opportunity, Hannah "Wheels") has no line held as it was
 *   picked, so at its run-begin prompt (6.9.1c: Knickknack's "the first time each turn a run begins") the walk is asked
 *   live from the run's start (the `begin` entry) and its line held.
 *   R-171 (c4): an answer that begins a run (Alarm Clock's "run HQ?", Trick Shot's "you may run a remote server") is
 *   priced with the run it begins (promptOutcome.ts scoreOutcome: the walk's rest of the run, reader 3), a run worth at most
 *   NOTHING no answer; the Alarm Clock entry's own answer (A6) is gone.
 *   R-180 (c5): Shred, "The first time the Corp would end that run, prevent the run from ending unless the Corp reveals
 *   and trashes X cards from HQ at random. X is equal to the number of cards in the root of the attacked server" (an
 *   interrupt, 9.9.1b, on 6.1.4's end): the walk's first end of a Shred run is the Corp's choice, the run going on only
 *   with fewer than X cards in HQ; the X cards priced 0 (c5a).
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
import { pendingAbilitySources } from '../src/core/engine/triggers';
import { installIceForTest, installProgramForTest, newGame, passTurn } from './helpers';
import { beginCard, gatherRun } from '../src/ai/runner/walkView';
import { inRunOptions, runRest, walkPromptStep, type LineHolder } from '../src/ai/runner/inRun';
import { answerPrompt } from '../src/ai/prompts';
import { scoreOutcome } from '../src/ai/promptOutcome';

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
  // the agenda in HQ; trashing Alarm Clock to Knickknack pays 2 and keeps the bypass, a delayed conditional ability the
  // run created that outlives the card (rules 9.6.13, 9.10.1; was "loses it, 9.1.7" until the rules thread's ruling).
  // Before c3 the walk refused (a prompt open) and the card's chain answered
  it('Alarm Clock + Knickknack: the walk answers from the run start, trashes Alarm Clock for 2, and holds the line', () => {
    let s = runnerTurn(t => {
      put(t, ALARM_CLOCK, 'hardware');
      t.corp.hq = [createCardInstance(t, AGENDA)];
    });
    s = resolve(s, c => c.includes('"yes"'));
    expect(beginCard(s)).toBeDefined();
    const q = asRunner(s, () => gatherRun(s, 'hq', inRunOptions(s, undefined)));
    expect(typeof q === 'string' ? q : q.entry.kind).toBe('begin');
    if (typeof q !== 'string') expect(q.board.firstIce?.uses.length).toBeGreaterThan(0);
    const holder: LineHolder = {};
    const a = asRunner(s, () => walkPromptStep(s, undefined, holder));
    const alarm = s.runner.rig.hardware.find(c => c.cardCode === ALARM_CLOCK)!.instanceId;
    expect(a).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { cardInstanceIds: [alarm] } });
    expect(holder.last?.key).toBe(`${s.turnNumber}|${s.runsThisTurn.length}|hq`);
    expect(holder.last?.at.line.some(x => x.kind === 'trashForCost')).toBe(false); // the step played is off the held line
  });

  // nrdb 1671 T11 again, at the prompt: Hannah "Wheels"'s run (a card's ability, no line held). The walk answers, not Muse
  it('nrdb 1671 T11 at the Knickknack prompt of Hannah\'s run: the walk answers, and not with Muse', () => {
    const s = fx('knick-muse-1671-T11-prompt');
    expect(beginCard(s)).toBeDefined();
    const a = asRunner(s, () => walkPromptStep(s, undefined, {}));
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
    const q = asRunner(s, () => gatherRun(s, 'hq', inRunOptions(s, undefined)));
    if (typeof q === 'string') throw new Error(q);
    expect(q.board.runBegins).toHaveLength(1);
    expect(q.board.runBegins[0]).toMatchObject({ trashForCost: { used: false } });
    expect(q.board.runBegins[0].credits).toBeUndefined();
  });

  // Window of Opportunity: Knickknack's prompt comes before the derez (both as the run begins, 6.9.1c), so the walk at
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
    const line = (b: GameState) => asRunner(b, () => runLine(b, 'hq', inRunOptions(b, undefined)));
    expect(line(s).reaches).toBe(true);
    const done = structuredClone(s);
    // X-05 (rules 9.2.8d): Window's derez waits parked behind Knickknack's question; done, it is no longer parked
    expect(pendingAbilitySources(s)).toContain(w.instanceId);
    for (const r of done.whenSettled ?? []) if (r.type === 'trigger_rest') r.cardIds = r.cardIds.filter(id => id !== w.instanceId);
    expect(line(done).reaches).toBe(false);
  });
});

const TRICK_SHOT = '34087';
const CLEAVER = '30006'; // Fracter: 1 breaks up to 2 barrier subroutines, 2: +1 strength
const option = (a: ReturnType<typeof answerPrompt>) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : '?');
const answerOf = (s: GameState) => asRunner(s, () => option(answerPrompt(s, 'runner')));
const remote = (s: GameState, id: string, root: CardInstance[] = []) => (s.corp.servers[id] = { id, name: id, isRemote: true, ice: [], root });

/** At Trick Shot's "run a remote" ask: Trick Shot played (pool `credits` after), its R&D run made (no ice: it succeeds). */
function trickShotAsk(setup: (s: GameState) => void, credits = 0): GameState {
  const b = newGame(3);
  b.corp.servers.hq.ice = [];
  b.corp.servers.rd.ice = [];
  setup(b);
  b.corp.clicks = 0;
  let s = passTurn(b);
  const t = createCardInstance(s, TRICK_SHOT);
  s.runner.grip.push(t);
  s.runner.credits = 1 + credits;
  s = executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: t.instanceId });
  for (let i = 0; i < 12 && !activePrompt(s); i++) {
    const go = getLegalActions(s, 'runner').find(a => a.type === 'CONTINUE_RUN');
    if (!go) break;
    s = executeAction(s, go);
  }
  expect(activePrompt(s)?.message).toContain('Trick Shot');
  return s;
}

describe('R-171: an answer that begins a run is priced with that run', () => {
  /** At Alarm Clock's "run HQ?" as the Runner's turn begins (Knickknack not installed: no run-begin prompt). */
  function alarmAsk(setup: (s: GameState) => void): GameState {
    const b = newGame(3);
    b.corp.servers.hq.ice = [];
    put(b, ALARM_CLOCK, 'hardware');
    setup(b);
    b.corp.clicks = 0;
    const s = passTurn(b);
    expect(activePrompt(s)?.message).toContain('Alarm Clock');
    return s;
  }

  // S3: the yes and no boards differ only by the run under way; with the board's terms read with no run under way, the
  // difference is the walk's rest of the run, to rounding (1771 T2 had read -0.97 of lifeGrip noise and no run at all)
  // Learned round 1 part 7 (pin-gate triage D #20): under the Runner's shipped round 1 table the walk does not offer the run
  // behind one rezzed Palisade that Alarm Clock bypasses (its rest is 0, yes not offered: clicks and access are now worth
  // less than draws), so the identity is read on HQ open, where the run is still taken; that board's answer is pinned below
  it("Alarm Clock's ask: yes - no is the walk's rest of the run begun", () => {
    const s = alarmAsk(b => {
      b.corp.hq = [createCardInstance(b, AGENDA)];
    });
    const yes = resolve(s, c => c.includes('"yes"'));
    const no = resolve(s, c => c.includes('"no"'));
    const [y, n, rest] = asRunner(s, () => [scoreOutcome(s, yes, 'runner'), scoreOutcome(s, no, 'runner'), runRest(yes, undefined)]);
    expect(rest).toBeGreaterThan(0);
    expect(Math.abs(y - n - rest)).toBeLessThan(1e-9);
    expect(answerOf(s)).toBe('yes');
  });

  // Zone odds (hiddenPool.ts zoneAgendas): HQ's one unseen card reads 0.44 of an agenda by the count (pooled 0.28), so the
  // bypassed run is worth its click: yes, as at round 0 (no under the shipped round 1 and 2 tables at the pooled odds)
  it("Alarm Clock's ask: HQ behind one rezzed Palisade (bypassed), no breaker: yes", () => {
    const s = alarmAsk(b => {
      installIceForTest(b, PALISADE, 'hq', true);
      b.corp.hq = [createCardInstance(b, AGENDA)];
    });
    const yes = resolve(s, c => c.includes('"yes"'));
    const no = resolve(s, c => c.includes('"no"'));
    const [y, n, rest] = asRunner(s, () => [scoreOutcome(s, yes, 'runner'), scoreOutcome(s, no, 'runner'), runRest(yes, undefined)]);
    expect(rest).toBeGreaterThan(0);
    expect(Math.abs(y - n - rest)).toBeLessThan(1e-9);
    expect(answerOf(s)).toBe('yes');
  });

  it("Alarm Clock's ask: HQ behind two rezzed Palisades, no breaker (the bypass passes one): no", () => {
    const s = alarmAsk(b => {
      installIceForTest(b, PALISADE, 'hq', true);
      installIceForTest(b, PALISADE, 'hq', true);
      b.corp.hq = [createCardInstance(b, AGENDA)];
    });
    expect(answerOf(s)).toBe('no');
  });

  it("Alarm Clock's ask: HQ open with an agenda in it: yes", () => {
    const s = alarmAsk(b => void (b.corp.hq = [createCardInstance(b, AGENDA)]));
    expect(answerOf(s)).toBe('yes');
  });

  // Before c4 every answer scored the same (no run term), so the Runner ran the first remote listed
  it("Trick Shot's ask: an ETR-gated remote listed first, an open remote with an agenda second: the second", () => {
    const s = trickShotAsk(b => {
      remote(b, 'remote1', [createCardInstance(b, AGENDA)]);
      installIceForTest(b, PALISADE, 'remote1', true);
      remote(b, 'remote2', [createCardInstance(b, AGENDA)]);
    });
    expect(answerOf(s)).toBe('remote2');
  });

  it("Trick Shot's ask: every remote behind a rezzed Palisade, no breaker: no", () => {
    const s = trickShotAsk(b => {
      for (const id of ['remote1', 'remote2']) {
        remote(b, id, [createCardInstance(b, AGENDA)]);
        installIceForTest(b, PALISADE, id, true);
      }
    });
    expect(answerOf(s)).toBe('no');
  });

  // The second run's fund is the event's credits left (4 placed, 2 more for the R&D success), read live: with the pool
  // at 0, Cleaver gets through the remote's Palisade (strength 4: +1 twice and the break, 5) on Trick Shot's credits only
  it("Trick Shot's second run reads the event's hosted credits: the Palisade-gated agenda is taken at $0", () => {
    const s = trickShotAsk(b => {
      remote(b, 'remote1');
      remote(b, 'remote2', [createCardInstance(b, AGENDA)]);
      installIceForTest(b, PALISADE, 'remote2', true);
      installProgramForTest(b, CLEAVER);
    });
    expect(s.runner.credits).toBe(0);
    expect(answerOf(s)).toBe('remote2');
  });
});

describe("R-180: Shred's first end is the Corp's choice, or the run goes on", () => {
  const SHRED_RUN = { firstEndUnless: 'hqTrashRoot' } as const;
  /** remote1: an agenda in its root (X = 1) behind a rezzed Palisade; no breaker; `hq` cards in HQ; the Runner's turn. */
  function shredBoard(hq: number): GameState {
    const b = newGame(3);
    remote(b, 'remote1', [createCardInstance(b, AGENDA)]);
    installIceForTest(b, PALISADE, 'remote1', true);
    b.corp.hq = Array.from({ length: hq }, () => createCardInstance(b, AGENDA));
    b.corp.clicks = 0;
    const s = passTurn(b);
    s.runner.credits = 3;
    return s;
  }
  const reaches = (s: GameState, options = {}) => asRunner(s, () => runLine(s, 'remote1', options).reaches);

  it('fewer than X cards in HQ: the Corp cannot pay, Palisade\'s end is prevented and the run gets in', () => {
    const s = shredBoard(0);
    expect(reaches(s)).toBe(false);
    expect(reaches(s, SHRED_RUN)).toBe(true);
  });

  it('X or more cards in HQ: the Corp ends the run (its choice, the X cards priced 0)', () => {
    expect(reaches(shredBoard(1), SHRED_RUN)).toBe(false);
  });

  /** Shred played on remote1 (the engine's RunFlag.shredArmed set), the run at Palisade's encounter. */
  function liveShred(hq: number): GameState {
    let s = shredBoard(hq);
    const t = createCardInstance(s, '35005');
    s.runner.grip.push(t);
    s = executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: t.instanceId });
    s = resolve(s, c => c.includes('"remote1"'));
    for (let i = 0; i < 6 && s.activeRun?.phase !== 'encounter_ice'; i++) {
      const go = getLegalActions(s, 'runner').find(a => a.type === 'CONTINUE_RUN');
      if (!go) break;
      s = executeAction(s, go);
    }
    expect(s.activeRun?.phase).toBe('encounter_ice');
    return s;
  }

  // The run under way: the fact is the engine's flag, read live at the encounter by the shared gathering (c5-corp)
  it('a Shred run under way at Palisade, HQ empty: the walk gets in', () => {
    expect(reaches(liveShred(0))).toBe(true);
  });

  // c5-corp (Corp co-read C2): the Corp's hold reads the same fact: held only where the Corp can pay X
  it("the Corp's hold on a Shred run under way: HQ empty, not held; one card in HQ (X = 1), held", () => {
    const hold = (s: GameState) => inCorp(s, () => serverHold(s, 'remote1', { when: 'thisRun', corpCredits: s.corp.credits })).holds;
    expect(hold(liveShred(0))).toBe(false);
    expect(hold(liveShred(1))).toBe(true);
  });
});

