import { z } from 'zod';

export const restTimerStateSchema = z.object({
  timerId: z.string().min(1).max(128),
  endsAt: z.string().datetime(),
  totalSeconds: z.number().int().positive(),
  exerciseId: z.string().uuid().nullable().default(null),
  exerciseName: z.string().max(120).nullable().default(null),
});
export type RestTimerState = z.infer<typeof restTimerStateSchema>;

export interface RestTimerLike {
  timerId?: string;
  endsAt: string;
  totalSeconds: number;
  exerciseId?: string | null;
  exerciseName?: string | null;
}

function generateTimerId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // Fallback RFC4122-ish v4 string for constrained test environments
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Creates a timestamp-based rest timer that remains accurate across iOS PWA
 * backgrounding, screen lock, and page reloads.
 */
export function createRestTimer(
  durationSeconds: number,
  nowMs: number = Date.now(),
  exerciseName: string | null = null,
  options?: { exerciseId?: string | null; timerId?: string },
): RestTimerState {
  const safeDuration = Math.max(1, Math.round(durationSeconds));
  const endsAtMs = nowMs + safeDuration * 1000;
  return {
    timerId: options?.timerId ?? generateTimerId(),
    endsAt: new Date(endsAtMs).toISOString(),
    totalSeconds: safeDuration,
    exerciseId: options?.exerciseId ?? null,
    exerciseName: exerciseName ?? null,
  };
}

/**
 * Adjusts an active rest timer by `deltaSeconds` (e.g. -15 or +15),
 * flooring remaining time at 0 (`endsAt >= nowMs`).
 */
export function adjustRestTimer(
  timer: RestTimerState,
  deltaSeconds: number,
  nowMs: number = Date.now(),
): RestTimerState {
  const currentEndsAtMs = Date.parse(timer.endsAt);
  const effectiveEndsAtMs = Number.isFinite(currentEndsAtMs)
    ? Math.max(nowMs, currentEndsAtMs)
    : nowMs;
  const nextEndsAtMs = Math.max(nowMs, effectiveEndsAtMs + Math.round(deltaSeconds) * 1000);
  const nextRemainingSeconds = Math.ceil((nextEndsAtMs - nowMs) / 1000);
  const nextTotalSeconds = Math.max(1, timer.totalSeconds, nextRemainingSeconds);

  return {
    ...timer,
    endsAt: new Date(nextEndsAtMs).toISOString(),
    totalSeconds: nextTotalSeconds,
  };
}

/**
 * Returns remaining whole seconds (ceiling so `0` is reached only at or after `endsAt`),
 * floored at 0.
 */
export function getRemainingSeconds(timer: RestTimerLike, nowMs: number = Date.now()): number {
  const endsAtMs = Date.parse(timer.endsAt);
  if (!Number.isFinite(endsAtMs)) return 0;
  const remainingMs = endsAtMs - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / 1000);
}

/**
 * Returns true once the timer's target `endsAt` timestamp has been reached or passed.
 */
export function isTimerComplete(timer: RestTimerLike, nowMs: number = Date.now()): boolean {
  const endsAtMs = Date.parse(timer.endsAt);
  if (!Number.isFinite(endsAtMs)) return true;
  return endsAtMs <= nowMs;
}

/**
 * Returns the remaining fraction in `[0, 1]` (1 when full, draining to 0 at completion).
 */
export function getTimerProgress(timer: RestTimerLike, nowMs: number = Date.now()): number {
  const endsAtMs = Date.parse(timer.endsAt);
  if (!Number.isFinite(endsAtMs) || timer.totalSeconds <= 0) return 0;
  const remainingMs = endsAtMs - nowMs;
  if (remainingMs <= 0) return 0;
  const ratio = remainingMs / (timer.totalSeconds * 1000);
  return Math.max(0, Math.min(1, ratio));
}

/**
 * Formats seconds as `m:ss` under an hour and `h:mm:ss` at or over an hour.
 */
export function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

/* ==========================================================================
   Web Push & Server-Scheduled Timer Push Schemas
   ========================================================================== */

export const pushSubscriptionKeysSchema = z.object({
  p256dh: z.string().trim().min(1, 'p256dh key is required').max(512),
  auth: z.string().trim().min(1, 'auth key is required').max(256),
});
export type PushSubscriptionKeys = z.infer<typeof pushSubscriptionKeysSchema>;

/**
 * Push services browsers actually hand out subscription endpoints for. The server POSTs to the
 * endpoint, so anything else (internal hosts, metadata IPs, arbitrary sites) is an SSRF vector.
 */
const PUSH_SERVICE_HOST_PATTERNS: readonly RegExp[] = [
  /^(?:[a-z0-9-]+\.)*push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/,
];

/** True when `endpoint` is an https URL on a known Web Push service host (default port). */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

export const pushSubscriptionInputSchema = z.object({
  endpoint: z
    .string()
    .trim()
    .url('Valid push endpoint URL is required')
    .max(2048)
    .refine(isAllowedPushEndpoint, 'Push endpoint must be https on a known push service'),
  keys: pushSubscriptionKeysSchema,
  userAgent: z.string().trim().max(512).nullable().optional(),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInputSchema>;

export const pushSubscriptionDeleteSchema = z.object({
  endpoint: z.string().trim().url('Valid push endpoint URL is required').max(2048),
});
export type PushSubscriptionDeleteRequest = z.infer<typeof pushSubscriptionDeleteSchema>;

export const pushSubscriptionSummarySchema = z.object({
  id: z.string().uuid(),
  endpoint: z.string().url(),
  userAgent: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type PushSubscriptionSummary = z.infer<typeof pushSubscriptionSummarySchema>;

export const pushSubscriptionsListResponseSchema = z.object({
  subscriptions: z.array(pushSubscriptionSummarySchema),
});
export type PushSubscriptionsListResponse = z.infer<typeof pushSubscriptionsListResponseSchema>;

export const pushSubscriptionResponseSchema = z.object({
  subscription: pushSubscriptionSummarySchema,
});
export type PushSubscriptionResponse = z.infer<typeof pushSubscriptionResponseSchema>;

export const vapidPublicKeyResponseSchema = z.object({
  configured: z.boolean(),
  publicKey: z.string().nullable(),
});
export type VapidPublicKeyResponse = z.infer<typeof vapidPublicKeyResponseSchema>;

export const scheduledTimerPushStatusSchema = z.enum(['pending', 'sent', 'cancelled', 'failed']);
export type ScheduledTimerPushStatus = z.infer<typeof scheduledTimerPushStatusSchema>;

export const scheduleTimerPushRequestSchema = z.object({
  timerId: z.string().trim().min(1, 'timerId is required').max(128),
  endsAt: z.string().datetime('Valid ISO datetime is required for endsAt'),
  label: z.string().trim().max(120).nullable().optional(),
});
export type ScheduleTimerPushRequest = z.infer<typeof scheduleTimerPushRequestSchema>;

export const scheduledTimerPushSchema = z.object({
  id: z.string().uuid(),
  timerId: z.string(),
  endsAt: z.string().datetime(),
  label: z.string().nullable(),
  status: scheduledTimerPushStatusSchema,
  createdAt: z.string().datetime(),
  sentAt: z.string().datetime().nullable(),
});
export type ScheduledTimerPush = z.infer<typeof scheduledTimerPushSchema>;

export const scheduleTimerPushResponseSchema = z.object({
  timer: scheduledTimerPushSchema,
});
export type ScheduleTimerPushResponse = z.infer<typeof scheduleTimerPushResponseSchema>;

export const cancelTimerPushResponseSchema = z.object({
  ok: z.literal(true),
  cancelled: z.boolean(),
});
export type CancelTimerPushResponse = z.infer<typeof cancelTimerPushResponseSchema>;
