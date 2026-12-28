import { z } from 'zod';
import { nameField } from '../validation';

// Body for POST /api/public/register/:token. An authenticated caller
// registering themselves sends no guest_name (their identity comes from the
// session); with one, that person is registered as a guest. An anonymous
// caller must supply it. The route handler decides which applies
// based on whether optionalAuthenticate populated request.user, so both
// shapes have to validate — the route rejects a guest submission missing
// guest_name itself rather than via a discriminated union, since the schema
// alone can't see request.user.
export const SubmitRegistrationSchema = z.object({
  guest_name: nameField(100)
    .transform((s) => s.normalize('NFC'))
    .optional(),
  guest_email: z.string().email().max(255).toLowerCase().optional(),
  // One per guest form, reused across its retries (see the
  // registration_idempotency_key migration). Optional for older clients.
  idempotency_key: z.string().uuid().optional(),
}).strict();

export const DecideRegistrationSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
}).strict();

export type SubmitRegistrationInput = z.infer<typeof SubmitRegistrationSchema>;
export type DecideRegistrationInput = z.infer<typeof DecideRegistrationSchema>;
