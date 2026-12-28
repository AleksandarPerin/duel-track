import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { resetDb } from '../test/harness';
import { pool } from './db/pool';

const PORT = 3177;
const TOKEN = 'ab'.repeat(32);

// The real process, as the host starts and stops it.
async function withServer(env: Record<string, string>, use: (s: { log: () => string; stop: () => Promise<unknown[]> }) => Promise<void>) {
  const server = spawn(process.execPath, ['--import', 'tsx', path.resolve(import.meta.dirname, 'index.ts')], {
    env: { ...process.env, PORT: String(PORT), LOG_LEVEL: 'info', ...env },
    cwd: path.resolve(import.meta.dirname, '..'),
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  try {
    await expect.poll(() => log, { timeout: 15_000 }).toContain('Server listening');
    await use({
      log: () => log,
      stop: () => {
        const exited = once(server, 'exit');
        server.kill('SIGTERM');
        return exited;
      },
    });
  } finally {
    server.kill('SIGKILL');
  }
}

describe('the server process', () => {
  beforeEach(resetDb);
  afterAll(() => pool.end());

  it('clears out old unconfirmed accounts when it starts', async () => {
    await pool.query(`INSERT INTO users (email, display_name, created_at) VALUES ('old@example.test', 'Old', '2020-01-01')`);
    await withServer({}, async () => {
      await expect.poll(async () => (await pool.query(`SELECT 1 FROM users WHERE email = 'old@example.test'`)).rowCount).toBe(0);
    });
  });

  // A deploy sends SIGTERM to the old server. It has to finish and exit by
  // itself, also while phones keep connections open or have lost theirs.
  it('exits cleanly and soon on SIGTERM, with live and dead connections', async () => {
    await withServer({}, async ({ stop }) => {
      expect((await fetch(`http://127.0.0.1:${PORT}/health`)).status).toBe(200); // keep-alive
      const { rows: [t] } = await pool.query<{ id: string }>(
        `WITH u AS (INSERT INTO users (email, display_name) VALUES ('stop@example.test', 'TO') RETURNING id)
         INSERT INTO tournaments (organizer_id, name, format, rel_level, total_rounds, status)
         SELECT id, 'Cup', 'modern', 'regular', 3, 'in_progress' FROM u RETURNING id`,
      );
      const url = `/api/public/tournaments/${t!.id}/ws`;
      const socket = new WebSocket(`ws://127.0.0.1:${PORT}${url}`);
      await once(socket, 'open');
      // Upgrades, and then never answers again: a phone out of range.
      const dead = net.connect(PORT, '127.0.0.1');
      dead.on('error', () => {});
      dead.write(`GET ${url} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
      expect(String((await once(dead, 'data'))[0])).toContain('101');
      await new Promise((resolve) => setTimeout(resolve, 300)); // past the server's own checks
      expect(socket.readyState).toBe(WebSocket.OPEN);

      const started = Date.now();
      expect(await stop()).toEqual([0, null]);
      expect(Date.now() - started).toBeLessThan(6_000);
      dead.destroy();
    });
  });

  // Nothing listens on port 1: the server runs without Redis.
  it('also exits cleanly when Redis is gone', async () => {
    await withServer({ REDIS_URL: 'redis://127.0.0.1:1' }, async ({ stop }) => {
      const started = Date.now();
      expect(await stop()).toEqual([0, null]);
      expect(Date.now() - started).toBeLessThan(6_000);
    });
  });

  // Whoever has the token can sign up, so it is a secret (see webApp.ts).
  it('keeps sign-up tokens and query strings out of its log', async () => {
    await withServer({}, async ({ log }) => {
      for (const url of [`/register/${TOKEN}`, `/api/public/register/${TOKEN}`, `/login?redirect=%2Fregister%2F${TOKEN}`]) {
        await fetch(`http://127.0.0.1:${PORT}${url}`);
      }
      // Email links: the token comes after the # or in the body.
      for (const page of ['confirm-email', 'reset-password']) {
        await fetch(`http://127.0.0.1:${PORT}/api/auth/${page}`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: TOKEN, password: 'long-enough-1' }),
        });
      }
      await expect.poll(log).toContain('"url":"/login"');
      expect(log()).toContain('"url":"/api/public/register/[token]"');
      expect(log()).not.toContain(TOKEN);
    });
  });
});
