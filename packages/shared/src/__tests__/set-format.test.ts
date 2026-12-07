import { describe, expect, it } from 'vitest';
import {
  formatDuration,
  formatSet,
  formatWeight,
  parseDurationInput,
  parseIntInput,
  parseNumberInput,
  type FormattableSet,
} from '../set-format.js';

function set(overrides: Partial<FormattableSet> = {}): FormattableSet {
  return { weight: null, reps: null, durationSeconds: null, distance: null, ...overrides };
}

describe('formatSet', () => {
  it('formats weight_reps sets in full and compact styles', () => {
    const full = { style: 'full', unit: 'lb' } as const;
    const compact = { style: 'compact' } as const;

    expect(formatSet(set({ weight: 1234.56, reps: 5 }), 'weight_reps', full)).toBe('1,234.6 lb × 5');
    expect(formatSet(set({ weight: 1234.56, reps: 5 }), 'weight_reps', compact)).toBe('1234.6 × 5');
    expect(formatSet(set({ reps: 8 }), 'weight_reps', full)).toBe('8 reps');
    expect(formatSet(set({ reps: 8 }), 'weight_reps', compact)).toBe('8 reps');
    expect(formatSet(set({ weight: 135 }), 'weight_reps', full)).toBe('135 lb');
    expect(formatSet(set({ weight: 135 }), 'weight_reps', compact)).toBe('—');
    expect(formatSet(set(), 'weight_reps', full)).toBe('—');
  });

  it('formats bodyweight sets as BW or added weight', () => {
    expect(formatSet(set({ reps: 10 }), 'bodyweight', { style: 'full', unit: 'kg' })).toBe('BW × 10');
    expect(formatSet(set({ weight: 0, reps: 10 }), 'bodyweight', { style: 'compact' })).toBe('BW × 10');
    expect(formatSet(set({ weight: 20, reps: 8 }), 'bodyweight', { style: 'full', unit: 'kg' })).toBe(
      '+20 kg × 8',
    );
    expect(formatSet(set({ weight: 22.5, reps: 8 }), 'bodyweight', { style: 'compact' })).toBe('+22.5 × 8');
    expect(formatSet(set({ weight: 20 }), 'bodyweight', { style: 'full', unit: 'kg' })).toBe('—');
  });

  it('formats assisted bodyweight sets as BW or assistance', () => {
    expect(formatSet(set({ reps: 6 }), 'assisted_bodyweight', { style: 'compact' })).toBe('BW × 6');
    expect(
      formatSet(set({ weight: 40, reps: 6 }), 'assisted_bodyweight', { style: 'full', unit: 'lb' }),
    ).toBe('-40 lb × 6');
    expect(formatSet(set({ weight: 40, reps: 6 }), 'assisted_bodyweight', { style: 'compact' })).toBe(
      '-40 × 6',
    );
    expect(formatSet(set({ weight: 40 }), 'assisted_bodyweight', { style: 'compact' })).toBe('—');
  });

  it('formats duration sets as a clock in both styles', () => {
    expect(formatSet(set({ durationSeconds: 95 }), 'duration', { style: 'full', unit: 'lb' })).toBe('1:35');
    expect(formatSet(set({ durationSeconds: 95 }), 'duration', { style: 'compact' })).toBe('1:35');
    expect(formatSet(set(), 'duration', { style: 'compact' })).toBe('—');
  });

  it('formats distance_duration sets without a unit on distance', () => {
    const both = set({ distance: 1500.25, durationSeconds: 600 });
    expect(formatSet(both, 'distance_duration', { style: 'full', unit: 'kg' })).toBe('1,500.3 · 10:00');
    expect(formatSet(both, 'distance_duration', { style: 'compact' })).toBe('1500.3 · 10:00');
    expect(formatSet(set({ distance: 5 }), 'distance_duration', { style: 'compact' })).toBe('5');
    expect(formatSet(set({ durationSeconds: 61 }), 'distance_duration', { style: 'full' })).toBe('1:01');
    expect(formatSet(set(), 'distance_duration', { style: 'full' })).toBe('—');
  });

  it('renders a missing set as a dash', () => {
    expect(formatSet(undefined, 'weight_reps', { style: 'compact' })).toBe('—');
    expect(formatSet(null, 'duration', { style: 'full', unit: 'lb' })).toBe('—');
  });
});

describe('formatWeight', () => {
  it('groups digits for display and keeps plain output input-friendly', () => {
    expect(formatWeight(12345.67)).toBe('12,345.7');
    expect(formatWeight(225)).toBe('225');
    expect(formatWeight(Number.NaN)).toBe('0');
    expect(formatWeight(12345.67, { style: 'plain' })).toBe('12345.7');
    expect(formatWeight(7.5, { style: 'plain' })).toBe('7.5');
  });

  it('supports two-decimal plate weights', () => {
    expect(formatWeight(1.25, { style: 'plain', decimals: 2 })).toBe('1.25');
    expect(formatWeight(2.5, { style: 'plain', decimals: 2 })).toBe('2.5');
    expect(formatWeight(1.25, { style: 'plain' })).toBe('1.3');
  });
});

describe('formatDuration', () => {
  it('formats a clock as m:ss under an hour and h:mm:ss from an hour (§3.3)', () => {
    expect(formatDuration(0, 'clock')).toBe('0:00');
    expect(formatDuration(89.6, 'clock')).toBe('1:30');
    expect(formatDuration(3599, 'clock')).toBe('59:59');
    expect(formatDuration(3600, 'clock')).toBe('1:00:00');
    expect(formatDuration(3727, 'clock')).toBe('1:02:07');
    expect(formatDuration(4500, 'clock')).toBe('1:15:00');
    expect(formatDuration(-5, 'clock')).toBe('0:00');
  });

  it('formats a summary in hours, minutes, or seconds', () => {
    expect(formatDuration(0, 'summary')).toBe('0m');
    expect(formatDuration(45, 'summary')).toBe('45s');
    expect(formatDuration(720, 'summary')).toBe('12m');
    expect(formatDuration(3600, 'summary')).toBe('1h');
    expect(formatDuration(3900, 'summary')).toBe('1h 5m');
  });
});

describe('input parsers', () => {
  it('parses non-negative numbers and rejects blanks and invalid values', () => {
    expect(parseNumberInput(' 102.5 ')).toBe(102.5);
    expect(parseNumberInput('')).toBeNull();
    expect(parseNumberInput('   ')).toBeNull();
    expect(parseNumberInput('-5')).toBeNull();
    expect(parseNumberInput('abc')).toBeNull();
  });

  it('rounds integer inputs', () => {
    expect(parseIntInput('7.6')).toBe(8);
    expect(parseIntInput('0')).toBe(0);
    expect(parseIntInput('x')).toBeNull();
  });

  it('parses durations as m:ss or plain seconds', () => {
    expect(parseDurationInput('1:30')).toBe(90);
    expect(parseDurationInput('0:75')).toBe(75);
    expect(parseDurationInput('90')).toBe(90);
    expect(parseDurationInput('45.4')).toBe(45);
    expect(parseDurationInput('')).toBeNull();
    expect(parseDurationInput('1:2:3')).toBeNull();
    expect(parseDurationInput('1:02:07')).toBe(3727);
    expect(parseDurationInput('1:75:00')).toBeNull();
    expect(parseDurationInput('-1:00')).toBeNull();
    expect(parseDurationInput('a:30')).toBeNull();
  });
});
