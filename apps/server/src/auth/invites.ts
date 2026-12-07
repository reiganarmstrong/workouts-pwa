import type { InviteStatus, InviteSummary } from '@workouts/shared';
import type { InviteRow } from '../db/schema.js';

export function computeInviteStatus(row: InviteRow, now: Date): InviteStatus {
  if (row.usedAt !== null) {
    return 'used';
  }
  if (row.revokedAt !== null) {
    return 'revoked';
  }
  if (row.expiresAt.getTime() <= now.getTime()) {
    return 'expired';
  }
  return 'active';
}

export function serializeInvite(
  row: InviteRow,
  now: Date,
  rawToken: string | null = null,
): InviteSummary {
  return {
    id: row.id,
    token: rawToken,
    tokenHint: row.tokenHint,
    createdByUserId: row.createdByUserId,
    usedByUserId: row.usedByUserId,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    usedAt: row.usedAt ? row.usedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    status: computeInviteStatus(row, now),
  };
}
