import { CardInstance, GameState, ServerState, cardDef } from '../core';

// Board-only helpers the valuation layer and corp/ both read: a leaf that imports core only (Stage B review R8)

/**
 * The scoring remote, the one owner (F139; moved from corp/lines.ts, which re-exports it): the remote with
 * the most ice; on a tie the one holding an agenda or an advanced card, then the lowest remote number. None while no
 * remote has ice. Not a remote whose root holds an asset (a trap is an asset), where no agenda can be installed without
 * trashing the asset (rule 3.3.1: one agenda or asset per remote root); it can be the scoring remote again once the asset
 * leaves. Read by placement (corp/placement.ts) and by the ice's stake (iceValues.ts serverStake, protects).
 */
export function scoringRemote(state: GameState): ServerState | null {
  const held = (v: ServerState) => (v.root.some(c => cardDef(c).type_code === 'agenda' || (c.advancementCounters ?? 0) > 0) ? 1 : 0);
  const num = (v: ServerState) => Number(v.id.replace(/\D/g, '')) || 0;
  const iced = Object.values(state.corp.servers).filter(v => v.isRemote && v.ice.length > 0 && !v.root.some(c => cardDef(c).type_code === 'asset'));
  iced.sort((a, b) => b.ice.length - a.ice.length || held(b) - held(a) || num(a) - num(b));
  return iced[0] ?? null;
}

/** The board with `ice` installed outermost on `server` (a new remote when null), for ice whose strength depends on where it sits (Scatter Field, 4.6.9). Shallow: only the corp's servers are copied. */
export function withIceInstalled(state: GameState, ice: CardInstance, server: ServerState | null): GameState {
  const target: ServerState = server ?? { id: 'remote-placed', name: 'New remote', isRemote: true, ice: [], root: [] };
  return { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [target.id]: { ...target, ice: [...target.ice, ice] } } } };
}
