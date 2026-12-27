/** Cloudflare D1 stood in for by Node's own SQLite, for worker/accounts tests. */
import { DatabaseSync } from 'node:sqlite';
import type { D1Result, D1Statement, Database } from '../worker/accounts/db';

export function fakeD1(): Database & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  type Statement = D1Statement & { now(): D1Result };
  const statement = (sql: string, values: (string | number | null)[] = []): Statement => {
    const now = () => ({ results: raw.prepare(sql).all(...values) as Record<string, unknown>[], meta: {} });
    return {
      now,
      bind: (...v) => statement(sql, v),
      first: async <T>() => (now().results[0] as T | undefined) ?? null,
      all: async <T>() => now() as D1Result<T>,
      run: async () => now(),
    };
  };
  return {
    raw,
    prepare: sql => statement(sql),
    batch: async statements => {
      raw.exec('BEGIN');
      try {
        const results = statements.map(s => (s as Statement).now());
        raw.exec('COMMIT');
        return results;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
