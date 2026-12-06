/**
 * R-264 (brief runner-rework/briefs/rd-264-walk-size.md rev 1): one Runner walk question's size, and R-265 on the way.
 * Rules (Comprehensive Rules v26.03): 6.8.5 and 6.9.6d (durations until the end of a run expire as the run is complete),
 * 5.2.7f (a run is a basic action: the rerun after a stopper's end is a new run).
 * Boards: R-D 2e's LEO fixture 125-T5 (tests/fixtures/rd2e), its rezzed Bumi on remote-4 made Ansel 1.0 (30038), a
 * bioroid LEO Construction can trash to end the run, whose third subroutine is "The Runner cannot steal or trash Corp
 * cards for the remainder of this run."
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import type { GameState } from '../src/core';
import { runLine } from '../src/ai/runner/runLine';
import type { EndBoard } from '../src/ai/runner/walkWorth';
import { inDecision } from './helpers/pricing';

const ANSEL = '30038';
type Board = { state: GameState };
const fixture = (name: string): Board => JSON.parse(readFileSync(new URL(`./fixtures/rd2e/${name}.json`, import.meta.url), 'utf8'));

/** 125-T5 with remote-4's Bumi made Ansel 1.0, the Runner's clicks `clicks`. */
function anselBoard(clicks: number): GameState {
  const s = structuredClone(fixture('leo-125-t5').state);
  const ice = s.corp.servers['remote-4'].ice.find(c => c.isRezzed)!;
  ice.cardCode = ANSEL;
  s.runner.clicks = clicks;
  return s;
}

/** Every end board the walk works out on remote-4 (a worth that records each and prices them all the same). */
function endBoards(s: GameState): EndBoard[] {
  const seen: EndBoard[] = [];
  inDecision(s, 'runner', () => runLine(s, 'remote-4', {}, { line: false, worth: e => (seen.push(e), 0) }));
  return seen;
}

describe('R-265: the rerun after a stopper\'s end is a new run, so Ansel\'s "cannot steal" from the first run is gone (CR 6.8.5)', () => {
  it('no rerun breach carries the first run\'s noSteal; the first run\'s own breach after Ansel\'s subroutine still does', () => {
    const ends = endBoards(anselBoard(3));
    const reran = ends.filter(e => e.reran && e.kind === 'breach');
    const first = ends.filter(e => !e.reran && e.kind === 'breach');
    // the board walks both: LEO's end and a rerun that breaches, and a first run that breaches past Ansel's subroutine
    expect(reran.length).toBeGreaterThan(0);
    expect(first.some(e => e.noSteal)).toBe(true);
    expect(reran.filter(e => e.noSteal)).toEqual([]);
  }, 300_000);
});
