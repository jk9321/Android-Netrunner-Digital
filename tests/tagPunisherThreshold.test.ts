/**
 * Joint checkpoint exploit hunt, 2026-12-02 (adversarial/2026-12-02-joint-cp-hunt/findings.md, n631; tracker F166): the
 * Runner holds 2 tags with the Corp's IP Enforcement in HQ, whose X is the Runner's tag count and must equal the agenda's
 * printed points (2 for Witch Hunt). One clear of the two takes IP Enforcement off the table; the hunt's control with 1
 * tag kept the 2 points. The tag clock (evaluate.ts tagsWorth) prices one clear of two at about 0.1 (F166's flat per extra
 * tag), and the tag debt's flat (plan.runnerDebts.tag, 0.3 with no resource installed) is one number for any tag count,
 * so the Runner runs R&D instead (1.57 against 0.30). Main 69f64aa8 made the same pick (1.41 against 1.09): not a
 * regression of R-C2. Owned by F166 (the clock's shape) and the tag debt's re-arm (tag count against a punisher's own
 * threshold: IP Enforcement's X, BOOM!'s 2, Doomscroll's 2). Rule: 5.2.7g (removing a tag is a basic action: click, 2
 * credits).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { createAgent } from '../src/ai';

const board = (): GameState => JSON.parse(readFileSync('tests/fixtures/adversarial/tag-n631-T3-k1.json', 'utf8'));

describe('tags against a punisher threshold (hunt n631, F166)', () => {
  it('the board is the hunt\'s: 2 tags, 1 click, the Corp holds IP Enforcement', () => {
    const s = board();
    expect(s.runner.tags).toBe(2);
    expect(s.runner.clicks).toBe(1);
    expect(s.corp.hq.some(c => c.cardCode === '35066')).toBe(true); // IP Enforcement
  });
  // Known-failing (RULE-PIN-HOLES): the Runner runs R&D with 2 tags into IP Enforcement (F166). With plan.tagUseWorth on
  // it passed only while IP Enforcement's growth was counted twice (punisherWorth and tagScaleWorth, F314 co-read)
  it.fails('the Normal Runner clears a tag at k1', () => {
    const pick = createAgent('runner', 'normal').chooseAction(board());
    expect(pick.type).toBe('REMOVE_TAG');
  }, 120000);
});
