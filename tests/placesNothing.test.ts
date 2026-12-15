/**
 * A play that does nothing here is not offered (corp/candidates.ts placesNothing): an operation or ability whose only
 * effect is advancement counters worth nothing where they land, by their owner (effectValues.ts placedCounterWorth).
 * Boards: A Perfect Flag v KhusYUM, seed 101, beta b118e32f (the combined batch's SHA), the Corp's main decisions at T4
 * with 2 clicks and T6 with 3 (netrunner-ai/fixes/corp-1215/laneE/trace.md): no agenda installed, Seamless Launch's only
 * targets are Flywheel (ice that hosts no counter use), Flyswatter and Perfect Recall. The look-ahead picked Seamless on
 * both boards (T4 through the support slot, T6 through the first K) and its 2 counters added nothing to the leaf.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardDef, createCardInstance, getLegalActions, type CardInstance, type GameAction, type GameState } from '../src/core';
import { corpCandidates, placesNothing } from '../src/ai/corp/candidates';
import { placedCounterWorth } from '../src/ai/effectValues';
import { answerPrompt, simulate } from '../src/ai/prompts';
import '../src/ai';

const board = (name: string): GameState => JSON.parse(readFileSync(`tests/fixtures/lane-e/${name}.json`, 'utf8'));
const titleOf = (s: GameState, id?: string) => {
  const c = [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice])].find(x => x.instanceId === id);
  return c ? cardDef(c).title : '';
};
const order = (s: GameState) => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false });
const offered = (s: GameState, title: string, type: GameAction['type'] = 'PLAY_OPERATION_OR_EVENT') =>
  order(s).filter(c => c.action.type === type && titleOf(s, (c.action as { cardInstanceId?: string }).cardInstanceId) === title);
const legal = (s: GameState, title: string, type: GameAction['type'] = 'PLAY_OPERATION_OR_EVENT') =>
  getLegalActions(s, 'corp').filter(a => a.type === type && titleOf(s, (a as { cardInstanceId?: string }).cardInstanceId) === title);

/** A card installed on an earlier turn in `serverId` (ice or root), rezzed or not. */
function installEarlier(s: GameState, serverId: string, code: string, where: 'ice' | 'root', rezzed = false): CardInstance {
  const card = { ...createCardInstance(s, code), isRezzed: rezzed, installedTurn: '1-corp' } as CardInstance;
  s.corp.servers[serverId][where].push(card);
  return card;
}

describe('a play that does nothing here is not offered (placesNothing)', () => {
  it('T4: Seamless Launch is legal but not offered, its counters landing on Flywheel for nothing', () => {
    const s = board('apf-khusyum-101-t4c2');
    expect(s.corp.hq.filter(c => cardDef(c).title === 'Seamless Launch')).toHaveLength(2);
    expect(legal(s, 'Seamless Launch').length).toBeGreaterThan(0);
    expect(offered(s, 'Seamless Launch')).toHaveLength(0);
    // The play resolved (its target answered) does nothing: no credit or click gained, counters worth 0
    const play = legal(s, 'Seamless Launch')[0];
    const asked = simulate(s, play)!;
    const after = simulate(asked, answerPrompt(asked, 'corp'))!;
    expect(placesNothing(s, play, after)).toBe(true);
    // The step with its target prompt still open is no answer yet: not judged
    expect(placesNothing(s, play, asked)).toBe(false);
  });

  it('T6: Seamless Launch is not offered (the first K took it with four legal moves)', () => {
    const s = board('apf-khusyum-101-t6c3');
    expect(legal(s, 'Seamless Launch').length).toBeGreaterThan(0);
    expect(offered(s, 'Seamless Launch')).toHaveLength(0);
    // The rest of the order is still there: a credit, a draw and the agenda install
    const types = order(s).map(c => c.action.type);
    expect(types).toContain('GAIN_CREDIT');
    expect(types).toContain('DRAW_CARD');
  });

  it('offers Seamless Launch on an agenda installed on an earlier turn', () => {
    const s = board('apf-khusyum-101-t4c2');
    installEarlier(s, 'remote-1', '34123', 'root'); // The Basalt Spire, beside Perfect Recall
    expect(offered(s, 'Seamless Launch').length).toBeGreaterThan(0);
  });

  it('offers Seamless Launch on ice whose counters count (Tree Line, no agenda installed)', () => {
    // Still No Targets v ESA Strike Back, seed 404, T6 with 2 clicks (b118e32f): Tree Line in remote-1 the target, its 2
    // counters priced above 0 by the ice counters' owner (iceValues.ts counteredCost)
    const s = board('snt-esa-404-t6c2');
    expect(Object.values(s.corp.servers).flatMap(v => v.root).some(c => cardDef(c).type_code === 'agenda')).toBe(false);
    expect(offered(s, 'Seamless Launch').length).toBeGreaterThan(0);
  });

  it('holds for another placer: The Holo Man is not offered on ice alone, and is on an agenda', () => {
    const bare = board('apf-khusyum-101-t4c2');
    const holo = installEarlier(bare, 'rd', '34120', 'root', true); // in R&D's root: Flywheel its only other card
    const use = legal(bare, 'The Holo Man', 'USE_ABILITY');
    expect(use.length).toBeGreaterThan(0);
    expect(offered(bare, 'The Holo Man', 'USE_ABILITY')).toHaveLength(0);
    expect(bare.corp.servers.rd.root.map(c => c.instanceId)).toContain(holo.instanceId);

    const withAgenda = board('apf-khusyum-101-t4c2');
    withAgenda.corp.servers['remote-1'].root = [];
    installEarlier(withAgenda, 'remote-1', '34120', 'root', true);
    installEarlier(withAgenda, 'remote-1', '34123', 'root');
    expect(offered(withAgenda, 'The Holo Man', 'USE_ABILITY').length).toBeGreaterThan(0);
  });

  it('counters on a card the Runner sees that cannot be advanced are worth 0; facedown they keep the bluff (placedOneWorth)', () => {
    const s = board('apf-khusyum-101-t4c2');
    const recall = s.corp.servers['remote-1'].root.find(c => cardDef(c).title === 'Perfect Recall')!;
    expect(recall.isRezzed).toBe(true);
    expect(placedCounterWorth(s, recall, 2)).toBe(0);
    const facedown = { ...recall, isRezzed: false, runnerKnows: false };
    expect(placedCounterWorth(s, facedown, 2)).toBeGreaterThan(0);
  });

  it('T4 with its ice gone: Seamless Launch on the rezzed Perfect Recall alone is not offered', () => {
    const s = board('apf-khusyum-101-t4c2');
    for (const v of Object.values(s.corp.servers)) v.ice = [];
    expect(legal(s, 'Seamless Launch').length).toBeGreaterThan(0);
    expect(offered(s, 'Seamless Launch')).toHaveLength(0);
  });
});
