import { createHash, randomBytes } from 'node:crypto';
import { pool } from '../db/pool';
import { allowedOrigins } from '../config/hosting';
import { mailer, type Email } from '../email/mailer';
import { AppError } from '../errors/AppError';
import { hashPassword } from './auth.service';
import { queuePasswordWork } from './passwordQueue';

type Purpose = 'confirm-email' | 'reset-password'; // also the page's address

const VALID_HOURS: Record<Purpose, number> = { 'confirm-email': 24, 'reset-password': 1 };

const EMAILS: Record<Purpose, (link: string) => Omit<Email, 'to'>> = {
  'confirm-email': (link) => ({
    subject: 'Confirm your email for DuelTrack',
    text: `Someone created a DuelTrack account with this email address.

If that was you, open this link to confirm the address. It works for 24 hours:

${link}

If it wasn't you, ignore this email. Without the link, the account can't be used.`,
  }),
  'reset-password': (link) => ({
    subject: 'Choose a new DuelTrack password',
    text: `Someone asked for a new password for your DuelTrack account.

If that was you, open this link to choose one. It works for 1 hour:

${link}

If it wasn't you, ignore this email. Your password stays the same.`,
  }),
};

const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');

async function sendLink(user: { id: string; email: string }, purpose: Purpose): Promise<void> {
  const token = randomBytes(32).toString('hex');
  await pool.query('DELETE FROM email_tokens WHERE expires_at < NOW()');
  await pool.query(
    `INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at)
     VALUES ($1, $2, $3, NOW() + make_interval(hours => $4))`,
    [sha256(token), user.id, purpose, VALID_HOURS[purpose]],
  );
  // After the #, so that the browser keeps the token out of requests and logs.
  const link = `${allowedOrigins(process.env)[0]!}/${purpose}#${token}`;
  await mailer.send({ to: user.email, ...EMAILS[purpose](link) });
}

export const sendConfirmation = (user: { id: string; email: string }) => sendLink(user, 'confirm-email');

// These two do nothing for an address they don't apply to. The caller must
// not tell, or anyone could find out who has an account.
export async function resendConfirmation(email: string): Promise<void> {
  const { rows: [user] } = await pool.query<{ id: string; email: string }>(
    'SELECT id, email FROM users WHERE email = $1 AND email_verified_at IS NULL', [email],
  );
  if (user) await sendLink(user, 'confirm-email');
}

export async function sendPasswordReset(email: string): Promise<void> {
  const { rows: [user] } = await pool.query<{ id: string; email: string }>(
    'SELECT id, email FROM users WHERE email = $1 AND deleted_at IS NULL', [email],
  );
  if (user) await sendLink(user, 'reset-password');
}

const linkInvalid = () => new AppError('LINK_INVALID', 'This link has expired or was already used');

// Whose address this link confirms.
export async function confirmationOwner(token: string): Promise<{ email: string }> {
  const { rows: [user] } = await pool.query<{ email: string }>(
    `SELECT users.email FROM email_tokens JOIN users ON users.id = user_id
     WHERE token_hash = $1 AND purpose = 'confirm-email' AND expires_at > NOW()`,
    [sha256(token)],
  );
  if (!user) throw linkInvalid();
  return user;
}

export async function confirmEmail(token: string): Promise<void> {
  const { rowCount } = await pool.query(
    `WITH used AS (
       DELETE FROM email_tokens
       WHERE token_hash = $1 AND purpose = 'confirm-email' AND expires_at > NOW()
       RETURNING user_id
     )
     UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW())
     FROM used WHERE users.id = used.user_id`,
    [sha256(token)],
  );
  if (rowCount === 0) throw linkInvalid();
}

// Also confirms the address, since only its owner gets the link, and ends
// every session and API token: whoever knew the old password is out.
export async function resetPassword(token: string, password: string): Promise<void> {
  const tokenHash = sha256(token);
  // Checked before the slow hashing, so that made-up links cost nothing.
  const { rowCount: valid } = await pool.query(
    `SELECT 1 FROM email_tokens WHERE token_hash = $1 AND purpose = 'reset-password' AND expires_at > NOW()`,
    [tokenHash],
  );
  if (!valid) throw linkInvalid();
  const passwordHash = await queuePasswordWork(() => hashPassword(password));
  // One statement: of two requests with the same link, only one succeeds. The
  // account's other links go too, whichever of them was used.
  const { rowCount } = await pool.query(
    `WITH used AS (
       DELETE FROM email_tokens
       WHERE token_hash = $1 AND purpose = 'reset-password' AND expires_at > NOW()
       RETURNING user_id
     ), others AS (
       DELETE FROM email_tokens USING used
       WHERE email_tokens.user_id = used.user_id AND token_hash <> $1
     ), revoked AS (
       UPDATE api_tokens SET revoked_at = NOW() FROM used
       WHERE organizer_id = used.user_id AND revoked_at IS NULL
     )
     UPDATE users
     SET password_hash = $2, token_version = token_version + 1, email_verified_at = COALESCE(email_verified_at, NOW())
     FROM used WHERE users.id = used.user_id`,
    [tokenHash, passwordHash],
  );
  if (rowCount === 0) throw linkInvalid();
}
