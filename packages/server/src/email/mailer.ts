import { appendFile } from 'node:fs/promises';

export interface Email {
  to: string;
  subject: string;
  text: string; // plain text: nothing to track, and links arrive unchanged
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

// https://developers.brevo.com/reference/send-transac-email
function brevo(apiKey: string, from: string): Mailer {
  return {
    async send({ to, subject, text }) {
      const res = await fetch(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: 'DuelTrack', email: from }, to: [{ email: to }], subject, textContent: text }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) return;
      const { code, message } = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
      throw new Error(`Brevo refused an email: ${res.status} ${code ?? ''}: ${message ?? ''}`);
    },
  };
}

// Brevo when it is configured, as production must be. Otherwise emails are
// appended to the file EMAIL_OUTBOX (tests) or printed (development).
export function createMailer(env: Record<string, string | undefined>): Mailer {
  if (env.BREVO_API_KEY && env.EMAIL_FROM) return brevo(env.BREVO_API_KEY, env.EMAIL_FROM);
  if (env.NODE_ENV === 'production') {
    throw new Error('BREVO_API_KEY and EMAIL_FROM must be set in production');
  }
  const outbox = env.EMAIL_OUTBOX;
  return {
    async send(email) {
      if (outbox) await appendFile(outbox, `${JSON.stringify(email)}\n`);
      else console.log(`Email to ${email.to}: ${email.subject}\n\n${email.text}\n`);
    },
  };
}

export const mailer = createMailer(process.env);
