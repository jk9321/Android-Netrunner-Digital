/**
 * The teacher logger's board snapshot (stage 2, branch ai-tree-teacher; read by scripts/tree-teacher/log.ts): a compact
 * JSON of a board AS THE DECIDING CORP SEES IT, for training a net later (the encoder is chosen from these, not here).
 * Kept: every Corp card with its identity (the Corp knows its own cards) except the cards a line drew that the reply
 * deals again (`redeal`: guesses on the board, written as null); R&D and the stack as counts (their order is hidden from
 * the Corp, rules 10.2.2a); the Runner's grip as a count (its identities on a playout board are the Corp's deal, a
 * guess); the Runner's installed cards, heap and score area (public). Nothing else of the engine's state.
 */
import type { CardInstance, GameState } from '../../src/core';

type Card = [code: string | null, rezzed: 0 | 1, advanced: number, tokens?: Record<string, number>, hosted?: Card[]];

const card = (c: CardInstance, guessed: ReadonlySet<string>): Card => {
  const out: Card = [guessed.has(c.instanceId) ? null : c.cardCode, c.isRezzed || c.faceUp ? 1 : 0, c.advancementCounters];
  const tokens = Object.entries(c.tokens ?? {}).filter(([, n]) => n);
  if (tokens.length) out[3] = Object.fromEntries(tokens);
  if (c.hostedCards?.length) {
    out[3] ??= {};
    out[4] = c.hostedCards.map(h => card(h, guessed));
  }
  return out;
};

export interface Snapshot {
  turn: number;
  active: string;
  corp: { credits: number; clicks: number; score: number; badPub: number; hq: Card[]; rd: number; archivesUp: Card[]; archivesDown: Card[]; scored: string[]; servers: Record<string, { ice: Card[]; root: Card[] }> };
  runner: { credits: number; clicks: number; score: number; tags: number; coreDamage: number; grip: number; stack: number; heap: string[]; scored: string[]; programs: Card[]; hardware: Card[]; resources: Card[]; mu: number };
  winner: string | null;
}

export function snapshot(s: GameState, redeal: readonly string[] = []): Snapshot {
  const guessed = new Set(redeal);
  const cs = (xs: readonly CardInstance[]) => xs.map(c => card(c, guessed));
  const servers: Snapshot['corp']['servers'] = {};
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.ice.length || sv.root.length) servers[id] = { ice: cs(sv.ice), root: cs(sv.root) };
  return {
    turn: s.turnNumber,
    active: s.activePlayer,
    corp: {
      credits: s.corp.credits,
      clicks: s.corp.clicks,
      score: s.corp.score,
      badPub: s.corp.badPublicity,
      hq: cs(s.corp.hq),
      rd: s.corp.rd.length,
      archivesUp: cs(s.corp.archives.faceUp),
      archivesDown: cs(s.corp.archives.faceDown),
      scored: s.corp.scoreArea.map(c => c.cardCode),
      servers,
    },
    runner: {
      credits: s.runner.credits,
      clicks: s.runner.clicks,
      score: s.runner.score,
      tags: s.runner.tags,
      coreDamage: s.runner.coreDamage,
      grip: s.runner.grip.length,
      stack: s.runner.stack.length,
      heap: s.runner.heap.map(c => c.cardCode),
      scored: s.runner.scoreArea.map(c => c.cardCode),
      programs: cs(s.runner.rig.programs),
      hardware: cs(s.runner.rig.hardware),
      resources: cs(s.runner.rig.resources),
      mu: s.runner.memoryUnitsTotal - s.runner.memoryUnitsUsed,
    },
    winner: s.winner ?? null,
  };
}
