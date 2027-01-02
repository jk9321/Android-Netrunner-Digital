/**
 * The Corp's look-ahead plays out every candidate the Corp offers it (simpleCorp.ts mainCandidates and its extras), however
 * many; the Runner's keeps PLANNER.candidates. Board: Jeff's game #154 at the Corp's first click, HQ open with agendas and
 * no ice in hand, with two more draw operations in hand, so draws stand past the fourth place.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameAction, GameState, cardDef, createCardInstance, createInitialGameState, executeAction, findCardAnywhere } from '../src/core';
import { withDiagnostics } from '../src/ai/diagnostics';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { PLANNER } from '../src/ai/turnPlanner';
import { deckGameSetup } from '../src/data/decks';

const DRAW_TWO = '30056', DRAW_THREE = '35044'; // Predictive Planogram, Top-Down Solutions

function board(): GameState {
  const r = JSON.parse(readFileSync('tests/fixtures/human-games/report-154.json', 'utf8'));
  let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  s = { ...s, stops: r.startStops };
  for (const m of r.moves) {
    if (s.activePlayer === 'corp' && s.corp.clicks === 3 && !s.turnStep && !s.pendingPrompts.length) break;
    s = executeAction(s, m);
  }
  s = structuredClone(s);
  s.corp.hq.push(createCardInstance(s, DRAW_TWO), createCardInstance(s, DRAW_THREE));
  return s;
}

describe("the Corp's look-ahead list", () => {
  it('plays out the offers past the fourth, the draws among them', () => {
    const s = board();
    const name = (a: GameAction) => ('cardInstanceId' in a && a.cardInstanceId ? cardDef(findCardAnywhere(s, a.cardInstanceId)!).title : a.type);
    const seen = withDiagnostics(d => {
      let got: { names: string[]; values: number[] } | undefined;
      d.onCandidates = (side, values, actions) => {
        if (side === 'corp') got ??= { names: actions.map(name), values };
      };
      new SimpleCorpAI().chooseAction(s);
      return got!;
    });
    expect(seen.names.length).toBeGreaterThan(PLANNER.candidates);
    expect(seen.names.slice(PLANNER.candidates)).toContain('Top-Down Solutions');
    expect(seen.names).toEqual(expect.arrayContaining(['DRAW_CARD', 'Predictive Planogram']));
    expect(seen.values).toHaveLength(seen.names.length);
    expect(seen.values.every(Number.isFinite)).toBe(true);
  });
});
