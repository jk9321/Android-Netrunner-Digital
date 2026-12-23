/**
 * Learned round 1, part 3b: the harness glue (scripts/learn/registry.ts, jobs.ts, chain.ts) over part 1's registry.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENTRIES, vectorOf } from '../src/ai/params';
import { buildSpace, toSearch, toValues } from '../scripts/learn/entries';
import { blockFrame, keepDeals, parseSettings, planFirst, planNext, trainingDeals, trainingPool, type LearnSettings } from '../scripts/learn/chain';
import { learnJobs, mergeRecords, nextPart, partWidth, type LearnRecord } from '../scripts/learn/jobs';
import { learnEntries, wholeTable } from '../scripts/learn/registry';
import { summariseStep, type StepSummary } from '../scripts/learn/step';
import { gainFor } from '../scripts/learn/spsa';
import { publishesArms, rebaseStep, rebuildPair, type StepFile } from '../scripts/learn/stepfile';

const SHA = 'b'.repeat(40);
const settingsFile = (name: string) => parseSettings(JSON.parse(readFileSync(`scripts/learn/settings/${name}.json`, 'utf8')));
const round1 = settingsFile('round-1-runner');
const dry = settingsFile('dry');

/** Every game of a step file played: the tuned side wins arm plus on even pairs, everything else a loss. */
function playAll(f: StepFile, win = (pair: number, arm: 'plus' | 'minus') => arm === 'plus' && pair % 2 === 0): StepFile {
  const recs: LearnRecord[] = f.pairs.flatMap(p => (['plus', 'minus'] as const).map(arm => ({ pair: p.index, arm, winner: win(p.index, arm) ? f.side : 'other', secs: 50 })));
  return mergeRecords(f, 0, f.pairs.length, recs);
}

describe('learn registry adapter', () => {
  it('each side holds its vector, centred on round-0, and round-trips through search space', () => {
    for (const side of ['corp', 'runner'] as const) {
      const pub = wholeTable();
      const entries = learnEntries(side, pub);
      expect(entries.map(e => e.id)).toEqual(vectorOf(side));
      const space = buildSpace(entries);
      const back = toValues(space, toSearch(space, pub), 1, pub);
      for (const id of Object.keys(pub)) expect(back[id]).toBeCloseTo(pub[id], 9);
    }
    expect(() => wholeTable({ notAnEntry: 1 })).toThrow(/no entry/);
  });
  it('a group with a linear member and Corp-only members (trashedCardCost, creditSlide)', () => {
    const runner = buildSpace(learnEntries('runner', wholeTable()));
    const corp = buildSpace(learnEntries('corp', wholeTable()));
    const g = (s: typeof runner, name: string) => s.coords.find(c => c.name === `group:${name}`);
    const trashed = ENTRIES.filter(e => 'group' in e && e.group === 'trashedCardCost').map(e => e.scale);
    expect(new Set(trashed)).toEqual(new Set(['linear', 'int']));
    expect(g(runner, 'trashedCardCost')?.members.length).toBe(2);
    // creditSlide holds a Corp-only member: the Runner's coordinate leaves it out
    expect(g(corp, 'creditSlide')!.members.length).toBe(g(runner, 'creditSlide')!.members.length + 1);
  });
});

describe('learn settings and deals', () => {
  it('the round-1 settings carry the coordinator’s pilot and keep defaults', () => {
    expect(round1.pilot).toEqual({ vectors: 24, deals: 192 });
    expect(round1.keep.heldOutPairs).toBe(3000);
    expect(round1.trainingDebtsOff).toBe(true);
    expect(round1.keep.debtsOff).toBe(false);
    expect(() => parseSettings({ ...round1, heldOut: { corp: ['catalyst-starter'], runner: [] } })).toThrow(/not a corp deck/);
    expect(() => parseSettings({ ...round1, screen: { ...round1.screen, dryTopN: 3 } })).toThrow(/dry/);
  });
  it('the Corp block: no pilot, the Runner block\'s sizes and held-out decks, fixed ids held at their published value', () => {
    const corp = settingsFile('round-1-corp');
    expect(corp.side).toBe('corp');
    expect(corp.pilot).toBeUndefined();
    for (const k of ['pool', 'heldOut', 'gameCapSeconds', 'maxGamesPerProcess', 'trainingDebtsOff', 'screen', 'spsa', 'check', 'keep'] as const) expect(corp[k]).toEqual(round1[k]);
    expect(() => planFirst(corp, 'corp-1', 0, 'pilot', SHA)).toThrow(/no pilot/);
    // the fixed ids leave the Corp vector; the opponent (Runner) entries keep theirs
    const fixed = corp.fixed!;
    expect(fixed).toHaveLength(9);
    const f = blockFrame(corp);
    const tunedIds = f.tuned.entries.map(e => e.id);
    for (const id of fixed) expect(tunedIds).not.toContain(id);
    expect(tunedIds.length).toBe(vectorOf('corp').length - fixed.length);
    expect(f.opponent.entries.map(e => e.id)).toContain('aiBreakerShare');
    // every arm of a screen pair plays the published value of each fixed id, the published table set by the file
    const over = { ...corp, published: { corp: { defaultKeep: 1.7 }, runner: { aiBreakerShare: 0.5 } } } as LearnSettings;
    const screen = planFirst({ ...over, screen: { ...over.screen, pairs: 4 } }, 'corp-1', 1, 'screen', SHA);
    for (const i of [0, 1, 2, 3]) {
      const t = rebuildPair(screen, i);
      for (const id of fixed) expect([t.plus[id], t.minus[id]]).toEqual([screen.tuned.published[id], screen.tuned.published[id]]);
      expect(t.plus.defaultKeep).toBe(1.7);
    }
    expect(screen.opponent.published.aiBreakerShare).toBe(0.5);
    expect(() => parseSettings({ ...corp, fixed: ['noSuchEntry'] })).toThrow(/fixed id noSuchEntry/);
    expect(() => parseSettings({ ...round1, fixed: ['promptDrawnKeep'] })).toThrow(/not in the runner vector/);
  });
  it('held-out decks never train; Parhelion decks join when asked', () => {
    for (const side of ['corp', 'runner'] as const) {
      const pool = trainingPool(round1, side);
      for (const id of [...round1.heldOut.corp, ...round1.heldOut.runner]) expect(pool).not.toContain(id);
    }
    expect(trainingPool(round1, 'corp')).toEqual(expect.arrayContaining(['nrdb-hb-sg-ph', 'nrdb-initialize-deck']));
    expect(trainingPool({ ...round1, pool: { nrdb: true, parhelion: false } }, 'corp')).not.toContain('nrdb-hb-sg-ph');
    const deals = trainingDeals(round1, 'runner-1', 1, 2000);
    expect(new Set(deals.map(d => d.seed)).size).toBe(2000);
    expect(deals).toEqual(trainingDeals(round1, 'runner-1', 1, 2000));
    const step2 = new Set(trainingDeals(round1, 'runner-1', 2, 2000).map(d => d.seed));
    expect(deals.filter(d => step2.has(d.seed)).length).toBeLessThan(3);
  });
  it('keep deals: held-out pairs first, a held-out deck on one side, both sides in turn', () => {
    const deals = keepDeals(round1, 'runner-1', 15);
    expect(deals.length).toBe(6500);
    const held = new Set([...round1.heldOut.corp, ...round1.heldOut.runner]);
    deals.forEach((d, i) => {
      const n = Number(held.has(d.corp)) + Number(held.has(d.runner));
      expect(n).toBe(i < 3000 ? 1 : 0);
      expect(!!d.heldOut).toBe(i < 3000);
    });
    expect(deals.slice(0, 3000).filter(d => held.has(d.runner)).length).toBe(1500);
  });
});

describe('learn jobs', () => {
  const f = planFirst(dry, 'dry-1', 1, 'screen', SHA);
  it('every game once across shards; the arms of a pair in different processes; tables from the file', () => {
    const shards = 12;
    const all = Array.from({ length: shards }, (_, s) => learnJobs(f, 0, 48, s, shards).map(j => ({ ...j, s })) ).flat();
    expect(all.length).toBe(96);
    expect(new Set(all.map(j => `${j.pair}/${j.arm}`)).size).toBe(96);
    for (let p = 0; p < 48; p++) {
      const [a, b] = all.filter(j => j.pair === p);
      expect(a.s).not.toBe(b.s);
      const r = rebuildPair(f, p);
      const plus = all.find(j => j.pair === p && j.arm === 'plus')!;
      const minus = all.find(j => j.pair === p && j.arm === 'minus')!;
      expect(plus.tables.active.runner).toEqual(r.plus);
      expect(minus.tables.active.runner).toEqual(r.minus);
      // the opponent's played table is the same in both arms; published is the block's table, never drawn
      expect(plus.tables.active.corp).toEqual(minus.tables.active.corp);
      expect(plus.tables.published).toEqual({ corp: f.opponent.published, runner: f.tuned.published });
      if (p % 2 === 0) expect(plus.tables.active.corp).toEqual(f.opponent.published);
      else expect(plus.tables.active.corp).not.toEqual(f.opponent.published);
    }
  });
  it('check and keep: each arm publishes its own tuned table (the opponent models the arm\u2019s numbers); screen and SPSA keep the block\u2019s', () => {
    const s = { ...dry, dry: false, stopAfterStep: undefined, screen: { ...dry.screen, dryTopN: undefined } } as LearnSettings;
    const screen = planFirst(s, 'b', 1, 'screen', SHA);
    const names = buildSpace(screen.tuned.entries).coords.map(c => c.name);
    const n1 = planNext(s, playAll(screen), { ...summariseStep(playAll(screen)), screen: { ...summariseStep(playAll(screen)).screen!, passed: [names[0], names[2]] } });
    if (!('plan' in n1)) throw new Error('expected a plan');
    const spsa = n1.plan;
    expect(spsa.settings.publishArms).toBeUndefined();
    expect(learnJobs(spsa, 0, 1, 0, 1)[0].tables.published.runner).toEqual(spsa.tuned.published);
    // jump to a check and a keep file at a moved theta
    const moved = [...spsa.theta.search];
    moved[0] += 0.2;
    for (const kind of ['check', 'keep'] as const) {
      const f = planNext(s, { ...playAll(spsa), kind: kind === 'check' ? 'spsa' : 'check', settings: { ...spsa.settings, spsa: { ...spsa.settings.spsa!, k: s.spsa.steps - 1 } }, theta: { ...spsa.theta, search: moved }, start: { search: blockFrame(s).centre, values: spsa.tuned.published } } as StepFile, kind === 'check' ? { ...summariseStep(playAll(spsa)), spsa: { ...summariseStep(playAll(spsa)).spsa!, next: { ...spsa.settings.spsa!, k: s.spsa.steps, theta: moved } } } : { ...summariseStep(playAll(spsa)), check: { n: 8, mean: 5, se: 1, low: 3, stop: false } });
      if (!('plan' in f)) throw new Error(JSON.stringify(f));
      expect(f.plan.kind).toBe(kind);
      expect(f.plan.settings.publishArms).toBe(true);
      const jobs = [0, 1].flatMap(sh => learnJobs(f.plan, 0, 2, sh, 2));
      for (const j of jobs) expect(j.tables.published.runner).toEqual(j.tables.active.runner);
      const plus = jobs.find(j => j.arm === 'plus')!;
      const minus = jobs.find(j => j.arm === 'minus' && j.pair === plus.pair)!;
      expect(plus.tables.published.runner).not.toEqual(minus.tables.published.runner);
      // the start arm is the block's start table (to rounding through search space)
      for (const [id, v] of Object.entries(f.plan.tuned.published)) expect(minus.tables.published.runner[id]).toBeCloseTo(v, 9);
      expect(plus.tables.published.corp).toEqual(f.plan.opponent.published);
    }
  });
  it('a waiting step moves onto a new SHA (check and keep publish their arms); a played one cannot', () => {
    const k = planFirst(dry, 'x', 1, 'screen', SHA);
    const keepOld = { ...k, kind: 'keep', settings: { floor: -1 }, start: k.theta, pairs: k.pairs.map(p => ({ ...p, perturb: { kind: 'none' } })) } as StepFile;
    expect(publishesArms(keepOld)).toBe(true);
    const moved = rebaseStep(keepOld, 'e'.repeat(40));
    expect(moved).toMatchObject({ sha: 'e'.repeat(40), settings: { publishArms: true, rebasedFrom: SHA } });
    expect(rebaseStep(k, 'e'.repeat(40)).settings.publishArms).toBeUndefined();
    expect(() => rebaseStep(mergeRecords(k, 0, 1, [{ pair: 0, arm: 'plus', winner: 'runner' }, { pair: 0, arm: 'minus', winner: 'corp' }]), 'e'.repeat(40))).toThrow(/played parts/);
  });
  it('merge: results by the tuned side, capped and crashed games, duplicates and strays throw', () => {
    const recs: LearnRecord[] = [
      { pair: 0, arm: 'plus', winner: 'runner', secs: 40 },
      { pair: 0, arm: 'minus', winner: 'corp', secs: 41 },
      { pair: 1, arm: 'plus', capped: true, secs: 600 },
      { pair: 1, arm: 'minus', crashed: 'boom', secs: 3 },
    ];
    const m = mergeRecords(f, 0, 2, recs);
    expect(m.pairs[0].plus.result).toBe(1);
    expect(m.pairs[0].minus.result).toBe(0);
    expect(m.pairs[1].plus).toMatchObject({ result: null, capped: true });
    expect(m.pairs[1].minus).toMatchObject({ result: null, crashed: 'boom' });
    expect(m.parts).toEqual([{ from: 0, to: 2, games: 4, missing: 0 }]);
    expect(f.parts).toBeUndefined();
    expect(mergeRecords(f, 0, 3, recs).parts![0].missing).toBe(2);
    expect(() => mergeRecords(f, 0, 2, [...recs, recs[0]])).toThrow(/twice/);
    expect(() => mergeRecords(f, 1, 2, recs)).toThrow(/outside/);
    expect(nextPart(m, 10)).toEqual({ from: 2, to: 12 });
    expect(nextPart(playAll(f), 10)).toBeNull();
  });
  it('part width: at most maxPerProcess games a process, about 25 or more where it can', () => {
    expect(partWidth(5760, 36, 40)).toBe(36);
    expect(partWidth(96, 36, 2)).toBe(12);
    expect(partWidth(199, 36, 40)).toBe(2);
    expect(partWidth(3000, 36, 40)).toBe(30);
    for (const g of [10, 150, 199, 1000, 5760]) {
      const r = partWidth(g, 36, 40);
      expect(Math.ceil(g / (4 * r))).toBeLessThanOrEqual(40);
    }
  });
});

describe('learn chain', () => {
  const fakeScreen = (f: StepFile, passed: string[]): StepSummary => ({ ...summariseStep(playAll(f)), screen: { ...summariseStep(playAll(f)).screen!, passed } });
  it('pilot: vectors x deals; with no signal it stops, with signal (no crash, few capped) the screen follows on its own', () => {
    const p = planFirst(dry, 'dry-1', 0, 'pilot', SHA);
    expect(p.pairs.length).toBe(8);
    expect(p.settings.debtsOff).toBe(true);
    const flat = playAll(p, () => true);
    expect(planNext(dry, flat, summariseStep(flat))).toMatchObject({ stop: expect.stringMatching(/no signal/) });
    const s = { ...dry, pilot: { vectors: 12, deals: 3 } };
    const big = planFirst(s, 'b', 0, 'pilot', SHA);
    // vector k (pair i plays i mod 12): arm plus wins on even vectors, arm minus on odd ones
    const signal = playAll(big, (i, arm) => (i % 12) % 2 === 0 ? arm === 'plus' : arm === 'minus');
    const next = planNext(s, signal, summariseStep(signal));
    if (!('plan' in next)) throw new Error(JSON.stringify(next));
    expect(next.plan).toMatchObject({ kind: 'screen', step: 1 });
    expect(planNext({ ...s, pilot: { ...s.pilot, then: 'stop' } }, signal, summariseStep(signal))).toMatchObject({ stop: expect.stringMatching(/by hand/) });
    const crashed = mergeRecords(big, 0, 1, [{ pair: 0, arm: 'plus', crashed: 'x' }, { pair: 0, arm: 'minus', winner: 'runner' }]);
    const crashedAll = { ...signal, pairs: signal.pairs.map((q, i) => (i === 0 ? crashed.pairs[0] : q)) };
    expect(planNext(s, crashedAll, summariseStep(crashedAll))).toMatchObject({ stop: expect.stringMatching(/crashed/) });
  });
  it('screen -> SPSA on the passed coordinates -> ... -> check -> keep -> stop', () => {
    const s = { ...dry, dry: false, stopAfterStep: undefined, screen: { ...dry.screen, dryTopN: undefined }, spsa: { ...dry.spsa, steps: 2 } } as LearnSettings;
    const screen = planFirst(s, 'b', 1, 'screen', SHA);
    const names = buildSpace(screen.tuned.entries).coords.map(c => c.name);
    const n1 = planNext(s, playAll(screen), fakeScreen(screen, [names[3], names[0]]));
    if (!('plan' in n1)) throw new Error('expected a plan');
    expect(n1.plan.kind).toBe('spsa');
    expect(n1.plan.settings.spsa!.active).toEqual([3, 0]);
    expect(n1.plan.step).toBe(2);
    let cur = n1.plan;
    for (const want of ['spsa', 'check']) {
      const done = playAll(cur);
      const n = planNext(s, done, summariseStep(done));
      if (!('plan' in n)) throw new Error('expected a plan');
      expect(n.plan.kind).toBe(want);
      cur = n.plan;
    }
    expect(cur.start!.search).toEqual(blockFrame(s).centre);
    // check: plus always wins on even pairs, a clear gain: on to the keep test
    const checked = playAll(cur);
    const nk = planNext(s, checked, summariseStep(checked));
    if (!('plan' in nk)) throw new Error('expected a plan');
    expect(nk.plan.kind).toBe('keep');
    expect(nk.plan.settings.debtsOff).toBe(false);
    expect(nk.plan.pairs.filter(p => p.heldOut).length).toBe(4);
    const kept = playAll(nk.plan);
    const end = planNext(s, kept, summariseStep(kept));
    expect('stop' in end && end.stop).toMatch(/keep test/);
    // a losing check stops the chain
    const lost = playAll(cur, (_, arm) => arm === 'minus');
    const stop = planNext(s, lost, summariseStep(lost));
    expect('stop' in stop && stop.stop).toMatch(/check/);
  });
  it('stops: nothing passed, spsa gains unset, stopAfterStep; a dry run carries its top 3', () => {
    const screen = planFirst(dry, 'dry-1', 1, 'screen', SHA);
    const done = playAll(screen);
    const nDry = planNext(dry, done, fakeScreen(screen, []));
    if (!('plan' in nDry)) throw new Error('expected a plan');
    expect(nDry.plan.settings.spsa!.active.length).toBe(3);
    expect(planNext({ ...dry, dry: false, screen: { ...dry.screen, dryTopN: undefined } }, done, fakeScreen(screen, []))).toMatchObject({ stop: expect.stringMatching(/no coordinate/) });
    // spsa a and A unset: A = 10% of 12 steps, a from the screened coordinates' median gradient (first move 0.1)
    const fs = fakeScreen(screen, ['group:hand', 'group:tags', 'group:click']);
    const auto = planNext({ ...round1 }, done, fs);
    if (!('plan' in auto)) throw new Error('expected a plan');
    const sp = buildSpace(screen.tuned.entries);
    const g = ['group:hand', 'group:tags', 'group:click'].map(n => fs.screen!.effects[sp.coords.findIndex(c => c.name === n)]).map(e => Math.abs(e.beta) / 100 / (2 * e.swing)).sort((x, y) => x - y)[1];
    expect(auto.plan.settings.spsa!.settings.A).toBe(1);
    expect(g).toBeGreaterThan(0);
    expect(auto.plan.settings.spsa!.settings.a).toBeCloseTo(gainFor(0.1, g, 1), 10);
    // click's group sits 0.22 above its lower bound: its screen swing is that, not ln 1.5
    expect(screen.settings.swings![sp.coords.findIndex(c => c.name === 'group:click')]).toBeCloseTo(-sp.coords.find(c => c.name === 'group:click')!.lo, 10);
    const spsaDone = playAll(nDry.plan);
    expect(planNext(dry, spsaDone, summariseStep(spsaDone))).toMatchObject({ stop: 'stopAfterStep 2' });
  });
  it('the first step is pilot or screen only', () => {
    expect(() => planFirst(dry, 'x', 2, 'spsa', SHA)).toThrow(/pilot or screen/);
  });
});
