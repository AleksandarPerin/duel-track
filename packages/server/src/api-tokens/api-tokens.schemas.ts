import { z } from 'zod';
import { nameField } from '../validation';

export const CreateApiTokenSchema = z.object({
  label: nameField(100),
});
export type CreateApiTokenInput = z.infer<typeof CreateApiTokenSchema>;
