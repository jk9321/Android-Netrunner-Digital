/**
 * Scratch switches, set by a script only while it asks the Runner for one decision (never the Corp); all off by default.
 * `told`: unseen ice the walk is shown (odds.ts deals a card there), which the Corp rezzes where it can pay.
 * `odds`: by server, the share of its breach worth a run keeps while `n` ice there are unseen. `bare`: the agenda share an
 * unadvanced card in a bare remote is checked at, in place of the pool's.
 */
export const scratchArm: { told: Set<string>; odds: Map<string, { n: number; keep: number }>; bare?: number } = { told: new Set(), odds: new Map() };
