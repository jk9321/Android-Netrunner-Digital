import { CardInstance, GameAction, GameState, ServerState, getLegalActions } from '../../core';
import { stopsHere } from './hold';
import { remotes, typeOf } from './kinds';

/** The ice a remote holds before the run-stopper upgrade goes into it: part of the rule as it was tested, not a learnable setting. */
export const STOPPER_ICE = 2;

/** A run-stopper upgrade: an upgrade that ends a run on its own server (hold.ts stopsHere: Anoetic Void). */
const stopperUpgrade = (c: CardInstance): boolean => typeOf(c) === 'upgrade' && stopsHere(c);
const rezzedIce = (v: ServerState): number => v.ice.filter(c => c.isRezzed).length;

/**
 * The run-stopper upgrade's install: one in HQ, with none in play, goes into a remote with STOPPER_ICE or more ice, the
 * most rezzed ice first, then the most ice, trashing nothing. Undefined with nothing to place or nowhere to place it.
 */
export function stopperHome(s: GameState): GameAction | undefined {
  const card = s.corp.hq.find(stopperUpgrade);
  if (!card || Object.values(s.corp.servers).some(v => v.root.some(stopperUpgrade))) return undefined;
  const homes = remotes(s).filter(v => v.ice.length >= STOPPER_ICE).sort((a, b) => rezzedIce(b) - rezzedIce(a) || b.ice.length - a.ice.length);
  if (!homes.length) return undefined;
  const legal = getLegalActions(s, 'corp');
  for (const v of homes) {
    const a = legal.find(x => x.type === 'INSTALL_CARD' && x.cardInstanceId === card.instanceId && x.targetServerId === v.id && !x.trashFirst?.length);
    if (a) return a;
  }
  return undefined;
}
