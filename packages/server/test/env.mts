import { tmpdir } from 'node:os';
import path from 'node:path';

// Environment for integration tests. Defaults point at the docker-compose
// Postgres and Redis; TEST_DATABASE_URL / TEST_REDIS_URL override them (CI).
// The database name must end in "_test": resetDb() refuses anything else.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://dueltrack:dueltrack_dev@localhost:5432/dueltrack_test';

// Emails sent by the tests, one JSON object per line.
const EMAIL_OUTBOX = path.join(tmpdir(), `dueltrack-outbox-${process.pid}.jsonl`);

export const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15',
  JWT_SECRET: 'integration-test-access-secret-not-for-production',
  JWT_REFRESH_SECRET: 'integration-test-refresh-secret-not-for-production',
  CORS_ORIGIN: 'http://localhost:5173',
  EMAIL_OUTBOX,
  // Every test's users share one IP address; a test that needs
  // the real limit sets its own.
  AUTH_IP_RATE_LIMIT_MAX: '1000',
  IP_RATE_LIMIT_MAX: '100000',
  EMAIL_IP_HOUR_MAX: '1000',
  EMAIL_IP_DAY_MAX: '1000',
};
