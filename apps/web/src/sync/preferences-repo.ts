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
import { commitLocalWrite, stageUpsert } from './outbox';

const FALLBACK_USER_ID = '00000000-0000-0000-0000-000000000000';

export async function getUserPreferences(userId: string): Promise<UserPreferences> {
  const stored = await workoutsDb.userPreferences.get(userId);
  return stored ?? createDefaultUserPreferences(userId);
}

export async function updateUserPreferences(
  userId: string,
  patch: Partial<UserPreferencesUpsertPayload>,
): Promise<UserPreferences> {
  return commitLocalWrite([workoutsDb.userPreferences], async () => {
    const existing = await workoutsDb.userPreferences.get(userId);
    const base = existing ?? createDefaultUserPreferences(userId);

    return stageUpsert('user_preferences', {
      id: userId,
      userId,
      defaultUnit: patch.defaultUnit ?? base.defaultUnit,
      defaultRestTimerSeconds: patch.defaultRestTimerSeconds ?? base.defaultRestTimerSeconds,
      barWeightLb: patch.barWeightLb ?? base.barWeightLb,
      barWeightKg: patch.barWeightKg ?? base.barWeightKg,
      platesLb: normalizePlateInventory(patch.platesLb ?? base.platesLb),
      platesKg: normalizePlateInventory(patch.platesKg ?? base.platesKg),
      deletedAt: null,
    });
  });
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
