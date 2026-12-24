import type { GameState, SideCode } from '../../src/core';

/** The same board with every card `side` can't see dealt again: names swapped among the hidden cards of each owner. */
export function redealt(state: GameState, side: SideCode, seed: number): GameState {
  const out = structuredClone(state);
  const groups = side === 'corp' ? [[...out.runner.grip, ...out.runner.stack], out.corp.rd] : [[...out.corp.hq, ...out.corp.rd], out.runner.stack];
  let r = seed * 7919 + state.log.length + 1;
  for (const cards of groups) {
    for (let i = cards.length - 1; i > 0; i--) {
      r = (r * 48271) % 2147483647;
      const j = r % (i + 1);
      [cards[i].cardCode, cards[j].cardCode] = [cards[j].cardCode, cards[i].cardCode];
    }
  }
  return out;
}
