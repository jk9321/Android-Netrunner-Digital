import { afterEach, describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, advancementRequirement, cardDef, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { SIMPLE, SimpleCorpAI } from '../src/ai/simpleCorp';
import { corpTurnsLeft, corpTurnsToScore, lastTurnsNow } from '../src/ai/lastTurns';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { installCorpForTest, installIceForTest } from './helpers';

// Last turns (F382, wide-plan/losses/last-turns-step0.md): once waiting a turn leaves R&D too few turns to score the win
// from the agendas held, the Corp plays them out. Turns left: one per card for the mandatory draw (rules 5.6.1d-e; an
// empty R&D at that draw loses, 1.7.2c), this turn included.
const pool = STANDARD_POOL_DECKS.filter(d => !STANDARD_HELD_BACK.includes(d.id));
const hsrDeck = pool.find(d => d.name.startsWith('High Speed Rail'))!;
const runner = pool.find(d => d.side === 'runner')!;

function start(): GameState {
  let s = createInitialGameState(deckGameSetup(1, hsrDeck, runner));
  while (s.pendingPrompts.length > 0) {
    const p = s.pendingPrompts[0];
    s = executeAction(s, { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'mulligan', mulligan: false } });
  }
  if (s.turnStep?.kind === 'corp_turn_start') s = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'START_TURN')!);
  return s;
}

/**
 * High Speed Rail on 4 points, one agenda in HQ (the other HQ cards kept out), an iced empty remote, `rd` cards left in
 * R&D, 3 clicks and 10 credits. One 3-point agenda wins: its install and advances take two turns.
 */
function board(rd: number, opts: { installed?: number; runnerPoints?: number; agenda?: boolean; credits?: number } = {}): { s: GameState; agenda: CardInstance } {
  const s = start();
  const all = [...s.corp.hq, ...s.corp.rd];
  const agenda = all.find(c => cardDef(c).type_code === 'agenda')!;
  const ice = all.find(c => cardDef(c).type_code === 'ice')!;
  const rest = all.filter(c => c !== agenda && c !== ice && cardDef(c).type_code !== 'agenda');
  s.corp.hq = opts.agenda === false || opts.installed !== undefined ? [] : [agenda];
  s.corp.rd = rest.slice(0, rd);
  for (const id of Object.keys(s.corp.servers)) if (s.corp.servers[id].isRemote) delete s.corp.servers[id];
  installIceForTest(s, ice.cardCode, 'remote-1', true);
  if (opts.installed !== undefined) {
    const id = installCorpForTest(s, agenda.cardCode, 'remote-1');
    s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!.advancementCounters = opts.installed;
  }
  s.corp.score = 4;
  s.runner.score = opts.runnerPoints ?? 0;
  s.corp.credits = opts.credits ?? 10;
  s.corp.clicks = 3;
  return { s, agenda };
}
const rules = (s: GameState): GameAction => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
const installsAgenda = (s: GameState, a: GameAction) =>
  a.type === 'INSTALL_CARD' && s.corp.hq.some(c => c.instanceId === a.cardInstanceId && cardDef(c).type_code === 'agenda');

describe('last turns: the facts', () => {
  it('turns left count the mandatory draws and this turn; turns to score count the install, the advances and the clicks a turn', () => {
    const { s, agenda } = board(1);
    expect(corpTurnsLeft(s)).toBe(2);
    const clicks = advancementRequirement(s, agenda) + 1;
    expect(corpTurnsToScore(s)).toBe(Math.ceil(clicks / s.corp.maxClicks));
  });
  it('fires at the last turn the agenda can still be scored, not a turn earlier, and never with no agenda held', () => {
    const need = corpTurnsToScore(board(1).s);
    expect(lastTurnsNow(board(need - 1).s)).toBe(true);
    expect(lastTurnsNow(board(need).s)).toBe(false);
    expect(lastTurnsNow(board(0, { agenda: false }).s)).toBe(false);
  });
});

describe('last turns: the play (SIMPLE.lastTurns)', () => {
  afterEach(() => {
    SIMPLE.lastTurns = false;
  });
  // 4 credits: today's rules take a credit click here, and the advances' money adds a turn to the agenda's score
  const fire = () => corpTurnsToScore(board(1, { credits: 4 }).s) - 1;
  it('with the Runner on 6 (a steal loses, but so does waiting): off takes money, on plays the agenda into the iced empty remote', () => {
    const { s } = board(fire(), { runnerPoints: 6, credits: 4 });
    expect(installsAgenda(s, rules(s))).toBe(false);
    SIMPLE.lastTurns = true;
    const a = rules(s);
    expect(installsAgenda(s, a)).toBe(true);
    expect(a).toMatchObject({ targetServerId: 'remote-1' });
  });
  it('on, a turn before the fact fires: the same pick as off', () => {
    const { s } = board(fire() + 1, { runnerPoints: 6, credits: 4 });
    const off = rules(s);
    SIMPLE.lastTurns = true;
    expect(rules(s)).toEqual(off);
  });
  it('on, with the agenda installed: it advances it; fully advanced, the score comes first', () => {
    const half = board(0, { installed: 1 });
    SIMPLE.lastTurns = true;
    expect(lastTurnsNow(half.s)).toBe(true);
    expect(rules(half.s)).toMatchObject({ type: 'ADVANCE_CARD' });
    const done = board(0, { installed: 99 });
    expect(rules(done.s)).toMatchObject({ type: 'SCORE_AGENDA' });
  });
});
