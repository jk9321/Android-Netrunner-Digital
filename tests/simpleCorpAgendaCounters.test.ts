import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { SIMPLE, SimpleCorpAI } from '../src/ai/simpleCorp';
import { installCorpForTest, newGame } from './helpers';

// Jeff 12-20 (The Man Who Seeks Pleasure): Moon Pool trades agendas for advancement counters. Its line: trash the HQ
// agendas, reveal those same cards from Archives, a counter per agenda onto an installed agenda (CardAI agendaCounters).
// SIMPLE.agendaCounters answers its prompts for that line and keeps the card out of the generic ability step, so it is
// never used with no installed agenda to take the counters. Off: v1.
const MOON_POOL = '33042';
const OFFWORLD = '30067'; // Offworld Office: 4 to advance
const HUB = '30070'; // Superconducting Hub: 3 to advance

function board(withAgenda: boolean, rezzed = true): { s: GameState; pool: string; target?: string; hq: string[] } {
  const s = newGame();
  const pool = installCorpForTest(s, MOON_POOL, 'remote-1', rezzed);
  const target = withAgenda ? installCorpForTest(s, OFFWORLD, 'remote-2') : undefined;
  if (target) s.corp.servers['remote-2'].root[0].advancementCounters = 1;
  s.corp.rd.push(...s.corp.hq);
  s.corp.hq = [createCardInstance(s, HUB), createCardInstance(s, HUB), createCardInstance(s, '30075')];
  s.corp.credits = 8;
  s.corp.clicks = 3;
  s.activePlayer = 'corp';
  s.turnStep = null as unknown as GameState['turnStep'];
  return { s, pool, target, hq: s.corp.hq.filter(c => c.cardCode === HUB).map(c => c.instanceId) };
}

const withSwitch = <T,>(on: boolean, f: () => T): T => {
  const saved = SIMPLE.agendaCounters;
  SIMPLE.agendaCounters = on;
  try {
    return f();
  } finally {
    SIMPLE.agendaCounters = saved;
  }
};
const use = (s: GameState, pool: string) => getLegalActions(s, 'corp').find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === pool)!;
const step = (s: GameState) => { const p = activePrompt(s); return p && 'source' in p ? p.source.step : undefined; };
const picked = (a: GameAction) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : undefined);

describe('SimpleCorpAI plays Moon Pool for its line (agendaCounters)', () => {
  it('trashes the HQ agendas, reveals them, and puts both counters on the installed agenda', () => {
    const { s, pool, target, hq } = board(true);
    const ai = new SimpleCorpAI({ search: false });
    withSwitch(true, () => {
      let b = executeAction(s, use(s, pool));
      expect(step(b)).toBe('hq');
      const trash = ai.chooseAction(b);
      expect(new Set(picked(trash))).toEqual(new Set(hq));
      b = executeAction(b, trash);
      expect(step(b)).toBe('reveal');
      const reveal = ai.chooseAction(b);
      expect(new Set(picked(reveal))).toEqual(new Set(hq));
      b = executeAction(b, reveal);
      for (let i = 0; i < 2; i++) {
        expect(step(b)).toBe('place');
        const place = ai.chooseAction(b);
        expect(picked(place)).toEqual([target]);
        b = executeAction(b, place);
      }
      expect(b.corp.servers['remote-2'].root[0].advancementCounters).toBe(3);
      expect(b.corp.hq.some(c => c.cardCode === HUB)).toBe(false);
    });
  });

  // F309 (R-406 step 0 deals 700105, 700060: rezzed, never used; traced: the line was open 7 times, offered behind the
  // steps and never picked, and the card was rezzed by the root-rez step with nothing to use it on)
  it('unrezzed with the line open: the rules rez it, then use it; with no installed agenda it is never rezzed', () => {
    const open = board(true, false);
    open.s.corp.clicks = 2; // no score-this-turn line by clicks alone (that reflex comes first)
    const ai = new SimpleCorpAI({ search: false });
    const rez = withSwitch(true, () => ai.chooseAction(structuredClone(open.s)));
    expect(rez).toMatchObject({ type: 'REZ_CARD', cardInstanceId: open.pool });
    const b = executeAction(open.s, rez);
    expect(withSwitch(true, () => ai.chooseAction(structuredClone(b)))).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: open.pool });
    const none = board(false, false);
    none.s.turnStep = { kind: 'corp_turn_start' } as GameState['turnStep'];
    expect(withSwitch(true, () => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(none.s)))).not.toMatchObject({ type: 'REZ_CARD', cardInstanceId: none.pool });
  });

  // F309 review: the score-this-turn reflex comes before the line. Offworld Office at 1 of 4 with 3 clicks and $8 scores by
  // advances alone this turn, so the rules advance it rather than spend the agendas in HQ on counters
  it('an agenda scorable this turn by advances is advanced first, with the line open', () => {
    const { s, pool, target } = board(true);
    const first = withSwitch(true, () => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s)));
    expect(first).toMatchObject({ type: 'ADVANCE_CARD', cardInstanceId: target });
    expect(first).not.toMatchObject({ type: 'USE_ABILITY', cardInstanceId: pool });
  });

  it('with no click left the line still runs before the turn ends', () => {
    const { s, pool } = board(true);
    s.corp.clicks = 0;
    expect(withSwitch(true, () => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s)))).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: pool });
  });

  it('with no installed agenda the rules never use it (the generic ability step skips it)', () => {
    const { s, pool } = board(false);
    const ranked = withSwitch(true, () => new SimpleCorpAI({ search: false }).rankMain(structuredClone(s)));
    expect(ranked.some(r => r.action.type === 'USE_ABILITY' && r.action.cardInstanceId === pool)).toBe(false);
    expect(withSwitch(true, () => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s)))).not.toMatchObject({ type: 'USE_ABILITY', cardInstanceId: pool });
  });
});
