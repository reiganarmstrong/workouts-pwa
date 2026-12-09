import { describe, expect, it } from 'vitest';
import {
  buildExerciseProgressSeries,
  computeWorkoutStats,
  detectActiveWorkoutPRs,
  detectPersonalRecords,
  estimateOneRepMax,
  estimateOneRepMaxBrzycki,
  resolveWeightUnit,
} from '../analytics.js';
import type { Workout, WorkoutExercise, WorkoutSet } from '../workout.js';

function makeSet(overrides: Partial<WorkoutSet> = {}): WorkoutSet {
  return {
    id: crypto.randomUUID(),
    setType: 'normal',
    weight: 185,
    reps: 5,
    durationSeconds: null,
    distance: null,
    rpe: null,
    isCompleted: true,
    completedAt: '2026-10-01T10:15:00.000Z',
    ...overrides,
  };
}

function makeExercise(
  exerciseId: string,
  sets: WorkoutSet[],
  overrides: Partial<WorkoutExercise> = {},
): WorkoutExercise {
  return {
    id: crypto.randomUUID(),
    exerciseId,
    sortOrder: 0,
    restTimerSeconds: 90,
    unitOverride: null,
    supersetGroupId: null,
    notes: null,
    sets,
    ...overrides,
  };
}

function makeWorkout(
  exercises: WorkoutExercise[],
  overrides: Partial<Workout> = {},
): Workout {
  return {
    id: crypto.randomUUID(),
    userId: '11111111-1111-4111-8111-111111111111',
    routineId: null,
    name: 'Push Day',
    notes: null,
    startedAt: '2026-10-01T10:00:00.000Z',
    completedAt: '2026-10-01T10:45:00.000Z',
    durationSeconds: 2700,
    exercises,
    updatedAt: '2026-10-01T10:45:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

describe('estimateOneRepMax (Epley)', () => {
  it('returns the exact weight when reps is 1', () => {
    expect(estimateOneRepMax(225, 1)).toBe(225);
  });

  it('computes Epley formula weight * (1 + reps / 30) for reps > 1', () => {
    // 180 * (1 + 10 / 30) = 180 * 4/3 = 240
    expect(estimateOneRepMax(180, 10)).toBeCloseTo(240, 5);
    // 200 * (1 + 6 / 30) = 200 * 1.2 = 240
    expect(estimateOneRepMax(200, 6)).toBeCloseTo(240, 5);
    // 185 * (1 + 8 / 30) = 234.333333...
    expect(estimateOneRepMax(185, 8)).toBeCloseTo(234.3333, 3);
  });

  it('returns 0 for zero, negative, or non-finite inputs', () => {
    expect(estimateOneRepMax(0, 5)).toBe(0);
    expect(estimateOneRepMax(185, 0)).toBe(0);
    expect(estimateOneRepMax(-100, 5)).toBe(0);
    expect(estimateOneRepMax(100, -3)).toBe(0);
    expect(estimateOneRepMax(Number.NaN, 5)).toBe(0);
    expect(estimateOneRepMax(185, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('computeWorkoutStats', () => {
  it('computes total volume, completed sets count, and duration from completed sets only', () => {
    const benchId = '22222222-2222-4222-8222-222222222222';
    const workout = makeWorkout(
      [
        makeExercise(benchId, [
          makeSet({ setType: 'warmup', weight: 95, reps: 10, isCompleted: true }), // 950
          makeSet({ setType: 'normal', weight: 185, reps: 8, isCompleted: true }), // 1480
          makeSet({ setType: 'normal', weight: 205, reps: 5, isCompleted: false }), // ignored (uncompleted)
          makeSet({ setType: 'normal', weight: null, reps: 10, isCompleted: true }), // 0 volume, counts as completed set
        ]),
      ],
      { durationSeconds: 3120 },
    );

    const stats = computeWorkoutStats(workout);
    expect(stats.totalVolume).toBe(2430);
    expect(stats.completedSets).toBe(3);
    expect(stats.totalSets).toBe(4);
    expect(stats.durationSeconds).toBe(3120);
  });
});

describe('detectPersonalRecords', () => {
  const benchId = '22222222-2222-4222-8222-222222222222';

  it('detects all 4 PR types chronologically regardless of input array order and handles ties strictly', () => {
    const w1Set1 = makeSet({ id: 'a0000001-0000-4000-8000-000000000001', weight: 185, reps: 5 });
    const w1 = makeWorkout([makeExercise(benchId, [w1Set1])], {
      id: 'b0000001-0000-4000-8000-000000000001',
      completedAt: '2026-10-01T10:45:00.000Z',
    });

    // Exact tie with w1 -> should produce ZERO new PRs
    const w2Set1 = makeSet({ id: 'a0000002-0000-4000-8000-000000000001', weight: 185, reps: 5 });
    const w2 = makeWorkout([makeExercise(benchId, [w2Set1])], {
      id: 'b0000002-0000-4000-8000-000000000002',
      completedAt: '2026-10-05T10:45:00.000Z',
    });

    // Higher volume & higher 1RM via more reps at same weight (185 x 8 = 1480 vol, ~234.33 1RM), NOT heaviest weight
    const w3Set1 = makeSet({ id: 'a0000003-0000-4000-8000-000000000001', weight: 185, reps: 8 });
    const w3 = makeWorkout([makeExercise(benchId, [w3Set1])], {
      id: 'b0000003-0000-4000-8000-000000000003',
      completedAt: '2026-10-10T10:45:00.000Z',
    });

    // Heavier single (225 x 1): new heaviest_weight (225 > 185), NOT best_1rm (225 < 234.33), NOT best_set_volume (225 < 1480)
    const w4Set1 = makeSet({ id: 'a0000004-0000-4000-8000-000000000001', weight: 225, reps: 1 });
    const w4 = makeWorkout([makeExercise(benchId, [w4Set1])], {
      id: 'b0000004-0000-4000-8000-000000000004',
      completedAt: '2026-10-15T10:45:00.000Z',
    });

    // Two working sets of 150 x 6 (900 each -> 1800 session vol > 1480): ONLY best_session_volume
    const w5Set1 = makeSet({ id: 'a0000005-0000-4000-8000-000000000001', weight: 150, reps: 6 });
    const w5Set2 = makeSet({ id: 'a0000005-0000-4000-8000-000000000002', weight: 150, reps: 6 });
    const w5 = makeWorkout([makeExercise(benchId, [w5Set1, w5Set2])], {
      id: 'b0000005-0000-4000-8000-000000000005',
      completedAt: '2026-10-20T10:45:00.000Z',
    });

    // Pass unsorted to ensure chronological sorting
    const summary = detectPersonalRecords([w4, w2, w5, w1, w3]);

    expect((summary.byWorkoutId[w1.id] ?? []).map((r) => r.type).sort()).toEqual([
      'best_1rm',
      'best_session_volume',
      'best_set_volume',
      'heaviest_weight',
    ]);
    expect(summary.byWorkoutId[w2.id] ?? []).toEqual([]);
    expect((summary.byWorkoutId[w3.id] ?? []).map((r) => r.type).sort()).toEqual([
      'best_1rm',
      'best_session_volume',
      'best_set_volume',
    ]);
    expect((summary.byWorkoutId[w4.id] ?? []).map((r) => r.type)).toEqual(['heaviest_weight']);
    expect((summary.byWorkoutId[w5.id] ?? []).map((r) => r.type)).toEqual(['best_session_volume']);

    const bests = summary.allTimeBestByExerciseId[benchId];
    expect(bests?.heaviest_weight?.value).toBe(225);
    expect(bests?.best_1rm?.value).toBeCloseTo(234.3333, 3);
    expect(bests?.best_set_volume?.value).toBe(1480);
    expect(bests?.best_session_volume?.value).toBe(1800);
  });

  it('strictly excludes warmup (W) sets, uncompleted sets, and soft-deleted workouts', () => {
    const w1 = makeWorkout(
      [
        makeExercise(benchId, [
          makeSet({ setType: 'warmup', weight: 300, reps: 10, isCompleted: true }),
          makeSet({ setType: 'normal', weight: 250, reps: 5, isCompleted: false }),
          makeSet({ setType: 'normal', weight: 135, reps: 5, isCompleted: true }),
        ]),
      ],
      { id: 'b0000010-0000-4000-8000-000000000010', completedAt: '2026-10-01T10:00:00.000Z' },
    );

    const deletedWorkout = makeWorkout(
      [makeExercise(benchId, [makeSet({ weight: 500, reps: 5, isCompleted: true })])],
      {
        id: 'b0000011-0000-4000-8000-000000000011',
        completedAt: '2026-10-02T10:00:00.000Z',
        deletedAt: '2026-10-02T11:00:00.000Z',
      },
    );

    const summary = detectPersonalRecords([w1, deletedWorkout]);
    const bests = summary.allTimeBestByExerciseId[benchId];
    expect(bests?.heaviest_weight?.value).toBe(135);
    expect(bests?.best_set_volume?.value).toBe(675);
    expect(bests?.best_session_volume?.value).toBe(675);
    expect(summary.byWorkoutId[deletedWorkout.id]).toBeUndefined();
  });

  it('maintains weight unit consistency across lb and kg workouts', () => {
    // Workout 1 in kg: 100 kg x 5 (~220.46 lb)
    const wKg = makeWorkout(
      [makeExercise(benchId, [makeSet({ weight: 100, reps: 5 })], { unitOverride: 'kg' })],
      { id: 'b0000020-0000-4000-8000-000000000020', completedAt: '2026-10-01T10:00:00.000Z' },
    );

    // Workout 2 in lb: 200 lb x 5 (~90.72 kg) — raw number 200 > 100, but lighter in actual mass!
    const wLbLighter = makeWorkout(
      [makeExercise(benchId, [makeSet({ weight: 200, reps: 5 })], { unitOverride: 'lb' })],
      { id: 'b0000021-0000-4000-8000-000000000021', completedAt: '2026-10-05T10:00:00.000Z' },
    );

    // Workout 3 in lb: 225 lb x 5 (~102.06 kg) — genuinely heavier than 100 kg!
    const wLbHeavier = makeWorkout(
      [makeExercise(benchId, [makeSet({ weight: 225, reps: 5 })], { unitOverride: 'lb' })],
      { id: 'b0000022-0000-4000-8000-000000000022', completedAt: '2026-10-10T10:00:00.000Z' },
    );

    const summary = detectPersonalRecords([wKg, wLbLighter, wLbHeavier], { defaultUnit: 'lb' });
    expect(summary.byWorkoutId[wLbLighter.id] ?? []).toEqual([]);
    expect((summary.byWorkoutId[wLbHeavier.id] ?? []).map((r) => r.type).sort()).toEqual([
      'best_1rm',
      'best_session_volume',
      'best_set_volume',
      'heaviest_weight',
    ]);
    expect(summary.allTimeBestByExerciseId[benchId]?.heaviest_weight?.unit).toBe('lb');
    expect(summary.allTimeBestByExerciseId[benchId]?.heaviest_weight?.value).toBe(225);
  });
});

/** Live PR types for one completed set done as the only set of an active workout. */
function livePRsForSet(
  exerciseId: string,
  set: WorkoutSet,
  prior: Workout[],
  options?: Parameters<typeof detectActiveWorkoutPRs>[2],
  exerciseOverrides: Partial<WorkoutExercise> = {},
) {
  const active = makeWorkout([makeExercise(exerciseId, [set], exerciseOverrides)]);
  return detectActiveWorkoutPRs(active, prior, options)[set.id] ?? [];
}

describe('detectActiveWorkoutPRs', () => {
  const squatId = '33333333-3333-4333-8333-333333333333';

  it('flags live PRs when a completed working set beats prior workouts and ignores warmups, uncompleted sets, and ties', () => {
    const prior = [
      makeWorkout([makeExercise(squatId, [makeSet({ weight: 225, reps: 5 })])], {
        completedAt: '2026-10-01T10:00:00.000Z',
      }),
    ];

    // Warmup set heavier than prior -> []
    expect(
      livePRsForSet(squatId, makeSet({ setType: 'warmup', weight: 315, reps: 5 }), prior),
    ).toEqual([]);

    // Uncompleted set heavier than prior -> []
    expect(
      livePRsForSet(squatId, makeSet({ weight: 315, reps: 5, isCompleted: false }), prior),
    ).toEqual([]);

    // Exact tie -> []
    expect(livePRsForSet(squatId, makeSet({ weight: 225, reps: 5 }), prior)).toEqual([]);

    // Heavier single (245 x 1): beats heaviest_weight (245 > 225), not 1RM (245 < 262.5), not set vol (245 < 1125)
    expect(livePRsForSet(squatId, makeSet({ weight: 245, reps: 1 }), prior)).toEqual([
      'heaviest_weight',
    ]);

    // New 5RM (235 x 5): beats all 3 set-level PR types
    expect(livePRsForSet(squatId, makeSet({ weight: 235, reps: 5 }), prior).sort()).toEqual([
      'best_1rm',
      'best_set_volume',
      'heaviest_weight',
    ]);
  });

  it('respects unit consistency when comparing a live set in kg against prior workouts in lb', () => {
    // Prior: 225 lb x 5 (~102.06 kg)
    const prior = [
      makeWorkout([makeExercise(squatId, [makeSet({ weight: 225, reps: 5 })], { unitOverride: 'lb' })], {
        completedAt: '2026-10-01T10:00:00.000Z',
      }),
    ];
    const kg = { unitOverride: 'kg' as const };

    // Live set: 100 kg x 5 (~220.46 lb) -> NOT a PR
    expect(
      livePRsForSet(squatId, makeSet({ weight: 100, reps: 5 }), prior, { defaultUnit: 'lb' }, kg),
    ).toEqual([]);

    // Live set: 105 kg x 5 (~231.49 lb) -> PR!
    expect(
      livePRsForSet(squatId, makeSet({ weight: 105, reps: 5 }), prior, { defaultUnit: 'lb' }, kg).sort(),
    ).toEqual(['best_1rm', 'best_set_volume', 'heaviest_weight']);
  });

  it('only badges the best set of the session, not every set that beats history', () => {
    // First time doing the exercise: warmups, then 20 x 11 and a lighter 10 x 3 back-off set.
    const top = makeSet({ weight: 20, reps: 11 });
    const backOff = makeSet({ weight: 10, reps: 3 });
    const active = makeWorkout([
      makeExercise(squatId, [
        makeSet({ setType: 'warmup', weight: 10, reps: 2 }),
        makeSet({ setType: 'warmup', weight: 20, reps: 1 }),
        top,
        backOff,
      ]),
    ]);

    const live = detectActiveWorkoutPRs(active, []);
    expect(live[top.id]?.sort()).toEqual(['best_1rm', 'best_set_volume', 'heaviest_weight']);
    expect(live[backOff.id]).toBeUndefined();
    expect(Object.keys(live)).toEqual([top.id]);
  });

  it('moves a badge to a later set that beats an earlier one in the same session', () => {
    const first = makeSet({ weight: 100, reps: 5 });
    const heavier = makeSet({ weight: 110, reps: 3 });
    const live = detectActiveWorkoutPRs(
      makeWorkout([makeExercise(squatId, [first, heavier])]),
      [],
    );
    // 100x5: 1RM 116.7, volume 500. 110x3: 1RM 121, volume 330.
    expect(live[first.id]).toEqual(['best_set_volume']);
    expect(live[heavier.id]?.sort()).toEqual(['best_1rm', 'heaviest_weight']);
  });
});

describe('buildExerciseProgressSeries', () => {
  const deadliftId = '44444444-4444-4444-8444-444444444444';

  it('returns chronologically ordered data points excluding warmups, uncompleted sets, and deleted workouts', () => {
    const wLater = makeWorkout(
      [
        makeExercise(deadliftId, [
          makeSet({ setType: 'warmup', weight: 135, reps: 10, isCompleted: true }),
          makeSet({ weight: 315, reps: 5, isCompleted: true }), // est1rm 367.5, vol 1575
          makeSet({ weight: 275, reps: 8, isCompleted: true }), // est1rm 348.33, vol 2200, maxReps 8
          makeSet({ weight: 405, reps: 1, isCompleted: false }), // ignored
        ]),
      ],
      {
        id: 'c0000002-0000-4000-8000-000000000002',
        name: 'Pull B',
        completedAt: '2026-10-15T10:00:00.000Z',
      },
    );

    const wEarlier = makeWorkout(
      [
        makeExercise(deadliftId, [
          makeSet({ weight: 295, reps: 5, isCompleted: true }), // est1rm 344.17, vol 1475
        ]),
      ],
      {
        id: 'c0000001-0000-4000-8000-000000000001',
        name: 'Pull A',
        completedAt: '2026-10-01T10:00:00.000Z',
      },
    );

    const wDeleted = makeWorkout(
      [makeExercise(deadliftId, [makeSet({ weight: 500, reps: 1, isCompleted: true })])],
      {
        id: 'c0000003-0000-4000-8000-000000000003',
        completedAt: '2026-10-20T10:00:00.000Z',
        deletedAt: '2026-10-20T11:00:00.000Z',
      },
    );

    const series = buildExerciseProgressSeries(deadliftId, [wLater, wDeleted, wEarlier]);
    expect(series).toHaveLength(2);
    expect(series[0]?.workoutId).toBe(wEarlier.id);
    expect(series[0]?.date).toBe('2026-10-01T10:00:00.000Z');
    expect(series[0]?.maxWeight).toBe(295);
    expect(series[0]?.est1rm).toBeCloseTo(344.1667, 3);
    expect(series[0]?.totalVolume).toBe(1475);
    expect(series[0]?.maxReps).toBe(5);

    expect(series[1]?.workoutId).toBe(wLater.id);
    expect(series[1]?.maxWeight).toBe(315);
    expect(series[1]?.est1rm).toBeCloseTo(367.5, 3);
    expect(series[1]?.totalVolume).toBe(3775); // 1575 + 2200 (warmup excluded)
    expect(series[1]?.maxReps).toBe(8);
  });
});

describe('estimateOneRepMaxBrzycki', () => {
  it('computes weight * 36 / (37 - reps) and returns the weight itself for a single', () => {
    expect(estimateOneRepMaxBrzycki(225, 1)).toBe(225);
    // 100 * 36 / 27 = 133.333...
    expect(estimateOneRepMaxBrzycki(100, 10)).toBeCloseTo(133.3333, 3);
    // 200 * 36 / 32 = 225
    expect(estimateOneRepMaxBrzycki(200, 5)).toBeCloseTo(225, 5);
  });

  it('returns 0 for invalid inputs and rep counts where the formula breaks down', () => {
    expect(estimateOneRepMaxBrzycki(0, 5)).toBe(0);
    expect(estimateOneRepMaxBrzycki(100, 0)).toBe(0);
    expect(estimateOneRepMaxBrzycki(100, 37)).toBe(0);
    expect(estimateOneRepMaxBrzycki(Number.NaN, 5)).toBe(0);
  });

  it('is selectable on estimateOneRepMax while Epley stays the default', () => {
    expect(estimateOneRepMax(100, 10)).toBeCloseTo(133.3333, 3); // Epley: 100 * (1 + 10/30)
    expect(estimateOneRepMax(200, 5, 'brzycki')).toBeCloseTo(225, 5);
    expect(estimateOneRepMax(200, 5, 'epley')).toBeCloseTo(233.3333, 3);
  });
});

describe('resolveWeightUnit', () => {
  it('prefers the workout override, then the exercise override, then the user default', () => {
    expect(resolveWeightUnit({ workoutOverride: 'kg', exerciseOverride: 'lb', defaultUnit: 'lb' })).toBe('kg');
    expect(resolveWeightUnit({ workoutOverride: null, exerciseOverride: 'kg', defaultUnit: 'lb' })).toBe('kg');
    expect(resolveWeightUnit({ exerciseOverride: null, defaultUnit: 'kg' })).toBe('kg');
  });
});

describe('detectPersonalRecords by tracking type', () => {
  const PULLUP = 'assisted-pullup';
  const CARRY = 'farmers-carry';
  const PLANK = 'plank';

  it('treats less assistance as better for assisted bodyweight and never uses assistance as load', () => {
    const w1 = makeWorkout(
      [makeExercise(PULLUP, [makeSet({ weight: 50, reps: 8 })])],
      { completedAt: '2026-10-01T10:45:00.000Z' },
    );
    const w2 = makeWorkout(
      [makeExercise(PULLUP, [makeSet({ weight: 30, reps: 8 })])],
      { completedAt: '2026-10-03T10:45:00.000Z' },
    );
    const w3 = makeWorkout(
      [makeExercise(PULLUP, [makeSet({ weight: 70, reps: 12 })])],
      { completedAt: '2026-10-05T10:45:00.000Z' },
    );
    const summary = detectPersonalRecords([w3, w1, w2], {
      defaultUnit: 'lb',
      exerciseTrackingTypes: { [PULLUP]: 'assisted_bodyweight' },
    });

    expect(summary.records.map((r) => [r.workoutId, r.type, r.value])).toEqual([
      [w1.id, 'least_assistance', 50],
      [w2.id, 'least_assistance', 30],
    ]);
  });

  it('counts an unassisted set (0 assistance) as the best assisted result', () => {
    const prior = [
      makeWorkout([makeExercise(PULLUP, [makeSet({ weight: 20, reps: 5 })])]),
    ];
    const options = {
      defaultUnit: 'lb' as const,
      exerciseTrackingTypes: { [PULLUP]: 'assisted_bodyweight' as const },
    };
    expect(livePRsForSet(PULLUP, makeSet({ weight: 0, reps: 5 }), prior, options)).toEqual([
      'least_assistance',
    ]);
    expect(livePRsForSet(PULLUP, makeSet({ weight: 40, reps: 15 }), prior, options)).toEqual([]);
  });

  it('only awards heaviest weight for loaded duration and distance exercises', () => {
    const workout = makeWorkout([
      makeExercise(CARRY, [makeSet({ weight: 100, reps: 2, distance: 40, durationSeconds: 60 })]),
      makeExercise(PLANK, [makeSet({ weight: 25, reps: 1, durationSeconds: 90 })]),
    ]);
    const summary = detectPersonalRecords([workout], {
      defaultUnit: 'lb',
      exerciseTrackingTypes: { [CARRY]: 'distance_duration', [PLANK]: 'duration' },
    });
    expect(summary.records.map((r) => [r.exerciseId, r.type])).toEqual([
      [CARRY, 'heaviest_weight'],
      [PLANK, 'heaviest_weight'],
    ]);
  });
});

describe('computeWorkoutStats unit handling', () => {
  it('sums volume in one display unit and skips assistance as load', () => {
    const workout = makeWorkout([
      makeExercise('bench', [makeSet({ weight: 100, reps: 1 })], { unitOverride: 'kg' }),
      makeExercise('row', [makeSet({ weight: 100, reps: 1 })]),
      makeExercise('assisted', [makeSet({ weight: 50, reps: 10 })]),
    ]);
    const stats = computeWorkoutStats(workout, {
      defaultUnit: 'lb',
      displayUnit: 'kg',
      exerciseTrackingTypes: { assisted: 'assisted_bodyweight' },
    });
    // 100 kg + 100 lb (45.359237 kg)
    expect(stats.totalVolume).toBeCloseTo(145.359237, 5);
  });
});
