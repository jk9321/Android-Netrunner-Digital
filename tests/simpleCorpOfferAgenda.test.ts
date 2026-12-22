/**
 * F332 (SIMPLE.offerAgenda): an agenda in HQ beside a free iced scoring remote is a candidate for the look-ahead when the
 * steps leave it out, and only the look-ahead can pick it.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cardDef, findCardAnywhere, type GameAction, type GameState } from '../src/core';
import '../src/ai';
import { installDiagnostics } from '../src/ai/diagnostics';
import { SIMPLE, SimpleCorpAI } from '../src/ai/simpleCorp';
import { installCorpForTest } from './helpers';

/** I Ship It 700942, move 141: 12 credits, 1 click, Off the Books in HQ, remote-1 with three unrezzed ice and no root (the Runner has 17 credits). */
const board = () => JSON.parse(readFileSync('tests/fixtures/f332/ob-700942-m141.json', 'utf8')) as GameState;

const isAgendaInstall = (s: GameState, a: GameAction) => {
  const card = a.type === 'INSTALL_CARD' ? findCardAnywhere(s, a.cardInstanceId) : undefined;
  return !!card && cardDef(card).type_code === 'agenda';
};

/** The pick on `s`, and the lines its look-ahead compared. */
function decide(s: GameState): { pick: GameAction; lines: GameAction[] } {
  const diag = installDiagnostics();
  let lines: GameAction[] = [];
  diag.onCandidates = (side, _values, actions) => {
    if (side === 'corp' && !diag.replying && !lines.length) lines = actions;
  };
  try {
    return { pick: new SimpleCorpAI().chooseAction(s), lines };
  } finally {
    diag.onCandidates = undefined;
  }
}

afterEach(() => {
  SIMPLE.offerAgenda = false;
});

describe('F332: a waiting agenda is offered to the look-ahead', () => {
  it('the steps leave the install out; offered, the look-ahead takes it into the iced remote', () => {
    const off = decide(board());
    expect(off.lines.some(a => isAgendaInstall(board(), a))).toBe(false);
    SIMPLE.offerAgenda = true;
    const on = decide(board());
    const installs = on.lines.filter(a => isAgendaInstall(board(), a));
    expect(installs).toHaveLength(1);
    expect(installs[0]).toMatchObject({ targetServerId: 'remote-1' });
    expect(on.lines.slice(0, off.lines.length)).toEqual(off.lines); // behind the steps' own picks
    expect(on.pick).toEqual(installs[0]);
  });

  it('it is never a rule: the rules alone play the same with it on', () => {
    const rules = () => new SimpleCorpAI({ search: false }).chooseAction(board());
    const off = rules();
    SIMPLE.offerAgenda = true;
    expect(rules()).toEqual(off);
  });

  it('a remote with no ice, or with its root taken, is not offered', () => {
    SIMPLE.offerAgenda = true;
    const bare = board();
    bare.corp.servers['remote-1'].ice = [];
    expect(decide(bare).lines.some(a => isAgendaInstall(bare, a) && 'targetServerId' in a && a.targetServerId === 'remote-1')).toBe(false);
    const taken = board();
    installCorpForTest(taken, '30037', 'remote-1');
    expect(decide(taken).lines.some(a => isAgendaInstall(taken, a) && 'targetServerId' in a && a.targetServerId === 'remote-1')).toBe(false);
  });
});
