/** The accounts database (Cloudflare D1, SQLite): the few runtime types used, and the tables. */

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  meta: { changes?: number };
}
export interface D1Statement {
  bind(...values: (string | number | null)[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}
export interface Database {
  prepare(sql: string): D1Statement;
  /** Runs all in one transaction. */
  batch(statements: D1Statement[]): Promise<D1Result[]>;
}

/**
 * accounts.version counts deck writes; a deck's rev is the version that wrote
 * it. decks.base is the revision that write replaced (the sync upsert reads it).
 * A deleted deck keeps its row (up to MAX_MARKERS of them, decks.ts), and its body
 * for DELETED_BODY_DAYS. `joined` remembers accounts that became part of another, so
 * their devices carry on with it. `removed` remembers ways to sign in the player
 * took away, so a shared email address doesn't bring them back. No email address, name or IP address is stored: subjects
 * and counter keys are keyed hashes (auth.ts).
 */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS identities (provider TEXT NOT NULL, subject TEXT NOT NULL, account_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (provider, subject))`,
  `CREATE INDEX IF NOT EXISTS identities_account ON identities (account_id)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, renewed_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account_id)`,
  `CREATE TABLE IF NOT EXISTS codes (flow_hash TEXT PRIMARY KEY, email_hash TEXT NOT NULL, code_hash TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS decks (account_id TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, base INTEGER NOT NULL, body TEXT, deleted_at INTEGER, PRIMARY KEY (account_id, id))`,
  `CREATE INDEX IF NOT EXISTS decks_rev ON decks (account_id, rev)`,
  `CREATE TABLE IF NOT EXISTS joined (old_id TEXT PRIMARY KEY, account_id TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS removed (account_id TEXT NOT NULL, provider TEXT NOT NULL, subject TEXT NOT NULL, PRIMARY KEY (account_id, provider, subject))`,
  `CREATE INDEX IF NOT EXISTS joined_account ON joined (account_id)`,
  `CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, n INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
];

/** Runs `work`, creating the tables and trying again if this is a new database. */
export async function withTables<T>(db: Database, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!/no such table/i.test(String(error))) throw error;
    await db.batch(SCHEMA.map(sql => db.prepare(sql)));
    return work();
  }
}

/** Counts `uses` of `key` until `expiresAt` and says whether it is within `limit`. */
export async function withinLimit(db: Database, key: string, limit: number, now: number, expiresAt: number, uses = 1): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO counters (key, n, expires_at) VALUES (?1, ?4, ?2)
       ON CONFLICT (key) DO UPDATE SET n = CASE WHEN expires_at <= ?3 THEN ?4 ELSE n + ?4 END, expires_at = CASE WHEN expires_at <= ?3 THEN excluded.expires_at ELSE expires_at END
       RETURNING n`,
    )
    .bind(key, expiresAt, now, uses)
    .first<{ n: number }>();
  return (row?.n ?? uses) <= limit;
}

/** Takes back uses, for something that then didn't happen. */
export const uncount = (db: Database, key: string, uses = 1) => db.prepare(`UPDATE counters SET n = MAX(n - ?2, 0) WHERE key = ?1`).bind(key, uses).run();

/** Whether `key` has reached `limit`, without counting anything (a write costs far more of the day's allowance than a read). */
export const usedUp = async (db: Database, key: string, limit: number, now: number): Promise<boolean> =>
  !!(await db.prepare(`SELECT 1 FROM counters WHERE key = ?1 AND expires_at > ?2 AND n >= ?3`).bind(key, now, limit).first());

const DAY = 24 * 60 * 60 * 1000;
export const DELETED_BODY_DAYS = 30;

/** The next midnight UTC, when Resend's daily count starts again. */
export const nextMidnight = (now: number) => (Math.floor(now / DAY) + 1) * DAY;

/** The daily clean-up (the Worker's cron): out of date sign-ins, codes and counters, and the contents of decks deleted long ago. */
export async function cleanUp(db: Database, now: number): Promise<void> {
  await withTables(db, () =>
    db.batch([
      db.prepare(`DELETE FROM sessions WHERE expires_at <= ?1`).bind(now),
      db.prepare(`DELETE FROM codes WHERE expires_at <= ?1`).bind(now),
      db.prepare(`DELETE FROM counters WHERE expires_at <= ?1`).bind(now),
      db.prepare(`UPDATE decks SET body = NULL WHERE body IS NOT NULL AND deleted_at <= ?1`).bind(now - DELETED_BODY_DAYS * DAY),
    ]),
  );
}
