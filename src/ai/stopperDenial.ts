import type { CardInstance, GameState } from '../core';
import { trashCost } from '../core/engine/cardEffects';
import { findInstalledCorpCard } from '../core/engine/helpers';
import { CARDS } from './cards';
import { nextTurn, runnerEarnings } from './nextTurnMoney';
import { frameKeys, pricing, withPricing } from './pricing';
import { runnerPorts } from './runnerPorts';
import { guardLoop, memo, perTurn } from './valueModel';

/** Per decision (its anchor's root board): the denial read for a stopper, keyed by the frame, the card, its counters and the Runner's tags. */
const byRoot = new WeakMap<GameState, Map<string, number | undefined>>();

/**
 * The Runner's worth of a rezzed run stopper in the Corp's root (a card whose entry ends the run, walk/stoppers.ts: B-1001,
 * The Red Room, Anoetic Void), read by corpCardValue's Runner view as left (evaluate.ts, RUNNER-ASSET-TRASH) in place of
 * the entry's keep, whose worth for these cards is the stop itself (B-1001's placeholder, The Red Room's counters, Void's
 * stops): the runs it denies. The best gain over the servers it can stop a run on (its entry's `where`) of the Runner's run
 * worth (reader 1, runnerPorts.runWorth, each at least 0 as taoSwap reads it: the Runner need not run) with the card gone
 * against with it, on the Runner's next turn after its trash cost is paid (no run under way; the credits left plus what
 * every click but the run's earns, runnerEarnings: a trash that leaves too little to steal now still opens the steal next
 * turn), one run's gain read once, a turn ahead (perTurn over one turn: what it denies is mostly one target, an agenda
 * taken once), 0 for a counter stopper with no counter left. Undefined (the keep stands) for any other card, for a stopper of its own
 * remote only (Anoetic Void there: the breach that trashes it also takes what it guards), and inside its own walks (`pricingStopper`):
 * a stopper's trash read there is the entry's keep, so two stoppers covering each other's servers never nest. Side split:
 * the Runner's own decisions only (`rootSide` runner); the Corp's imagined Runner (`rootSide` corp) reads the keep, as these
 * walks on each of the Corp's candidate boards miss the memo and cost the Corp's decision its work cap.
 * In a decision it is read on the decision's own board, with the tags and the stopper's counters of the board priced
 * (`asked`): its boards differ from it by a click or two, and a walk on each would take the decision's work cap and keep
 * its prices from being remembered (boards.ts priceOnce). A stopper that board does not hold rezzed is read where it is.
 * The playout's after-board keeps a card a run trashed (runner/read.ts runOutcome), so a later run of the same turn
 * meets the stopper and this worth is the trash's only credit for the runs it opens.
 */
export function stopperDenialWorth(state: GameState, card: CardInstance): number | undefined {
  const f = CARDS[card.cardCode]?.stopper;
  if (!f || f.effect.kind !== 'endRun' || !card.isRezzed || pricing().pricingStopper || pricing().rootSide === 'corp') return undefined;
  const at = findInstalledCorpCard(state, card.instanceId);
  if (!at || at.location !== 'root') return undefined;
  // On its own remote the breach that trashes it also takes what it guards: the denied run's prize would count twice
  if (f.where === 'thisServer' && at.server.isRemote) return undefined;
  const root = pricing().anchor?.root;
  const there = root && findInstalledCorpCard(root, card.instanceId);
  if (!root || there?.location !== 'root' || !there.card.isRezzed || there.server.id !== at.server.id) return memo(state, `stopperDenial:${card.instanceId}`, () => denial(state, card, at.server.id));
  let seen = byRoot.get(root);
  if (!seen) byRoot.set(root, (seen = new Map()));
  const key = `${frameKeys().pricing}|${card.instanceId}|${JSON.stringify(card.tokens ?? {})}|${state.runner.tags}`;
  if (!seen.has(key)) {
    const home = root.corp.servers[at.server.id];
    const asked: GameState = {
      ...root,
      corp: { ...root.corp, servers: { ...root.corp.servers, [home.id]: { ...home, root: home.root.map(c => (c.instanceId === card.instanceId ? { ...c, tokens: card.tokens } : c)) } } },
      runner: { ...root.runner, tags: state.runner.tags },
    };
    seen.set(key, denial(asked, card, home.id));
  }
  return seen.get(key);
}

/** stopperDenialWorth's read on one board: `card`, a stopper rezzed in the root of `home`. */
function denial(state: GameState, card: CardInstance, home: string): number | undefined {
  const f = CARDS[card.cardCode]!.stopper!;
  const covered = Object.keys(state.corp.servers).filter(id => (f.where === 'thisServer' ? id === home : f.where === 'anotherServer' ? id !== home : true));
  // The next turn (nextTurnMoney.ts): the credits left after the trash, and what every click but the run's earns then
  // (runnerEarnings: the turn-start money, the paying click abilities, a credit a click); the run's click alone left
  const cost = trashCost(state, card) ?? 0;
  const paid: GameState = { ...state, activeRun: null, pendingPrompts: [], runner: { ...state.runner, credits: Math.max(0, state.runner.credits - cost) } };
  const from = nextTurn(paid);
  const earned = runnerEarnings(paid, from)[Math.max(0, from.clicks - 1)] ?? 0;
  const kept: GameState = { ...paid, runner: { ...paid.runner, credits: paid.runner.credits + earned, clicks: Math.min(1, from.clicks) } };
  return guardLoop<number | undefined>(state, `stopperDenial ${card.instanceId}`, () => undefined, () =>
    withPricing({ pricingStopper: true }, () => {
      const sv = kept.corp.servers[home];
      const gone: GameState = { ...kept, corp: { ...kept.corp, servers: { ...kept.corp.servers, [home]: { ...sv, root: sv.root.filter(c => c.instanceId !== card.instanceId) } } } };
      const worth = (s: GameState, id: string) => Math.max(0, runnerPorts.runWorth(s, id, {}));
      let gain = 0;
      for (const id of covered) gain = Math.max(gain, worth(gone, id) - worth(kept, id));
      // One turn's (the run a turn it ends, read once: what it denies is mostly one target, an agenda taken once), none
      // for a counter stopper with no counter left
      const uses = f.cost.kind === 'counter' ? Math.floor((card.tokens?.[f.cost.counter] ?? 0) / f.cost.n) : 1;
      return perTurn(state, gain, 'runner', 0, Math.min(1, uses));
    }),
  );
}
