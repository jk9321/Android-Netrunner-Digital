import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { HeuristicCorpAI } from '../src/ai';
import { moneyPick } from '../src/ai/incomeLine';
import { corpLegal, kept } from '../src/ai/corp/legal';
import { answerPrompt } from '../src/ai/prompts';
import { selfDecks } from '../src/ai/valueModel';
import { GameAction, GameState, cardDef, createCardInstance, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { installCorpForTest, newGame } from './helpers';

/**
 * The Corp's no-self-deck guard (Jeff 12-14: "Don't draw if it kills you"; F257). The Runner wins when the Corp must draw
 * from an empty R&D (rules 1.7.2c, 4.2.7b); the turn's mandatory draw comes after the turn-begins triggers (5.6.1d-e).
 * The Corp never voluntarily takes an action (corp/legal.ts) or a prompt answer (prompts.ts keptAnswer) that decks it,
 * unless the same step wins first; a draw it cannot decline stays.
 */

const name = (s: GameState, a: GameAction | null | undefined) => (a ? `${a.type} ${'cardInstanceId' in a && a.cardInstanceId ? findCardAnywhere(s, a.cardInstanceId)?.cardCode : ''}`.trim() : 'none');

/**
 * Weak-deck review (beta d087485): std-high-speed-rail-3 v std-esa-strike-back, seed 404, T15 main phase at 2 clicks,
 * 6-6, R&D 1, HQ Top-Down Solutions x2, Corporate Hospitality x2, Spin Doctor. The money step (incomeLine.ts moneyPick)
 * played Corporate Hospitality (draw 2) and the Corp decked.
 */
const hospitality = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/corp-hospitality-hsr-404-t15.json', import.meta.url), 'utf8'));

describe('the Corp never draws itself out', () => {
  it('Corporate Hospitality board: the money step and the legal list leave out every draw', () => {
    const s = hospitality();
    expect(s.corp.rd.length).toBe(1);
    // Each of these decks the Corp on the engine
    const decking = getLegalActions(s, 'corp').filter(a => {
      const after = executeAction(s, a);
      return after.winner === 'runner' || after.corp.rd.length === 0;
    });
    expect(decking.map(a => name(s, a)).sort()).toEqual(['DRAW_CARD', 'PLAY_OPERATION_OR_EVENT 34103', 'PLAY_OPERATION_OR_EVENT 34103', 'PLAY_OPERATION_OR_EVENT 35044', 'PLAY_OPERATION_OR_EVENT 35044']);
    expect(moneyPick(structuredClone(s), null)).toBeNull();
    const legal = corpLegal(structuredClone(s)).map(a => JSON.stringify(a));
    for (const a of decking) expect(legal).not.toContain(JSON.stringify(a));
    expect(legal.length).toBe(getLegalActions(s, 'corp').length - decking.length);
  });

  it('Corporate Hospitality board: the Corp (planner on) plays no draw', { timeout: 60_000 }, () => {
    const s = hospitality();
    const a = new HeuristicCorpAI().chooseAction(structuredClone(s));
    expect(['DRAW_CARD', 'PLAY_OPERATION_OR_EVENT 34103', 'PLAY_OPERATION_OR_EVENT 35044']).not.toContain(name(s, a));
  });

  it('a click draw at R&D 1 is off the list; at R&D 2 it stays', () => {
    const s = hospitality();
    const draw = getLegalActions(s, 'corp').find(a => a.type === 'DRAW_CARD')!;
    expect(kept(s, draw)).toBe(false);
    const two = structuredClone(s);
    two.corp.rd.push(createCardInstance(two, two.corp.rd[0].cardCode));
    expect(kept(two, getLegalActions(two, 'corp').find(a => a.type === 'DRAW_CARD')!)).toBe(true);
  });

  it('a step that wins first is kept: Midnight-3 Arcology scored for the 7th and 8th points at R&D 2 (draw 3 on score)', () => {
    const board = (points: number): { s: GameState; score: GameAction } => {
      const s = newGame(3);
      s.turnStep = undefined;
      s.corp.clicks = 3;
      s.corp.rd.splice(2);
      const id = installCorpForTest(s, '33032', 'remote-9');
      const card = findCardAnywhere(s, id)!;
      card.advancementCounters = cardDef(card).advancement_cost ?? 0;
      // Agendas worth `points` in the Corp's score area (Offworld Office, 2 points each)
      while (s.corp.score < points) {
        s.corp.scoreArea.push(createCardInstance(s, '30067'));
        s.corp.score += 2;
      }
      const score = getLegalActions(s, 'corp').find(a => a.type === 'SCORE_AGENDA' && a.cardInstanceId === id)!;
      return { s, score };
    };
    const win = board(5);
    expect(win.s.corp.score).toBe(6);
    expect(executeAction(win.s, win.score).winner).toBe('corp');
    expect(kept(win.s, win.score)).toBe(true);
    const short = board(4);
    expect(short.s.corp.score).toBe(4);
    expect(executeAction(short.s, short.score).winner).toBe('runner');
    expect(kept(short.s, short.score)).toBe(false);
  });

  it('selfDecks: a Runner win, or R&D falling below the floor, unless the Corp won first', () => {
    const s = hospitality();
    const empty = { ...s, corp: { ...s.corp, rd: [] } };
    expect(selfDecks(s, empty)).toBe(true);
    expect(selfDecks(s, { ...empty, winner: 'corp' })).toBe(false);
    expect(selfDecks(empty, { ...empty, winner: 'runner' })).toBe(true);
    expect(selfDecks(empty, empty)).toBe(false);
    expect(selfDecks(s, s)).toBe(false);
  });

  // A draw the Corp cannot decline is the engine's: AU Co.'s pick after the look (every answer takes the same 3 cards)
  // keeps the Corp's own answer (#93 T12, R&D 1)
  it('a forced draw keeps its answer (AU Co.\'s pick of the 3 cards)', () => {
    const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-93.json', import.meta.url), 'utf8'));
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    let last: GameState | undefined;
    for (const m of report.moves as GameAction[]) {
      const p = s.pendingPrompts[0];
      if (p?.kind === 'effect_choice' && p.source.cardCode === '35046' && p.source.step === 'use') last = structuredClone(s);
      s = executeAction(s, m);
    }
    expect(last!.corp.rd.length).toBe(1);
    const p = last!.pendingPrompts[0];
    const looked = executeAction(last!, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'use' } });
    const pick = looked.pendingPrompts[0];
    expect(pick && 'source' in pick && pick.source.step).toBe('trash');
    const a = answerPrompt(structuredClone(looked), 'corp');
    expect(a.type === 'RESOLVE_PROMPT' && a.choice.kind).toBe('effect_cards');
    expect(executeAction(looked, a).corp.rd.length).toBe(0);
  });

  // The turn's mandatory draw is still to come while "when your turn begins" resolves (rules 5.6.1d-e): the guard reads
  // R&D after it (valueModel.ts rdAfterDraw). Standard self-play seed 1651 (Ca Phe Trung v Emerald Tablet), Corp T13
  const turnStart = () => JSON.parse(readFileSync(new URL('./fixtures/corp-turnstart-draw-due-1651-t13.json', import.meta.url), 'utf8'));
  const answer = (s: GameState) => {
    const a = answerPrompt(structuredClone(s), 'corp');
    return a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : null;
  };

  it('AU Co. at R&D 4 before the turn\'s draw: looking (3 cards off R&D) would leave the draw the last card, so it declines', () => {
    const s: GameState = turnStart().auCoUse;
    expect(s.corp.rd.length).toBe(4);
    expect(s.turnStep?.kind).toBe('corp_draw');
    expect(answer(s)).toBe('no');
    expect(new HeuristicCorpAI().chooseAction(structuredClone(s))).toMatchObject({ choice: { optionId: 'no' } });
  });

  it('Cohort Guidance at R&D 1 before the turn\'s draw: its draw would lose now, so it takes neither', () => {
    const s: GameState = turnStart().cohortSecond;
    expect(s.corp.rd.length).toBe(1);
    expect(answer(s)).toBe('no');
    expect(new HeuristicCorpAI().chooseAction(structuredClone(s))).toMatchObject({ choice: { optionId: 'no' } });
  });

  it('selfDecks reads R&D after a mandatory draw still to come', () => {
    const s: GameState = turnStart().cohortSecond;
    const one = { ...s, corp: { ...s.corp, rd: s.corp.rd.slice(0, 1) } };
    const none = { ...s, corp: { ...s.corp, rd: [] } };
    expect(selfDecks(one, none)).toBe(true);
    expect(selfDecks({ ...one, turnStep: null }, { ...one, turnStep: null })).toBe(false);
    const two = { ...s, corp: { ...s.corp, rd: [...s.corp.rd, ...s.corp.hq].slice(0, 2) } };
    expect(selfDecks(two, one)).toBe(true);
    expect(selfDecks({ ...two, turnStep: null }, { ...one, turnStep: null })).toBe(false);
  });
});
