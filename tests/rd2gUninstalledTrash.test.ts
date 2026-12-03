/**
 * R-D 2g (brief netrunner-ai/runner-rework/briefs/rd-2g-uninstalled-trash.md rev 1, R-225).
 * c0 (red team S2): the access answer reads the server the run breaches (runs.ts breachedServer), not the attacked one:
 * an Eru Ayase-Pessoa run on Archives breaches R&D instead (engine actions/run.ts breachInstead), as the walk reads it
 * (runner/inRun.ts breachAs). Rules (Comprehensive Rules v26.03): 7.1.5, 7.1.5b, 1.19.2.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { GameAction, GameState } from '../src/core';
import { accessFires, breachedServer } from '../src/ai/runs';

const fixture = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/rd2g/${name}.json`, import.meta.url), 'utf8'));
const answer = (s: GameState) => createAgent('runner', 'normal').chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;

describe('c0 (red team S2): an access answer on a run that breaches another server reads that server', () => {
  it('1951 T4: Eru\'s Archives run breaches R&D; the answer reads R&D, and Manegarm Skunkworks in R&D is still trashed', () => {
    const s = fixture('trash-1951-t4-manegarm-rd-from-archives');
    expect(s.activeRun!.server).toBe('archives');
    expect(breachedServer(s.activeRun!)).toBe('rd');
    Object.assign(accessFires, { on: true, instead: 0 });
    let a: ReturnType<typeof answer>;
    try {
      a = answer(s);
    } finally {
      accessFires.on = false;
    }
    expect(accessFires.instead).toBeGreaterThan(0);
    expect(a.choice).toEqual({ kind: 'access_trash', trash: true });
  });

  it('a run that breaches the server it attacks reads that server', () => {
    const s = fixture('trash-1951-t4-manegarm-rd-from-archives');
    expect(breachedServer({ ...s.activeRun!, breachInstead: undefined })).toBe('archives');
    expect(breachedServer({ ...s.activeRun!, server: 'hq', breachInstead: 'none' })).toBe('hq');
  });
});
