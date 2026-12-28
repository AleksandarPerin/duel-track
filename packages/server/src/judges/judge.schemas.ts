import { z } from 'zod';

// By the email address of their account (what a TO knows), or by its id.
export const AssignJudgeSchema = z.union([
  z.strictObject({ email: z.string().trim().toLowerCase().email().max(255) }),
  z.strictObject({ user_id: z.string().uuid() }),
]);

export type AssignJudgeInput = z.infer<typeof AssignJudgeSchema>;
