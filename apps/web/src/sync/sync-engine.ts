import type { SyncMutation } from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useSyncExternalStore } from 'react';
import {
  clearLocalDatabase,
  ensureDbUser,
  getSyncMeta,
  setSyncMeta,
  workoutsDb,
} from '@/db/workouts-db';
import { ApiClientError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error';

export interface SyncStatusSnapshot {
  state: SyncState;
  lastSyncedAt: string | null;
  lastError: string | null;
}

class SyncEngine {
  private activeUserId: string | null = null;
  private syncing = false;
  private pendingFollowUp = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAttempt = 0;
  private listeners = new Set<() => void>();

  private snapshot: SyncStatusSnapshot = {
    state: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle',
    lastSyncedAt: null,
    lastError: null,
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SyncStatusSnapshot => this.snapshot;

  private updateSnapshot(partial: Partial<SyncStatusSnapshot>) {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const listener of this.listeners) {
      listener();
    }
  }

  async setUser(userId: string | null): Promise<void> {
    this.clearTimers();

    if (!userId) {
      this.activeUserId = null;
      this.updateSnapshot({
        state: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle',
        lastSyncedAt: null,
        lastError: null,
      });
      return;
    }

    this.activeUserId = userId;
    await ensureDbUser(userId);
    const lastSyncedAt = await getSyncMeta('lastSyncedAt');
    this.updateSnapshot({ lastSyncedAt });

    void this.syncNow();
  }

  async handleSignOut(): Promise<void> {
    this.clearTimers();
    this.activeUserId = null;
    await clearLocalDatabase();
    this.updateSnapshot({
      state: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'idle',
      lastSyncedAt: null,
      lastError: null,
    });
  }

  markOffline(): void {
    this.clearTimers();
    this.updateSnapshot({ state: 'offline', lastError: null });
  }

  scheduleSync(delayMs = 200): void {
    if (!this.activeUserId) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.updateSnapshot({ state: 'offline' });
      return;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, delayMs);
  }

  async syncNow(): Promise<void> {
    const userId = this.activeUserId;
    if (!userId) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.updateSnapshot({ state: 'offline', lastError: null });
      return;
    }

    if (this.syncing) {
      this.pendingFollowUp = true;
      return;
    }

    this.syncing = true;
    this.clearTimers();
    this.updateSnapshot({ state: 'syncing', lastError: null });

    try {
      const [lastSyncedAt, queued] = await Promise.all([
        getSyncMeta('lastSyncedAt'),
        workoutsDb.outbox.orderBy('createdAt').toArray(),
      ]);

      const mutations: SyncMutation[] = queued.map((item) => ({
        id: item.id,
        entityType: item.entityType,
        entityId: item.entityId,
        operation: item.operation,
        payload: item.payload,
        clientUpdatedAt: item.clientUpdatedAt,
      }));

      const response = await api.sync({
        lastSyncedAt,
        mutations,
      });

      // Guard against user switching/signing out while request was in flight
      if (this.activeUserId !== userId) {
        return;
      }

      const pushedIds = queued.map((q) => q.id);

      await workoutsDb.transaction(
        'rw',
        [
          workoutsDb.exercises,
          workoutsDb.routineFolders,
          workoutsDb.routines,
          workoutsDb.workouts,
          workoutsDb.userPreferences,
          workoutsDb.outbox,
          workoutsDb.syncMeta,
        ],
        async () => {
          if (pushedIds.length > 0) {
            await workoutsDb.outbox.bulkDelete(pushedIds);
          }

          // Check any new outbox items created while the sync request was in flight
          const remainingOutbox = await workoutsDb.outbox.toArray();
          const inFlightEntityIds = new Set(remainingOutbox.map((m) => m.entityId));

          const exercisesToPut = response.changes.exercises.filter(
            (ex) => !inFlightEntityIds.has(ex.id),
          );
          if (exercisesToPut.length > 0) {
            await workoutsDb.exercises.bulkPut(exercisesToPut);
          }

          const foldersToPut = response.changes.routineFolders.filter(
            (folder) => !inFlightEntityIds.has(folder.id),
          );
          if (foldersToPut.length > 0) {
            await workoutsDb.routineFolders.bulkPut(foldersToPut);
          }

          const routinesToPut = response.changes.routines.filter(
            (routine) => !inFlightEntityIds.has(routine.id),
          );
          if (routinesToPut.length > 0) {
            await workoutsDb.routines.bulkPut(routinesToPut);
          }

          const workoutsToPut = response.changes.workouts.filter(
            (workout) => !inFlightEntityIds.has(workout.id),
          );
          if (workoutsToPut.length > 0) {
            await workoutsDb.workouts.bulkPut(workoutsToPut);
          }

          const preferencesToPut = (response.changes.userPreferences ?? []).filter(
            (pref) => !inFlightEntityIds.has(pref.id),
          );
          if (preferencesToPut.length > 0) {
            await workoutsDb.userPreferences.bulkPut(preferencesToPut);
          }

          await setSyncMeta('lastSyncedAt', response.serverTime);
        },
      );

      this.retryAttempt = 0;
      this.updateSnapshot({
        state: 'idle',
        lastSyncedAt: response.serverTime,
        lastError: null,
      });
    } catch (err) {
      const isOffline =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        (err instanceof TypeError && !(err instanceof ApiClientError));

      if (isOffline) {
        this.updateSnapshot({ state: 'offline', lastError: null });
      } else {
        const message = err instanceof Error ? err.message : 'Sync failed';
        this.updateSnapshot({ state: 'error', lastError: message });
        this.scheduleRetry();
      }
    } finally {
      this.syncing = false;
      if (this.pendingFollowUp) {
        this.pendingFollowUp = false;
        void this.syncNow();
      }
    }
  }

  private scheduleRetry(): void {
    if (!this.activeUserId) return;
    const delayMs = Math.min(30_000, 1_000 * 2 ** this.retryAttempt);
    this.retryAttempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.syncNow();
    }, delayMs);
  }

  private clearTimers(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }
}

export const syncEngine = new SyncEngine();

export function useSyncStatus() {
  const snapshot = useSyncExternalStore(syncEngine.subscribe, syncEngine.getSnapshot);
  const pendingCount = useLiveQuery(() => workoutsDb.outbox.count(), [], 0);

  return {
    ...snapshot,
    pendingCount,
    syncNow: () => syncEngine.syncNow(),
  };
}

export function SyncLifecycleBridge() {
  const { user } = useAuth();

  useEffect(() => {
    void syncEngine.setUser(user?.id ?? null);
  }, [user?.id]);

  useEffect(() => {
    const onOnline = () => {
      void syncEngine.syncNow();
    };
    const onOffline = () => {
      syncEngine.markOffline();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void syncEngine.syncNow();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    const interval = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') {
        void syncEngine.syncNow();
      }
    }, 30_000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(interval);
    };
  }, []);

  return null;
}
