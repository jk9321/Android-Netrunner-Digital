import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, activePrompt, cardDef, executeAction, findCardAnywhere } from '../src/core';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { scoreBesidePlan, scoreNowPlan, steps, winNowAction } from '../src/ai/winNow';
import { inDecision } from './helpers/pricing';

/*
 * An agenda installed beside an upgrade with a click ability of its own (The Holo Man, 34120: 2 advancement counters on a
 * card in its server for a click and 4 credits) and scored the same turn. An upgrade shares a remote's root with an agenda
 * (rules 3.2.1, 4.6.6e), and an agenda with enough counters may be scored (1.17.3a).
 */

const board = (id: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f343-${id}.json`, import.meta.url), 'utf8'));
const HOLO = '34120';
const holoServer = (s: GameState) => Object.values(s.corp.servers).find(v => v.root.some(c => c.cardCode === HOLO))!.id;

/** The Corp's turn played to its end: the first choice with the look-ahead, the rest by the rules. */
function playTurn(s: GameState): GameState {
  const rules = new SimpleCorpAI({ search: false });
  const turn = s.turnNumber;
  for (let i = 0; i < 25 && !s.winner && s.turnNumber === turn && s.activePlayer === 'corp'; i++) {
    const prompt = activePrompt(s);
    if (prompt && prompt.side !== 'corp') break;
    const action = (i ? rules : new SimpleCorpAI()).chooseAction(s);
    if (action.type === 'END_TURN') break;
    s = executeAction(s, action);
  }
  return s;
}

describe('an agenda beside The Holo Man, scored the same turn (recorded games of The Man Who Seeks Pleasure)', () => {
  it('700782 turn 14: the seventh point is taken as a win', { timeout: 60_000 }, () => {
    const s = board('700782-291');
    const win = inDecision(s, 'corp', () => winNowAction(s));
    expect(win).toMatchObject({ type: 'INSTALL_CARD', targetServerId: holoServer(s) });
    expect(playTurn(s).winner).toBe('corp');
  });

  it('701681 turn 7: the look-ahead takes a 2-point score there', { timeout: 60_000 }, () => {
    const s = board('701681-93');
    expect(inDecision(s, 'corp', () => scoreNowPlan(s))).toBeNull();
    expect(playTurn(s).corp.score).toBe(3);
  });

  it('700793 turn 3: a 1-point score is offered to the look-ahead, not forced', { timeout: 60_000 }, () => {
    const s = board('700793-36');
    expect(inDecision(s, 'corp', () => scoreNowPlan(s))).toBeNull();
    const plan = inDecision(s, 'corp', () => scoreBesidePlan(s));
    expect(plan).toMatchObject({ points: 1, first: { type: 'INSTALL_CARD', targetServerId: holoServer(s) } });
  });

  it('only that search installs there, and it starts with the install', () => {
    const s = board('701681-93');
    const into = (reach: 'base' | 'beside', first: boolean) =>
      inDecision(s, 'corp', () => steps(s, reach, first)).map(a => (a.type === 'INSTALL_CARD' && cardDef(findCardAnywhere(s, a.cardInstanceId)!).type_code === 'agenda' && a.targetServerId === holoServer(s) ? 'beside' : 'other'));
    expect(into('base', true)).not.toContain('beside');
    expect(new Set(into('beside', true))).toEqual(new Set(['beside']));
  });

  it('no such search while an agenda or asset is in that root (the install would trash it, rule 8.5.6a)', () => {
    const s = structuredClone(board('701681-93'));
    const root = s.corp.servers[holoServer(s)].root;
    const at = s.corp.hq.findIndex(c => cardDef(c).type_code === 'agenda');
    root.push(...s.corp.hq.splice(at, 1));
    expect(inDecision(s, 'corp', () => scoreBesidePlan(s))).toBeNull();
  });
});
