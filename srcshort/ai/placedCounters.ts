import type { GameState, SideCode } from '../core';
import { advancementRequirement, cardDef, getCardDefinition } from '../core';
import { hiddenFromRunner } from '../core/engine/helpers';
import { countersOneUsePlaces } from './cards';
import { agendaWorth } from './evaluate';
import { placedCounterWorth } from './effectValues';
import { hqAgendaInstallWorth } from './handValues';
import { hqKnown, onePool, poolAgendaMean, poolAgendas, zoneAgendaOdds } from './hiddenPool';
import { frameKeys, pricing, runnerFrame, withPricing } from './pricing';
import { remoteAgendaOdds } from './serverOdds';
import { memo } from './valueModel';

/*
 * Advancement counters an effect places (a card's placesCounters fact), at their best place: the one owner
 * (countersPlacedWorth) and the read an installed placer's keep makes of it (keptCountersWorth).
 */

/**
 * `n` advancement counters placed by an effect, at their best place as `viewer` sees it: on an installed root card (the
 * placed-counter owner, placedCounterWorth; a card hidden from the Runner by its odds of being an agenda, corpBoardValue's
 * facedown step), or on an agenda from HQ installed this turn (handValues.ts hqAgendaInstallWorth with the counters less
 * without them: the install is the hand's either way): the Corp's view by the agendas in HQ, the Runner's by the chance HQ holds one
 * (hiddenPool.ts hqKnown, zoneAgendaOdds). The Runner prices an unseen agenda's step over its pool's agendas, each at its own
 * advancement cost and points (runnerAgendaMix), not at their mean: the step is not linear in the cost. Installed ice is not read (a stated approximation: no tag use's
 * counters go there today). Each counter is not capped at the advance it saves (turnStartPlacerWorth's cap): those arrive
 * one a turn on a card the Corp would advance anyway, while counters placed at once are tempo, the agenda scored turns
 * sooner (agendaWorth's turns and steal exposure). The one price of counters an effect places (a card's placesCounters fact).
 */
export function countersPlacedWorth(state: GameState, n: number, viewer: SideCode): number {
  let best = 0;
  const overMix = (step: (cost: number, points: number) => number) => runnerAgendaMix(state).reduce((sum, a) => sum + a.share * step(a.cost, a.points), 0);
  for (const server of Object.values(state.corp.servers))
    for (const card of server.root) {
      if (viewer === 'runner' && hiddenFromRunner(card)) {
        const c = card.advancementCounters;
        const step = overMix((cost, points) => agendaWorth(state, c + n, cost, points, server.id) - agendaWorth(state, c, cost, points, server.id));
        best = Math.max(best, remoteAgendaOdds(state, server, card) * step);
      } else best = Math.max(best, placedCounterWorth(state, card, n));
    }
  const fromHq = (requirement: number, points: number) => hqAgendaInstallWorth(state, requirement, points, n) - hqAgendaInstallWorth(state, requirement, points);
  if (viewer === 'corp') {
    for (const card of state.corp.hq) if (cardDef(card).type_code === 'agenda') best = Math.max(best, fromHq(advancementRequirement(state, card), cardDef(card).agenda_points ?? 1));
  } else if (state.corp.hq.length > 0) {
    const k = hqKnown(state);
    const holds = k.agendas > 0 ? 1 : 1 - (1 - zoneAgendaOdds(state).hq) ** k.unseen;
    if (holds > 0) best = Math.max(best, holds * overMix(fromHq));
  }
  return best;
}

/**
 * The counters one use of `code` places (its placesCounters fact: Moon Pool, Vladisibirsk City Grid, Hype Machine, The
 * Holo Man) at countersPlacedWorth, as the card's keep reads it, in the frame's view (pricing.ts runnerFrame): asked once per decision on its root board
 * (the anchor inDecision made) and read on every board the decision prices, as handValues.ts iceServers is. A keep is
 * read on every leaf, and the counters' best place reads the Corp's agendas and remotes, which one turn barely moves
 * (a stated approximation: a leaf that installs or scores an agenda reads the root's place). Outside a decision, the
 * asking board's own. Priced as a draw's average is: the cards it weighs at their listed keeps.
 */
export function keptCountersWorth(state: GameState, code: string): number {
  const root = pricing().anchor?.root ?? state;
  const n = countersOneUsePlaces(code, root);
  const viewer: SideCode = runnerFrame() ? 'runner' : 'corp';
  // Inside, the board's cards are at their listed keeps (pricing `averaging`, evaluate.ts averagedCardValue): the best
  // place weighs the assets an agenda's install would trash (handValues.ts hqAgendaInstallWorth), and their worth can read
  // this keep again
  return memo(root, `keptCounters:${n}:${frameKeys().context}`, () => withPricing({ averaging: true }, () => countersPlacedWorth(root, n, viewer)));
}

/**
 * The agendas of the Runner's hidden-card pool (hiddenPool.ts poolAgendas), by distinct advancement cost and points, each
 * with its share of them; with none left, the pool's mean agenda (hiddenPool.ts poolAgendaMean, which reads no keep) at share 1. Kept
 * per board.
 */
function runnerAgendaMix(state: GameState): { cost: number; points: number; share: number }[] {
  return memo(state, 'runnerAgendaMix', () => {
    const pool = onePool(state, 'runner');
    const codes = poolAgendas(pool);
    if (codes.length === 0) {
      const mean = poolAgendaMean(pool);
      return [{ cost: mean.agendaCost, points: mean.agendaPoints, share: 1 }];
    }
    const groups = new Map<string, { cost: number; points: number; share: number }>();
    for (const code of codes) {
      const def = getCardDefinition(code);
      const cost = def.advancement_cost ?? 3;
      const points = def.agenda_points ?? 2;
      const g = groups.get(`${cost}:${points}`) ?? { cost, points, share: 0 };
      g.share += 1 / codes.length;
      groups.set(`${cost}:${points}`, g);
    }
    return [...groups.values()];
  });
}
