import { describe, expect, it } from 'vitest';
import { cardDef, GameState } from '../src/core';
import { copyBoard } from '../src/core/engine/boardCopy';
import { holdRecordOf } from '../src/core/engine/holdRecord';
import { answer, cont, newGame, passTurn, playout, putInHand, run, withPriority } from './helpers';

// CorpState.holdRecord: open facts on how the Corp holds agendas (rules 10.2.2a, b), for the Runner AI's estimate.

const declineAccess = (s: GameState) => answer(s, { kind: 'access_trash', trash: false });

describe('the Corp hold record', () => {
  it('a Runner turn start notes the turn and R&D size (5.7.1, 4.2.4)', () => {
    let s = newGame();
    expect(holdRecordOf(s).turns).toEqual([]);
    s = passTurn(s);
    expect(s.activePlayer).toBe('runner');
    expect(holdRecordOf(s).turns).toEqual([{ turn: s.turnNumber, rdSize: s.corp.rd.length }]);
  });

  it('an agenda installed from HQ and scored notes its install turn and source (4.6.6a)', () => {
    let s = newGame();
    const id = putInHand(s, 'corp', 'agenda');
    s = withPriority(s, 'corp', { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, asNewRemote: true });
    const server = Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === id))!;
    const card = server.root.find(c => c.instanceId === id)!;
    expect(card.installedFrom).toBe('hq');
    card.advancementCounters = cardDef(card).advancement_cost ?? 0;
    s.corp.clicks = Math.max(1, s.corp.clicks);
    s = withPriority(s, 'corp', { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id });
    expect(s.corp.scoreArea.some(c => c.instanceId === id)).toBe(true);
    expect(holdRecordOf(s).origins).toEqual([{ turn: s.turnNumber, place: 'root', how: 'scored', installTurn: s.turnNumber, from: 'hq' }]);
  });

  it('each random HQ access is a sample; a stolen HQ agenda is an hq origin (7.3.4a)', () => {
    let s = newGame();
    s.corp.rd.push(...s.corp.hq.splice(0));
    const agenda = putInHand(s, 'corp', 'agenda');
    s = passTurn(s);
    s = cont(run(s, 'hq'));
    while (s.pendingPrompts.length > 0) s = declineAccess(s);
    const rec = holdRecordOf(s);
    expect(rec.samples).toHaveLength(1);
    expect(rec.samples[0]).toMatchObject({ turn: s.turnNumber, breach: 1, candidates: 1, agenda: true, wasKnown: false });
    expect(rec.origins).toEqual([{ turn: s.turnNumber, place: 'hq', how: 'stolen' }]);
    expect(s.runner.scoreArea.some(c => c.instanceId === agenda)).toBe(true);
  });

  it('an append on a copy leaves the original record as it was', () => {
    const s = passTurn(newGame());
    const before = JSON.stringify(holdRecordOf(s));
    const copy = { ...s, corp: { ...s.corp } };
    passTurn(passTurn(copy));
    expect(JSON.stringify(holdRecordOf(s))).toBe(before);
    const deep = copyBoard(s);
    passTurn(passTurn(deep));
    expect(JSON.stringify(holdRecordOf(s))).toBe(before);
  });

  it('random games: one turn entry per Runner turn start, every entry in the past, samples and origins well formed', () => {
    let samples = 0;
    let roots = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const s = playout(seed, 600);
      const rec = holdRecordOf(s);
      const runnerTurns = s.turnNumber - (s.activePlayer === 'corp' ? 1 : 0);
      expect(rec.turns.length).toBe(runnerTurns);
      expect(rec.turns.map(t => t.turn)).toEqual(Array.from({ length: runnerTurns }, (_, i) => i + 1));
      for (const e of rec.samples) {
        expect(e.turn).toBeLessThanOrEqual(s.turnNumber);
        expect(e.candidates).toBeGreaterThan(0);
      }
      for (let i = 1; i < rec.samples.length; i++) expect(rec.samples[i].breach - rec.samples[i - 1].breach).toBeGreaterThanOrEqual(0);
      for (const o of rec.origins) {
        if (o.place !== 'root') continue;
        roots++;
        expect(o.installTurn).toBeLessThanOrEqual(o.turn);
        expect(['hq', 'archives', 'other', 'swapped']).toContain(o.from);
      }
      samples += rec.samples.length;
    }
    expect(samples).toBeGreaterThan(0);
    expect(roots).toBeGreaterThan(0);
  });
});
