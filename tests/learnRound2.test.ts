/**
 * The full-Standard round's harness: each side's base table, games' end states, the SPSA margin objective and the
 * screen's margin read (scripts/learn/registry.ts, jobs.ts, margin.ts, step.ts, chain.ts).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import ROUND_1 from '../src/ai/params/round-1.json';
import { STANDARD_HELD_OUT, STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { buildSpace } from '../scripts/learn/entries';
import { blockFrame, parseSettings, planFirst, planNext, summaryText, trainingPool, type LearnSettings } from '../scripts/learn/chain';
import { mergeRecords, type LearnRecord } from '../scripts/learn/jobs';
import { armMargin, correlation, pairScores } from '../scripts/learn/margin';
import { baseTable, keptHalf, roundZero, wholeTable } from '../scripts/learn/registry';
import { summariseStep } from '../scripts/learn/step';
import { signVector } from '../scripts/learn/rng';
import type { ArmResult, PairRecord, StepFile } from '../scripts/learn/stepfile';

const SHA = 'c'.repeat(40);
const settingsFile = (name: string) => parseSettings(JSON.parse(readFileSync(`scripts/learn/settings/${name}.json`, 'utf8')));
const dry = settingsFile('dry');
const round1 = settingsFile('round-1-runner');
const r1 = ROUND_1 as Record<'corp' | 'runner', Record<string, number>>;
const arm = (result: 0 | 1 | null, end?: ArmResult['end'], capped = false): ArmResult => ({ result, seconds: 1, capped, ...(end ? { end } : {}) });
const pairOf = (plus: ArmResult, minus: ArmResult) => ({ index: 0, plus, minus }) as unknown as PairRecord;

/** Every game played with an end state: the tuned side wins arm plus on even pairs; points follow the win. */
function playWithEnds(f: StepFile, points = (pair: number, armName: 'plus' | 'minus') => (pair * 3 + (armName === 'plus' ? 1 : 0)) % 7): StepFile {
  const opp = f.side === 'corp' ? 'runner' : 'corp';
  const recs: LearnRecord[] = f.pairs.flatMap(p =>
    (['plus', 'minus'] as const).map(a => {
      const win = a === 'plus' && p.index % 2 === 0;
      const own = win ? 7 : points(p.index, a);
      const other = win ? points(p.index, a) : 7;
      return { pair: p.index, arm: a, winner: win ? f.side : opp, secs: 50, reason: win ? `${f.side} points` : `${opp} points`, turns: 20, corpScore: f.side === 'corp' ? own : other, runnerScore: f.side === 'corp' ? other : own };
    }),
  );
  return mergeRecords(f, 0, f.pairs.length, recs);
}

describe('each side starts from its base round', () => {
  it('a kept step file planned before an entry was declared leaves that entry as round-1.json has it (fill-round-1.ts)', () => {
    const { winningSteal, ...old } = baseTable('runner', 'round-1');
    expect(winningSteal).toBe(r1.runner.winningSteal);
    expect(keptHalf('runner', old, r1.runner)).toEqual(r1.runner);
    // a file that knows it decides it, and an entry back at round 0 leaves the half
    expect(keptHalf('runner', { ...old, winningSteal: 25 }, r1.runner).winningSteal).toBe(25);
    expect(keptHalf('runner', { ...old, winningSteal: 0 }, r1.runner)).not.toHaveProperty('winningSteal');
    expect(() => keptHalf('corp', { ...baseTable('corp', 'round-1'), winningSteal: 20 }, r1.corp)).toThrow(/outside the corp vector/);
  });
  it('round-1 base: round 0 with that side’s shipped changes; round-0 (the default) unchanged', () => {
    for (const side of ['corp', 'runner'] as const) {
      expect(baseTable(side)).toEqual(roundZero());
      expect(baseTable(side, 'round-1')).toEqual({ ...roundZero(), ...r1[side] });
      expect(wholeTable({}, side, 'round-1')).toEqual({ ...roundZero(), ...r1[side] });
    }
    expect(wholeTable()).toEqual(roundZero());
    expect(() => parseSettings({ ...round1, base: { corp: 'round-9' } })).toThrow(/base.corp/);
  });
  it('the round-2 settings: both sides on round 1, the Standard pool, STANDARD_HELD_OUT', () => {
    for (const name of ['round-2-runner', 'round-2-corp'] as const) {
      const s = settingsFile(name);
      expect(s.base).toEqual({ corp: 'round-1', runner: 'round-1' });
      expect(s.pool).toEqual({ nrdb: false, parhelion: false, standard: true, samples: false });
      expect(s.heldOut).toEqual(STANDARD_HELD_OUT);
      const f = blockFrame(s);
      const opp = s.side === 'corp' ? 'runner' : 'corp';
      // published: each side's kept changes over its base (the Corp block plays the Runner's round-2 keep)
      expect(f.tuned.published).toEqual({ ...roundZero(), ...r1[s.side], ...(s.published?.[s.side] ?? {}) });
      expect(f.opponent.published).toEqual({ ...roundZero(), ...r1[opp], ...(s.published?.[opp] ?? {}) });
      for (const side of ['corp', 'runner'] as const) {
        const pool = trainingPool(s, side);
        for (const id of [...STANDARD_HELD_OUT.corp, ...STANDARD_HELD_OUT.runner]) expect(pool).not.toContain(id);
        expect(pool.filter(id => id.startsWith('std-')).length).toBe(STANDARD_POOL_DECKS.filter(d => d.side === side).length - 2);
        expect(pool.some(id => id.startsWith('vp-') || id.startsWith('nrdb-'))).toBe(false);
        // 13 tournament lists and one System Gateway starter per side
        expect(pool.length).toBe(14);
        expect(pool.filter(id => !id.startsWith('std-'))).toEqual([side === 'corp' ? 'syndicate-starter' : 'catalyst-starter']);
      }
    }
    expect(settingsFile('round-2-corp').fixed).toEqual(settingsFile('round-1-corp').fixed);
    // samples absent (round 1): every NSG sample deck, as before
    expect(trainingPool(round1, 'corp')).toEqual(trainingPool({ ...round1, pool: { ...round1.pool, samples: true } }, 'corp'));
    expect(trainingPool({ ...round1, pool: { ...round1.pool, samples: false } }, 'corp').length).toBeLessThan(trainingPool(round1, 'corp').length);
  });
  it('a planned step records its base and centres on it; a settings file with no base plans as before', () => {
    const s = { ...dry, base: { corp: 'round-1', runner: 'round-1' }, screen: { ...dry.screen, pairs: 40 } } as LearnSettings;
    const f = planFirst(s, 'b2', 1, 'screen', SHA);
    expect(f.settings.base).toEqual({ corp: 'round-1', runner: 'round-1' });
    expect(f.tuned.published).toEqual({ ...roundZero(), ...r1.runner });
    const old = planFirst({ ...dry, screen: { ...dry.screen, pairs: 40 } }, 'b2', 1, 'screen', SHA);
    expect(old.settings.base).toBeUndefined();
    expect(old.tuned.published).toEqual(roundZero());
    expect(old.pairs).toEqual(f.pairs);
  });
});

describe('end states', () => {
  it('mergeRecords keeps scores, reason and turns; a killed, crashed or older record has none', () => {
    const f = planFirst({ ...dry, screen: { ...dry.screen, pairs: 4 } }, 'e', 1, 'screen', SHA);
    const recs: LearnRecord[] = [
      { pair: 0, arm: 'plus', winner: 'runner', reason: 'runner points', turns: 18, corpScore: 3, runnerScore: 7, secs: 40 },
      { pair: 0, arm: 'minus', capped: true, reason: 'cap', turns: 30, corpScore: 4, runnerScore: 2, secs: 600 },
      { pair: 1, arm: 'plus', capped: true, killed: 'wall clock', secs: 660 },
      { pair: 1, arm: 'minus', crashed: 'boom', reason: 'unfinished', corpScore: 0, runnerScore: 0, secs: 3 },
      { pair: 2, arm: 'plus', winner: 'corp', reason: 'flatline', turns: 9, secs: 30 },
      { pair: 2, arm: 'minus', winner: 'corp', secs: 30 },
    ];
    const m = mergeRecords(f, 0, 3, recs);
    expect(m.pairs[0].plus).toEqual({ result: 1, seconds: 40, capped: false, end: { corp: 3, runner: 7, reason: 'runner points', turns: 18 } });
    expect(m.pairs[0].minus).toMatchObject({ result: null, capped: true, end: { corp: 4, runner: 2, reason: 'cap', turns: 30 } });
    expect(m.pairs[1].plus.end).toBeUndefined();
    expect(m.pairs[1].minus.end).toBeUndefined();
    expect(m.pairs[2].plus.end).toBeUndefined(); // no scores: an older record
    expect(m.pairs[2].minus).toEqual({ result: 0, seconds: 30, capped: false });
  });
});

describe('the margin', () => {
  const end = (corp: number, runner: number, reason: string) => ({ corp, runner, reason, turns: 20 });
  it('points over 7 from the tuned side, clamped; flatline and deck-out a full win or loss; a cap by points; none without an end', () => {
    expect(armMargin(arm(1, end(3, 7, 'runner points')), 'runner')).toBeCloseTo(4 / 7, 12);
    expect(armMargin(arm(0, end(3, 7, 'runner points')), 'corp')).toBeCloseTo(-4 / 7, 12);
    expect(armMargin(arm(1, end(0, 9, 'runner points')), 'runner')).toBe(1);
    expect(armMargin(arm(0, end(6, 0, 'flatline')), 'runner')).toBe(-1);
    expect(armMargin(arm(1, end(0, 6, 'flatline')), 'corp')).toBe(1);
    expect(armMargin(arm(1, end(6, 2, 'corp decked')), 'runner')).toBe(1);
    expect(armMargin(arm(0, end(6, 2, 'corp decked')), 'corp')).toBe(-1);
    expect(armMargin(arm(null, end(5, 2, 'cap'), true), 'runner')).toBeCloseTo(-3 / 7, 12);
    expect(armMargin(arm(null), 'runner')).toBeNull();
  });
  it('pair scores: eps 0 is the outcome alone; above 0 result + eps * margin; a pair without an end state drops', () => {
    const p = pairOf(arm(1, end(2, 7, 'runner points')), arm(0, end(7, 5, 'corp points')));
    expect(pairScores(p, 'runner', 0)).toEqual({ plus: 1, minus: 0 });
    const s = pairScores(p, 'runner', 0.2)!;
    expect(s.plus).toBeCloseTo(1 + 0.2 * (5 / 7), 12);
    expect(s.minus).toBeCloseTo(0.2 * (-2 / 7), 12);
    // no end state: kept at eps 0 (today), dropped above it
    const old = pairOf(arm(1), arm(0));
    expect(pairScores(old, 'runner', 0)).toEqual({ plus: 1, minus: 0 });
    expect(pairScores(old, 'runner', 0.1)).toBeNull();
    // a capped arm is a loss with its points margin; both capped, or a null, drops as today
    expect(pairScores(pairOf(arm(1, end(1, 7, 'runner points')), arm(null, end(2, 3, 'cap'), true)), 'runner', 0.1)!.minus).toBeCloseTo(0.1 / 7, 12);
    expect(pairScores(pairOf(arm(null, end(1, 1, 'cap'), true), arm(null, end(1, 1, 'cap'), true)), 'runner', 0.1)).toBeNull();
    expect(pairScores(pairOf(arm(null), arm(1, end(0, 7, 'runner points'))), 'runner', 0.1)).toBeNull();
    // a win always outranks any loss: the most a margin difference reaches is 2 * 0.25 = 0.5
    expect(() => pairScores(p, 'runner', 0.3)).toThrow(/outside/);
    expect(() => parseSettings({ ...round1, spsa: { ...round1.spsa, marginEps: 0.3 } })).toThrow(/marginEps/);
  });
  it('correlation', () => {
    expect(correlation([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 12);
    expect(correlation([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1, 12);
    expect(correlation([1, 1, 1], [1, 2, 3])).toBe(0);
  });
});

describe('the SPSA objective and the screen’s margin read', () => {
  const s = { ...dry, dry: false, stopAfterStep: undefined, screen: { ...dry.screen, dryTopN: undefined } } as LearnSettings;
  const spsaFile = (eps: number) => {
    const settings = { ...s, spsa: { ...s.spsa, marginEps: eps } } as LearnSettings;
    const screen = planFirst(settings, 'm', 1, 'screen', SHA);
    const names = buildSpace(screen.tuned.entries).coords.map(c => c.name);
    const done = playWithEnds(screen);
    const n = planNext(settings, done, { ...summariseStep(done), screen: { ...summariseStep(done).screen!, passed: [names[0], names[2]] } });
    if (!('plan' in n)) throw new Error('expected a plan');
    return n.plan;
  };
  it('eps 0 (or absent) is today’s objective bit-exact; eps > 0 moves the step and records itself', () => {
    const zero = spsaFile(0);
    expect(zero.settings.marginEps).toBeUndefined();
    const withEnds = playWithEnds(zero);
    // stripping every end state leaves the eps-0 step unchanged, to the last bit
    const noEnds = { ...withEnds, pairs: withEnds.pairs.map(p => ({ ...p, plus: { ...p.plus, end: undefined }, minus: { ...p.minus, end: undefined } })) };
    expect(summariseStep(withEnds).spsa).toEqual(summariseStep(noEnds).spsa);
    const eps = spsaFile(0.2);
    expect(eps.settings.marginEps).toBe(0.2);
    expect(eps.pairs).toEqual(zero.pairs);
    const a = summariseStep(playWithEnds(eps)).spsa!;
    const b = summariseStep(withEnds).spsa!;
    expect(a.marginEps).toBe(0.2);
    expect(a.scored).toBe(eps.pairs.length);
    expect(a.gradient).not.toEqual(b.gradient);
    // eps > 0 with no end states: every pair drops
    expect(() => summariseStep({ ...noEnds, settings: { ...noEnds.settings, marginEps: 0.2 } })).toThrow(/no pairs/);
  });
  it('the screen prints the win/margin correlation and margin effects; screen.then stop plans SPSA step 1 and holds', () => {
    const screen = planFirst({ ...s, screen: { ...s.screen, pairs: 200 } } as LearnSettings, 'm', 1, 'screen', SHA);
    const done = playWithEnds(screen);
    const sum = summariseStep(done);
    expect(sum.screenMargin!.pairs).toBe(200);
    expect(sum.screenMargin!.effects.length).toBe(sum.screen!.effects.length);
    expect(Math.abs(sum.screenMargin!.correlation)).toBeLessThanOrEqual(1);
    const held = { ...s, screen: { ...s.screen, then: 'stop' } } as LearnSettings;
    const names = buildSpace(screen.tuned.entries).coords.map(c => c.name);
    const next = planNext(held, done, { ...sum, screen: { ...sum.screen!, passed: [names[0]] } });
    if (!('plan' in next)) throw new Error('expected a plan');
    expect(next.hold).toMatch(/screen.then is stop/);
    expect(next.plan.kind).toBe('spsa');
    const text = summaryText(done, sum, next);
    expect(text).toMatch(/correlation of win and margin differences/);
    expect(text).toMatch(/chain stops \(next file planned\)/);
    // an old screen (no end states) has no margin read
    expect(summariseStep({ ...done, pairs: done.pairs.map(p => ({ ...p, plus: { ...p.plus, end: undefined }, minus: { ...p.minus, end: undefined } })) }).screenMargin).toBeUndefined();
  });
});

describe('the screen passes on the margin read (screen.passOn)', () => {
  const s = { ...dry, dry: false, stopAfterStep: undefined, screen: { ...dry.screen, dryTopN: undefined, pairs: 400 } } as LearnSettings;
  /** A screen where coordinate 0 moves the margin (not the win) up, coordinate 1 moves the margin up but the win down. */
  const played = () => {
    const screen = planFirst(s, 'p', 1, 'screen', SHA);
    const opp = screen.side === 'corp' ? 'runner' : 'corp';
    const recs: LearnRecord[] = screen.pairs.flatMap(p => {
      if (p.perturb.kind !== 'sign') throw new Error('sign');
      const n = buildSpace(screen.tuned.entries).coords.length;
      const signs = signVector(p.perturb.seed, n);
      return (['plus', 'minus'] as const).map(a => {
        const x = a === 'plus' ? 1 : -1;
        const own = 3 + 2 * x * signs[0] + 2 * x * signs[1];
        // the win follows coordinate 1 against its margin sign, weakly
        const win = x * signs[1] < 0 && p.index % 3 === 0;
        return { pair: p.index, arm: a, winner: win ? screen.side : opp, secs: 50, reason: 'points', turns: 20, corpScore: screen.side === 'corp' ? own : 4, runnerScore: screen.side === 'corp' ? 4 : own };
      });
    });
    return mergeRecords(screen, 0, screen.pairs.length, recs);
  };
  it('margin passes need BH on the margin read and the win read’s sign; win stays the default', () => {
    const done = played();
    const sum = summariseStep(done);
    const names = buildSpace(done.tuned.entries).coords.map(c => c.name);
    const m = sum.screenMargin!;
    const pass = new Set(m.effects.filter(e => e.pass).map(e => e.name));
    expect(pass.has(names[0]) && pass.has(names[1])).toBe(true);
    const win = new Map(sum.screen!.effects.map(e => [e.name, e.beta]));
    // coordinate 1 passes BH on margin but its win effect has the other sign: kept out
    expect(Math.sign(win.get(names[1])!)).toBe(-1);
    expect(m.passed).not.toContain(names[1]);
    for (const n of m.passed) expect(Math.sign(win.get(n)!)).toBe(Math.sign(m.effects.find(e => e.name === n)!.beta));
    const onMargin = planNext({ ...s, screen: { ...s.screen, passOn: 'margin' } } as LearnSettings, done, sum);
    const onWin = planNext(s, done, sum);
    if (!('plan' in onMargin)) throw new Error(`expected a plan: ${'stop' in onMargin ? onMargin.stop : ''}`);
    expect(onMargin.plan.settings.spsa!.active.map(j => names[j])).toEqual(m.passed);
    if ('plan' in onWin) expect(onWin.plan.settings.spsa!.active.map(j => names[j])).toEqual(sum.screen!.passed);
    else expect(sum.screen!.passed).toEqual([]);
    expect(summaryText(done, sum, onMargin)).toMatch(/margin read, BH 0.1 with the win read's sign: \d+ pass/);
    expect(() => parseSettings({ ...round1, screen: { ...round1.screen, passOn: 'points' } })).toThrow(/passOn/);
  });
  it('passOn margin with no end states stops the chain', () => {
    const done = played();
    const bare = { ...done, pairs: done.pairs.map(p => ({ ...p, plus: { ...p.plus, end: undefined }, minus: { ...p.minus, end: undefined } })) };
    const next = planNext({ ...s, screen: { ...s.screen, passOn: 'margin' } } as LearnSettings, bare, summariseStep(bare));
    expect('stop' in next && next.stop).toMatch(/no margin read/);
  });
  it('the round 2 settings pass on margin with eps at its cap', () => {
    for (const name of ['round-2-runner', 'round-2-corp']) {
      const r = settingsFile(name);
      expect(r.screen.passOn).toBe('margin');
      expect(r.spsa.marginEps).toBe(0.25);
    }
  });
});
