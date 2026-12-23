import { CardInstance, GameState, ServerState, cardDef } from '../core';

// Board-only helpers the valuation layer and corp/ both read: a leaf that imports core only

// The scoring remote, two questions over one list and one sort (most ice; then holding an agenda or an advanced card;
// then no asset in the root; then the lowest remote number). A remote root holds one agenda or asset and any number of
// upgrades (rules 3.3.1, 4.6.6e).
const held = (v: ServerState) => (v.root.some(c => cardDef(c).type_code === 'agenda' || (c.advancementCounters ?? 0) > 0) ? 1 : 0);
const hasAsset = (v: ServerState) => (v.root.some(c => cardDef(c).type_code === 'asset') ? 1 : 0);
const remoteNumber = (v: ServerState) => Number(v.id.replace(/\D/g, '')) || 0;
const byStake = (a: ServerState, b: ServerState) =>
  b.ice.length - a.ice.length || held(b) - held(a) || hasAsset(a) - hasAsset(b) || remoteNumber(a) - remoteNumber(b);
const firstRemote = (state: GameState, keep: (v: ServerState) => boolean): ServerState | null =>
  Object.values(state.corp.servers).filter(v => v.isRemote && keep(v)).sort(byStake)[0] ?? null;

/**
 * Where the next agenda goes, for the ice's stake (iceValues.ts serverStake, protects): the first iced remote by the
 * shared sort. None while no remote has ice. Not a remote whose root holds an asset (a trap is an asset), where no agenda
 * can be installed without trashing the asset; it can be this remote again once the asset leaves. With `assets` (an
 * agenda waits in HQ: iceValues.ts assetRootOpen), a root holding an asset counts as well, after an open root with as
 * much ice: the next agenda goes there by trashing the asset (rule 8.5.6a), so the asset does not take the ice's stake away.
 */
export function nextAgendaRemote(state: GameState, assets = false): ServerState | null {
  return firstRemote(state, v => v.ice.length > 0 && (assets || !hasAsset(v)));
}

/**
 * The remote holding an installed (unscored) agenda, the first in server order when two do: the one owner of that
 * answer for the Corp's rules (simpleCorp.ts Main.held, rezKeep, and scoringRemoteNow below, so they name the same remote).
 * The Corp knows its own cards: an advanced asset is not an agenda.
 */
export function agendaRemote(state: GameState): ServerState | null {
  return Object.values(state.corp.servers).find(v => v.isRemote && v.root.some(c => cardDef(c).type_code === 'agenda')) ?? null;
}

/**
 * The remote the Corp is scoring in now, for the Corp's rules (simpleCorp.ts): the remote holding an installed agenda
 * (agendaRemote); else an open remote (root empty or upgrades only), iced ones first, ties by the shared sort.
 */
export function scoringRemoteNow(state: GameState): ServerState | null {
  const open = (v: ServerState) => v.root.every(c => cardDef(c).type_code === 'upgrade');
  return agendaRemote(state) ?? firstRemote(state, open);
}

/** The board with `ice` installed outermost on `server` (a new remote when null), for ice whose strength depends on where it sits (Scatter Field, 4.6.9). Shallow: only the corp's servers are copied. */
export function withIceInstalled(state: GameState, ice: CardInstance, server: ServerState | null): GameState {
  const target: ServerState = server ?? { id: 'remote-placed', name: 'New remote', isRemote: true, ice: [], root: [] };
  return { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [target.id]: { ...target, ice: [...target.ice, ice] } } } };
}
