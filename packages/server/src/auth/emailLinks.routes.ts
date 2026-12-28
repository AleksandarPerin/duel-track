import { z } from 'zod';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../errors/AppError';
import { AUTH_IP_RATE_LIMIT, sendRateLimited } from '../middleware/rateLimits';
import { ConfirmEmailSchema, EmailSchema, ResetPasswordSchema, TokenSchema } from './auth.schemas';
import { createEmailLimit, sendTooManyEmails } from './emailLimits';
import { confirmationOwner, confirmEmail, resendConfirmation, resetPassword, sendPasswordReset } from './emailLinks.service';
import { createPasswordCheck } from './passwordCheck';

// The links DuelTrack sends by email: confirming an address, and choosing a
// new password.
export const emailLinkRoutes: FastifyPluginAsync = async (fastify) => {
  const config = { rateLimit: AUTH_IP_RATE_LIMIT };
  const emailLimit = createEmailLimit(fastify);
  const checkPassword = createPasswordCheck(fastify);

  // Emails promised but not sent yet: a stopping server finishes them.
  const sending = new Set<Promise<void>>();
  fastify.addHook('onClose', async () => { await Promise.all(sending); });

  // Same answer, just as fast, whether or not the address has an account.
  const sendsEmail = (send: (email: string) => Promise<void>) => async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = EmailSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: z.flattenError(parsed.error) });
    }
    const wait = await emailLimit(request, parsed.data.email);
    if (wait !== null) return sendTooManyEmails(reply, wait);
    const sent = send(parsed.data.email)
      .catch((err: unknown) => request.log.error(err))
      .finally(() => sending.delete(sent));
    sending.add(sent);
    return reply.code(202).send({ ok: true });
  };
  fastify.post('/confirm-email/resend', { config }, sendsEmail(resendConfirmation));
  fastify.post('/forgot-password', { config }, sendsEmail(sendPasswordReset));

  const refuse = (reply: FastifyReply, err: unknown) => {
    const code = err instanceof AppError ? err.code : null;
    if (code === 'LINK_INVALID') return reply.code(400).send({ error: code });
    if (code === 'INVALID_CREDENTIALS') return reply.code(401).send({ error: code });
    if (code === 'SERVER_BUSY') return reply.code(503).header('retry-after', 5).send({ error: code });
    throw err;
  };

  // Needs the password too. Otherwise someone could create an account with
  // another person's address, and that person's tap would activate it.
  fastify.post('/confirm-email', { config }, async (request, reply) => {
    if (!TokenSchema.safeParse(request.body).success) return reply.code(400).send({ error: 'LINK_INVALID' });
    const parsed = ConfirmEmailSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(401).send({ error: 'INVALID_CREDENTIALS' });
    const { token, password } = parsed.data;
    try {
      const { email } = await confirmationOwner(token);
      const { retryAfter } = await checkPassword(request, email, password);
      if (retryAfter !== undefined) return sendRateLimited(reply, retryAfter);
      await confirmEmail(token);
      return reply.send({ email });
    } catch (err) {
      return refuse(reply, err);
    }
  });

  fastify.post('/reset-password', { config }, async (request, reply) => {
    if (!TokenSchema.safeParse(request.body).success) return reply.code(400).send({ error: 'LINK_INVALID' });
    const parsed = ResetPasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: z.flattenError(parsed.error) });
    }
    try {
      await resetPassword(parsed.data.token, parsed.data.password);
    } catch (err) {
      return refuse(reply, err);
    }
    return reply.send({ ok: true });
  });
};
