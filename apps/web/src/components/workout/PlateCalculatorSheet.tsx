import {
  calculatePlates,
  normalizePlateInventory,
  STANDARD_BAR_WEIGHTS_KG,
  STANDARD_BAR_WEIGHTS_LB,
  STANDARD_PLATES_KG,
  STANDARD_PLATES_LB,
  type WeightUnit,
  LB_TO_KG,
  formatWeight,
} from '@workouts/shared';
import { Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetGroupHeader, InsetRow } from '@/components/ui/grouped-list';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Sheet } from '@/components/ui/sheet';
import { cn } from '@/lib/cn';
import { useUserPreferences } from '@/sync/preferences-repo';

export interface PlateCalculatorSheetProps {
  open: boolean;
  onClose: () => void;
  initialWeight?: number | null;
  initialUnit?: WeightUnit;
  exerciseName?: string | null;
  onApplyWeight?: ((weight: number, unit: WeightUnit) => void) | null;
}

interface PlateVisual {
  color: string;
  height: number;
  thickness: number;
  hasOutline?: boolean;
}

/**
 * IWF calibrated plate colors (design system §2.4), one row per plate class with its kg and
 * lb weights. Same in light and dark mode: they represent physical plates.
 */
const PLATE_TABLE: ReadonlyArray<{
  kg: number;
  lb: number;
  color: string;
  height: number;
  thickness: Record<WeightUnit, number>;
  hasOutline?: boolean;
}> = [
  { kg: 25, lb: 55, color: '#E5332A', height: 104, thickness: { kg: 13, lb: 13 } },
  { kg: 20, lb: 45, color: '#1F6FEB', height: 104, thickness: { kg: 12, lb: 13 } },
  { kg: 15, lb: 35, color: '#F2C230', height: 92, thickness: { kg: 11, lb: 12 } },
  { kg: 10, lb: 25, color: '#2FA84F', height: 78, thickness: { kg: 9, lb: 10 } },
  { kg: 5, lb: 10, color: '#F4F4F4', height: 58, thickness: { kg: 7, lb: 8 }, hasOutline: true },
  { kg: 2.5, lb: 5, color: '#3A3A3C', height: 46, thickness: { kg: 6, lb: 7 } },
  { kg: 1.25, lb: 2.5, color: '#B8B8BD', height: 38, thickness: { kg: 5, lb: 6 } },
];

/** Non-standard plate sizes are drawn in system gray, scaled by weight. */
const OTHER_PLATE_COLOR = '#8E8E93';

function getPlateVisual(weight: number, unit: WeightUnit): PlateVisual {
  const known = PLATE_TABLE.find((plate) => plate[unit] === weight);
  if (known) {
    return {
      color: known.color,
      height: known.height,
      thickness: known.thickness[unit],
      hasOutline: known.hasOutline,
    };
  }
  const maxRef = unit === 'kg' ? 25 : 45;
  const ratio = Math.max(0.35, Math.min(1, weight / maxRef));
  return {
    color: OTHER_PLATE_COLOR,
    height: Math.round(36 + ratio * 64),
    thickness: Math.round(5 + ratio * 7),
  };
}

const PLATE_WEIGHT_FORMAT = { style: 'plain', decimals: 2 } as const;

export function PlateCalculatorSheet({
  open,
  onClose,
  initialWeight,
  initialUnit,
  exerciseName,
  onApplyWeight,
}: PlateCalculatorSheetProps) {
  const { preferences, updatePreferences } = useUserPreferences();

  const [unit, setUnit] = useState<WeightUnit>(initialUnit ?? preferences.defaultUnit);
  const [targetWeight, setTargetWeight] = useState<number>(225);
  const [rawTarget, setRawTarget] = useState<string>('225');
  const [barWeight, setBarWeight] = useState<number>(preferences.barWeightLb);
  const [customBarMode, setCustomBarMode] = useState(false);
  const [rawCustomBar, setRawCustomBar] = useState<string>('');

  // Re-initialize whenever the sheet opens
  useEffect(() => {
    if (!open) return;
    const resolvedUnit = initialUnit ?? preferences.defaultUnit;
    const resolvedBar = resolvedUnit === 'kg' ? preferences.barWeightKg : preferences.barWeightLb;
    const presets = resolvedUnit === 'kg' ? STANDARD_BAR_WEIGHTS_KG : STANDARD_BAR_WEIGHTS_LB;
    const isPreset = presets.includes(resolvedBar);
    const defaultTarget = resolvedUnit === 'kg' ? 100 : 225;
    const resolvedTarget =
      initialWeight !== null && initialWeight !== undefined && initialWeight > 0
        ? initialWeight
        : defaultTarget;

    setUnit(resolvedUnit);
    setBarWeight(resolvedBar);
    setCustomBarMode(!isPreset);
    setRawCustomBar(formatWeight(resolvedBar, PLATE_WEIGHT_FORMAT));
    setTargetWeight(resolvedTarget);
    setRawTarget(formatWeight(resolvedTarget, PLATE_WEIGHT_FORMAT));
  }, [open, initialWeight, initialUnit, preferences.defaultUnit, preferences.barWeightLb, preferences.barWeightKg]);

  const availablePlates = unit === 'kg' ? preferences.platesKg : preferences.platesLb;
  const standardPlates = unit === 'kg' ? STANDARD_PLATES_KG : STANDARD_PLATES_LB;
  const barPresets = unit === 'kg' ? STANDARD_BAR_WEIGHTS_KG : STANDARD_BAR_WEIGHTS_LB;

  const allInventoryOptions = useMemo(
    () => normalizePlateInventory([...standardPlates, ...availablePlates]),
    [standardPlates, availablePlates],
  );

  const result = useMemo(
    () =>
      calculatePlates({
        targetWeight,
        barWeight,
        availablePlates,
        unit,
      }),
    [targetWeight, barWeight, availablePlates, unit],
  );

  const expandedPlates = useMemo(() => {
    const list: Array<{ weight: number; visual: PlateVisual }> = [];
    for (const item of result.perSide) {
      const visual = getPlateVisual(item.weight, unit);
      for (let i = 0; i < item.count; i += 1) {
        list.push({ weight: item.weight, visual });
      }
    }
    return list;
  }, [result.perSide, unit]);

  const step = unit === 'kg' ? 2.5 : 5;

  const handleStep = (delta: number) => {
    const next = Math.max(0, Math.round((targetWeight + delta) * 100) / 100);
    setTargetWeight(next);
    setRawTarget(formatWeight(next, PLATE_WEIGHT_FORMAT));
  };

  const handleUnitChange = (nextUnit: WeightUnit) => {
    if (nextUnit === unit) return;
    const nextBar = nextUnit === 'kg' ? preferences.barWeightKg : preferences.barWeightLb;
    const nextPresets = nextUnit === 'kg' ? STANDARD_BAR_WEIGHTS_KG : STANDARD_BAR_WEIGHTS_LB;
    const convertedTarget =
      nextUnit === 'kg'
        ? Math.round((targetWeight * LB_TO_KG) / 2.5) * 2.5
        : Math.round((targetWeight / LB_TO_KG) / 5) * 5;
    const safeTarget = Math.max(nextBar, convertedTarget);

    setUnit(nextUnit);
    setBarWeight(nextBar);
    setCustomBarMode(!nextPresets.includes(nextBar));
    setRawCustomBar(formatWeight(nextBar, PLATE_WEIGHT_FORMAT));
    setTargetWeight(safeTarget);
    setRawTarget(formatWeight(safeTarget, PLATE_WEIGHT_FORMAT));
  };

  const barSegmentValue: string = customBarMode
    ? 'custom'
    : barPresets.includes(barWeight)
      ? String(barWeight)
      : 'custom';

  const handleBarSegmentChange = (val: string) => {
    if (val === 'custom') {
      setCustomBarMode(true);
      setRawCustomBar(formatWeight(barWeight, PLATE_WEIGHT_FORMAT));
      return;
    }
    const numeric = Number(val);
    setCustomBarMode(false);
    setBarWeight(numeric);
    setRawCustomBar(formatWeight(numeric, PLATE_WEIGHT_FORMAT));
  };

  const handleTogglePlate = (plateWeight: number) => {
    const exists = availablePlates.includes(plateWeight);
    const next = exists
      ? availablePlates.filter((w) => w !== plateWeight)
      : normalizePlateInventory([...availablePlates, plateWeight]);

    void updatePreferences(unit === 'kg' ? { platesKg: next } : { platesLb: next });
  };

  // Visual barbell SVG layout (matches prototype.html geometry)
  const collarL = 118;
  const collarR = 272;
  const mid = 66;
  const totalThickness = expandedPlates.reduce((sum, p) => sum + p.visual.thickness + 1.5, 0);
  const scale = totalThickness > 100 ? 100 / totalThickness : 1;

  const perSideLoaded = Math.max(0, (result.achievableWeight - result.barWeight) / 2);

  return (
    <Sheet
      detent="medium"
      open={open}
      onClose={onClose}
      title={exerciseName ? `Plates · ${exerciseName}` : 'Plate calculator'}
      trailing={
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] px-1 text-headline text-tint active:opacity-60 cursor-pointer"
        >
          Done
        </button>
      }
    >
      <div className="pt-3" data-testid="plate-calculator-sheet">
        {/* Target Weight Stepper & Big Rounded Input */}
        <div className="flex items-center justify-center gap-4 px-4">
          <button
            type="button"
            aria-label="Decrease weight"
            onClick={() => handleStep(-step)}
            className="flex h-[44px] w-[44px] items-center justify-center rounded-full bg-fill-tertiary text-tint active:bg-fill cursor-pointer"
          >
            <Minus className="h-5 w-5" strokeWidth={2.6} />
          </button>

          <label className="flex items-baseline justify-center gap-1.5">
            <input
              type="text"
              inputMode="decimal"
              aria-label="Target weight"
              value={rawTarget}
              onChange={(e) => {
                const raw = e.target.value;
                setRawTarget(raw);
                const parsed = Number(raw);
                if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 0) {
                  setTargetWeight(parsed);
                }
              }}
              onBlur={() => setRawTarget(formatWeight(targetWeight, PLATE_WEIGHT_FORMAT))}
              className="font-rounded w-[156px] bg-transparent text-right text-[48px] leading-[56px] font-bold text-label tabular-nums focus:text-tint focus:outline-none"
            />
            <span className="min-w-[28px] text-title2 font-semibold text-label-secondary">
              {unit}
            </span>
          </label>

          <button
            type="button"
            aria-label="Increase weight"
            onClick={() => handleStep(step)}
            className="flex h-[44px] w-[44px] items-center justify-center rounded-full bg-fill-tertiary text-tint active:bg-fill cursor-pointer"
          >
            <Plus className="h-5 w-5" strokeWidth={2.6} />
          </button>
        </div>

        {/* Visual Barbell SVG */}
        <svg
          className="mt-2 block h-[132px] w-full"
          viewBox="0 0 390 132"
          aria-hidden="true"
          data-testid="plate-barbell-svg"
        >
          {/* Center shaft */}
          <rect
            x={collarL}
            y={mid - 3}
            width={collarR - collarL}
            height={6}
            rx={2}
            fill="var(--system-gray)"
          />
          {/* Left & Right sleeves */}
          <rect
            x={8}
            y={mid - 7}
            width={collarL - 8}
            height={14}
            rx={3}
            fill="var(--system-gray)"
            opacity={0.75}
          />
          <rect
            x={collarR}
            y={mid - 7}
            width={390 - 8 - collarR}
            height={14}
            rx={3}
            fill="var(--system-gray)"
            opacity={0.75}
          />
          {/* Collars */}
          <rect x={collarL - 4} y={mid - 15} width={8} height={30} rx={2} fill="var(--system-gray)" />
          <rect x={collarR - 4} y={mid - 15} width={8} height={30} rx={2} fill="var(--system-gray)" />

          {/* Stacked plates on both sides */}
          {(() => {
            let xr = collarR + 6;
            let xl = collarL - 6;
            return expandedPlates.map((plate, idx) => {
              const t = plate.visual.thickness * scale;
              const y = mid - plate.visual.height / 2;
              const rightX = xr;
              const leftX = xl - t;
              xr += t + 1.5;
              xl -= t + 1.5;
              const strokeProps = plate.visual.hasOutline
                ? { stroke: 'rgba(0,0,0,0.28)', strokeWidth: 0.75 }
                : {};
              return (
                <g key={`${plate.weight}-${idx}`}>
                  <rect
                    x={rightX}
                    y={y}
                    width={t}
                    height={plate.visual.height}
                    rx={2}
                    fill={plate.visual.color}
                    {...strokeProps}
                  />
                  <rect
                    x={leftX}
                    y={y}
                    width={t}
                    height={plate.visual.height}
                    rx={2}
                    fill={plate.visual.color}
                    {...strokeProps}
                  />
                </g>
              );
            });
          })()}

          <text
            x={195}
            y={mid + 28}
            textAnchor="middle"
            fontSize={12}
            fill="var(--secondary-label)"
          >
            {formatWeight(result.barWeight, PLATE_WEIGHT_FORMAT)} {unit} bar
          </text>
        </svg>

        {/* Status / Warning Message */}
        <p
          role="status"
          data-testid="plate-calculator-status"
          className={cn(
            'min-h-[20px] px-6 text-center text-footnote tabular-nums',
            result.isBelowBar || !result.isExact ? 'text-ios-orange font-medium' : 'text-label-secondary',
          )}
        >
          {result.isBelowBar
            ? `Target is lighter than the ${formatWeight(result.barWeight, PLATE_WEIGHT_FORMAT)} ${unit} bar.`
            : !result.isExact
              ? `Can't load exactly with your plates. Closest is ${formatWeight(result.achievableWeight, PLATE_WEIGHT_FORMAT)} ${unit} (${formatWeight(result.remainder, PLATE_WEIGHT_FORMAT)} ${unit} short).`
              : result.perSide.length > 0
                ? `${formatWeight(perSideLoaded, PLATE_WEIGHT_FORMAT)} ${unit} on each side`
                : 'Just the bar'}
        </p>

        {/* Unit & Bar Controls */}
        <div className="mt-3 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2.5 px-4 text-subhead text-label-secondary">
          <span>Unit</span>
          <SegmentedControl<WeightUnit>
            ariaLabel="Plate calculator unit"
            value={unit}
            onChange={handleUnitChange}
            options={[
              { value: 'lb', label: 'lb' },
              { value: 'kg', label: 'kg' },
            ]}
          />

          <span>Bar</span>
          <SegmentedControl<string>
            ariaLabel="Bar weight"
            value={barSegmentValue}
            onChange={handleBarSegmentChange}
            options={[
              ...barPresets.map((w) => ({ value: String(w), label: `${w} ${unit}` })),
              { value: 'custom', label: 'Custom' },
            ]}
          />

          {customBarMode ? (
            <>
              <span className="text-footnote">Custom</span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`Custom bar weight in ${unit}`}
                  value={rawCustomBar}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setRawCustomBar(raw);
                    const parsed = Number(raw);
                    if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 0) {
                      setBarWeight(parsed);
                    }
                  }}
                  onBlur={() => setRawCustomBar(formatWeight(barWeight, PLATE_WEIGHT_FORMAT))}
                  className="h-[36px] w-24 rounded-[8px] bg-fill-tertiary px-3 text-center text-body font-semibold text-label tabular-nums focus:outline-none focus:ring-2 focus:ring-tint"
                />
                <span className="text-footnote text-label-secondary">{unit}</span>
              </div>
            </>
          ) : null}
        </div>

        {/* Per-side Breakdown */}
        <InsetGroupHeader>Each side</InsetGroupHeader>
        <InsetGroup>
          {result.perSide.length === 0 ? (
            <InsetRow>
              <span className="text-subhead text-label-secondary">No plates needed</span>
            </InsetRow>
          ) : (
            result.perSide.map((item) => {
              const visual = getPlateVisual(item.weight, unit);
              return (
                <InsetRow
                  key={item.weight}
                  leading={
                    <span
                      className="block h-[22px] w-[22px] rounded-[6px]"
                      style={{
                        backgroundColor: visual.color,
                        boxShadow: 'inset 0 0 0 0.5px rgba(0,0,0,0.25)',
                      }}
                    />
                  }
                  trailing={
                    <span className="text-body font-semibold text-label-secondary tabular-nums">
                      × {item.count}
                    </span>
                  }
                >
                  <span className="text-body text-label tabular-nums">
                    {formatWeight(item.weight, PLATE_WEIGHT_FORMAT)} {unit}
                  </span>
                </InsetRow>
              );
            })
          )}
        </InsetGroup>

        {/* Toggleable Plate Inventory */}
        <InsetGroupHeader>Plates you have</InsetGroupHeader>
        <div className="flex flex-wrap gap-2 px-4">
          {allInventoryOptions.map((plateWeight) => {
            const enabled = availablePlates.includes(plateWeight);
            return (
              <button
                key={plateWeight}
                type="button"
                aria-pressed={enabled}
                onClick={() => handleTogglePlate(plateWeight)}
                className={cn(
                  'min-h-[36px] rounded-full px-3 text-subhead font-semibold tabular-nums transition-colors cursor-pointer',
                  enabled
                    ? 'bg-[color-mix(in_srgb,var(--system-blue)_15%,transparent)] text-tint'
                    : 'bg-fill-tertiary text-label-secondary line-through',
                )}
              >
                {formatWeight(plateWeight, PLATE_WEIGHT_FORMAT)}
              </button>
            );
          })}
        </div>

        {onApplyWeight ? (
          <div className="px-4 pt-5">
            <Button
              fullWidth
              onClick={() => {
                onApplyWeight(result.achievableWeight, unit);
                onClose();
              }}
            >
              Use {formatWeight(result.achievableWeight, PLATE_WEIGHT_FORMAT)} {unit}
            </Button>
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}
