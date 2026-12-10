// Prepares the end-to-end database before the API server starts (run by the
// server's webServer command in playwright.config.ts): creates it if missing,
// migrates it, empties every table and the e2e Redis database. The name must
// end in _test and Redis must not be database 0, so a typo can never wipe dev
// or production data.
import path from 'node:path';
import { Client } from 'pg';
import { runner } from 'node-pg-migrate';
import Redis from 'ioredis';

const databaseUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
if (!databaseUrl || !redisUrl) throw new Error('prepare-db: DATABASE_URL and REDIS_URL must be set');

const url = new URL(databaseUrl);
const dbName = url.pathname.slice(1);
if (!dbName.endsWith('_test')) throw new Error(`prepare-db: refusing "${dbName}", the name must end in _test`);

const admin = new Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString() });
await admin.connect();
try {
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (rowCount === 0) await admin.query(`CREATE DATABASE "${dbName}"`);
} finally {
  await admin.end();
}

await runner({
  databaseUrl,
  dir: path.resolve(import.meta.dirname, '../migrations'),
  direction: 'up',
  migrationsTable: 'pgmigrations',
  log: () => {},
});

const db = new Client({ connectionString: databaseUrl });
await db.connect();
try {
  const { rows } = await db.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'pgmigrations'`,
  );
  if (rows.length > 0) {
    await db.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  }
} finally {
  await db.end();
}

const redis = new Redis(redisUrl, { lazyConnect: true });
await redis.connect();
try {
  if (!redis.options.db) throw new Error('prepare-db: refusing Redis database 0; use a separate one (e.g. /14)');
  await redis.flushdb();
} finally {
  redis.disconnect();
}
