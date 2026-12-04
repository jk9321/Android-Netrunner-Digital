import type { CardInstance, GameState } from '../../core';
import { pendingAbilitySources } from '../../core/engine/triggers';
import type { TollFacts } from '../cards/types';

/**
 * R-139: the one collector of a server's approach tolls (6.9.4g), read by both sides: the Corp's
 * gathering (corp/hold.ts serverTolls) and the Runner's run prices (runs.ts approachTolls). Its rezzed root cards' entries
 * with a `toll`, in root order, one a copy; `facts` is the card's entry (HoldFacts.approach; the caller passes it, so the
 * walk imports no card table, tests/codeHealth.test.ts).
 *
 * An unrezzed one the Corp could rez before the approach (6.9.1e, 6.9.2b, 6.9.4e) is not read: a Corp choice at the
 * approach (`corpMay`). The Corp's run stoppers at the server are walk/stoppers.ts's. A redirect at the approach
 * (Maintenance Access, Baker): the Runner's gathering asks each destination (runner/walkView.ts redirectOf).
 *
 * `thisRun`: the question is about the run under way. Past its approach on this server (run.serverApproached) a toll
 * already paid is dropped: only those whose prompt is still open are left (the engine asks each card's as it approaches,
 * corpCards.ts manegarmFlow). A question about a later run (`thisRun` false: the Corp's planning, a new run's price) keeps
 * every toll, paid this run or not: the next run pays again (X-04b's 1.16.1 note).
 */
export function serverApproachTolls(state: GameState, server: string, thisRun: boolean, facts: (card: CardInstance) => TollFacts | undefined): TollFacts[] {
  const run = state.activeRun;
  const past = thisRun && run?.server === server && !!run.serverApproached;
  // Pending: a question open, or parked behind another ability's (rules 9.2.8d; the engine's one owner, X-05 S2)
  const open = past ? new Set(pendingAbilitySources(state)) : null;
  const out: TollFacts[] = [];
  for (const card of state.corp.servers[server]?.root ?? []) {
    const a = card.isRezzed ? facts(card) : undefined;
    if (a?.toll && (!open || open.has(card.instanceId))) out.push(a);
  }
  return out;
}
