import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMailer } from './mailer';

const BREVO = { NODE_ENV: 'production', BREVO_API_KEY: 'key-1', EMAIL_FROM: 'to@example.test' };
const EMAIL = { to: 'ann@example.test', subject: 'Hi', text: 'Hello' };

describe('createMailer', () => {
  afterEach(() => vi.unstubAllGlobals());

  // https://developers.brevo.com/reference/send-transac-email
  it('sends through Brevo', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"messageId":"1"}', { status: 201 }));
    vi.stubGlobal('fetch', fetch);
    await createMailer(BREVO).send(EMAIL);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init).toMatchObject({ method: 'POST', headers: { 'api-key': 'key-1', 'content-type': 'application/json' } });
    expect(JSON.parse(init.body as string)).toEqual({
      sender: { name: 'DuelTrack', email: 'to@example.test' }, to: [{ email: 'ann@example.test' }], subject: 'Hi', textContent: 'Hello',
    });
  });

  it('fails with Brevo’s reason, without the key or the recipient', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"code":"unauthorized","message":"Key not found"}', { status: 401 }));
    const err = await createMailer(BREVO).send(EMAIL).catch((e: Error) => e);
    expect(String(err)).toContain('401 unauthorized: Key not found');
    expect(String(err)).not.toMatch(/key-1|ann@/);
  });

  it.each([{ BREVO_API_KEY: '' }, { EMAIL_FROM: '' }])('refuses to start in production without %j', (missing) => {
    expect(() => createMailer({ ...BREVO, ...missing })).toThrow(/BREVO_API_KEY and EMAIL_FROM/);
  });

  it('never writes emails to a file in production', () => {
    expect(() => createMailer({ NODE_ENV: 'production', EMAIL_OUTBOX: '/tmp/x' })).toThrow();
  });
});
