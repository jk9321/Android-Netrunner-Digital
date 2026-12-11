/**
 * The misplay scanner's field in learn records (scripts/learn/jobs.ts LearnRecord.scan, stepfile.ts ArmResult.scan):
 * optional, carried into the step file by mergeRecords, and read by nothing in the harness, so a step's summary, the
 * chain's next plan and its text are the same with or without it, and a file from before it still reads.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSettings, planFirst, planNext, summaryText } from '../scripts/learn/chain';
import { mergeRecords, type LearnRecord } from '../scripts/learn/jobs';
import { summariseStep } from '../scripts/learn/step';
import { parseStepFile, type ScanAlarm, type StepFile } from '../scripts/learn/stepfile';

const SHA = 'd'.repeat(40);
const dry = parseSettings(JSON.parse(readFileSync('scripts/learn/settings/dry-standard.json', 'utf8')));
const ALARMS: ScanAlarm[] = [
  ['Corp decked', 16, 'corp', 'Cohort Guidance Program (answer)'],
  ['tag kept', 6, 'runner', null],
];

/** Every game of `f` played: a fixed win pattern and end state, with the scan field on every other game when `scan`. */
function play(f: StepFile, scan: boolean): StepFile {
  const opp = f.side === 'corp' ? 'runner' : 'corp';
  const recs: LearnRecord[] = f.pairs.flatMap(p =>
    (['plus', 'minus'] as const).map((arm, i) => {
      const win = (p.index + i) % 3 === 0;
      const r: LearnRecord = { pair: p.index, arm, winner: win ? f.side : opp, secs: 40 + i, reason: 'runner points', turns: 15, corpScore: 3 + i, runnerScore: 7 };
      return scan && (p.index + i) % 2 === 0 ? { ...r, scan: { alarms: ALARMS } } : r;
    }),
  );
  return mergeRecords(f, 0, f.pairs.length, recs);
}
/** The step file with every arm's scan field taken off. */
const bare = (f: StepFile): StepFile => ({ ...f, pairs: f.pairs.map(p => ({ ...p, plus: strip(p.plus), minus: strip(p.minus) })) });
const strip = <T extends { scan?: unknown }>(a: T): T => {
  const rest = { ...a };
  delete rest.scan;
  return rest;
};

describe('the scan field in learn records', () => {
  for (const kind of ['screen', 'spsa'] as const) {
    it(`a ${kind} step: mergeRecords keeps it, and the summary, next plan and text are the same as without it`, () => {
      const first = planFirst(dry, 'scan', 1, 'screen', SHA);
      const f = kind === 'screen' ? first : (() => {
        const next = planNext(dry, play(first, false), { ...summariseStep(play(first, false)), screen: { ...summariseStep(play(first, false)).screen!, passed: ['handCore'] } });
        if (!('plan' in next)) throw new Error('expected an spsa plan');
        return next.plan;
      })();
      const withScan = play(f, true);
      const without = play(f, false);
      expect(withScan.pairs.filter(p => p.plus.scan || p.minus.scan).length).toBeGreaterThan(0);
      expect(withScan.pairs[0].plus.scan).toEqual({ alarms: ALARMS });
      expect(bare(withScan)).toEqual(without);
      const sum = summariseStep(withScan);
      expect(sum).toEqual(summariseStep(without));
      const nextWith = planNext(dry, withScan, sum);
      expect(nextWith).toEqual(planNext(dry, without, summariseStep(without)));
      expect(summaryText(withScan, sum, nextWith)).toBe(summaryText(without, summariseStep(without), nextWith));
      // the file round-trips through JSON and still parses, with the field and without
      expect(parseStepFile(JSON.parse(JSON.stringify(withScan)))).toEqual(withScan);
      expect(parseStepFile(JSON.parse(JSON.stringify(without)))).toEqual(without);
    });
  }

  it('a killed game keeps no scan field; a record with no alarms writes none', () => {
    const f = planFirst(dry, 'scan', 1, 'screen', SHA);
    const m = mergeRecords(f, 0, 1, [
      { pair: 0, arm: 'plus', capped: true, killed: 'wall clock', secs: 400, scan: { alarms: ALARMS } },
      { pair: 0, arm: 'minus', winner: 'runner', secs: 30, reason: 'runner points', turns: 9, corpScore: 0, runnerScore: 7, scan: { alarms: [] } },
    ]);
    expect(m.pairs[0].plus.scan).toBeUndefined();
    expect(m.pairs[0].minus.scan).toBeUndefined();
  });
});
