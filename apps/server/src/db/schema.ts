import type {
  EquipmentCategory,
  ExerciseTrackingType,
  MuscleGroup,
  RoutineExercise,
  ScheduledTimerPushStatus,
  WeightUnit,
  WorkoutExercise,
} from '@workouts/shared';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').$type<'admin' | 'member'>().notNull().default('member'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)],
);

export const invites = pgTable(
  'invites',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** SHA-256 of the invite token; the raw token is only ever returned at creation. */
    tokenHash: text('token_hash').notNull().unique(),
    /** Last characters of the raw token so admins can tell invites apart. */
    tokenHint: text('token_hint').notNull(),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    usedByUserId: uuid('used_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('invites_created_by_idx').on(table.createdByUserId)],
);

export const passkeys = pgTable(
  'passkeys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    credentialId: text('credential_id').notNull().unique(),
    publicKey: text('public_key').notNull(),
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: jsonb('transports').$type<string[]>().notNull().default([]),
    deviceType: text('device_type').$type<'singleDevice' | 'multiDevice'>().notNull(),
    backedUp: boolean('backed_up').notNull().default(false),
    label: text('label').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (table) => [index('passkeys_user_id_idx').on(table.userId)],
);

export const webauthnChallenges = pgTable(
  'webauthn_challenges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').$type<'registration' | 'authentication'>().notNull(),
    challenge: text('challenge').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('webauthn_challenges_user_id_idx').on(table.userId),
    index('webauthn_challenges_expires_at_idx').on(table.expiresAt),
  ],
);

export const exercises = pgTable(
  'exercises',
  {
    id: uuid('id').primaryKey(),
    slug: text('slug').unique(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    muscleGroup: text('muscle_group').$type<MuscleGroup>().notNull(),
    equipment: text('equipment').$type<EquipmentCategory>().notNull(),
    trackingType: text('tracking_type').$type<ExerciseTrackingType>().notNull(),
    unitOverride: text('unit_override').$type<WeightUnit>(),
    notes: text('notes'),
    isBuiltIn: boolean('is_built_in').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('exercises_user_id_idx').on(table.userId),
    index('exercises_synced_at_idx').on(table.syncedAt),
    index('exercises_user_synced_idx').on(table.userId, table.syncedAt),
  ],
);

export const routineFolders = pgTable(
  'routine_folders',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isCollapsed: boolean('is_collapsed').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('routine_folders_user_id_idx').on(table.userId),
    index('routine_folders_synced_at_idx').on(table.syncedAt),
    index('routine_folders_user_synced_idx').on(table.userId, table.syncedAt),
  ],
);

export const routines = pgTable(
  'routines',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    folderId: uuid('folder_id').references(() => routineFolders.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    notes: text('notes'),
    sortOrder: integer('sort_order').notNull().default(0),
    exercises: jsonb('exercises').$type<RoutineExercise[]>().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('routines_user_id_idx').on(table.userId),
    index('routines_folder_id_idx').on(table.folderId),
    index('routines_synced_at_idx').on(table.syncedAt),
    index('routines_user_synced_idx').on(table.userId, table.syncedAt),
  ],
);

export const workouts = pgTable(
  'workouts',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    routineId: uuid('routine_id').references(() => routines.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    notes: text('notes'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull(),
    durationSeconds: integer('duration_seconds').notNull().default(0),
    exercises: jsonb('exercises').$type<WorkoutExercise[]>().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('workouts_user_id_idx').on(table.userId),
    index('workouts_routine_id_idx').on(table.routineId),
    index('workouts_completed_at_idx').on(table.completedAt),
    index('workouts_synced_at_idx').on(table.syncedAt),
    index('workouts_user_synced_idx').on(table.userId, table.syncedAt),
  ],
);

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('push_subscriptions_user_id_idx').on(table.userId),
    uniqueIndex('push_subscriptions_user_endpoint_uidx').on(table.userId, table.endpoint),
  ],
);

export const scheduledTimerPushes = pgTable(
  'scheduled_timer_pushes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    timerId: text('timer_id').notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    label: text('label'),
    status: text('status').$type<ScheduledTimerPushStatus>().notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (table) => [
    index('scheduled_timer_pushes_user_id_idx').on(table.userId),
    index('scheduled_timer_pushes_status_ends_at_idx').on(table.status, table.endsAt),
    uniqueIndex('scheduled_timer_pushes_user_timer_uidx').on(table.userId, table.timerId),
  ],
);

export const userPreferences = pgTable(
  'user_preferences',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    defaultUnit: text('default_unit').$type<WeightUnit>().notNull().default('lb'),
    defaultRestTimerSeconds: integer('default_rest_timer_seconds').notNull().default(90),
    barWeightLb: doublePrecision('bar_weight_lb').notNull().default(45),
    barWeightKg: doublePrecision('bar_weight_kg').notNull().default(20),
    platesLb: jsonb('plates_lb').$type<number[]>().notNull().default([45, 35, 25, 10, 5, 2.5]),
    platesKg: jsonb('plates_kg')
      .$type<number[]>()
      .notNull()
      .default([25, 20, 15, 10, 5, 2.5, 1.25]),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('user_preferences_synced_at_idx').on(table.syncedAt)],
);

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type InviteRow = typeof invites.$inferSelect;
export type PasskeyRow = typeof passkeys.$inferSelect;
export type WebAuthnChallengeRow = typeof webauthnChallenges.$inferSelect;
export type ExerciseRow = typeof exercises.$inferSelect;
export type RoutineFolderRow = typeof routineFolders.$inferSelect;
export type RoutineRow = typeof routines.$inferSelect;
export type WorkoutRow = typeof workouts.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type ScheduledTimerPushRow = typeof scheduledTimerPushes.$inferSelect;
export type UserPreferencesRow = typeof userPreferences.$inferSelect;
