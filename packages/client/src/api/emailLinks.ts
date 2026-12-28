import { apiRequest } from './client';

// Confirming an email address and choosing a new password, both through a
// link sent by email. Nobody is signed in here, so a 401 redirect is wrong.
const post = <T = { ok: true }>(path: string, body: unknown) =>
  apiRequest<T>(`/auth/${path}`, { method: 'POST', body, skipAuthRedirect: true });

export const resendConfirmation = (email: string) => post('confirm-email/resend', { email });
export const confirmEmail = (token: string, password: string) => post<{ email: string }>('confirm-email', { token, password });
export const requestPasswordReset = (email: string) => post('forgot-password', { email });
export const resetPassword = (token: string, password: string) => post('reset-password', { token, password });

// The secret part of the link, after the #: browsers never send it anywhere.
export const linkToken = () => window.location.hash.slice(1);
