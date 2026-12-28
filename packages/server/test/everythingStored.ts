import { pool } from '../src/db/pool';

// Everything stored anywhere, as text.
export async function everythingStored(): Promise<string> {
  const { rows: tables } = await pool.query<{ t: string }>(
    `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'pgmigrations'`,
  );
  const dumps = await Promise.all(tables.map(({ t }) => pool.query(`SELECT * FROM "${t}"`)));
  return JSON.stringify(dumps.map((d) => d.rows));
}
