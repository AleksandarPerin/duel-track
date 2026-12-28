import { expect, it } from 'vitest';
import { createTestApp, emailsTo, resetDb, Session, expectStatus } from '../../test/harness';

// A deploy right after someone was told "Sent" must not lose the email.
it('sends the emails already promised before the server stops', async () => {
  const app = await createTestApp();
  await resetDb();
  const email = 'ana@example.test';
  const visitor = new Session(app);
  expectStatus(await visitor.post('/api/auth/register', { email, display_name: 'Ana', password: 'correct-horse-battery-9' }), 201, 'register');
  expectStatus(await visitor.post('/api/auth/forgot-password', { email }), 202, 'forgot');
  await app.close();
  expect(emailsTo(email)).toHaveLength(2);
});
