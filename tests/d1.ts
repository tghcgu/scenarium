// テスト用：Node の SQLite を D1 の形で使う。SQLも含めて確かめるため
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { TestContext } from 'node:test';

export function openDb(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of readdirSync('migrations').sort()) db.exec(readFileSync('migrations/' + file, 'utf8'));
  const prepare = (sql: string) => {
    const stmt = db.prepare(sql);
    const bind = (...args: SQLInputValue[]) => {
      const all = async () => ({ results: stmt.all(...args) });
      const run = async () => ({ results: [], meta: stmt.run(...args) });
      return { all, run, first: async () => stmt.get(...args) ?? null, exec: /^\s*select/i.test(sql) ? all : run };
    };
    return { bind, ...bind() };
  };
  const batch = async (list: Pick<ReturnType<typeof prepare>, 'exec'>[]) => {
    const out = [];
    for (const s of list) out.push(await s.exec());
    return out;
  };
  return { db, DB: { prepare, batch } as unknown as D1Database };
}
