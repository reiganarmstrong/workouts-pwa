import { z } from 'zod';

export const inviteStatusSchema = z.enum(['active', 'used', 'expired', 'revoked']);
export type InviteStatus = z.infer<typeof inviteStatusSchema>;

export const createInviteRequestSchema = z.object({
  expiresInHours: z.number().int().min(1).max(720).default(24),
});
export type CreateInviteRequest = z.infer<typeof createInviteRequestSchema>;

export const inviteSummarySchema = z.object({
  id: z.string().uuid(),
  /** Raw token; only present in the create response (stored hashed server-side). */
  token: z.string().nullable(),
  /** Trailing characters of the token for display. */
  tokenHint: z.string(),
  createdByUserId: z.string().uuid(),
  usedByUserId: z.string().uuid().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  usedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  status: inviteStatusSchema,
});
export type InviteSummary = z.infer<typeof inviteSummarySchema>;

export const inviteResponseSchema = z.object({
  invite: inviteSummarySchema,
});
export type InviteResponse = z.infer<typeof inviteResponseSchema>;

export const inviteListResponseSchema = z.object({
  invites: z.array(inviteSummarySchema),
});
export type InviteListResponse = z.infer<typeof inviteListResponseSchema>;

export const inviteValidationResponseSchema = z.object({
  valid: z.boolean(),
  status: z.union([inviteStatusSchema, z.literal('not_found')]),
  expiresAt: z.string().nullable(),
});
export type InviteValidationResponse = z.infer<typeof inviteValidationResponseSchema>;
