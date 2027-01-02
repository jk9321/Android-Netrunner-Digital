import { type CardInstance, type GameState, getCardScript } from '../../core';
import { abilityUsedKey } from '../../core/engine/actions/ability';
import { rezCost } from '../../core/engine/cardEffects';
import { hiddenFromRunner } from '../../core/engine/helpers';
import { isBioroid } from '../../core/engine/ice';
import { pendingAbilitySources } from '../../core/engine/triggers';
import type { StopperFacts } from '../cards/types';
import type { StopUse, WalkStopper } from './traversal';

/**
 * The one collector of the Corp's run stoppers on `server`, as the Runner sees them, for its walk's Corp choice at the server
 * (traversal.ts `stops`). Read by the Runner's gathering (runner/walkView.ts gatherRun) and by the Corp's count of its root
 * defences (corp/hold.ts rootStopper); the Corp's stop decision is corp/rez.ts STOPPER_POLICY's. `facts` is the card's stopper entry and `loss` the
 * Runner's worth of a Corp card lost (the caller passes both, so the walk imports no card table and no price,
 * tests/codeHealth.test.ts).
 *
 * Read: the cards whose entry ends the run (`effect` endRun), able to act as the Runner sees them: the Corp's identity,
 * a scored agenda, a rezzed installed card, and an ice of this server the Runner knows (rezzed, or known and rezzed by the walk: its
 * use waits for `up`). Never an unrezzed root card as the stopper itself, an unknown card or a card in HQ (those stay a price). `where`:
 * `thisServer` installed in or protecting it, `anotherServer` installed in another server, `any`. Spent: every
 * once-per-turn ability of the card used this turn (the engine's turn flag, priority.ts; tests/rd2eStoppers.test.ts
 * holds each stopper card to one ability), a hosted counter short, no target (LEO: no bioroid in the root of or
 * protecting the server, rules text; the engine's leoTargets).
 *
 * `thisRun`: past this run's approach (run.serverApproached, 6.9.4g) no paid ability is left (the reaction window has
 * none, 9.2.8): only a trigger whose prompt is still pending (Anoetic Void), as walk/tolls.ts reads tolls.
 *
 * `oneUse`: every stopper used once a walk at most, whatever it can pay. The Corp's decisions read that (its own count of
 * its defences and its imagined Runner): a stopper it can pay again would read as a lock on the server there.
 */
export function serverStoppers(state: GameState, server: string, thisRun: boolean, facts: (card: CardInstance) => StopperFacts | undefined, loss: (card: CardInstance) => number, hqCard: () => number, oneUse = false): WalkStopper[] {
  const sv = state.corp.servers[server];
  if (!sv) return [];
  const run = state.activeRun;
  const past = thisRun && run?.server === server && !!run.serverApproached;
  const pending = past ? new Set(pendingAbilitySources(state)) : null; // asked or parked (rules 9.2.8d)
  const here = new Set([...sv.ice, ...sv.root].map(c => c.instanceId));
  const installed: { card: CardInstance; at: string }[] = Object.entries(state.corp.servers).flatMap(([id, s]) => [...s.ice, ...s.root].map(card => ({ card, at: id })));
  // The identity and the scored agendas act always (Transport Monopoly); installed cards as below
  const cards: { card: CardInstance; at: string | null }[] = [{ card: state.corp.identity, at: null }, ...state.corp.scoreArea.map(card => ({ card, at: null })), ...installed];
  const isIce = (c: CardInstance) => sv.ice.includes(c);
  const out: WalkStopper[] = [];
  for (const { card, at } of cards) {
    const f = facts(card);
    if (!f || f.effect.kind !== 'endRun') continue;
    const iceHere = isIce(card);
    // The identity acts always; an installed card rezzed; an ice of this server the Runner knows, rezzed by the walk
    if (at !== null && !card.isRezzed && !(iceHere && !hiddenFromRunner(card))) continue;
    if (f.where === 'thisServer' && !here.has(card.instanceId)) continue;
    if (f.where === 'anotherServer' && (at === null || at === server)) continue;
    const abilities = getCardScript(card.cardCode)?.abilities ?? [];
    const window: WalkStopper['window'] = abilities.length ? 'paid' : 'trigger';
    if (past && (window === 'paid' || !pending!.has(card.instanceId))) continue;
    const once = abilities.flatMap((a, i) => (a.oncePerTurn ? [i] : []));
    if (once.length && once.every(i => state.turnFlags[abilityUsedKey(card.instanceId, i)])) continue;
    const flag = once.length ? abilityUsedKey(card.instanceId, once[0]) : undefined;
    const use = (c: CardInstance): StopUse => ({ card: c.instanceId, ice: isIce(c), rezzed: c.isRezzed, loss: loss(c) });
    const cost = f.cost;
    // The uses it can pay this turn (WalkStopper.times): once a turn (LEO Construction, Transport Monopoly), a card that
    // trashes itself (Event Horizon), a counter stopper its counters (The Red Room), the lesser of those that apply; the
    // tag and credit stoppers (B-1001, Anoetic Void) are bounded by the walk state's cost alone
    const limits = [...(oneUse || once.length || cost.kind === 'trashSelf' ? [1] : []), ...(cost.kind === 'counter' ? [Math.floor((card.tokens?.[cost.counter] ?? 0) / cost.n)] : [])];
    const times = limits.length ? Math.min(...limits) : undefined;
    const base = { id: card.instanceId, window, credits: 0, hq: 0, tags: 0, ...(flag ? { flag } : {}), ...(times !== undefined ? { times } : {}) };
    switch (cost.kind) {
      case 'trashBioroid': {
        // "Trash 1 rezzed bioroid card in the root of or protecting the attacked server": those the Runner knows, an ice
        // rezzed now or by the walk, a root card rezzed now or in the same window (6.9.4e) for its cost (`rez`)
        const targets = [...sv.root, ...sv.ice].filter(c => (c.isRezzed || !hiddenFromRunner(c)) && isBioroid(c));
        if (targets.length) out.push({ ...base, uses: targets.map(c => ({ ...use(c), ...(c.isRezzed || isIce(c) ? {} : { rez: rezCost(state, c) }) })) });
        break;
      }
      case 'trashSelf':
        out.push({ ...base, uses: [use(card)] });
        break;
      case 'counter':
        if ((card.tokens?.[cost.counter] ?? 0) >= cost.n) out.push({ ...base, counter: { kind: cost.counter, n: cost.n }, uses: [{ ice: false, rezzed: true, loss: 0 }] });
        break;
      case 'removeTag':
        out.push({ ...base, tags: cost.n, uses: [{ ice: false, rezzed: true, loss: 0 }] });
        break;
      case 'creditsAndHq':
        out.push({ ...base, credits: cost.credits, hq: cost.hqCards, uses: [{ ice: false, rezzed: true, loss: cost.hqCards * hqCard() }] });
        break;
    }
  }
  return out;
}
