import { z } from 'zod';
import { weightUnitSchema } from './exercise.js';
import {
  DEFAULT_BAR_WEIGHT_KG,
  DEFAULT_BAR_WEIGHT_LB,
  DEFAULT_PLATES_KG,
  DEFAULT_PLATES_LB,
} from './plates.js';

export const DEFAULT_REST_TIMER_SECONDS = 90;

export const userPreferencesSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  defaultUnit: weightUnitSchema,
  defaultRestTimerSeconds: z.number().int().min(0).max(3600),
  barWeightLb: z.number().min(0).max(200),
  barWeightKg: z.number().min(0).max(100),
  platesLb: z.array(z.number().positive().max(200)).max(30),
  platesKg: z.array(z.number().positive().max(100)).max(30),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type UserPreferences = z.infer<typeof userPreferencesSchema>;

export const userPreferencesUpsertPayloadSchema = z.object({
  defaultUnit: weightUnitSchema,
  defaultRestTimerSeconds: z.number().int().min(0).max(3600),
  barWeightLb: z.number().min(0).max(200),
  barWeightKg: z.number().min(0).max(100),
  platesLb: z.array(z.number().positive().max(200)).max(30),
  platesKg: z.array(z.number().positive().max(100)).max(30),
});
export type UserPreferencesUpsertPayload = z.infer<typeof userPreferencesUpsertPayloadSchema>;

export function createDefaultUserPreferences(
  userId: string,
  updatedAt = new Date(0).toISOString(),
): UserPreferences {
  return {
    id: userId,
    userId,
    defaultUnit: 'lb',
    defaultRestTimerSeconds: DEFAULT_REST_TIMER_SECONDS,
    barWeightLb: DEFAULT_BAR_WEIGHT_LB,
    barWeightKg: DEFAULT_BAR_WEIGHT_KG,
    platesLb: [...DEFAULT_PLATES_LB],
    platesKg: [...DEFAULT_PLATES_KG],
    updatedAt,
    deletedAt: null,
  };
}
