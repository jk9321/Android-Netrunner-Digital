import { CardDefinition, CardInstance, FactionCode } from '../core/types/card';
import { GameState } from '../core/types/state';
import { findCardAnywhere } from '../core';
import { RunFlag, runFlagOf } from '../core/engine/flags';

export const FACTION_LABEL: Record<FactionCode, string> = {
  'haas-bioroid': 'Haas-Bioroid', jinteki: 'Jinteki', nbn: 'NBN', 'weyland-consortium': 'Weyland',
  'neutral-corp': 'Neutral', anarch: 'Anarch', criminal: 'Criminal', shaper: 'Shaper', 'neutral-runner': 'Neutral',
};

export const FACTION_COLOR: Record<FactionCode, string> = {
  'haas-bioroid': 'text-violet-400', jinteki: 'text-red-400', nbn: 'text-amber-300', 'weyland-consortium': 'text-emerald-400',
  'neutral-corp': 'text-slate-400', anarch: 'text-orange-400', criminal: 'text-blue-400', shaper: 'text-lime-400',
  'neutral-runner': 'text-slate-400',
};

/** The printed type line, e.g. "Ice: Barrier", or just "Upgrade" for a card with no subtypes. */
export function typeLine(def: CardDefinition, card?: CardInstance): string {
  const type = def.type_code === 'ice' ? 'Ice' : def.type_code[0].toUpperCase() + def.type_code.slice(1);
  // Subtypes chosen on rez (Lycian Multi-Munition) show while rezzed; iceSubtypes drops them on derez
  const chosen = card?.isRezzed && card.chosenSubtypes?.length ? card.chosenSubtypes.map(t => t[0].toUpperCase() + t.slice(1)).join(' - ') : '';
  const keywords = [def.keywords, chosen].filter(Boolean).join(' - ');
  return keywords ? `${type}: ${keywords}` : type;
}

/**
 * Whether a card is installed (in a server or the rig). Only installed cards are
 * rezzed or unrezzed (rules 8.1.1); a card in HQ, Archives, the grip or the heap is neither.
 */
export function isInstalledCard(state: GameState, card: CardInstance): boolean {
  const has = (zone: CardInstance[]) => zone.some(c => c.instanceId === card.instanceId);
  const { programs, hardware, resources } = state.runner.rig;
  return Object.values(state.corp.servers).some(s => has(s.ice) || has(s.root)) || has(programs) || has(hardware) || has(resources);
}

/**
 * Where a card sits, in words, e.g. "HQ, ice 2 of 2 (outermost)" or
 * "Rig, programs". Never names the card, so it is safe for facedown cards.
 */
export function cardPositionLabel(state: GameState, card: CardInstance): string | null {
  for (const server of Object.values(state.corp.servers)) {
    const i = server.ice.findIndex(c => c.instanceId === card.instanceId);
    if (i >= 0) {
      const n = server.ice.length;
      // Ice is counted out from the server: 1 is innermost, the last one is what a run meets first
      const end = n === 1 ? ' (only ice)' : i === 0 ? ' (innermost)' : i === n - 1 ? ' (outermost)' : '';
      return `${server.name}, ice ${i + 1} of ${n}${end}`;
    }
    const r = server.root.findIndex(c => c.instanceId === card.instanceId);
    if (r >= 0) {
      const where = server.isRemote ? `${server.name}, in the server` : `${server.name}, upgrade`;
      return server.root.length > 1 ? `${where} (${r + 1} of ${server.root.length})` : where;
    }
  }
  const { corp, runner } = state;
  const has = (zone: CardInstance[]) => zone.some(c => c.instanceId === card.instanceId);
  if (has(corp.hq)) return 'HQ (Corp hand)';
  if (has(corp.rd)) return 'R&D';
  if (has(corp.archives.faceUp) || has(corp.archives.faceDown)) return 'Archives';
  if (has(runner.grip)) return 'Grip (Runner hand)';
  if (has(runner.heap)) return 'Heap';
  if (has(runner.stack)) return 'Stack';
  const host = card.hostedOnId ? findCardAnywhere(state, card.hostedOnId) : undefined;
  const hostedOn = host ? `, on ${cardPositionLabel(state, host) ?? 'another card'}` : '';
  if (has(runner.rig.programs)) return `Rig, programs${hostedOn}`;
  if (has(runner.rig.hardware)) return `Rig, hardware${hostedOn}`;
  if (has(runner.rig.resources)) return `Rig, resources${hostedOn}`;
  if (has(corp.scoreArea)) return 'Corp score area';
  if (has(runner.scoreArea)) return 'Runner score area';
  return null;
}

/**
 * The run's destination in words, showing pending server redirects clearly
 * (e.g. "Archives → HQ" for Maintenance Access, or "Archives → HQ/R&D?" for Baker).
 */
export function runDestinationLabel(state: GameState, opts?: { compact?: boolean }): string {
  const run = state.activeRun;
  if (!run) return '';
  const raw = state.corp.servers[run.server]?.name ?? run.server;
  const name = opts?.compact ? raw.replace('Remote Server', 'Remote') : raw;
  if (runFlagOf(run, RunFlag.redirectToHq) > 0 && run.server === 'archives') return `${name} → HQ`;
  if (runFlagOf(run, RunFlag.bakerRedirect) > 0 && run.server === 'archives') return opts?.compact ? `${name} → HQ/R&D?` : `${name} → HQ / R&D?`;
  if (run.breachInstead && run.breachInstead !== 'none' && run.breachInstead !== run.server) {
    const destRaw = state.corp.servers[run.breachInstead]?.name ?? run.breachInstead;
    const dest = opts?.compact ? destRaw.replace('Remote Server', 'Remote') : destRaw;
    return `${name} → ${dest}`;
  }
  return name;
}
