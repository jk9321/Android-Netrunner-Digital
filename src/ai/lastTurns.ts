/**
 * The Corp's last turns (SIMPLE.lastTurns): the turns R&D leaves it against the turns it needs to score the points it is
 * missing from the agendas it holds. One owner, read by SimpleCorpAI's main candidates as a reflex, so the rules and the
 * look-ahead (whose playouts play the same candidates) both play it. Facts only: no weight, no chosen number, no deck.
 */
import { CardInstance, GameState, advancementRequirement, cardDef } from '../core';
import { WINNING_SCORE } from '../core/engine/helpers';
import { CARDS } from './cards';
import { progress, rdAfterDraw } from './valueModel';

const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';

/**
 * Turns the Corp still has, this one included, on its own main phase: one per card left for the mandatory draw (rules
 * 5.6.1d-e; the draw from an empty R&D loses, 1.7.2c), plus the cards a rezzed card on the board can shuffle back from
 * Archives (stopper fact shuffleArchives: Spin Doctor), up to what Archives holds. Certain draws only: an optional draw
 * takes a turn off.
 */
export function corpTurnsLeft(s: GameState): number {
  const archives = s.corp.archives.faceUp.length + s.corp.archives.faceDown.length;
  let back = 0;
  for (const v of Object.values(s.corp.servers))
    for (const c of v.root) {
      const e = c.isRezzed ? CARDS[c.cardCode]?.stopper?.effect : undefined;
      if (e?.kind === 'shuffleArchives') back += e.n;
    }
  return Math.max(0, rdAfterDraw(s)) + 1 + Math.min(back, archives);
}

/**
 * Corp turns needed to score the points still missing from the agendas it holds (installed ones first in cost order with
 * those in HQ, fewest clicks a point first): an installed agenda costs its advancements left, one in HQ one install click
 * more; each advance the credits don't cover costs a credit click; divided by the clicks a turn gives. Infinity when the
 * agendas held can't reach the win.
 */
export function corpTurnsToScore(s: GameState): number {
  // On the 7-point scale (progress), so an identity that moves the win target counts
  const missing = WINNING_SCORE - progress(s, 'corp');
  const held: { clicks: number; advances: number; points: number }[] = [];
  for (const v of Object.values(s.corp.servers))
    for (const c of v.root.filter(isAgenda)) {
      const left = Math.max(0, advancementRequirement(s, c) - c.advancementCounters);
      held.push({ clicks: left, advances: left, points: cardDef(c).agenda_points ?? 0 });
    }
  for (const c of s.corp.hq.filter(isAgenda)) {
    const need = advancementRequirement(s, c);
    held.push({ clicks: need + 1, advances: need, points: cardDef(c).agenda_points ?? 0 });
  }
  held.sort((a, b) => a.clicks / Math.max(1, a.points) - b.clicks / Math.max(1, b.points));
  let points = 0,
    clicks = 0,
    advances = 0;
  for (const h of held) {
    if (points >= missing) break;
    points += h.points;
    clicks += h.clicks;
    advances += h.advances;
  }
  if (points < missing) return Infinity;
  return Math.ceil((clicks + Math.max(0, advances - s.corp.credits)) / Math.max(1, s.corp.maxClicks));
}

/** Now or never: the Corp holds an agenda and waiting a turn leaves it too few turns to score the win from what it holds. */
export function lastTurnsNow(s: GameState): boolean {
  const holds = s.corp.hq.some(isAgenda) || Object.values(s.corp.servers).some(v => v.root.some(isAgenda));
  if (!holds) return false;
  const need = corpTurnsToScore(s);
  return Number.isFinite(need) && corpTurnsLeft(s) <= need;
}
