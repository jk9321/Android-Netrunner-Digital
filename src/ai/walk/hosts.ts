import type { CardInstance } from '../../core';

/**
 * R-210 (R-D 3a c2; rules 1.13.13: "If a host card changes zones, except by moving from a player's score area to another
 * player's score area, all objects hosted on that card (and all objects hosted on those objects, and so on) are trashed
 * during the next checkpoint. This cannot be prevented."): by rig index, the rig indexes of the cards installed on that
 * card (`hostedOnId`), and on those, and so on. Undefined when no rig card is hosted on another (the walk then reads none).
 * Only installed hosted cards are rig cards here (Muse's program, GAMEDRAGON on its breaker); cards a host holds without
 * installing them (`hostedCards`: Bling, Madani, Read-Write Share, Detente) are not the walk's (tracker R-210 note).
 */
export function rigHostsOf(rig: readonly CardInstance[]): number[][] | undefined {
  if (!rig.some(c => c.hostedOnId)) return undefined;
  const index = new Map(rig.map((c, i) => [c.instanceId, i] as const));
  const direct = rig.map(() => [] as number[]);
  rig.forEach((c, i) => {
    const host = c.hostedOnId ? index.get(c.hostedOnId) : undefined;
    if (host !== undefined) direct[host].push(i);
  });
  return rig.map((_, i) => {
    const out: number[] = [];
    const visit = (j: number) => {
      for (const h of direct[j]) {
        if (h === i || out.includes(h)) continue;
        out.push(h);
        visit(h);
      }
    };
    visit(i);
    return out.sort((a, b) => a - b);
  });
}
