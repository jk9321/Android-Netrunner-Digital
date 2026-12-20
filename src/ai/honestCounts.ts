/**
 * ai-honest-corp-decision: the deciding Corp's decisions taken again on the real state (an answer not legal there, a
 * prompt the view cannot hold), by cause, for the fire count (scripts/honest-corp-decision); expected near zero. One
 * owner for both Corps (corpAI.ts, simpleCorp.ts); corp/core.ts re-exports it for its readers.
 */
export const honestCorpCounts: Record<string, number> = {};
export const countHonest = (cause: string) => void (honestCorpCounts[cause] = (honestCorpCounts[cause] ?? 0) + 1);
