import type { PoolClient } from 'pg';
import { pool } from './pool';

// Runs `work` in one transaction: all of it happens, or nothing.
export async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (e) { console.error('ROLLBACK failed', e); }
    throw err;
  } finally {
    client.release();
  }
}
