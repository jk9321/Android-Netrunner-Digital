/** An account's decks: takes a browser's changes and answers with what it is missing. How the two are merged is the browser's job (src/account/merge.ts). */
import { DeckChange, DeckRecord, MAX_CHANGES, MAX_DECKS, SyncRequest, SyncResponse, toSyncDeck, validDeckId } from '../../src/account/protocol';
import type { Database } from './db';

/** Deleted decks an account remembers; the oldest go first. A device that missed one of those deletions keeps its copy. */
export const MAX_MARKERS = 1_000;

const wholeNumber = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** The request, or null when any part of it is malformed. */
export function parseSync(raw: unknown): SyncRequest | null {
  const r = raw as Partial<SyncRequest> | null;
  if (!r || typeof r !== 'object' || typeof r.account !== 'string' || !wholeNumber(r.since) || !Array.isArray(r.changes) || r.changes.length > MAX_CHANGES) return null;
  const changes: DeckChange[] = [];
  for (const c of r.changes as Partial<DeckChange>[]) {
    if (!c || typeof c !== 'object' || !validDeckId(c.id) || !wholeNumber(c.base)) return null;
    const deck = c.deck === null ? null : toSyncDeck(c.deck);
    if (c.deck !== null && deck?.id !== c.id) return null;
    changes.push({ id: c.id, base: c.base, deck });
  }
  if (new Set(changes.map(c => c.id)).size !== changes.length) return null;
  return { account: r.account, since: r.since, changes };
}

interface Row {
  id: string;
  rev: number;
  body: string | null;
  deleted_at: number | null;
}

export async function syncDecks(db: Database, account: string, { since, changes }: SyncRequest, now: number): Promise<SyncResponse> {
  // One statement for all changes: each lands only if its row is still at the revision the change was made on.
  // `fresh` is a deck the account doesn't hold (never had, or deleted): it needs room, which this batch's deletions
  // make. What the browser claims never counts: a change to an unknown deck is refused unless it says the deck is new.
  const write = [
    db.prepare(`UPDATE accounts SET version = version + 1 WHERE id = ?1`).bind(account),
    db
      .prepare(
        `INSERT INTO decks (account_id, id, rev, base, body, deleted_at)
         SELECT a.id, c.id, a.version, c.base, c.body, CASE WHEN c.body IS NULL THEN ?3 END
         FROM accounts a, (
           SELECT *, SUM(fresh) OVER (ORDER BY at) AS nth, SUM(frees) OVER () AS freed
           FROM (
             SELECT j.key AS at, j.value ->> 'id' AS id, j.value ->> 'base' AS base, j.value ->> 'body' AS body, d.id IS NOT NULL AS known,
               j.value ->> 'body' IS NOT NULL AND (d.id IS NULL OR d.deleted_at IS NOT NULL) AS fresh,
               j.value ->> 'body' IS NULL AND d.id IS NOT NULL AND d.deleted_at IS NULL AND d.rev = j.value ->> 'base' AS frees
             FROM json_each(?2) j LEFT JOIN decks d ON d.account_id = ?1 AND d.id = j.value ->> 'id'
           )
         ) c
         WHERE a.id = ?1 AND (c.known OR (c.fresh AND c.base = 0))
           AND (NOT c.fresh OR c.nth <= ?4 + c.freed - (SELECT COUNT(*) FROM decks WHERE account_id = ?1 AND deleted_at IS NULL))
         ON CONFLICT (account_id, id) DO UPDATE SET rev = excluded.rev, base = excluded.base, body = COALESCE(excluded.body, body), deleted_at = excluded.deleted_at
         WHERE decks.rev = excluded.base
         RETURNING id, rev`,
      )
      .bind(account, JSON.stringify(changes.map(c => ({ id: c.id, base: c.base, body: c.deck && JSON.stringify(c.deck) }))), now, MAX_DECKS),
  ];
  const forget = db
    .prepare(
      `DELETE FROM decks WHERE account_id = ?1 AND id IN (SELECT id FROM decks WHERE account_id = ?1 AND deleted_at IS NOT NULL ORDER BY rev DESC LIMIT -1 OFFSET ?2)`,
    )
    .bind(account, MAX_MARKERS);
  const read = [
    db.prepare(`SELECT version FROM accounts WHERE id = ?1`).bind(account),
    db
      // Two lookups, each by its own index (CROSS JOIN keeps SQLite from starting with the account): an OR reads every row of the account
      .prepare(
        `SELECT id, rev, body, deleted_at FROM decks WHERE account_id = ?1 AND rev > ?2
         UNION ALL
         SELECT d.id, d.rev, d.body, d.deleted_at FROM json_each(?3) j CROSS JOIN decks d WHERE d.account_id = ?1 AND d.id = j.value AND d.rev <= ?2
         ORDER BY rev, id`,
      )
      .bind(account, since, JSON.stringify(changes.map(c => c.id))),
  ];
  const results = await db.batch([...(changes.length > 0 ? write : []), ...(changes.some(c => !c.deck) ? [forget] : []), ...read]);
  const accepted = new Map((changes.length > 0 ? (results[1].results as unknown as Row[]) : []).map(r => [r.id, r.rev]));
  const [version, decks] = results.slice(-2);
  const rows = decks.results as unknown as Row[];
  const byId = new Map(rows.map(r => [r.id, r]));
  const refused = changes.filter(c => !accepted.has(c.id));
  // Refused though nothing else had changed the deck: there was no room for it
  const full = refused.filter(c => {
    const row = byId.get(c.id);
    return c.deck && (row ? row.deleted_at !== null && row.rev === c.base : c.base === 0);
  });
  return {
    version: (version.results[0] as { version: number } | undefined)?.version ?? 0,
    accepted: Object.fromEntries(accepted),
    records: rows.flatMap((r): DeckRecord[] => {
      if (r.deleted_at !== null) return [{ id: r.id, rev: r.rev, deck: null }];
      // Left out rather than sent as null, which would delete it on every device
      const deck = r.body === null ? null : toSyncDeck(JSON.parse(r.body));
      return deck ? [{ id: r.id, rev: r.rev, deck }] : [];
    }),
    full: full.map(c => c.id),
    unknown: refused.filter(c => !byId.has(c.id) && !full.includes(c)).map(c => c.id),
  };
}
