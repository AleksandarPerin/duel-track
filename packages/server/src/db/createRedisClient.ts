import Redis, { type RedisOptions } from 'ioredis';

const url = process.env.REDIS_URL;

if (!url) {
  throw new Error('REDIS_URL environment variable is required');
}

// Factory so every Redis client shares the same base config (timeouts,
// SSL) without duplicating it. `overrides` lets a caller with different
// needs (e.g. a long-lived pub/sub subscriber, which should queue commands
// through a reconnect rather than give up after a few retries) tweak
// specific options without duplicating the rest.
export function createRedisClient(overrides: RedisOptions = {}): Redis {
  return new Redis(url!, {
    lazyConnect: true,
    maxRetriesPerRequest: 3,
    connectTimeout: 3_000,
    commandTimeout: 5_000,
    enableReadyCheck: true,
    ...overrides,
  });
}

// quit() waits for an answer, which never comes while Redis is unreachable.
export async function closeRedisClient(client: Redis): Promise<void> {
  if (client.status === 'ready') await client.quit();
  else client.disconnect();
}
