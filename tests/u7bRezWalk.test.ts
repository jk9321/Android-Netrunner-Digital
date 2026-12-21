import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CardInstance, GameState } from '../src/core';
import '../src/ai';
import { runnerPorts } from '../src/ai/runnerPorts';
import { guessRunnerView } from '../src/ai/runnerReply';

/**
 * Untangle U7b (brief untangle/briefs/u7b-rez-reads-walk.md rev 1, R1 and R4): at an approach-ice rez window with no
 * unrezzed ice further in, the rez model reads the Runner's walk (runnerPorts.rezLine) on the rez board and the pass board
 * and prices where each line ends; elsewhere today's reading stays. The step-0 count's five pin boards (untangle/u7b/
 * step0-report.md section 3), saved on beta 6b2e89b7 by scripts/untangle/u7b-pins.ts. Rule 6.9.2b: the Corp may rez the
 * approached ice in the approach ice paid ability window.
 */
type Pin = { src: string; T: number; server: string; ice: string; state: GameState };
const pin = (name: string): { state: GameState; ice: CardInstance } => {
  const p = JSON.parse(readFileSync(new URL(`./fixtures/u7b/${name}.json`, import.meta.url), 'utf8')) as Pin;
  return { state: p.state, ice: p.state.corp.servers[p.server].ice.find(c => c.instanceId === p.ice)! };
};

describe('untangle U7b: the rez model reads the walk', () => {

  // R7 (b), red team M2: the walk's line on the Corp's board equals the line on the board masked as the Runner sees it
  // (guessRunnerView), so the reading does not use what the Runner can't see (RULE-HIDDEN-INFO). Pin 3's pass board
  it('the line is the same on the masked view', () => {
    const { state } = pin('pin3-tithe-1041-t7');
    const line = (s: GameState) => {
      const l = runnerPorts.rezLine(s);
      return l.refused !== undefined ? l.refused : JSON.stringify({ line: l.line, kind: l.end.kind });
    };
    expect(line(guessRunnerView(state, 0))).toBe(line(state));
  });
});
