import { describe, expect, it } from 'vitest';
import {
  adjustRestTimer,
  createRestTimer,
  formatTimer,
  getRemainingSeconds,
  getTimerProgress,
  isTimerComplete,
  pushSubscriptionDeleteSchema,
  pushSubscriptionInputSchema,
  scheduleTimerPushRequestSchema,
} from '../timer.js';

describe('rest timer utilities', () => {
  const baseNow = Date.parse('2026-06-01T12:00:00.000Z');

  it('creates a timestamp-based rest timer from nowMs and durationSeconds', () => {
    const timer = createRestTimer(90, baseNow, 'Bench Press');

    expect(timer.totalSeconds).toBe(90);
    expect(timer.endsAt).toBe('2026-06-01T12:01:30.000Z');
    expect(timer.exerciseName).toBe('Bench Press');
    expect(timer.exerciseId).toBeNull();
    expect(timer.timerId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(getRemainingSeconds(timer, baseNow)).toBe(90);
    expect(isTimerComplete(timer, baseNow)).toBe(false);
  });

  it('computes accurate remaining seconds across app suspension / background jumps', () => {
    const timer = createRestTimer(120, baseNow, 'Squat');

    // 45.2s later (e.g., iOS suspended PWA and resumed mid-second)
    expect(getRemainingSeconds(timer, baseNow + 45_200)).toBe(75);
    // Exactly 119.5s later -> 1s left (not yet complete)
    expect(getRemainingSeconds(timer, baseNow + 119_500)).toBe(1);
    expect(isTimerComplete(timer, baseNow + 119_500)).toBe(false);
    // Exactly at endsAt -> 0s left and complete
    expect(getRemainingSeconds(timer, baseNow + 120_000)).toBe(0);
    expect(isTimerComplete(timer, baseNow + 120_000)).toBe(true);
    // Long after endsAt -> floored at 0
    expect(getRemainingSeconds(timer, baseNow + 600_000)).toBe(0);
    expect(isTimerComplete(timer, baseNow + 600_000)).toBe(true);
  });

  it('adjusts timer with +15s and -15s and floors remaining time at 0', () => {
    const timer = createRestTimer(60, baseNow, 'Overhead Press');

    // 30s elapsed -> 30s left; add 15s -> 45s left
    const tPlus = adjustRestTimer(timer, 15, baseNow + 30_000);
    expect(tPlus.timerId).toBe(timer.timerId);
    expect(getRemainingSeconds(tPlus, baseNow + 30_000)).toBe(45);
    expect(tPlus.endsAt).toBe('2026-06-01T12:01:15.000Z');
    expect(tPlus.totalSeconds).toBe(60);

    // Extending past original totalSeconds grows totalSeconds so progress stays <= 1
    const tExtended = adjustRestTimer(timer, 30, baseNow);
    expect(getRemainingSeconds(tExtended, baseNow)).toBe(90);
    expect(tExtended.totalSeconds).toBe(90);

    // Subtract 15s when 10s remain -> floors at 0 (endsAt === nowMs)
    const tFloored = adjustRestTimer(timer, -15, baseNow + 50_000);
    expect(getRemainingSeconds(tFloored, baseNow + 50_000)).toBe(0);
    expect(tFloored.endsAt).toBe('2026-06-01T12:00:50.000Z');
    expect(isTimerComplete(tFloored, baseNow + 50_000)).toBe(true);
  });

  it('computes draining timer progress clamped to [0, 1]', () => {
    const timer = createRestTimer(100, baseNow);

    expect(getTimerProgress(timer, baseNow)).toBe(1);
    expect(getTimerProgress(timer, baseNow + 25_000)).toBeCloseTo(0.75, 5);
    expect(getTimerProgress(timer, baseNow + 50_000)).toBeCloseTo(0.5, 5);
    expect(getTimerProgress(timer, baseNow + 100_000)).toBe(0);
    expect(getTimerProgress(timer, baseNow + 150_000)).toBe(0);
    expect(getTimerProgress(timer, baseNow - 10_000)).toBe(1);
  });

  it('formats timer durations as m:ss under an hour and h:mm:ss at or over an hour', () => {
    expect(formatTimer(-5)).toBe('0:00');
    expect(formatTimer(0)).toBe('0:00');
    expect(formatTimer(5)).toBe('0:05');
    expect(formatTimer(60)).toBe('1:00');
    expect(formatTimer(105)).toBe('1:45');
    expect(formatTimer(3599)).toBe('59:59');
    expect(formatTimer(3600)).toBe('1:00:00');
    expect(formatTimer(3727)).toBe('1:02:07');
  });

  it('validates Web Push subscription and timer schedule schemas', () => {
    const validSub = pushSubscriptionInputSchema.safeParse({
      endpoint: 'https://web.push.apple.com/Q12345',
      keys: {
        p256dh: 'BOr7fakePublicKeyBase64Url',
        auth: 'fakeAuthSecret',
      },
      userAgent: 'Mozilla/5.0 (iPhone)',
    });
    expect(validSub.success).toBe(true);

    const badSub = pushSubscriptionInputSchema.safeParse({
      endpoint: 'not-a-url',
      keys: { p256dh: '', auth: 'x' },
    });
    expect(badSub.success).toBe(false);

    const validDelete = pushSubscriptionDeleteSchema.safeParse({
      endpoint: 'https://web.push.apple.com/Q12345',
    });
    expect(validDelete.success).toBe(true);

    const validSchedule = scheduleTimerPushRequestSchema.safeParse({
      timerId: 'timer-123',
      endsAt: '2026-06-01T12:01:30.000Z',
      label: 'Bench Press',
    });
    expect(validSchedule.success).toBe(true);
  });
});
