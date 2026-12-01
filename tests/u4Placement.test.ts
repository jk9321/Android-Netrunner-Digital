import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, findCardAnywhere, cardDef } from '../src/core';
import { createAgent } from '../src/ai';
import { applyPlanOff, tuning } from '../src/ai/synergy';

/**
 * Untangle U4 step 0 (brief netrunner-ai/untangle/briefs/u4-placement-trace.md, Pins; report untangle/u4/step0-report.md):
 * one pin per losing class of the L-48 debt plan.corpDebts.placementRules, from its clearest traced board, asserting with
 * the debt OFF what the rule does there (the look-ahead alone, as it would play once the debt is deleted). Boards: the
 * g1 deal replayed to the step by two Normal agents (scripts/untangle/u4-boards.ts), asked of a fresh Normal Corp.
 * Known failing where the look-ahead alone misplaces (RULE-PIN-HOLES); each says the owner step 0b named.
 */
const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/u4/${name}.json`, import.meta.url), 'utf8'));

/** The fresh Normal Corp's pick with the debt off (or on), described as `title@server` or the action type. */
function pick(name: string, off = true): string {
  const was = tuning.plan;
  try {
    if (off) applyPlanOff('corpDebts.placementRules');
    const s = board(name);
    const a = createAgent('corp', 'normal').chooseAction(structuredClone(s)) as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
    const card = a.cardInstanceId ? findCardAnywhere(s, a.cardInstanceId) : undefined;
    if (a.type !== 'INSTALL_CARD') return `${a.type}${card ? ' ' + cardDef(card).title : ''}`;
    return `${card ? cardDef(card).title : '?'}@${a.asNewRemote || !a.targetServerId ? 'new' : a.targetServerId}`;
  } finally {
    tuning.plan = was;
  }
}

describe('U4 pins: what the placement rules do that the look-ahead alone does not (placementRules off)', () => {
  // Class iceRemote (ice the rule puts on a central, the look-ahead founds a remote with): batch 2601 T1, HQ holds Next Big
  // Thing and nothing protects it. Known failing: the look-ahead scores N-Pot@new 12.71 over @hq 11.90; both reply samples
  // of @new run HQ and take nothing (one dealt HQ card an access), the real Runner takes 3 points there. Owner: the reply.
  it.fails('batch 2601 T1: the first ice goes on HQ, which holds an agenda', { timeout: 120_000 }, () => {
    expect(pick('batch-2601-s6')).toBe('N-Pot@hq');
  });

  // Class iceCentral (leaf): nrdb 1751 T10, HQ has no ice. Known failing: the rule's destination (Hammer@hq) is not among
  // the look-ahead's candidates (the intake's per-line and per-card caps keep Hammer@rd and Logjam@rd). Owner: the intake (U6).
  it.fails('nrdb 1751 T10: Hammer goes on bare HQ', { timeout: 120_000 }, () => {
    expect(pick('nrdb-1751-s149')).toBe('Hammer@hq');
  });

  // Class agendaIced: batch 2801 T29, remote-6 behind four rezzed ice. Known failing: the only agenda install the look-ahead
  // is given is Next Big Thing over Regolith in remote-1 (-34.77; B9's install, the order's first agenda line), so it draws.
  // Owner: the intake (the agenda slot takes the order's first line-3 candidate).
  it.fails('batch 2801 T29: Next Big Thing goes in the remote behind four ice', { timeout: 120_000 }, () => {
    expect(pick('batch-2801-s521')).toBe('Next Big Thing@remote-6');
  });

  // Class agendaBare: nrdb 1841 T2, no remote yet. Failed on beta 10c6643 (the step 0 tree): Above the Law in a bare new
  // remote scored 11.85, its line putting N-Pot in front a click later. Holds since R-C2 Part 2a merged into beta (the
  // Runner's reply changed); step 0's run 2 also finds no agendaBare loss once the turn plan is played. Kept as a guard.
  it('nrdb 1841 T2: no agenda in a bare new remote on turn 2 (the rule plays Petty Cash)', { timeout: 120_000 }, () => {
    expect(pick('nrdb-1841-s20')).not.toBe('Above the Law@new');
  });

  // Class other (upgrades): batch 2051 T4. Known failing: Mitra Aman goes to a new remote, not the Flyswatter remote; the
  // look-ahead never scores remote-1 (intake), and the board values the two the same once installed.
  it.fails('batch 2051 T4: Mitra Aman goes into the iced remote', { timeout: 120_000 }, () => {
    expect(pick('batch-2051-s43')).toBe('Mitra Aman@remote-1');
  });

  // The rule's own pick on every board above (the debt on): the pins say what the rule does, so they hold today with it on
  it('with the debt on, the rule makes each pick above', { timeout: 300_000 }, () => {
    expect([pick('batch-2601-s6', false), pick('nrdb-1751-s149', false), pick('batch-2801-s521', false), pick('nrdb-1841-s20', false), pick('batch-2051-s43', false)]).toEqual([
      'N-Pot@hq',
      'Hammer@hq',
      'Next Big Thing@remote-6',
      'PLAY_OPERATION_OR_EVENT Petty Cash',
      'Mitra Aman@remote-1',
    ]);
  });
});
