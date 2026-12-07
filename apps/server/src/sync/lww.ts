import type { SyncMutation, SyncMutationResult } from '@workouts/shared';
import { eq } from 'drizzle-orm';
import type { exercises, routineFolders, routines, workouts } from '../db/schema.js';
import type { DbOrTx } from './exercises-handler.js';

/** Tables synced with Last-Write-Wins and sticky soft-delete tombstones. */
export type LwwTable = typeof exercises | typeof routineFolders | typeof routines | typeof workouts;

type ManagedColumn = 'id' | 'userId' | 'updatedAt' | 'syncedAt' | 'deletedAt';

/** Entity columns a handler writes on upsert; identity and sync timestamps are owned by LWW. */
export type LwwValues<T extends LwwTable> = Omit<T['$inferInsert'], ManagedColumn>;

export type LwwUpsertOutcome<T extends LwwTable> =
  | { reject: string }
  | {
      /** Written on both insert and update. */
      values: LwwValues<T>;
      /** Extra columns written only when the row is first inserted. */
      insertOnly?: Partial<LwwValues<T>>;
    };

export interface ApplyLwwMutationOptions<T extends LwwTable> {
  table: T;
  userId: string;
  mutation: SyncMutation;
  serverNow: Date;
  /**
   * Checked against an existing row before the ownership check.
   * Return a rejection reason to refuse the mutation outright.
   */
  guard?: (existing: T['$inferSelect']) => string | null;
  /**
   * Called only after the upsert has won LWW. Parses the payload and resolves references;
   * returns the entity columns to write, or a rejection reason.
   */
  upsert: (payload: unknown) => Promise<LwwUpsertOutcome<T>>;
}

/**
 * Applies one sync mutation to an LWW entity row inside the caller's transaction.
 *
 * Order: lock row -> guard -> foreign owner (FORBIDDEN) -> tombstones never revive
 * (upsert: TOMBSTONE_DELETED, repeated delete: applied) -> LWW (older is stale; on a tie an
 * upsert is stale and a delete wins) -> delete of a missing row is applied -> tombstone or
 * upsert write.
 *
 * `clientUpdatedAt` is clamped to `serverNow` before it is compared or stored.
 */
export async function applyLwwMutation<T extends LwwTable>(
  tx: DbOrTx,
  options: ApplyLwwMutationOptions<T>,
): Promise<SyncMutationResult> {
  const { userId, mutation, serverNow, guard, upsert } = options;
  // The union of table types defeats drizzle's overloads; the interface stays typed per table.
  const table = options.table as unknown as typeof workouts;
  const result = (
    status: SyncMutationResult['status'],
    reason?: string,
  ): SyncMutationResult => ({
    mutationId: mutation.id,
    entityType: mutation.entityType,
    entityId: mutation.entityId,
    status,
    ...(reason === undefined ? {} : { reason }),
  });

  // Never trust a client clock ahead of ours: a fast clock would otherwise win LWW forever.
  const clientUpdatedAt = new Date(
    Math.min(new Date(mutation.clientUpdatedAt).getTime(), serverNow.getTime()),
  );
  const [existing] = await tx
    .select()
    .from(table)
    .where(eq(table.id, mutation.entityId))
    .for('update')
    .limit(1);

  if (existing) {
    const guardReason = guard?.(existing as T['$inferSelect']) ?? null;
    if (guardReason !== null) return result('rejected', guardReason);

    if (existing.userId !== userId) return result('rejected', 'FORBIDDEN');

    // Soft-delete tombstone is sticky: deleted items never resurrect.
    if (existing.deletedAt !== null) {
      return mutation.operation === 'upsert'
        ? result('stale_ignored', 'TOMBSTONE_DELETED')
        : result('applied');
    }

    const existingMs = existing.updatedAt.getTime();
    const incomingMs = clientUpdatedAt.getTime();
    if (incomingMs < existingMs || (incomingMs === existingMs && mutation.operation === 'upsert')) {
      return result('stale_ignored', 'STALE_TIMESTAMP');
    }
  }

  if (mutation.operation === 'delete') {
    // Never existed on server (e.g. created and deleted offline before syncing).
    if (!existing) return result('applied');

    await tx
      .update(table)
      .set({ updatedAt: clientUpdatedAt, syncedAt: serverNow, deletedAt: clientUpdatedAt })
      .where(eq(table.id, mutation.entityId));
    return result('applied');
  }

  const outcome = await upsert(mutation.payload);
  if ('reject' in outcome) return result('rejected', outcome.reject);

  if (!existing) {
    await tx.insert(table).values({
      id: mutation.entityId,
      userId,
      ...(outcome.insertOnly as object),
      ...(outcome.values as object),
      updatedAt: clientUpdatedAt,
      syncedAt: serverNow,
      deletedAt: null,
    } as typeof workouts.$inferInsert);
  } else {
    await tx
      .update(table)
      .set({
        ...(outcome.values as object),
        updatedAt: clientUpdatedAt,
        syncedAt: serverNow,
      })
      .where(eq(table.id, mutation.entityId));
  }

  return result('applied');
}
