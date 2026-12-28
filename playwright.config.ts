import { defineConfig } from '@playwright/test';

// End-to-end tests: the real API server (tsx, as in `npm run dev`) against its
// own database, and the production client build served by `vite preview`,
// whose /api proxy points at that server. Every test runs on a 375px-wide
// touch screen: a judge's or organizer's phone at the venue.
//
// Databases: E2E_DATABASE_URL / E2E_REDIS_URL override the docker-compose
// defaults (CI). packages/server/test/prepareE2eDb.mts empties both before the server starts.

const API_PORT = 3100;
const WEB_PORT = 4173;
const databaseUrl =
  process.env.E2E_DATABASE_URL ?? 'postgres://dueltrack:dueltrack_dev@localhost:5432/dueltrack_e2e_test';
const redisUrl = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/14';

export default defineConfig({
  testDir: 'tests/e2e',
  // Tests share one server and database; each creates its own users, so they
  // may run in parallel, but CI keeps one worker for steadier timings.
  workers: process.env.CI ? 1 : undefined,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    browserName: 'chromium',
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'tsx packages/server/test/prepareE2eDb.mts && tsx packages/server/src/index.ts',
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      // Server warnings and errors (LOG_LEVEL below) appear in the test output.
      stdout: 'pipe',
      env: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'warn',
        PORT: String(API_PORT),
        DATABASE_URL: databaseUrl,
        REDIS_URL: redisUrl,
        JWT_SECRET: 'e2e-access-secret-not-for-production',
        JWT_REFRESH_SECRET: 'e2e-refresh-secret-not-for-production',
        CORS_ORIGIN: `http://localhost:${WEB_PORT}`,
        // Tests sign up and sign in many times a minute from one IP.
        AUTH_RATE_LIMIT_MAX: '1000',
        // Tests arrange tournaments and players through the API from one IP;
        // the production default (60/min) made the suite fail once it grew.
        TOURNAMENT_RATE_LIMIT_MAX: '1000',
        PAIRING_RATE_LIMIT_MAX: '1000',
      },
    },
    {
      command: `npm run build -w @dueltrack/client && npm exec -w @dueltrack/client -- vite preview --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { VITE_API_URL: `http://localhost:${API_PORT}` },
    },
  ],
});
