import { z } from 'zod';
import {
  exerciseSchema,
  exerciseTrackingTypeSchema,
  weightUnitSchema,
  type ExerciseTrackingType,
  type WeightUnit,
} from './exercise.js';
import { routineFolderSchema, routineSchema, type SetType } from './routine.js';
import { workoutSchema, type Workout } from './workout.js';

export interface ParsedStrongSet {
  setType: SetType;
  weight: number | null;
  reps: number | null;
  durationSeconds: number | null;
  distance: number | null;
  rpe: number | null;
}

export interface ParsedStrongExercise {
  exerciseName: string;
  notes: string | null;
  sets: ParsedStrongSet[];
}

export interface ParsedStrongWorkout {
  name: string;
  notes: string | null;
  startedAt: string;
  completedAt: string;
  durationSeconds: number;
  fingerprint: string;
  exercises: ParsedStrongExercise[];
}

export interface StrongCsvParseResult {
  workouts: ParsedStrongWorkout[];
  detectedWeightUnit: WeightUnit | null;
  warnings: string[];
}

/** Fields the importer understands; `date` and `exerciseName` are required. */
export const STRONG_CSV_FIELDS = [
  'date',
  'workoutName',
  'workoutDuration',
  'exerciseName',
  'setOrder',
  'weight',
  'reps',
  'distance',
  'seconds',
  'notes',
  'workoutNotes',
  'rpe',
] as const;
export type StrongCsvField = (typeof STRONG_CSV_FIELDS)[number];
export const REQUIRED_STRONG_CSV_FIELDS: readonly StrongCsvField[] = ['date', 'exerciseName'];

export const STRONG_CSV_FIELD_LABELS: Record<StrongCsvField, string> = {
  date: 'Date',
  workoutName: 'Workout name',
  workoutDuration: 'Workout duration',
  exerciseName: 'Exercise name',
  setOrder: 'Set order',
  weight: 'Weight',
  reps: 'Reps',
  distance: 'Distance',
  seconds: 'Seconds',
  notes: 'Exercise notes',
  workoutNotes: 'Workout notes',
  rpe: 'RPE',
};

export const strongCsvFieldSchema = z.enum(STRONG_CSV_FIELDS);
/** Field -> CSV header text chosen by the user; overrides auto-detection for that field. */
export const strongCsvColumnMappingSchema = z.record(
  strongCsvFieldSchema,
  z.string().max(200),
);
export type StrongCsvColumnMapping = Partial<Record<StrongCsvField, string>>;

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const strongImportRequestSchema = z.object({
  csvText: z.string().min(1, 'CSV content is required').max(15_000_000, 'CSV file is too large'),
  /** IANA zone the CSV's wall-clock timestamps are in (e.g. the importing device's zone). */
  timeZone: z.string().max(64).refine(isValidTimeZone, 'Unknown time zone').optional(),
  /** Fallback fixed offset, minutes east of UTC, when no IANA zone is available. */
  utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
  columnMapping: strongCsvColumnMappingSchema.optional(),
  /** Unit of the weight column when its header does not say (e.g. "Weight (kg)"). */
  weightUnit: weightUnitSchema.optional(),
});
export type StrongImportRequest = z.infer<typeof strongImportRequestSchema>;

export const strongImportExerciseMatchSchema = z.object({
  csvName: z.string().min(1),
  exerciseId: z.string().uuid(),
  exerciseName: z.string().min(1),
  trackingType: exerciseTrackingTypeSchema,
});
export type StrongImportExerciseMatch = z.infer<typeof strongImportExerciseMatchSchema>;

export const strongImportNewExerciseSchema = z.object({
  name: z.string().min(1),
  trackingType: exerciseTrackingTypeSchema,
  unitOverride: weightUnitSchema.nullable(),
});
export type StrongImportNewExercise = z.infer<typeof strongImportNewExerciseSchema>;

export const strongImportPreviewResponseSchema = z.object({
  workoutsCount: z.number().int().min(0),
  totalParsedWorkouts: z.number().int().min(0),
  duplicateWorkoutsCount: z.number().int().min(0),
  setsCount: z.number().int().min(0),
  dateRange: z.object({
    earliest: z.string().datetime().nullable(),
    latest: z.string().datetime().nullable(),
  }),
  detectedWeightUnit: weightUnitSchema.nullable(),
  matchedExercises: z.array(strongImportExerciseMatchSchema),
  newExercisesToCreate: z.array(strongImportNewExerciseSchema),
  warnings: z.array(z.string()),
});
export type StrongImportPreviewResponse = z.infer<typeof strongImportPreviewResponseSchema>;

export const strongImportConfirmResponseSchema = z.object({
  importedWorkouts: z.number().int().min(0),
  skippedDuplicates: z.number().int().min(0),
  createdExercises: z.number().int().min(0),
});
export type StrongImportConfirmResponse = z.infer<typeof strongImportConfirmResponseSchema>;

export const accountExportBundleSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string().datetime(),
  exercises: z.array(exerciseSchema),
  routineFolders: z.array(routineFolderSchema),
  routines: z.array(routineSchema),
  workouts: z.array(workoutSchema),
  preferences: z.record(z.unknown()).optional(),
});
export type AccountExportBundle = z.infer<typeof accountExportBundleSchema>;

export function computeWorkoutFingerprint(startedAt: string | Date, name: string): string {
  const date = startedAt instanceof Date ? startedAt : new Date(startedAt);
  const isoSecond = Number.isNaN(date.getTime())
    ? String(startedAt).trim()
    : date.toISOString().slice(0, 19);
  const normalizedName = name.trim().replace(/\s+/g, ' ').toLowerCase();
  return `${isoSecond}|${normalizedName}`;
}

export function inferExerciseTrackingType(sets: ParsedStrongSet[]): ExerciseTrackingType {
  let hasDistance = false;
  let hasDuration = false;
  let hasWeight = false;
  let hasReps = false;

  for (const s of sets) {
    if (s.distance !== null && s.distance > 0) hasDistance = true;
    if (s.durationSeconds !== null && s.durationSeconds > 0) hasDuration = true;
    if (s.weight !== null && s.weight > 0) hasWeight = true;
    if (s.reps !== null && s.reps > 0) hasReps = true;
  }

  if (hasDistance) return 'distance_duration';
  if (hasDuration && !hasWeight && !hasReps) return 'duration';
  if (hasWeight) return 'weight_reps';
  if (hasReps) return 'bodyweight';
  return 'weight_reps';
}

function detectDelimiter(headerSource: string): ',' | ';' {
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;

  for (let i = 0; i < headerSource.length; i += 1) {
    const ch = headerSource[i];
    if (ch === '"') {
      if (inQuotes && headerSource[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === '\n' || ch === '\r') break;
      if (ch === ',') commas += 1;
      else if (ch === ';') semicolons += 1;
    }
  }

  return semicolons > commas ? ';' : ',';
}

function parseCsvRows(input: string, delimiter: ',' | ';'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

export interface StrongCsvTimeOptions {
  /** IANA zone the wall-clock timestamps are in. Takes precedence over `utcOffsetMinutes`. */
  timeZone?: string;
  /** Fixed offset in minutes east of UTC (e.g. 60 for UTC+1). Defaults to 0 (UTC). */
  utcOffsetMinutes?: number;
}

/** Offset (ms east of UTC) of `timeZone` at the instant `utcMs`. */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Converts a wall-clock time (expressed as if it were UTC) into a real UTC instant. */
function wallClockToUtc(wallMs: number, time: StrongCsvTimeOptions): number {
  if (time.timeZone) {
    // Two passes settle the offset across DST transitions.
    const first = wallMs - zoneOffsetMs(wallMs, time.timeZone);
    return wallMs - zoneOffsetMs(first, time.timeZone);
  }
  return wallMs - (time.utcOffsetMinutes ?? 0) * 60_000;
}

function parseStrongDate(raw: string, time: StrongCsvTimeOptions): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Common Strong format: "YYYY-MM-DD HH:mm:ss" or "YYYY-MM-DD HH:mm" in the device's local time
  const strongMatch = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (strongMatch) {
    const datePart = strongMatch[1]!;
    const hmPart = strongMatch[2]!;
    const secPart = strongMatch[3] ?? '00';
    const wallMs = Date.parse(`${datePart}T${hmPart}:${secPart}Z`);
    if (Number.isNaN(wallMs)) return null;
    return new Date(wallClockToUtc(wallMs, time));
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function parseStrongDurationSeconds(raw: string): number {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return 0;

  // Format like "1h 12m 30s", "45m", "3600s", "1h 5m"
  let total = 0;
  let matchedUnit = false;
  const unitRegex = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)\b/g;
  let match: RegExpExecArray | null;
  while ((match = unitRegex.exec(trimmed)) !== null) {
    matchedUnit = true;
    const value = Number(match[1]);
    const unit = match[2]!;
    if (unit.startsWith('h')) total += value * 3600;
    else if (unit.startsWith('m')) total += value * 60;
    else total += value;
  }
  if (matchedUnit) {
    return Math.max(0, Math.round(total));
  }

  // Format like "01:12:30" or "45:00"
  const colonParts = trimmed.split(':').map((p) => Number(p));
  if (colonParts.length >= 2 && colonParts.length <= 3 && colonParts.every((n) => Number.isFinite(n))) {
    if (colonParts.length === 3) {
      return Math.max(0, Math.round(colonParts[0]! * 3600 + colonParts[1]! * 60 + colonParts[2]!));
    }
    return Math.max(0, Math.round(colonParts[0]! * 60 + colonParts[1]!));
  }

  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.round(numeric);
  }

  return 0;
}

function parsePositiveNumber(raw: string | undefined, delimiter: ',' | ';'): number | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  if (!cleaned) return null;

  if (delimiter === ';' && /^\d+,\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  }

  const value = Number(cleaned);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

function parseSetOrder(raw: string | undefined): { skip: boolean; setType: SetType } {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (normalized === 'rest timer' || normalized === 'note' || normalized === 'notes') {
    return { skip: true, setType: 'normal' };
  }
  if (normalized === 'w' || normalized === 'warmup' || normalized === 'warm-up') {
    return { skip: false, setType: 'warmup' };
  }
  if (normalized === 'f' || normalized === 'failure') {
    return { skip: false, setType: 'failure' };
  }
  if (normalized === 'd' || normalized === 'drop' || normalized === 'drop set') {
    return { skip: false, setType: 'drop' };
  }
  return { skip: false, setType: 'normal' };
}

type ColumnMap = Record<StrongCsvField, number> & { detectedWeightUnit: WeightUnit | null };

function weightUnitFromHeader(header: string): WeightUnit | null {
  const h = header.trim().toLowerCase();
  if (h.includes('(kg)')) return 'kg';
  if (h.includes('(lb)') || h.includes('(lbs)')) return 'lb';
  return null;
}

function mapHeaders(headers: string[], mapping: StrongCsvColumnMapping = {}): ColumnMap {
  const map = autoMapHeaders(headers);
  for (const field of STRONG_CSV_FIELDS) {
    const header = mapping[field];
    if (header === undefined) continue;
    const index = header === '' ? -1 : headers.findIndex((h) => h.trim() === header.trim());
    map[field] = index;
    if (field === 'weight') {
      map.detectedWeightUnit = index >= 0 ? weightUnitFromHeader(headers[index]!) : null;
    }
  }
  return map;
}

function autoMapHeaders(headers: string[]): ColumnMap {
  const map: ColumnMap = {
    date: -1,
    workoutName: -1,
    workoutDuration: -1,
    exerciseName: -1,
    setOrder: -1,
    weight: -1,
    reps: -1,
    distance: -1,
    seconds: -1,
    notes: -1,
    workoutNotes: -1,
    rpe: -1,
    detectedWeightUnit: null,
  };

  headers.forEach((rawHeader, index) => {
    const h = rawHeader.trim().toLowerCase();
    if (h === 'date' || h === 'start time' || h === 'workout date') {
      map.date = index;
    } else if (h === 'workout name' || h === 'title') {
      map.workoutName = index;
    } else if (h === 'workout duration' || h === 'duration') {
      if (map.workoutDuration === -1 || h === 'workout duration') {
        map.workoutDuration = index;
      }
    } else if (h === 'exercise name' || h === 'exercise') {
      map.exerciseName = index;
    } else if (h === 'set order' || h === 'set') {
      map.setOrder = index;
    } else if (h === 'weight' || h.startsWith('weight (')) {
      map.weight = index;
      map.detectedWeightUnit = weightUnitFromHeader(h);
    } else if (h === 'reps') {
      map.reps = index;
    } else if (h === 'distance' || h.startsWith('distance (')) {
      map.distance = index;
    } else if (h === 'seconds' || h === 'set duration' || h === 'time') {
      map.seconds = index;
    } else if (h === 'workout notes') {
      map.workoutNotes = index;
    } else if (h === 'notes' || h === 'exercise notes') {
      map.notes = index;
    } else if (h === 'rpe') {
      map.rpe = index;
    }
  });

  return map;
}

export interface StrongCsvColumnInspection {
  headers: string[];
  /** Field -> header, from auto-detection overlaid with any explicit mapping. */
  mapping: StrongCsvColumnMapping;
  /** Required fields with no column; the user must map these before importing. */
  missingRequired: StrongCsvField[];
}

/** Reads the header row and reports how its columns map onto importer fields. */
export function inspectStrongCsvColumns(
  csvText: string,
  columnMapping: StrongCsvColumnMapping = {},
): StrongCsvColumnInspection {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(cleaned);
  const headerLine = parseCsvRows(cleaned.split(/\r?\n/, 1)[0] ?? '', delimiter)[0] ?? [];
  const headers = headerLine.map((h) => h.trim());
  const cols = mapHeaders(headers, columnMapping);
  const mapping: StrongCsvColumnMapping = {};
  for (const field of STRONG_CSV_FIELDS) {
    if (cols[field] >= 0) mapping[field] = headers[cols[field]]!;
  }
  return {
    headers,
    mapping,
    missingRequired: REQUIRED_STRONG_CSV_FIELDS.filter((field) => cols[field] < 0),
  };
}

export interface ParseStrongCsvOptions extends StrongCsvTimeOptions {
  columnMapping?: StrongCsvColumnMapping;
  /** Weight unit to assume when the weight header does not name one. */
  weightUnit?: WeightUnit;
}

export function parseStrongCsv(
  csvText: string,
  options: ParseStrongCsvOptions = {},
): StrongCsvParseResult {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const warnings: string[] = [];

  if (!cleaned.trim()) {
    return { workouts: [], detectedWeightUnit: null, warnings: ['CSV file is empty.'] };
  }

  const delimiter = detectDelimiter(cleaned);
  const rows = parseCsvRows(cleaned, delimiter);
  if (rows.length < 2) {
    return {
      workouts: [],
      detectedWeightUnit: null,
      warnings: ['CSV file has no workout rows.'],
    };
  }

  const headers = rows[0]!;
  const cols = mapHeaders(headers, options.columnMapping);
  cols.detectedWeightUnit ??= options.weightUnit ?? null;

  if (cols.date === -1 || cols.exerciseName === -1) {
    return {
      workouts: [],
      detectedWeightUnit: cols.detectedWeightUnit,
      warnings: [
        'Missing required Strong CSV columns ("Date" and "Exercise Name"). Check that this is a Strong CSV export, or map the columns manually.',
      ],
    };
  }

  interface WorkoutAccumulator {
    name: string;
    startedAt: string;
    durationSeconds: number;
    workoutNotes: string[];
    exercises: Array<{
      exerciseName: string;
      notes: string[];
      sets: ParsedStrongSet[];
    }>;
  }

  const workoutOrder: string[] = [];
  const workoutMap = new Map<string, WorkoutAccumulator>();

  for (let rowIdx = 1; rowIdx < rows.length; rowIdx += 1) {
    const row = rows[rowIdx]!;
    const rawDate = row[cols.date] ?? '';
    const parsedDate = parseStrongDate(rawDate, options);
    if (!parsedDate) {
      warnings.push(`Row ${rowIdx + 1}: skipped invalid date "${rawDate}".`);
      continue;
    }

    const exerciseName = (row[cols.exerciseName] ?? '').trim();
    if (!exerciseName) {
      continue;
    }

    const setOrderInfo = parseSetOrder(cols.setOrder >= 0 ? row[cols.setOrder] : undefined);
    if (setOrderInfo.skip) {
      continue;
    }

    const rawWorkoutName =
      cols.workoutName >= 0 ? (row[cols.workoutName] ?? '').trim() : '';
    const workoutName = rawWorkoutName || 'Imported Workout';
    const startedAtIso = parsedDate.toISOString();
    const key = computeWorkoutFingerprint(startedAtIso, workoutName);

    let acc = workoutMap.get(key);
    if (!acc) {
      const durationSeconds =
        cols.workoutDuration >= 0
          ? parseStrongDurationSeconds(row[cols.workoutDuration] ?? '')
          : 0;
      acc = {
        name: workoutName.slice(0, 120),
        startedAt: startedAtIso,
        durationSeconds,
        workoutNotes: [],
        exercises: [],
      };
      workoutMap.set(key, acc);
      workoutOrder.push(key);
    } else if (acc.durationSeconds === 0 && cols.workoutDuration >= 0) {
      acc.durationSeconds = parseStrongDurationSeconds(row[cols.workoutDuration] ?? '');
    }

    const workoutNote =
      cols.workoutNotes >= 0 ? (row[cols.workoutNotes] ?? '').trim() : '';
    if (workoutNote && !acc.workoutNotes.includes(workoutNote)) {
      acc.workoutNotes.push(workoutNote);
    }

    const lastExercise = acc.exercises[acc.exercises.length - 1];
    let targetExercise =
      lastExercise && lastExercise.exerciseName === exerciseName ? lastExercise : null;

    if (!targetExercise) {
      targetExercise = {
        exerciseName: exerciseName.slice(0, 120),
        notes: [],
        sets: [],
      };
      acc.exercises.push(targetExercise);
    }

    const exerciseNote = cols.notes >= 0 ? (row[cols.notes] ?? '').trim() : '';
    if (exerciseNote && !targetExercise.notes.includes(exerciseNote)) {
      targetExercise.notes.push(exerciseNote);
    }

    const weight = cols.weight >= 0 ? parsePositiveNumber(row[cols.weight], delimiter) : null;
    const rawReps = cols.reps >= 0 ? parsePositiveNumber(row[cols.reps], delimiter) : null;
    const reps = rawReps !== null ? Math.round(rawReps) : null;
    const distance =
      cols.distance >= 0 ? parsePositiveNumber(row[cols.distance], delimiter) : null;
    const rawSeconds =
      cols.seconds >= 0 ? parsePositiveNumber(row[cols.seconds], delimiter) : null;
    const durationSeconds = rawSeconds !== null ? Math.round(rawSeconds) : null;

    const rawRpe = cols.rpe >= 0 ? parsePositiveNumber(row[cols.rpe], delimiter) : null;
    const rpe = rawRpe !== null && rawRpe >= 1 && rawRpe <= 10 ? rawRpe : null;

    targetExercise.sets.push({
      setType: setOrderInfo.setType,
      weight: weight !== null ? Math.min(weight, 10000) : null,
      reps: reps !== null ? Math.min(reps, 10000) : null,
      durationSeconds: durationSeconds !== null ? Math.min(durationSeconds, 86400) : null,
      distance: distance !== null ? Math.min(distance, 1000000) : null,
      rpe,
    });
  }

  const workouts: ParsedStrongWorkout[] = workoutOrder.map((key) => {
    const acc = workoutMap.get(key)!;
    const clampedDuration = Math.min(Math.max(0, acc.durationSeconds), 604800);
    const startedMs = new Date(acc.startedAt).getTime();
    const completedAt = new Date(startedMs + clampedDuration * 1000).toISOString();
    const combinedWorkoutNotes =
      acc.workoutNotes.length > 0 ? acc.workoutNotes.join('\n').slice(0, 2000) : null;

    return {
      name: acc.name,
      notes: combinedWorkoutNotes,
      startedAt: acc.startedAt,
      completedAt,
      durationSeconds: clampedDuration,
      fingerprint: key,
      exercises: acc.exercises.map((ex) => ({
        exerciseName: ex.exerciseName,
        notes: ex.notes.length > 0 ? ex.notes.join('\n').slice(0, 1000) : null,
        sets: ex.sets,
      })),
    };
  });

  return {
    workouts,
    detectedWeightUnit: cols.detectedWeightUnit,
    warnings,
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatStrongDate(iso: string, time: StrongCsvTimeOptions): string {
  const utcMs = Date.parse(iso);
  if (Number.isNaN(utcMs)) return iso;
  const offsetMs = time.timeZone
    ? zoneOffsetMs(utcMs, time.timeZone)
    : (time.utcOffsetMinutes ?? 0) * 60_000;
  const date = new Date(utcMs + offsetMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function formatStrongDuration(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const remSeconds = clamped % 60;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (remSeconds > 0 || parts.length === 0) parts.push(`${remSeconds}s`);
  return parts.join(' ');
}

export type ExerciseNameLookup =
  | Map<string, { name: string }>
  | Record<string, { name: string }>;

function lookupExerciseName(exerciseMap: ExerciseNameLookup, exerciseId: string): string {
  if (exerciseMap instanceof Map) {
    return exerciseMap.get(exerciseId)?.name ?? 'Unknown Exercise';
  }
  return exerciseMap[exerciseId]?.name ?? 'Unknown Exercise';
}

export function serializeWorkoutsToStrongCsv(
  workouts: Workout[],
  exerciseMap: ExerciseNameLookup,
  /** Zone to write wall-clock timestamps in, like Strong does. Defaults to UTC. */
  time: StrongCsvTimeOptions = {},
): string {
  const header = [
    'Date',
    'Workout Name',
    'Duration',
    'Exercise Name',
    'Set Order',
    'Weight',
    'Reps',
    'Distance',
    'Seconds',
    'Notes',
    'Workout Notes',
    'RPE',
  ];

  const lines: string[] = [header.join(',')];

  for (const workout of workouts) {
    const dateStr = formatStrongDate(workout.startedAt, time);
    const durationStr = formatStrongDuration(workout.durationSeconds);
    const workoutNotesStr = workout.notes ?? '';

    const sortedExercises = [...workout.exercises].sort((a, b) => a.sortOrder - b.sortOrder);

    for (const ex of sortedExercises) {
      const exerciseName = lookupExerciseName(exerciseMap, ex.exerciseId);
      let normalSetCounter = 0;

      ex.sets.forEach((set, idx) => {
        let setOrder: string;
        if (set.setType === 'warmup') {
          setOrder = 'W';
        } else if (set.setType === 'failure') {
          setOrder = 'F';
        } else if (set.setType === 'drop') {
          setOrder = 'D';
        } else {
          normalSetCounter += 1;
          setOrder = String(normalSetCounter);
        }

        const row = [
          dateStr,
          workout.name,
          durationStr,
          exerciseName,
          setOrder,
          set.weight !== null ? String(set.weight) : '',
          set.reps !== null ? String(set.reps) : '',
          set.distance !== null ? String(set.distance) : '',
          set.durationSeconds !== null ? String(set.durationSeconds) : '',
          idx === 0 && ex.notes ? ex.notes : '',
          workoutNotesStr,
          set.rpe !== null ? String(set.rpe) : '',
        ];

        lines.push(row.map(escapeCsvCell).join(','));
      });
    }
  }

  return `${lines.join('\n')}\n`;
}
