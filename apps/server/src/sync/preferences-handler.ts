import {
  normalizePlateInventory,
  userPreferencesUpsertPayloadSchema,
  type SyncMutation,
  type SyncMutationResult,
  type UserPreferences,
} from '@workouts/shared';
import { and, eq, gt } from 'drizzle-orm';
import { userPreferences, type UserPreferencesRow } from '../db/schema.js';
import type { DbOrTx } from './exercises-handler.js';

export function serializeUserPreferences(row: UserPreferencesRow): UserPreferences {
  return {
    id: row.userId,
    userId: row.userId,
    defaultUnit: row.defaultUnit,
    defaultRestTimerSeconds: row.defaultRestTimerSeconds,
    barWeightLb: row.barWeightLb,
    barWeightKg: row.barWeightKg,
    platesLb: row.platesLb ?? [],
    platesKg: row.platesKg ?? [],
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: null,
  };
}

export async function applyUserPreferencesMutation(
  tx: DbOrTx,
  userId: string,
  mutation: SyncMutation,
  serverNow: Date,
): Promise<SyncMutationResult> {
  if (mutation.entityId !== userId) {
    return {
      mutationId: mutation.id,
      entityType: 'user_preferences',
      entityId: mutation.entityId,
      status: 'rejected',
      reason: 'FORBIDDEN',
    };
  }

  if (mutation.operation === 'delete') {
    return {
      mutationId: mutation.id,
      entityType: 'user_preferences',
      entityId: mutation.entityId,
      status: 'rejected',
      reason: 'UNSUPPORTED_OPERATION',
    };
  }

  const parsedPayload = userPreferencesUpsertPayloadSchema.safeParse(mutation.payload);
  if (!parsedPayload.success) {
    return {
      mutationId: mutation.id,
      entityType: 'user_preferences',
      entityId: mutation.entityId,
      status: 'rejected',
      reason: 'INVALID_PAYLOAD',
    };
  }

  const clientUpdatedAt = new Date(mutation.clientUpdatedAt);
  const [existing] = await tx
    .select()
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .for('update')
    .limit(1);

  if (existing) {
    const existingMs = existing.updatedAt.getTime();
    const incomingMs = clientUpdatedAt.getTime();
    if (incomingMs <= existingMs) {
      return {
        mutationId: mutation.id,
        entityType: 'user_preferences',
        entityId: mutation.entityId,
        status: 'stale_ignored',
        reason: 'STALE_TIMESTAMP',
      };
    }
  }

  const data = parsedPayload.data;
  const platesLb = normalizePlateInventory(data.platesLb);
  const platesKg = normalizePlateInventory(data.platesKg);

  if (!existing) {
    await tx.insert(userPreferences).values({
      userId,
      defaultUnit: data.defaultUnit,
      defaultRestTimerSeconds: data.defaultRestTimerSeconds,
      barWeightLb: data.barWeightLb,
      barWeightKg: data.barWeightKg,
      platesLb,
      platesKg,
      updatedAt: clientUpdatedAt,
      syncedAt: serverNow,
    });
  } else {
    await tx
      .update(userPreferences)
      .set({
        defaultUnit: data.defaultUnit,
        defaultRestTimerSeconds: data.defaultRestTimerSeconds,
        barWeightLb: data.barWeightLb,
        barWeightKg: data.barWeightKg,
        platesLb,
        platesKg,
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
      })
      .where(eq(userPreferences.userId, userId));
  }

  return {
    mutationId: mutation.id,
    entityType: 'user_preferences',
    entityId: mutation.entityId,
    status: 'applied',
  };
}

export async function pullUserPreferencesChanges(
  tx: DbOrTx,
  userId: string,
  since: Date | null,
): Promise<UserPreferences[]> {
  const whereClause = since
    ? and(eq(userPreferences.userId, userId), gt(userPreferences.syncedAt, since))
    : eq(userPreferences.userId, userId);

  const rows = await tx.select().from(userPreferences).where(whereClause).limit(1);
  return rows.map(serializeUserPreferences);
}
