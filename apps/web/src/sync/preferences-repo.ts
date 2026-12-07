import {
  createDefaultUserPreferences,
  normalizePlateInventory,
  type UserPreferences,
  type UserPreferencesUpsertPayload,
} from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useMemo } from 'react';
import { workoutsDb } from '@/db/workouts-db';
import { useAuth } from '@/lib/auth';
import { syncEngine } from './sync-engine';

const FALLBACK_USER_ID = '00000000-0000-0000-0000-000000000000';

function nextTimestamp(previousIso?: string): string {
  const nowMs = Date.now();
  const prevMs = previousIso ? Date.parse(previousIso) : 0;
  return new Date(Math.max(nowMs, Number.isFinite(prevMs) ? prevMs + 1 : 0)).toISOString();
}

export async function getUserPreferences(userId: string): Promise<UserPreferences> {
  const stored = await workoutsDb.userPreferences.get(userId);
  return stored ?? createDefaultUserPreferences(userId);
}

export async function updateUserPreferences(
  userId: string,
  patch: Partial<UserPreferencesUpsertPayload>,
): Promise<UserPreferences> {
  const now = new Date().toISOString();

  const updated = await workoutsDb.transaction(
    'rw',
    [workoutsDb.userPreferences, workoutsDb.outbox],
    async () => {
      const existing = await workoutsDb.userPreferences.get(userId);
      const base = existing ?? createDefaultUserPreferences(userId);
      const updatedAt = nextTimestamp(existing?.updatedAt);

      const payload: UserPreferencesUpsertPayload = {
        defaultUnit: patch.defaultUnit ?? base.defaultUnit,
        defaultRestTimerSeconds: patch.defaultRestTimerSeconds ?? base.defaultRestTimerSeconds,
        barWeightLb: patch.barWeightLb ?? base.barWeightLb,
        barWeightKg: patch.barWeightKg ?? base.barWeightKg,
        platesLb: normalizePlateInventory(patch.platesLb ?? base.platesLb),
        platesKg: normalizePlateInventory(patch.platesKg ?? base.platesKg),
      };

      const record: UserPreferences = {
        id: userId,
        userId,
        ...payload,
        updatedAt,
        deletedAt: null,
      };

      await workoutsDb.userPreferences.put(record);
      await workoutsDb.outbox.put({
        id: crypto.randomUUID(),
        entityType: 'user_preferences',
        entityId: userId,
        operation: 'upsert',
        payload,
        clientUpdatedAt: updatedAt,
        createdAt: now,
      });

      return record;
    },
  );

  syncEngine.scheduleSync();
  return updated;
}

export function useUserPreferences() {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const stored = useLiveQuery(
    async () => {
      if (!userId) return null;
      return (await workoutsDb.userPreferences.get(userId)) ?? null;
    },
    [userId],
    undefined,
  );

  const preferences = useMemo<UserPreferences>(() => {
    if (stored) return stored;
    return createDefaultUserPreferences(userId ?? FALLBACK_USER_ID);
  }, [stored, userId]);

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferencesUpsertPayload>) => {
      if (!userId) return null;
      return updateUserPreferences(userId, patch);
    },
    [userId],
  );

  return {
    preferences,
    updatePreferences,
    isLoaded: stored !== undefined,
  };
}
