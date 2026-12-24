/** Where a translated board differs from the real one in what `side` may know: one line a field. */
import { viewFor, newViewIds, type CardInstance, type GameState, type SideCode } from '../../src/core';

/** Left out: ids and counters of our own, the log, and what the AI never reads. */
const SKIP = new Set(['id', 'log', 'signals', 'stops', 'waitingOn', 'pendingAbilities', 'rng', 'viewer', 'name', 'message', 'hostedCount', 'accessQueueCount', 'holdCredits']);

/** A card by where it is (on the table) or what it is (in a hand or pile), so the two boards' numbering doesn't matter. */
function names(state: GameState): Map<string, string> {
  const out = new Map<string, string>();
  const put = (cards: CardInstance[], name: (c: CardInstance, i: number) => string) =>
    cards.forEach((c, i) => {
      out.set(c.instanceId, name(c, i));
      put(c.hostedCards ?? [], h => `on ${name(c, i)}: ${h.cardCode}`);
    });
  const code = (c: CardInstance) => c.cardCode;
  for (const s of Object.values(state.corp.servers)) {
    put(s.ice, (_, i) => `${s.id}/ice${i}`);
    put(s.root, (_, i) => `${s.id}/root${i}`);
  }
  put([state.corp.identity, state.runner.identity], code);
  for (const zone of [state.corp.hq, state.corp.rd, state.corp.archives.faceUp, state.corp.archives.faceDown, state.corp.scoreArea, state.runner.grip, state.runner.stack, state.runner.heap, state.runner.scoreArea, state.removedFromGame, state.setAside ?? [], ...Object.values(state.runner.rig)]) put(zone, code);
  return out;
}

export function differences(real: GameState, ours: GameState, side: SideCode): string[] {
  const flat = (state: GameState): Map<string, string> => {
    const { view, ids } = viewFor(state, side, newViewIds(), 'compare');
    const named = names(state);
    const card = (viewId: string) => named.get(ids.real[viewId]) ?? viewId;
    const out = new Map<string, string>();
    const text = (x: string) => x.replace(/\b[cr]\d+\b/g, card);
    const walk = (x: unknown, at: string): void => {
      if (x === undefined || x === null || x === false || x === 0 || (Array.isArray(x) && x.length === 0)) return;
      if (typeof x !== 'object') return void out.set(at, typeof x === 'string' ? text(x) : String(x));
      if (Array.isArray(x)) {
        // Piles and hands have no order that matters; servers do
        const items = x.map(v => (v && typeof v === 'object' ? v : text(String(v))));
        const pile = /\.(cards|faceUp|heap|scoreArea|programs|hardware|resources|hostedCardIds|removedFromGame|options|candidateIds)$/.test(at);
        const key = (v: unknown) => (v && typeof v === 'object' && 'cardCode' in v ? String(v.cardCode) + JSON.stringify((v as { tokens?: unknown }).tokens) : String(v));
        return (pile ? [...items].sort((a, b) => key(a).localeCompare(key(b))) : items).forEach((v, i) => walk(v, `${at}.${i}`));
      }
      for (const [k, v] of Object.entries(x)) if (!SKIP.has(k)) walk(v, `${at}.${text(k)}`);
    };
    const { pendingPrompts, ...rest } = view;
    walk({ ...rest, prompt: pendingPrompts[0] && { ...pendingPrompts[0] }, bareAssets: state.bareAssets, installed: undefined }, '');
    for (const key of [...out.keys()]) if (key.endsWith('.instanceId') || key.endsWith('cardInstanceId') || key.startsWith('.prompt.cards')) out.delete(key);
    return out;
  };
  const a = flat(real);
  const b = flat(ours);
  return [...new Set([...a.keys(), ...b.keys()])].filter(k => a.get(k) !== b.get(k)).map(k => `${k}: ${a.get(k) ?? '-'} | ${b.get(k) ?? '-'}`);
}
