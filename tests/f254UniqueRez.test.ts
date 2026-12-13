import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState, executeAction, getLegalActions, sameNameUniques } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { corpCandidates } from '../src/ai/corp/candidates';
import { rezAllowed } from '../src/ai/corp/rez';
import { rezMoney } from '../src/ai/corp/rezMoney';
import { inDecision } from '../src/ai/handValues';
import { corpDecisionView } from '../src/ai/turnPlanner';

/**
 * GitHub issue #105 (netrunner-ai/bug-reports/issue-105-triage.md; F254). The Corp rezzed a second copy of a unique card,
 * trashing its own active copy: Adrian Seis (#105 moves 89, 163), Charlotte Caçador (#105 move 136), Mercia B4LL4RD (#102
 * move 44). Rule (Comprehensive Rules v26.03) 10.1.1: only one unique card of the same name can be active at a time; a
 * newly active one trashes the others at the next checkpoint. Every Corp rez path skips a card sameNameUniques names a
 * copy for. Installs of a second copy are left to the look-ahead: an unrezzed copy can still clear an exposed agenda from
 * a root (rule 8.5.6a; tests/umirrorE1.test.ts, a second Spin Doctor) or be rezzed once the first is gone.
 * Move numbers index the fixture's moves (the board before that move).
 */

interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const load = (n: number): Saved => JSON.parse(readFileSync(new URL(`./fixtures/human-games/report-${n}.json`, import.meta.url), 'utf8'));
const games = { 102: load(102), 105: load(105) };

function replayTo(n: 102 | 105, at: number): GameState {
  const saved = games[n];
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

const rootCard = (s: GameState, id: string): CardInstance => Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id)!;
const movedCard = (n: 102 | 105, at: number) => (games[n].moves[at] as { cardInstanceId: string }).cardInstanceId;

function allowed(s: GameState, card: CardInstance): boolean {
  const view = corpDecisionView(s);
  return inDecision(view, 'corp', () => rezAllowed(view, card, rezMoney(view).keep, () => undefined));
}

/** The order's candidates for one card, in the Corp's decision frame. */
function ordered(s: GameState, id: string) {
  const view = corpDecisionView(s);
  return inDecision(view, 'corp', () => corpCandidates(view, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }).filter(c => c.card === id));
}

describe('F254 (#105): the Corp never rezzes a second copy of an active unique card (CR 10.1.1)', () => {
  const rezzes: [102 | 105, number, string][] = [
    [105, 89, 'Adrian Seis'],
    [105, 136, 'Charlotte Caçador'],
    [105, 163, 'Adrian Seis'],
    [102, 44, 'Mercia B4LL4RD'],
  ];

  it('the fixtures replay to the rezzes of a second copy', () => {
    for (const [n, at, title] of rezzes) {
      const s = replayTo(n, at);
      const card = rootCard(s, movedCard(n, at));
      expect(games[n].moves[at].type).toBe('REZ_CARD');
      expect(cardDef(card).title).toBe(title);
      expect(sameNameUniques(s, card).map(c => cardDef(c).title)).toEqual([title]);
    }
  });

  it('rezAllowed is false with an active same-name copy, and unchanged (true) once that copy is not active', () => {
    for (const [n, at] of rezzes) {
      const s = replayTo(n, at);
      const card = rootCard(s, movedCard(n, at));
      expect(allowed(s, card)).toBe(false);
      // The same board with the first copy derezzed (a clone, RULE-NO-MUTATE-AFTER-LEGALITY): no copy is active
      const clone = structuredClone(s);
      for (const c of Object.values(clone.corp.servers).flatMap(v => v.root)) if (c.instanceId !== card.instanceId && cardDef(c).title === cardDef(card).title) c.isRezzed = false;
      const again = rootCard(clone, card.instanceId);
      expect(sameNameUniques(clone, again)).toEqual([]);
      expect(allowed(clone, again)).toBe(true);
    }
  });

  it('the order offers no rez of the second copy', () => {
    for (const [n, at] of rezzes) {
      const s = replayTo(n, at);
      expect(ordered(s, movedCard(n, at)).some(c => c.action.type === 'REZ_CARD')).toBe(false);
    }
  });

  it("pins: today's Corp does not rez the second copy", () => {
    for (const [n, at] of rezzes) {
      const s = replayTo(n, at);
      const pick = createAgent('corp', 'normal').chooseAction(structuredClone(s));
      expect(pick).not.toEqual(games[n].moves[at]);
    }
  }, 120_000);

});
