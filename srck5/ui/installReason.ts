/**
 * Why a hand card can't be installed anywhere, for the tooltip or note beside a disabled Install
 * button. Display text only: legality stays with the seat. The reason comes from the engine
 * (seat.reason) on a target that is really open to the card, so it names the actual blocker,
 * not one that only applies to a target the player would never pick.
 */
import { CardInstance, GameAction, GameState, cardDef, getCardScript, installedIce } from '../core';

interface ReasonSeat {
  reason(action: GameAction): string | null;
}

/**
 * Corp: a new remote takes any Corp card (ice, upgrade, asset or agenda; rules 8.2.1) and is the
 * cheapest place for ice (no ice there to pay for), so its reason is the blocker every target shares.
 */
export function corpInstallBlockedReason(seat: ReasonSeat, card: CardInstance): string | null {
  return seat.reason({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: card.instanceId, asNewRemote: true });
}

/**
 * Runner: a card hosted on ice (a trojan) is asked against every installed ice, and the reason most
 * of them give wins, so a host restriction on one piece of ice doesn't hide a shared blocker.
 */
export function runnerInstallBlockedReason(seat: ReasonSeat, state: GameState, card: CardInstance): string | null {
  const base: GameAction = { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: card.instanceId };
  if (!getCardScript(card.cardCode)?.installsOnIce) return seat.reason(base);
  const hosts = installedIce(state);
  if (hosts.length === 0) return `${cardDef(card).title} must be installed on a piece of ice and there is none installed`;
  const counts = new Map<string, number>();
  for (const ice of hosts) {
    const r = seat.reason({ ...base, hostInstanceId: ice.instanceId });
    if (r === null) return null;
    counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [r, n] of counts) {
    if (n > bestCount) {
      best = r;
      bestCount = n;
    }
  }
  return best;
}
