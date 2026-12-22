/**
 * findLegalAction and legalActionsWhere (legalActions.ts) give the first match, or every match, of getLegalActions' list without
 * building a board for every move, and the Corp's ice rules (simpleCorp.ts rulesIceServers) look their installs up through it.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { rulesIceServers } from '../src/ai/simpleCorp';
import { GameAction, GameState, cardDef, findLegalAction, getLegalActions, legalActionsWhere } from '../src/core';
import { keptCounts } from '../src/core/engine/gameEngine';

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f229/board-${name}.json`, import.meta.url), 'utf8')) as GameState;
const BOARDS = ['3016-T4', '3001-T5', '3005-T13'];

/** Boards legality checks built while `run` ran. */
function built(run: () => unknown): number {
  const was = { ...keptCounts };
  Object.assign(keptCounts, { on: true, kept: 0, taken: 0, dropped: 0 });
  try {
    run();
    return keptCounts.kept;
  } finally {
    Object.assign(keptCounts, was);
  }
}

describe('findLegalAction', () => {
  it.each(BOARDS)('%s: the same first match as the full list, on a board asked fresh and one whose list is known', name => {
    const listed = board(name);
    for (const side of ['corp', 'runner'] as const) {
      const legal = getLegalActions(listed, side);
      const kinds = [...new Set(legal.map(a => a.type)), 'TRASH_RESOURCE', 'SCORE_AGENDA'];
      const preds: ((a: GameAction) => boolean)[] = [
        ...legal.map(want => (a: GameAction) => JSON.stringify(a) === JSON.stringify(want)),
        ...kinds.map(type => (a: GameAction) => a.type === type),
        () => true,
      ];
      const fresh = board(name);
      for (const pred of preds) {
        expect(findLegalAction(fresh, side, pred)).toEqual(legal.find(pred));
        expect(findLegalAction(listed, side, pred)).toEqual(legal.find(pred));
        expect(legalActionsWhere(fresh, side, pred)).toEqual(legal.filter(pred));
        expect(legalActionsWhere(listed, side, pred)).toEqual(legal.filter(pred));
      }
      // Neither changes the board it is asked about
      expect(fresh).toEqual(board(name));
    }
  });

  it('lists nothing once the game is won', () => {
    const won: GameState = { ...board('3001-T5'), winner: 'corp' };
    expect(findLegalAction(won, 'corp', () => true)).toBeUndefined();
    expect(legalActionsWhere(won, 'corp', () => true)).toEqual([]);
  });

  it.each(BOARDS)('%s: the ice rules place an R&D ice with fewer boards built than the whole list takes', name => {
    const s = board(name);
    const ice = s.corp.rd.find(c => cardDef(c).type_code === 'ice')!;
    const asked = built(() => rulesIceServers(s, ice));
    // The same board with the ice in HQ, as the rules read it, its whole list worked out
    const inHq = board(name);
    const card = inHq.corp.rd.find(c => c.instanceId === ice.instanceId)!;
    const view: GameState = { ...inHq, corp: { ...inHq.corp, hq: [...inHq.corp.hq, card], rd: inHq.corp.rd.filter(c => c !== card), clicks: Math.max(1, inHq.corp.clicks) }, phase: 'corp_turn', turnStep: null, priority: null };
    expect(asked).toBeLessThan(built(() => getLegalActions(view, 'corp')));
  });
});
