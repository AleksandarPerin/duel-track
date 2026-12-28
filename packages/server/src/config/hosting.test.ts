import { describe, expect, it } from 'vitest';
import { allowedOrigins, databaseSsl } from './hosting';

describe('allowedOrigins', () => {
  it.each([
    [{ CORS_ORIGIN: 'https://a.test, https://b.test/', RENDER_EXTERNAL_URL: 'https://c.test' }, ['https://a.test', 'https://b.test']],
    [{ RENDER_EXTERNAL_URL: 'https://dueltrack.onrender.com' }, ['https://dueltrack.onrender.com']],
    [{ NODE_ENV: 'development' }, ['http://localhost:5173']],
  ])('%j → %j', (env, origins) => {
    expect(allowedOrigins(env)).toEqual(origins);
  });

  it('refuses to start without one outside development', () => {
    expect(() => allowedOrigins({ NODE_ENV: 'production' })).toThrow(/CORS_ORIGIN/);
  });
});

describe('databaseSsl', () => {
  it.each([
    [{ NODE_ENV: 'production' }, { rejectUnauthorized: true }],
    [{ NODE_ENV: 'production', DATABASE_SSL: 'true' }, { rejectUnauthorized: true }],
    // Render's internal connections: encrypted, with a self-signed certificate.
    [{ NODE_ENV: 'production', DATABASE_SSL: 'no-verify' }, { rejectUnauthorized: false }],
    [{ NODE_ENV: 'development', DATABASE_SSL: 'true' }, { rejectUnauthorized: false }],
    [{ NODE_ENV: 'development' }, false],
  ])('%j → %j', (env, ssl) => {
    expect(databaseSsl(env)).toEqual(ssl);
  });

  it('refuses a value it does not know, instead of guessing', () => {
    expect(() => databaseSsl({ NODE_ENV: 'production', DATABASE_SSL: 'off' })).toThrow(/DATABASE_SSL/);
  });
});
