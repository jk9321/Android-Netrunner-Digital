import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, getLegalActions } from '../src/core';
import '../src/ai';
import { Candidate, corpCandidates } from '../src/ai/corp/candidates';
import { inDecision } from '../src/ai/handValues';
import { asSide } from '../src/ai/pricing';

/**
 * Tracker F285 part 1 (trace netrunner-ai/fixes/corp-1215/laneA/trace.md): an asset or upgrade install
 * that trashes a card from its root (CR 8.5.6a: the Corp must trash any other asset or agenda there, a region trashes a
 * region, and may trash any other root card first) is a trade whose both halves the board prices, so it takes line 4's
 * credit test: worth no more than a credit click, it files behind, and the look-ahead's rule continuation takes the click
 * instead of the trade (F160 count: a-perfect-flag 404 T8 trashed The Basalt Spire for Wall to Wall at -41.46).
 * Every other install keeps its place. Boards: std-flower-in-a-hurricane 404 T6, 1 click (Spin Doctor over Send a
 * Message in an iceless remote-1: the agenda there is a sure steal next turn, evaluate.ts remoteAgendasExposure, so the
 * trade reads +0.09 against a credit's -0.1 and stays on line 4; the Corp's turn plays it); batch 501 T4 (U-M E1's
 * protect line: Spin Doctor over the naked Proprionegation, above a credit click, stays on line 4).
 */
type Install = GameAction & { type: 'INSTALL_CARD'; cardInstanceId: string; targetServerId?: string };
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const order = (s: GameState): Candidate[] => asSide('corp', () => inDecision(s, 'corp', () => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false })));
const spinAt = (s: GameState, list: Candidate[], server: string) =>
  list.find(c => c.action.type === 'INSTALL_CARD' && (c.action as Install).targetServerId === server && cardDef(s.corp.hq.find(h => h.instanceId === (c.action as Install).cardInstanceId)!).title === 'Spin Doctor');
describe('F285 part 1: an install that trades a root card takes the credit test', () => {
  it('flower 404 T6: Spin Doctor over Send a Message in the iceless remote (above a credit click) stays on line 4', () => {
    const s = read('f160-flower-404-t6c1.json');
    expect(spinAt(s, order(s), 'remote-1')).toMatchObject({ line: 4, behind: false });
  });

  // The Corp's own leaf prices the steal of a naked remote agenda on the Runner's next turn (evaluate.ts remoteAgendasExposure)
  it('batch 501 T4: the protect line (Spin Doctor over the naked agenda, above a credit click) stays on line 4', () => {
    const s = read('umirror/a501-T4-k1.json');
    expect(spinAt(s, order(s), 'remote-3')).toMatchObject({ line: 4, behind: false });
  });
});
