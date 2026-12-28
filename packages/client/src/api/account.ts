import { apiRequest } from './client';

export const getAccount = () => apiRequest<{ display_name: string; email: string }>('/account');
export const deleteAccount = (password: string) =>
  apiRequest<void>('/account', { method: 'DELETE', body: { password } });
