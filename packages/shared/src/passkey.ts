import { z } from 'zod';

export const passkeyDeviceTypeSchema = z.enum(['singleDevice', 'multiDevice']);
export type PasskeyDeviceType = z.infer<typeof passkeyDeviceTypeSchema>;

export const passkeyLabelSchema = z
  .string()
  .trim()
  .min(1, 'Passkey label cannot be empty')
  .max(64, 'Passkey label must be at most 64 characters');

export const passkeySummarySchema = z.object({
  id: z.string().uuid(),
  label: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  deviceType: passkeyDeviceTypeSchema,
  backedUp: z.boolean(),
});
export type PasskeySummary = z.infer<typeof passkeySummarySchema>;

export const passkeyResponseSchema = z.object({
  passkey: passkeySummarySchema,
});
export type PasskeyResponse = z.infer<typeof passkeyResponseSchema>;

export const passkeyListResponseSchema = z.object({
  passkeys: z.array(passkeySummarySchema),
});
export type PasskeyListResponse = z.infer<typeof passkeyListResponseSchema>;

export const passkeyRegisterOptionsResponseSchema = z.object({
  challengeId: z.string().uuid(),
  options: z.record(z.unknown()),
});
export type PasskeyRegisterOptionsResponse = z.infer<typeof passkeyRegisterOptionsResponseSchema>;

export const passkeyRegisterVerifyRequestSchema = z.object({
  challengeId: z.string().uuid(),
  label: passkeyLabelSchema.optional(),
  response: z.record(z.unknown()),
});
export type PasskeyRegisterVerifyRequest = z.infer<typeof passkeyRegisterVerifyRequestSchema>;

export const passkeyLoginOptionsRequestSchema = z.object({
  username: z.string().trim().toLowerCase().min(1).optional(),
});
export type PasskeyLoginOptionsRequest = z.infer<typeof passkeyLoginOptionsRequestSchema>;

export const passkeyLoginOptionsResponseSchema = z.object({
  challengeId: z.string().uuid(),
  options: z.record(z.unknown()),
});
export type PasskeyLoginOptionsResponse = z.infer<typeof passkeyLoginOptionsResponseSchema>;

export const passkeyLoginVerifyRequestSchema = z.object({
  challengeId: z.string().uuid(),
  response: z.record(z.unknown()),
});
export type PasskeyLoginVerifyRequest = z.infer<typeof passkeyLoginVerifyRequestSchema>;
