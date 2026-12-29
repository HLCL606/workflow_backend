import { z } from 'zod';
import { allowedProviders } from './provider-catalog.js';

export { allowedProviders };

export const providerSchema = z.enum(allowedProviders);
export type ProviderName = z.infer<typeof providerSchema>;

export const saveCredentialSchema = z.object({
  apiKey: z.string().trim().min(8, 'API Key 太短').max(256, 'API Key 太长'),
});
export type SaveCredentialInput = z.infer<typeof saveCredentialSchema>;
