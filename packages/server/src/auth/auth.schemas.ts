import { z } from 'zod';
import { nameField } from '../validation';

const COMMON_WEAK_PASSWORDS = new Set([
  'password', 'password1', '12345678', '123456789', 'qwerty123',
  'iloveyou', 'admin123', 'letmein1', 'welcome1', 'monkey123',
  'sunshine', 'princess', 'football', 'baseball', 'abc12345',
]);

const newPassword = z
  .string()
  .min(8)
  .max(128)
  .refine(
    (p) => !COMMON_WEAK_PASSWORDS.has(p.toLowerCase()),
    'Password is too common',
  );

const email = z.string().email().max(255).toLowerCase();

export const RegisterSchema = z.object({
  email,
  display_name: nameField(100)
    .transform((s) => s.normalize('NFC')),
  password: newPassword,
});

export const LoginSchema = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(1).max(128),
});

export const EmailSchema = z.object({ email });
export const TokenSchema = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) });
// Any other password can't be right; see LoginSchema.
export const ConfirmEmailSchema = TokenSchema.extend({ password: z.string().max(128) });
export const ResetPasswordSchema = TokenSchema.extend({ password: newPassword });

export type RegisterInput = z.infer<typeof RegisterSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
