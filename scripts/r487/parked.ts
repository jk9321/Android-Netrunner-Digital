/** A hidden agenda with n counters beside open cards, on real lists: the reading of the new and the base Runner by grip, and what the Corp's kill does. */
import '../../src/ai';
import '../../srcbase/ai';
import { readFileSync } from 'node:fs';
import { GameState, createInitialGameState, getCardDefinition } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { canKill, readings } from './fuzz';
type Any = any;
const R = STANDARD_POOL_DECKS.find(d => d.id === 'std-dullumination-vic') as Any;
const au = JSON.parse(readFileSync('/mnt/project-files/adversarial/2026-12-26-r481-build/scripts/au-lists.json', 'utf8'));
export const lists: Record<string, Any> = Object.fromEntries([...STANDARD_POOL_DECKS.map(d => [d.id, d]), ...(Array.isArray(au) ? au : Object.values(au)).map((d: Any) => [d.id, d])]);
/** A Runner's turn about to end: `up` open with power counters, `down` hidden with advancement counters, every card taken from the list's own copies. */
export function real(list: string, up: [string, number][], down: [string, number][], grip: number, credits = 9, known = false): GameState {
  const s = { ...createInitialGameState(deckGameSetup(4711, lists[list], R)), stops: { corp: 'ai', runner: 'ai' } } as Any;
  s.pendingPrompts = []; s.phase = 'runner_turn'; s.activePlayer = 'runner'; s.turnNumber = 8; s.turnStep = undefined; s.corp.credits = credits; s.corp.clicks = 0; s.runner.clicks = 0; s.runner.credits = 8;
  const take = (code: string) => { for (const z of [s.corp.rd, s.corp.hq]) { const i = z.findIndex((c: Any) => c.cardCode === code); if (i >= 0) { const [c] = z.splice(i, 1); return c; } } throw new Error(code + ' not in ' + list); };
  let n = 0; const put = (c: Any, o: Any) => { const id = `remote-${++n}`; s.corp.servers[id] = { ...structuredClone(s.corp.servers.hq), id, isRemote: true, name: id, ice: [], root: [{ ...c, ...o }] }; };
  up.forEach(([c, p]) => put(take(c), { isRezzed: true, faceUp: true, tokens: { power: p } }));
  down.forEach(([c, a]) => put(take(c), { isRezzed: false, faceUp: false, advancementCounters: a, ...(known ? { runnerKnows: true } : {}) }));
  s.corp.remoteCounter = n + 1; while (s.corp.hq.length > 5) s.corp.rd.push(s.corp.hq.pop()); while (s.corp.hq.length < 5) s.corp.hq.push(s.corp.rd.pop());
  while (s.runner.grip.length < grip) s.runner.grip.push(s.runner.stack.pop()); while (s.runner.grip.length > grip) s.runner.stack.push(s.runner.grip.pop());
  return structuredClone(s);
}
if (import.meta.main) {
  const F = '34040', P = '35051', A = '33058', O = '30068';
  const has = (l: string, c: string) => getCardDefinition(c).title in lists[l].cards;
  const ask = (list: string, up: [string, number][], code: string, need: number, tags = 0) => {
    for (const adv of [need - 1, need]) {
      const row = [1, 2, 3, 4, 5].map(g => { const s = real(list, up, [[code, adv]], g); s.runner.tags = tags; const r = readings(s, g); return `g${g} ${r.now.toFixed(2)}/${r.old.toFixed(2)} ${canKill(s).dead ? 'KILL' : '-'}`; });
      console.log(list, '|', getCardDefinition(code).title, adv, 'of', need, 'beside', up.map(u => getCardDefinition(u[0]).title.slice(0, 12)).join('+') || '-', tags ? 'tagged' : '', '| new/base |', row.join(' | '));
    }
  };
  for (const l of Object.keys(lists).filter(id => lists[id].side !== 'runner' && id !== R.id && !/apex-flag|perfect-flag|nobody-has|twink/.test(id))) {
    if (has(l, F)) ask(l, has(l, P) ? [[P, 2]] : [], F, 5);
    if (has(l, A)) ask(l, [], A, getCardDefinition(A).advancement_cost!);
    if (has(l, O)) ask(l, [], O, getCardDefinition(O).advancement_cost!, 1);
  }
}
