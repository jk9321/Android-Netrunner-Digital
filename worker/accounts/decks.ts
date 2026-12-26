/** An account's decks: takes a browser's changes and answers with what it is missing. How the two are merged is the browser's job (src/account/merge.ts). */
import { DeckChange, DeckRecord, MAX_CHANGES, MAX_DECKS, SyncRequest, SyncResponse, toSyncDeck, validDeckId } from '../../src/account/protocol';
import type { Database } from './db';

/** Rows an account may hold, deleted decks' markers included. */
export const MAX_ROWS = 2_000;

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
  // Room for new decks; an edit or a deletion always goes through
  const full: string[] = [];
  let writes = changes;
  if (changes.some(c => c.base === 0)) {
    const held = await db
      .prepare(`SELECT COUNT(*) AS n, COUNT(*) - COUNT(deleted_at) AS live FROM decks WHERE account_id = ?1`)
      .bind(account)
      .first<{ n: number; live: number }>();
    let room = Math.min(MAX_DECKS - (held?.live ?? 0), MAX_ROWS - (held?.n ?? 0));
    writes = changes.filter(c => {
      if (c.base !== 0 || room-- > 0) return true;
      full.push(c.id);
      return false;
    });
  }
  // One statement for all changes: each lands only if its row is still at the revision the change was made on.
  // `WHERE true` is SQLite's own fix for reading ON CONFLICT after a SELECT.
  const write = [
    db.prepare(`UPDATE accounts SET version = version + 1 WHERE id = ?1`).bind(account),
    db
      .prepare(
        `INSERT INTO decks (account_id, id, rev, base, body, deleted_at)
         SELECT a.id, j.value ->> 'id', a.version, j.value ->> 'base', j.value ->> 'body', CASE WHEN j.value ->> 'body' IS NULL THEN ?3 END
         FROM accounts a, json_each(?2) j WHERE a.id = ?1
         ON CONFLICT (account_id, id) DO UPDATE SET rev = excluded.rev, base = excluded.base, body = COALESCE(excluded.body, body), deleted_at = excluded.deleted_at
         WHERE decks.rev = excluded.base
         RETURNING id, rev`,
      )
      .bind(account, JSON.stringify(writes.map(c => ({ id: c.id, base: c.base, body: c.deck && JSON.stringify(c.deck) }))), now),
  ];
  const read = [
    db.prepare(`SELECT version FROM accounts WHERE id = ?1`).bind(account),
    db
      .prepare(`SELECT id, rev, body, deleted_at FROM decks WHERE account_id = ?1 AND (rev > ?2 OR id IN (SELECT value FROM json_each(?3))) ORDER BY rev, id`)
      .bind(account, since, JSON.stringify(changes.map(c => c.id))),
  ];
  const results = await db.batch(writes.length > 0 ? [...write, ...read] : read);
  const accepted = writes.length > 0 ? (results[1].results as unknown as Row[]) : [];
  const [version, rows] = results.slice(-2);
  return {
    version: (version.results[0] as { version: number } | undefined)?.version ?? 0,
    accepted: Object.fromEntries(accepted.map(r => [r.id, r.rev])),
    records: (rows.results as unknown as Row[]).flatMap((r): DeckRecord[] => {
      if (r.deleted_at !== null) return [{ id: r.id, rev: r.rev, deck: null }];
      // Left out rather than sent as null, which would delete it on every device
      const deck = r.body === null ? null : toSyncDeck(JSON.parse(r.body));
      return deck ? [{ id: r.id, rev: r.rev, deck }] : [];
    }),
    full,
  };
}
