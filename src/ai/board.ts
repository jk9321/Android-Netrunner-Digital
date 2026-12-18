import { CardInstance, GameState, ServerState, cardDef } from '../core';

// Board-only helpers the valuation layer and corp/ both read: a leaf that imports core only

/**
 * The scoring remote, the one owner (F139; moved from corp/lines.ts, which re-exports it): the remote with
 * the most ice; on a tie the one holding an agenda or an advanced card, then the lowest remote number. None while no
 * remote has ice. Not a remote whose root holds an asset (a trap is an asset), where no agenda can be installed without
 * trashing the asset (rule 3.3.1: one agenda or asset per remote root); it can be the scoring remote again once the asset
 * leaves. Read by placement (corp/placement.ts) and by the ice's stake (iceValues.ts serverStake, protects). With
 * `assets` (the ice's stake under plan.assetRootOpen), a root holding an asset counts as well, after an open root with as
 * much ice: the next agenda goes there by trashing the asset (rule 8.5.6a), so the asset does not take the ice's stake away.
 */
export function scoringRemote(state: GameState, assets = false): ServerState | null {
  const held = (v: ServerState) => (v.root.some(c => cardDef(c).type_code === 'agenda' || (c.advancementCounters ?? 0) > 0) ? 1 : 0);
  const num = (v: ServerState) => Number(v.id.replace(/\D/g, '')) || 0;
  const hasAsset = (v: ServerState) => (v.root.some(c => cardDef(c).type_code === 'asset') ? 1 : 0);
  // `assets`: a root holding an asset counts too (the next agenda trashes it, rule 8.5.6a), after an open root of as much ice
  const iced = Object.values(state.corp.servers).filter(v => v.isRemote && v.ice.length > 0 && (assets || !hasAsset(v)));
  iced.sort((a, b) => b.ice.length - a.ice.length || held(b) - held(a) || hasAsset(a) - hasAsset(b) || num(a) - num(b));
  return iced[0] ?? null;
}

/** The board with `ice` installed outermost on `server` (a new remote when null), for ice whose strength depends on where it sits (Scatter Field, 4.6.9). Shallow: only the corp's servers are copied. */
export function withIceInstalled(state: GameState, ice: CardInstance, server: ServerState | null): GameState {
  const target: ServerState = server ?? { id: 'remote-placed', name: 'New remote', isRemote: true, ice: [], root: [] };
  return { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [target.id]: { ...target, ice: [...target.ice, ice] } } } };
}

/**
 * MEASUREMENT ARM (ai-corp-gameplan-plain-steps): the plain step a person's Corp is on. 1: HQ or R&D has no ice. 2: the
 * scoring remote (scoringRemote) has fewer than two ice, or there is none. 3: install and score there. Read by the order
 * (corp/candidates.ts plainSteps) and the two-turn line's start (corp/placement.ts twoTurn).
 */
export function plainStepOf(state: GameState): { step: 1 | 2 | 3; bare: string[]; remote: ServerState | null } {
  const bare = (['hq', 'rd'] as const).filter(id => state.corp.servers[id].ice.length === 0) as string[];
  const remote = scoringRemote(state);
  return { step: bare.length ? 1 : !remote || remote.ice.length < 2 ? 2 : 3, bare, remote };
}
