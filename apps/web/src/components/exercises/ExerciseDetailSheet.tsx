import {
  EQUIPMENT_LABELS,
  MUSCLE_GROUP_LABELS,
  PERSONAL_RECORD_LABELS,
  TRACKING_TYPE_LABELS,
  buildExerciseProgressSeries,
  detectPersonalRecords,
  type Exercise,
  type ExerciseProgressPoint,
  type WeightUnit,
  type Workout,
} from '@workouts/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { Trophy } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PrBadge, formatWeightValue } from '@/components/history/PrBadge';
import { Button } from '@/components/ui/button';
import {
  InsetGroup,
  InsetGroupFooter,
  InsetGroupHeader,
  InsetRow,
} from '@/components/ui/grouped-list';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Sheet } from '@/components/ui/sheet';
import { workoutsDb } from '@/db/workouts-db';
import { useAuth } from '@/lib/auth';

type ChartMetric = 'est1rm' | 'maxWeight' | 'totalVolume' | 'maxReps';

const METRIC_META: Record<
  ChartMetric,
  { label: string; usesWeightUnit: boolean; emptyUnit: string }
> = {
  est1rm: { label: 'Est. 1RM', usesWeightUnit: true, emptyUnit: '' },
  maxWeight: { label: 'Max Weight', usesWeightUnit: true, emptyUnit: '' },
  totalVolume: { label: 'Volume', usesWeightUnit: true, emptyUnit: '' },
  maxReps: { label: 'Max Reps', usesWeightUnit: false, emptyUnit: 'reps' },
};

export interface ExerciseDetailSheetProps {
  open: boolean;
  exercise: Exercise | null;
  onClose: () => void;
  onEditCustomExercise?: (exercise: Exercise) => void;
}

interface ChartDatum {
  index: number;
  workoutId: string;
  dateIso: string;
  shortDate: string;
  fullDate: string;
  value: number;
  point: ExerciseProgressPoint;
}

export function ExerciseDetailSheet({
  open,
  exercise,
  onClose,
  onEditCustomExercise,
}: ExerciseDetailSheetProps) {
  const { user } = useAuth();
  const gradientId = useId().replace(/:/g, '');
  const [metric, setMetric] = useState<ChartMetric>('est1rm');
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setMetric('est1rm');
    setScrubIndex(null);
  }, [open, exercise?.id]);

  const workouts = useLiveQuery(
    () => {
      if (!user) return [] as Workout[];
      return workoutsDb.workouts
        .filter((w) => w.userId === user.id && w.deletedAt === null)
        .toArray();
    },
    [user?.id],
    [] as Workout[],
  );

  const displayUnit: WeightUnit = exercise?.unitOverride ?? 'lb';

  const series = useMemo(() => {
    if (!exercise) return [];
    return buildExerciseProgressSeries(exercise.id, workouts, {
      defaultUnit: 'lb',
      displayUnit,
      exerciseUnits: { [exercise.id]: exercise.unitOverride },
    });
  }, [exercise, workouts, displayUnit]);

  const prSummary = useMemo(() => {
    if (!exercise) return null;
    return detectPersonalRecords(workouts, {
      defaultUnit: 'lb',
      exerciseUnits: { [exercise.id]: exercise.unitOverride },
    });
  }, [exercise, workouts]);

  const chartData = useMemo<ChartDatum[]>(() => {
    return series.map((point, index) => {
      const d = new Date(point.date);
      const rawValue = point[metric];
      return {
        index,
        workoutId: point.workoutId,
        dateIso: point.date,
        shortDate: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        fullDate: d.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }),
        value: Math.round(rawValue * 10) / 10,
        point,
      };
    });
  }, [series, metric]);

  const maxMetricIndex = useMemo(() => {
    if (chartData.length === 0) return -1;
    let bestIdx = 0;
    for (let i = 1; i < chartData.length; i += 1) {
      if (chartData[i]!.value > chartData[bestIdx]!.value) {
        bestIdx = i;
      }
    }
    return bestIdx;
  }, [chartData]);

  const exercisePRsByWorkout = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!exercise || !prSummary) return map;
    const list = prSummary.byExerciseId[exercise.id] ?? [];
    for (const pr of list) {
      const bucket = map.get(pr.workoutId) ?? [];
      bucket.push(PERSONAL_RECORD_LABELS[pr.type]);
      map.set(pr.workoutId, bucket);
    }
    return map;
  }, [prSummary, exercise]);

  if (!open || !exercise) return null;

  const metricInfo = METRIC_META[metric];
  const unitSuffix = metricInfo.usesWeightUnit ? displayUnit : metricInfo.emptyUnit;

  const activeDatum =
    chartData.length > 0
      ? chartData[
          scrubIndex !== null && scrubIndex >= 0 && scrubIndex < chartData.length
            ? scrubIndex
            : chartData.length - 1
        ]
      : null;

  const firstDatum = chartData.length > 1 ? chartData[0] : null;
  const delta =
    activeDatum && firstDatum && activeDatum.index > 0
      ? Math.round((activeDatum.value - firstDatum.value) * 10) / 10
      : null;

  const allTimeBests = prSummary?.allTimeBestByExerciseId[exercise.id];

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={exercise.name}
      leading={
        <Button variant="plain" onClick={onClose} className="-ml-2">
          Done
        </Button>
      }
      trailing={
        !exercise.isBuiltIn && onEditCustomExercise ? (
          <Button
            variant="plain"
            onClick={() => onEditCustomExercise(exercise)}
            className="-mr-2 font-semibold"
          >
            Edit
          </Button>
        ) : null
      }
    >
      <div className="pt-3" data-testid="exercise-detail-sheet">
        {/* Subtitle */}
        <div className="px-4 pb-3">
          <h3 className="text-title2 text-label">{exercise.name}</h3>
          <p className="mt-0.5 text-subhead text-label-secondary">
            {MUSCLE_GROUP_LABELS[exercise.muscleGroup]} · {EQUIPMENT_LABELS[exercise.equipment]}
            {exercise.trackingType !== 'weight_reps'
              ? ` · ${TRACKING_TYPE_LABELS[exercise.trackingType]}`
              : ''}
          </p>
        </div>

        {/* Metric Segmented Control */}
        <div className="px-4">
          <SegmentedControl<ChartMetric>
            ariaLabel="Progress chart metric"
            value={metric}
            onChange={(next) => {
              setMetric(next);
              setScrubIndex(null);
            }}
            options={[
              { value: 'est1rm', label: 'Est. 1RM' },
              { value: 'maxWeight', label: 'Max Weight' },
              { value: 'totalVolume', label: 'Volume' },
              { value: 'maxReps', label: 'Max Reps' },
            ]}
          />
        </div>

        {/* Chart card */}
        <div className="mx-4 mt-3 overflow-hidden rounded-[12px] bg-grouped-cell pt-4 pb-3">
          {chartData.length > 0 && activeDatum ? (
            <>
              {/* Live readout */}
              <div className="px-4 pb-2" data-testid="chart-readout">
                <div className="flex items-baseline gap-1.5">
                  <span
                    className="text-[34px] leading-[41px] font-bold tracking-[0.37px] text-label tabular-nums"
                    style={{ fontFamily: 'var(--font-rounded)' }}
                  >
                    {formatWeightValue(activeDatum.value)}
                  </span>
                  <span className="text-title3 text-label-secondary">{unitSuffix}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-footnote text-label-secondary tabular-nums">
                  <span>{activeDatum.fullDate}</span>
                  {delta !== null ? (
                    <span
                      className={
                        delta > 0
                          ? 'font-semibold text-ios-green'
                          : delta < 0
                            ? 'font-semibold text-ios-red'
                            : 'font-semibold text-label-secondary'
                      }
                    >
                      {delta > 0 ? '+' : ''}
                      {formatWeightValue(delta)} {unitSuffix}
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Responsive Recharts AreaChart with fixed pixel height */}
              <div
                className="h-[220px] w-full px-1"
                data-testid="exercise-progress-chart"
              >
                <ResponsiveContainer width="100%" height={220}>
                  <AreaChart
                    data={chartData}
                    margin={{ top: 12, right: 8, left: 8, bottom: 4 }}
                    onMouseMove={(state) => {
                      const idx =
                        typeof state?.activeTooltipIndex === 'number'
                          ? state.activeTooltipIndex
                          : null;
                      if (idx !== null) {
                        setScrubIndex(idx);
                      }
                    }}
                    onMouseLeave={() => setScrubIndex(null)}
                  >
                    <defs>
                      <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--tint)" stopOpacity={0.28} />
                        <stop offset="100%" stopColor="var(--tint)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      stroke="var(--chart-grid)"
                      strokeDasharray="2 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="shortDate"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: 'var(--secondary-label)', fontSize: 11 }}
                      interval="preserveStartEnd"
                      minTickGap={24}
                    />
                    <YAxis
                      orientation="right"
                      axisLine={false}
                      tickLine={false}
                      width={44}
                      tick={{
                        fill: 'var(--secondary-label)',
                        fontSize: 11,
                      }}
                      domain={['auto', 'auto']}
                      tickFormatter={(v: number) => formatWeightValue(v)}
                    />
                    <Tooltip
                      cursor={{ stroke: 'var(--tint)', strokeWidth: 1, strokeDasharray: '3 3' }}
                      content={() => null}
                    />
                    <Area
                      type="monotone"
                      dataKey="value"
                      stroke="var(--tint)"
                      strokeWidth={2.5}
                      fill={`url(#${gradientId})`}
                      isAnimationActive={false}
                      dot={(props) => {
                        const { cx, cy, index } = props;
                        if (typeof cx !== 'number' || typeof cy !== 'number') {
                          return <g key={`empty-${index}`} />;
                        }
                        const isBest = index === maxMetricIndex;
                        if (!isBest && chartData.length > 1) {
                          return (
                            <circle
                              key={`pt-${index}`}
                              cx={cx}
                              cy={cy}
                              r={3}
                              fill="var(--tint)"
                              stroke="var(--secondary-system-grouped-background)"
                              strokeWidth={1.5}
                            />
                          );
                        }
                        return (
                          <circle
                            key={`best-${index}`}
                            cx={cx}
                            cy={cy}
                            r={5}
                            fill="var(--pr-gold)"
                            stroke="var(--secondary-system-grouped-background)"
                            strokeWidth={2}
                          />
                        );
                      }}
                      activeDot={{
                        r: 5,
                        fill: 'var(--tint)',
                        stroke: 'var(--secondary-system-grouped-background)',
                        strokeWidth: 2,
                      }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </>
          ) : (
            <div className="px-6 py-10 text-center">
              <p className="text-headline text-label">No sessions yet</p>
              <p className="mt-1 text-subhead text-label-secondary">
                Complete working sets for this exercise to see progress charts and personal records.
              </p>
            </div>
          )}
        </div>

        {/* Personal Records Summary */}
        <InsetGroupHeader className="pt-5">Personal records</InsetGroupHeader>
        <InsetGroup>
          <InsetRow
            leading={
              <Trophy className="h-4 w-4 text-pr" aria-hidden="true" />
            }
            trailing={
              <span className="text-body font-semibold text-label tabular-nums">
                {allTimeBests?.best_1rm
                  ? `${formatWeightValue(allTimeBests.best_1rm.value)} ${allTimeBests.best_1rm.unit}`
                  : '—'}
              </span>
            }
          >
            <span className="text-body text-label">Estimated 1RM</span>
          </InsetRow>
          <InsetRow
            leading={
              <Trophy className="h-4 w-4 text-pr" aria-hidden="true" />
            }
            trailing={
              <span className="text-body font-semibold text-label tabular-nums">
                {allTimeBests?.heaviest_weight
                  ? `${formatWeightValue(allTimeBests.heaviest_weight.value)} ${allTimeBests.heaviest_weight.unit}`
                  : '—'}
              </span>
            }
          >
            <span className="text-body text-label">Heaviest weight</span>
          </InsetRow>
          <InsetRow
            leading={
              <Trophy className="h-4 w-4 text-pr" aria-hidden="true" />
            }
            trailing={
              <span className="text-body font-semibold text-label tabular-nums">
                {allTimeBests?.best_set_volume
                  ? `${formatWeightValue(allTimeBests.best_set_volume.value)} ${allTimeBests.best_set_volume.unit}`
                  : '—'}
              </span>
            }
          >
            <span className="text-body text-label">Best set volume</span>
          </InsetRow>
          <InsetRow
            leading={
              <Trophy className="h-4 w-4 text-pr" aria-hidden="true" />
            }
            trailing={
              <span className="text-body font-semibold text-label tabular-nums">
                {allTimeBests?.best_session_volume
                  ? `${formatWeightValue(allTimeBests.best_session_volume.value)} ${allTimeBests.best_session_volume.unit}`
                  : '—'}
              </span>
            }
          >
            <span className="text-body text-label">Best session volume</span>
          </InsetRow>
        </InsetGroup>
        <InsetGroupFooter>
          Estimated 1RM uses the Epley formula. Warm-up sets are excluded from personal records.
        </InsetGroupFooter>

        {/* Chronological Past Sessions (newest first) */}
        {series.length > 0 ? (
          <>
            <InsetGroupHeader className="pt-5">Past sessions</InsetGroupHeader>
            <InsetGroup>
              {[...series].reverse().map((point) => {
                const dateStr = new Date(point.date).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                });
                const prLabels = exercisePRsByWorkout.get(point.workoutId) ?? [];
                const topSet = point.sets.reduce<typeof point.sets[number] | null>(
                  (best, s) => {
                    if (!best) return s;
                    const bestW = best.weight ?? 0;
                    const curW = s.weight ?? 0;
                    if (curW > bestW) return s;
                    if (curW === bestW && (s.reps ?? 0) > (best.reps ?? 0)) return s;
                    return best;
                  },
                  null,
                );

                return (
                  <InsetRow
                    key={point.workoutId}
                    trailing={
                      <div className="text-right tabular-nums">
                        <div className="text-subhead font-semibold text-label">
                          {topSet && topSet.weight !== null && topSet.reps !== null
                            ? `${formatWeightValue(topSet.weight)} ${point.unit} × ${topSet.reps}`
                            : `${point.completedSets} ${point.completedSets === 1 ? 'set' : 'sets'}`}
                        </div>
                        <div className="text-footnote text-label-secondary">
                          {point.completedSets} {point.completedSets === 1 ? 'set' : 'sets'}
                        </div>
                      </div>
                    }
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-headline text-label truncate">{point.workoutName}</span>
                      {prLabels.length > 0 ? (
                        <PrBadge
                          label={prLabels.length === 1 ? '1 PR' : `${prLabels.length} PRs`}
                        />
                      ) : null}
                    </div>
                    <div className="text-footnote text-label-secondary">{dateStr}</div>
                  </InsetRow>
                );
              })}
            </InsetGroup>
          </>
        ) : null}
      </div>
    </Sheet>
  );
}
