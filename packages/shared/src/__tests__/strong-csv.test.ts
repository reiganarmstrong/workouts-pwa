import { describe, expect, it } from 'vitest';
import {
  computeWorkoutFingerprint,
  inferExerciseTrackingType,
  inspectStrongCsvColumns,
  parseStrongCsv,
  serializeWorkoutsToStrongCsv,
} from '../strong-csv.js';
import type { Workout } from '../workout.js';

describe('parseStrongCsv', () => {
  it('parses standard comma-delimited Strong CSV with W/1..n/F/D set orders, RPE, and quoted notes with commas and newlines', () => {
    const csv = [
      'Date,Workout Name,Duration,Exercise Name,Set Order,Weight (lb),Reps,Distance,Seconds,Notes,Workout Notes,RPE',
      '2025-03-10 08:15:00,Push Day,1h 12m,"Bench Press (Barbell)",W,135,10,0,0,"Warmup, slow tempo","Great session',
      'Felt strong",',
      '2025-03-10 08:15:00,Push Day,1h 12m,"Bench Press (Barbell)",1,185,8,0,0,"Paused ""at chest""","",8.5',
      '2025-03-10 08:15:00,Push Day,1h 12m,"Bench Press (Barbell)",F,185,6,0,0,"","",10',
      '2025-03-10 08:15:00,Push Day,1h 12m,"Bench Press (Barbell)",D,135,12,0,0,"","",9',
      '2025-03-10 08:15:00,Push Day,1h 12m,Plank,1,0,0,0,75,"Hold tight","",8',
    ].join('\n');

    const result = parseStrongCsv(csv);

    expect(result.detectedWeightUnit).toBe('lb');
    expect(result.workouts).toHaveLength(1);

    const workout = result.workouts[0]!;
    expect(workout.name).toBe('Push Day');
    expect(workout.startedAt).toBe('2025-03-10T08:15:00.000Z');
    expect(workout.durationSeconds).toBe(4320);
    expect(workout.completedAt).toBe('2025-03-10T09:27:00.000Z');
    expect(workout.notes).toBe('Great session\nFelt strong');
    expect(workout.fingerprint).toBe(
      computeWorkoutFingerprint('2025-03-10T08:15:00.000Z', 'Push Day'),
    );

    expect(workout.exercises).toHaveLength(2);
    const bench = workout.exercises[0]!;
    expect(bench.exerciseName).toBe('Bench Press (Barbell)');
    expect(bench.notes).toBe('Warmup, slow tempo\nPaused "at chest"');
    expect(bench.sets.map((s) => s.setType)).toEqual(['warmup', 'normal', 'failure', 'drop']);
    expect(bench.sets[0]).toMatchObject({ weight: 135, reps: 10, rpe: null });
    expect(bench.sets[1]).toMatchObject({ weight: 185, reps: 8, rpe: 8.5 });
    expect(bench.sets[2]).toMatchObject({ weight: 185, reps: 6, rpe: 10 });
    expect(bench.sets[3]).toMatchObject({ weight: 135, reps: 12, rpe: 9 });

    const plank = workout.exercises[1]!;
    expect(plank.exerciseName).toBe('Plank');
    expect(plank.sets).toHaveLength(1);
    expect(plank.sets[0]).toMatchObject({
      setType: 'normal',
      weight: null,
      reps: null,
      durationSeconds: 75,
      rpe: 8,
    });
  });

  it('handles semicolon-delimited CSV, BOM prefix, kg weight column, distance (km), and various duration formats', () => {
    const csv = [
      '\uFEFFDate;Workout Name;Workout Duration;Exercise Name;Set Order;Weight (kg);Reps;Distance (km);Seconds;Notes;Workout Notes;RPE',
      '2025-04-01 07:00:00;Morning Run;45m;Running;1;0;0;5.2;1800;Easy pace;Nice weather;',
      '2025-04-02 18:00:00;Pull Day;3600s;Pull Up;1;0;10;0;0;;;7.5',
      '2025-04-02 18:00:00;Pull Day;3600s;Barbell Row;1;80.5;8;0;0;;;8',
      '2025-04-02 18:00:00;Pull Day;3600s;Barbell Row;Rest Timer;0;0;0;90;;;',
    ].join('\r\n');

    const result = parseStrongCsv(csv);

    expect(result.detectedWeightUnit).toBe('kg');
    expect(result.workouts).toHaveLength(2);

    const run = result.workouts[0]!;
    expect(run.name).toBe('Morning Run');
    expect(run.durationSeconds).toBe(2700);
    expect(run.exercises[0]?.sets[0]).toMatchObject({
      distance: 5.2,
      durationSeconds: 1800,
    });

    const pull = result.workouts[1]!;
    expect(pull.name).toBe('Pull Day');
    expect(pull.durationSeconds).toBe(3600);
    expect(pull.exercises).toHaveLength(2);
    // Rest Timer row should be ignored
    expect(pull.exercises[1]?.sets).toHaveLength(1);
    expect(pull.exercises[1]?.sets[0]?.weight).toBe(80.5);
  });

  it('infers exercise tracking types from parsed sets', () => {
    expect(
      inferExerciseTrackingType([
        { setType: 'normal', weight: 185, reps: 5, durationSeconds: null, distance: null, rpe: null },
      ]),
    ).toBe('weight_reps');

    expect(
      inferExerciseTrackingType([
        { setType: 'normal', weight: null, reps: 12, durationSeconds: null, distance: null, rpe: null },
      ]),
    ).toBe('bodyweight');

    expect(
      inferExerciseTrackingType([
        { setType: 'normal', weight: null, reps: null, durationSeconds: 60, distance: null, rpe: null },
      ]),
    ).toBe('duration');

    expect(
      inferExerciseTrackingType([
        { setType: 'normal', weight: null, reps: null, durationSeconds: 1200, distance: 3.1, rpe: null },
      ]),
    ).toBe('distance_duration');
  });

  it('produces deterministic fingerprints for duplicate detection', () => {
    const fp1 = computeWorkoutFingerprint('2025-03-10T08:15:00.000Z', 'Push Day');
    const fp2 = computeWorkoutFingerprint(new Date('2025-03-10T08:15:00.999Z'), '  push day  ');
    const fp3 = computeWorkoutFingerprint('2025-03-10T08:16:00.000Z', 'Push Day');

    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fp3);
  });

  it('handles European decimal commas with semicolon delimiter, HH:MM:SS durations, and missing headers gracefully', () => {
    const euCsv = [
      'Date;Workout Name;Duration;Exercise Name;Set Order;Weight (kg);Reps;Distance;Seconds;Notes;Workout Notes;RPE',
      '2025-06-01 09:00:00;Leg Day;01:05:30;Squat (Barbell);1;102,5;5;0;0;;;8,5',
    ].join('\n');

    const euResult = parseStrongCsv(euCsv);
    expect(euResult.detectedWeightUnit).toBe('kg');
    expect(euResult.workouts).toHaveLength(1);
    expect(euResult.workouts[0]?.durationSeconds).toBe(3930);
    expect(euResult.workouts[0]?.exercises[0]?.sets[0]).toMatchObject({
      weight: 102.5,
      reps: 5,
      rpe: 8.5,
    });

    const badCsv = 'Foo,Bar\n1,2';
    const badResult = parseStrongCsv(badCsv);
    expect(badResult.workouts).toEqual([]);
    expect(badResult.warnings.length).toBeGreaterThan(0);
  });
});

describe('serializeWorkoutsToStrongCsv', () => {
  it('round-trips workouts cleanly through Strong CSV export and re-parse', () => {
    const workouts: Workout[] = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        userId: '22222222-2222-4222-8222-222222222222',
        routineId: null,
        name: 'Upper, Power',
        notes: 'Line 1\nLine "2"',
        startedAt: '2025-05-01T14:30:00.000Z',
        completedAt: '2025-05-01T15:25:00.000Z',
        durationSeconds: 3300,
        updatedAt: '2025-05-01T15:25:00.000Z',
        deletedAt: null,
        exercises: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            exerciseId: '44444444-4444-4444-8444-444444444444',
            sortOrder: 0,
            restTimerSeconds: 120,
            unitOverride: 'lb',
            supersetGroupId: null,
            notes: 'Pause at bottom',
            sets: [
              {
                id: '55555555-5555-4555-8555-555555555555',
                setType: 'warmup',
                weight: 135,
                reps: 8,
                durationSeconds: null,
                distance: null,
                rpe: null,
                isCompleted: true,
                completedAt: '2025-05-01T14:35:00.000Z',
              },
              {
                id: '66666666-6666-4666-8666-666666666666',
                setType: 'normal',
                weight: 205,
                reps: 5,
                durationSeconds: null,
                distance: null,
                rpe: 8.5,
                isCompleted: true,
                completedAt: '2025-05-01T14:40:00.000Z',
              },
              {
                id: '77777777-7777-4777-8777-777777777777',
                setType: 'failure',
                weight: 205,
                reps: 4,
                durationSeconds: null,
                distance: null,
                rpe: 10,
                isCompleted: true,
                completedAt: '2025-05-01T14:45:00.000Z',
              },
              {
                id: '88888888-8888-4888-8888-888888888888',
                setType: 'drop',
                weight: 155,
                reps: 10,
                durationSeconds: null,
                distance: null,
                rpe: 9,
                isCompleted: true,
                completedAt: '2025-05-01T14:47:00.000Z',
              },
            ],
          },
        ],
      },
    ];

    const exerciseMap = new Map([
      ['44444444-4444-4444-8444-444444444444', { name: 'Bench Press (Barbell)' }],
    ]);

    const csv = serializeWorkoutsToStrongCsv(workouts, exerciseMap);
    const reparsed = parseStrongCsv(csv);

    expect(reparsed.workouts).toHaveLength(1);
    const w = reparsed.workouts[0]!;
    expect(w.name).toBe('Upper, Power');
    expect(w.notes).toBe('Line 1\nLine "2"');
    expect(w.startedAt).toBe('2025-05-01T14:30:00.000Z');
    expect(w.durationSeconds).toBe(3300);
    expect(w.fingerprint).toBe(computeWorkoutFingerprint(workouts[0]!.startedAt, workouts[0]!.name));
    expect(w.exercises).toHaveLength(1);
    expect(w.exercises[0]?.exerciseName).toBe('Bench Press (Barbell)');
    expect(w.exercises[0]?.notes).toBe('Pause at bottom');
    expect(w.exercises[0]?.sets.map((s) => s.setType)).toEqual([
      'warmup',
      'normal',
      'failure',
      'drop',
    ]);
    expect(w.exercises[0]?.sets[1]).toMatchObject({ weight: 205, reps: 5, rpe: 8.5 });

    // Exporting in a local zone writes wall-clock time that re-imports to the same instant
    const localCsv = serializeWorkoutsToStrongCsv(workouts, exerciseMap, {
      timeZone: 'America/New_York',
    });
    expect(localCsv).toContain('2025-05-01 10:30:00');
    expect(
      parseStrongCsv(localCsv, { timeZone: 'America/New_York' }).workouts[0]?.startedAt,
    ).toBe('2025-05-01T14:30:00.000Z');
  });
});

describe('Strong CSV local timestamps', () => {
  const csv = (date: string) =>
    [
      'Date,Workout Name,Duration,Exercise Name,Set Order,Weight (lb),Reps',
      `${date},Push Day,1h,Bench Press (Barbell),1,185,8`,
    ].join('\n');

  it('defaults to UTC when no time zone is given', () => {
    expect(parseStrongCsv(csv('2025-03-10 08:15:00')).workouts[0]?.startedAt).toBe(
      '2025-03-10T08:15:00.000Z',
    );
  });

  it('interprets timestamps as wall-clock time in an IANA time zone, including DST', () => {
    const tz = { timeZone: 'America/New_York' };
    // EDT (UTC-4) after the 2025-03-09 switch, EST (UTC-5) in January
    expect(parseStrongCsv(csv('2025-03-10 08:15:00'), tz).workouts[0]?.startedAt).toBe(
      '2025-03-10T12:15:00.000Z',
    );
    expect(parseStrongCsv(csv('2025-01-15 23:30:00'), tz).workouts[0]?.startedAt).toBe(
      '2025-01-16T04:30:00.000Z',
    );
  });

  it('accepts a fixed UTC offset in minutes east of UTC', () => {
    expect(
      parseStrongCsv(csv('2025-03-10 08:15:00'), { utcOffsetMinutes: 60 }).workouts[0]?.startedAt,
    ).toBe('2025-03-10T07:15:00.000Z');
  });
});

describe('Strong CSV column mapping', () => {
  const custom = [
    'When,Session,Lift,Kilos,Count,Kind',
    '2025-05-01 18:00:00,Leg Day,Back Squat,100,5,1',
    '2025-05-01 18:00:00,Leg Day,Back Squat,110,3,F',
  ].join('\n');

  it('reports which required fields could not be auto-detected', () => {
    const inspection = inspectStrongCsvColumns(custom);
    expect(inspection.headers).toEqual(['When', 'Session', 'Lift', 'Kilos', 'Count', 'Kind']);
    expect(inspection.missingRequired).toEqual(['date', 'exerciseName']);
    expect(parseStrongCsv(custom).workouts).toEqual([]);
  });

  it('parses a CSV with user-mapped headers', () => {
    const result = parseStrongCsv(custom, {
      columnMapping: {
        date: 'When',
        workoutName: 'Session',
        exerciseName: 'Lift',
        weight: 'Kilos',
        reps: 'Count',
        setOrder: 'Kind',
      },
      weightUnit: 'kg',
    });
    expect(result.warnings).toEqual([]);
    expect(result.detectedWeightUnit).toBe('kg');
    expect(result.workouts).toHaveLength(1);
    expect(result.workouts[0]).toMatchObject({
      name: 'Leg Day',
      startedAt: '2025-05-01T18:00:00.000Z',
      exercises: [
        {
          exerciseName: 'Back Squat',
          sets: [
            { setType: 'normal', weight: 100, reps: 5 },
            { setType: 'failure', weight: 110, reps: 3 },
          ],
        },
      ],
    });
    expect(inspectStrongCsvColumns(custom, { date: 'When', exerciseName: 'Lift' }).missingRequired).toEqual([]);
  });
});
