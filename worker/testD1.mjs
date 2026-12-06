import {DatabaseSync} from 'node:sqlite';

/** A D1 double over real SQLite: batches are transactions and writes report `meta.changes`. */
export function sqliteD1() {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys = ON');
  let queries = 0;
  const returnsRows = query => /^\s*SELECT\b/iu.test(query) || /\bRETURNING\b/iu.test(query);
  const execute = (query, values) => {
    queries += 1;
    const statement = sql.prepare(query);
    if (returnsRows(query)) return {success: true, results: statement.all(...values), meta: {}};
    const outcome = statement.run(...values);
    return {success: true, results: [], meta: {changes: Number(outcome.changes)}};
  };
  const prepare = (query, values = []) => ({
    bind: (...next) => prepare(query, next),
    first: async () => execute(query, values).results[0] ?? null,
    all: async () => execute(query, values),
    run: async () => execute(query, values),
    execute: () => execute(query, values),
  });
  const DB = {
    prepare,
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.execute());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return {sql, DB, queries: () => queries, reset: () => { queries = 0; }};
}

