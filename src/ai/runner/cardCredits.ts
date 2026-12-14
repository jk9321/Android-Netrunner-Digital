import { type CardInstance, type GameState, getCardScript } from '../../core';
import { counters, creditSources } from '../../core/engine/cardEffects';
import { counterWorth } from '../counterValues';
import { programRunCreditsOf } from '../cards';

import { isStealthCard, runCreditKind, successPayers, type RunCreditKind } from '../walk/runCredits';
import { P } from '../pricing';
import { K } from '../params';

/**
 * R-146 (trace r-c1/cp2/r146/trace.md): the one owner of which card's credits a run's hosted and stealth spend comes
 * off, and of what those credits are worth. The walk carries sums (WalkState.hosted, .stealth); this turns a sum spent into the cards it
 * comes off and prices each at its own counterWorth (the registry's owner of a hosted credit), so two cards of one kind at
 * different rates (Touchstone 0.9 and Methuselah's default, both Stealth) are each priced right.
 *
 * The order is the engine's (cardEffects.ts autoSpendCredits; the trace found it the same as the walk's and V3's purse on
 * every payment of the pools): the run's credit hosts first (Aircheck, Trick Shot, Debbie: run.creditHosts), then the
 * cards that pay during runs in rig order (programs, hardware, resources; activeCards' order, as read.ts spendFromCards
 * writes the playout's board). Which card of a kind pays when both could is the engine's default today; if the line ever
 * chooses the split (tracker R-165, rule 1.10.3c), this order follows the line.
 *
 * A credit host not installed (Aircheck's and Trick Shot's event: their credits go back as the run ends, or carry into
 * their second run only) holds credits that vanish: worth 0, as the fund (10.6.3), while they keep their kind for what they
 * may pay (Aircheck is a Stealth card). Debbie (installed) keeps hers (tracker R-165: her planning fund is not fixed here).
 */
export interface CardPayer {
  card: CardInstance;
  kind: RunCreditKind;
  /** The credits on it now. */
  n: number;
  /** Its credits stay after the run (a rig card), else they vanish (an event's). */
  kept: boolean;
}

const rigOf = (s: GameState): CardInstance[] => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];

/**
 * The cards whose credits a run's hosted and stealth sums are, in the engine's order. On a run under way: the engine's
 * payers (creditSources, the hosts and the cards that pay during runs), each by its Stealth keyword, as the walk's first
 * state counts them on a live run (corp/hold.ts runCredits: stealthCredits, and the rest as hosted). Planning (no run under
 * way): the rig cards the walk's first state sums (walk/runCredits.ts runCreditKind). R-284: the cards that pay only
 * programs' costs are kind `programs` in both, by runCreditKind, as the walk's first state sums them. The cards whose
 * credits pay only once the run is successful (Fencer Fueno) are kind `success` while they are not yet the engine's
 * payers (walk/runCredits.ts successPayers: before the run, and in it before its success), in rig order among the
 * cards that pay during runs, as the engine pays at the access; once the run is successful they are among the engine's
 * payers, `hosted` or `stealth` by their keyword like the rest.
 */
export function runPayers(state: GameState): CardPayer[] {
  const run = state.activeRun;
  if (run && !run.accessOnly) {
    const rig = new Set(rigOf(state).map(c => c.instanceId));
    // R-284: the credits that pay only programs' costs (runCreditKind's `programs`, as the engine's paysFor lets them pay a
    // program now: Taka, Mantle) are the walk's `programs` (corp/hold.ts runCredits), after the engine's general payers
    const general: { card: CardInstance; kind: RunCreditKind }[] = creditSources(state, 'runner', { kind: 'other' }).map(card => ({ card, kind: isStealthCard(card) ? 'stealth' : 'hosted' }));
    // Before the success, the after-success cards join the engine's own order: the run's credit hosts first, then the
    // cards that pay during runs in rig order (cardEffects.ts runPayers)
    const order = new Map(rigOf(state).map((c, i) => [c.instanceId, i]));
    const hosts = new Set(run.creditHosts ?? []);
    for (const card of successPayers(state)) {
      const at = order.get(card.instanceId)!;
      const i = general.findIndex(g => !hosts.has(g.card.instanceId) && (order.get(g.card.instanceId) ?? -1) > at);
      general.splice(i < 0 ? general.length : i, 0, { card, kind: 'success' });
    }
    const listed = new Set(general.map(g => g.card.instanceId));
    const programs = rigOf(state).filter(c => runCreditKind(c, true, programRunCreditsOf(c.cardCode)) === 'programs' && counters(c, 'credit') > 0 && getCardScript(c.cardCode)?.paysFor?.(state, c, { kind: 'program', card: c }) && !listed.has(c.instanceId));
    return [...general, ...programs.map(card => ({ card, kind: 'programs' as const }))].map(({ card, kind }) => ({ card, kind, n: counters(card, 'credit'), kept: rig.has(card.instanceId) }));
  }
  const success = new Set(successPayers(state).map(c => c.instanceId));
  return rigOf(state).flatMap(card => {
    const kind = runCreditKind(card, true, programRunCreditsOf(card.cardCode));
    const n = counters(card, 'credit');
    if (kind === 'success' && !success.has(card.instanceId)) return [];
    return kind && n > 0 ? [{ card, kind, n, kept: true }] : [];
  });
}

/** One card's part of a spend. */
export interface CardTake {
  card: CardInstance | null;
  n: number;
  kept: boolean;
}

/**
 * `hosted`, `stealth` and `programs` credits spent, as the cards they come off in the engine's order (`payers`: runPayers).
 * A part the payers do not hold (a sum the walk counted that no card here holds) is a take of no card, priced at the
 * default rate.
 */
export function cardTakes(payers: CardPayer[], hosted: number, stealth: number, programs = 0): CardTake[] {
  const out: CardTake[] = [];
  for (const [kind, total] of [['hosted', hosted], ['stealth', stealth], ['programs', programs]] as const) {
    let left = Math.max(0, total);
    for (const p of payers) {
      if (left <= 0) break;
      if (p.kind !== kind) continue;
      const n = Math.min(p.n, left);
      if (n > 0) out.push({ card: p.card, n, kept: p.kept });
      left -= n;
    }
    if (left > 0) out.push({ card: null, n: left, kept: true });
  }
  return out;
}

/**
 * The worth of one credit of a take: its card's counterWorth when it stays, 0 when it vanishes with the run. A take of no
 * card (a sum no payer holds) is priced at a hosted credit's default rate, counterWorth's own fallback (defaultWorth).
 */
export function takeRate(state: GameState, take: Pick<CardTake, 'card' | 'kept'>): number {
  if (!take.kept) return 0;
  return take.card ? counterWorth(state, take.card, 'credit') : P(K.hostedCreditCounter);
}

/** What `hosted`, `stealth` and `programs` credits spent from the cards on `state` are worth (the walk's money part, endParts). */
export function cardSpendWorth(state: GameState, payers: CardPayer[], hosted: number, stealth: number, programs = 0): number {
  return cardTakes(payers, hosted, stealth, programs).reduce((n, t) => n + t.n * takeRate(state, t), 0);
}

/**
 * The credits left on the payers after `hosted` and `stealth` were spent, one entry per credit in the engine's order, as
 * the access's purse spends them (runs.ts purseSpend): the worth of each kept credit, and how many vanish with the run.
 * R-284: not the `programs` payers': an access cost is no program's (rules 1.10.4b), so their credits are no purse money.
 * The `success` payers' are, all of them (the walk spends none: no ice is met after the success, 6.9.5a).
 */
export function leftAfter(state: GameState, payers: CardPayer[], hosted: number, stealth: number): { rates: number[]; vanishing: number } {
  const taken = new Map<string, number>();
  for (const t of cardTakes(payers, hosted, stealth)) if (t.card) taken.set(t.card.instanceId, (taken.get(t.card.instanceId) ?? 0) + t.n);
  const rates: number[] = [];
  let vanishing = 0;
  for (const p of payers) {
    if (p.kind === 'programs') continue;
    const n = p.n - (taken.get(p.card.instanceId) ?? 0);
    if (n <= 0) continue;
    if (!p.kept) vanishing += n;
    else {
      const r = takeRate(state, p);
      for (let i = 0; i < n; i++) rates.push(r);
    }
  }
  return { rates, vanishing };
}
