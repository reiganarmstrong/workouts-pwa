import type { ExerciseTrackingType, WeightUnit } from './exercise.js';
import { formatTimer } from './timer.js';
import type { WorkoutSet } from './workout.js';

/**
 * Display and input-parsing rules for set values (weights, reps, durations,
 * distances) across every tracking type. Pure: no locale other than en-US,
 * no clock, no I/O.
 */

const EMPTY = '—';

export interface FormatWeightOptions {
  /**
   * `display` (default): en-US digit grouping ("1,234.5"); non-finite values render "0".
   * `plain`: no grouping, suitable for prefilling an input ("1234.5").
   */
  style?: 'display' | 'plain';
  /** Maximum fraction digits. Defaults to 1; plate weights use 2. */
  decimals?: number;
}

/** Format a weight-like number (weight, volume, distance, RPE, plate size). */
export function formatWeight(value: number, options: FormatWeightOptions = {}): string {
  const decimals = options.decimals ?? 1;
  if (options.style === 'plain') {
    if (Number.isInteger(value)) return String(value);
    return String(Number(value.toFixed(decimals)));
  }
  if (!Number.isFinite(value)) return '0';
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

/**
 * `clock`: "m:ss" under an hour, "h:mm:ss" from an hour ("1:15:00"), per design §3.3.
 * `summary`: "1h 5m", "1h", "12m", "45s", or "0m" for zero.
 * Negative input is clamped to zero; fractional seconds are rounded.
 */
export function formatDuration(seconds: number, style: 'clock' | 'summary'): string {
  const safe = Math.max(0, Math.round(seconds));
  if (style === 'clock') {
    return formatTimer(safe);
  }
  const totalMinutes = Math.floor(safe / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  if (mins > 0) {
    return `${mins}m`;
  }
  return safe > 0 ? `${safe}s` : '0m';
}

export type FormattableSet = Pick<WorkoutSet, 'weight' | 'reps' | 'durationSeconds' | 'distance'>;

export interface FormatSetOptions {
  /**
   * `full`: history/detail rows. Weights use display formatting, and a
   * weight-only `weight_reps` set shows its weight.
   * `compact`: the "previous" column while logging. Weights use plain
   * formatting, and a weight-only `weight_reps` set shows "—".
   */
  style: 'full' | 'compact';
  /** When given, appended after every weight (never after distance). */
  unit?: WeightUnit;
}

/**
 * One-line summary of a set for its tracking type, or "—" when the set is
 * missing or has nothing to show. Bodyweight sets render "BW × reps" or
 * "+added × reps"; assisted sets render "BW × reps" or "-assist × reps".
 */
export function formatSet(
  set: FormattableSet | null | undefined,
  trackingType: ExerciseTrackingType,
  options: FormatSetOptions,
): string {
  if (!set) return EMPTY;
  const num = (value: number) =>
    formatWeight(value, { style: options.style === 'full' ? 'display' : 'plain' });
  const weight = (value: number) => (options.unit ? `${num(value)} ${options.unit}` : num(value));

  switch (trackingType) {
    case 'weight_reps':
      if (set.weight !== null && set.reps !== null) return `${weight(set.weight)} × ${set.reps}`;
      if (set.reps !== null) return `${set.reps} reps`;
      if (set.weight !== null && options.style === 'full') return weight(set.weight);
      return EMPTY;
    case 'bodyweight':
    case 'assisted_bodyweight': {
      if (set.reps === null) return EMPTY;
      if (!set.weight || set.weight <= 0) return `BW × ${set.reps}`;
      const sign = trackingType === 'bodyweight' ? '+' : '-';
      return `${sign}${weight(set.weight)} × ${set.reps}`;
    }
    case 'duration':
      return set.durationSeconds !== null ? formatDuration(set.durationSeconds, 'clock') : EMPTY;
    case 'distance_duration': {
      const parts: string[] = [];
      if (set.distance !== null) parts.push(num(set.distance));
      if (set.durationSeconds !== null) parts.push(formatDuration(set.durationSeconds, 'clock'));
      return parts.length > 0 ? parts.join(' · ') : EMPTY;
    }
  }
}

/** Parse a non-negative number from a text field; blank or invalid → null. */
export function parseNumberInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Like {@link parseNumberInput}, rounded to the nearest integer (reps, seconds). */
export function parseIntInput(raw: string): number | null {
  const parsed = parseNumberInput(raw);
  return parsed === null ? null : Math.round(parsed);
}

/**
 * Parse a duration field into whole seconds. Accepts "h:mm:ss" ("1:02:07" → 3727), "m:ss"
 * (any non-negative minutes/seconds, e.g. "1:30" → 90, "0:75" → 75) or plain seconds ("90").
 * Blank, negative, or malformed input (e.g. "1:2:3") → null.
 */
export function parseDurationInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // "h:mm:ss", as the clock style prints durations of an hour or more
  const hms = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(trimmed);
  if (hms) {
    return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
  }
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    if (parts.length !== 2) return null;
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (Number.isFinite(mins) && Number.isFinite(secs) && mins >= 0 && secs >= 0) {
      return Math.round(mins * 60 + secs);
    }
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}
