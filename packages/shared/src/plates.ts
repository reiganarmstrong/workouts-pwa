import type { WeightUnit } from './exercise.js';

export const DEFAULT_BAR_WEIGHT_LB = 45;
export const DEFAULT_BAR_WEIGHT_KG = 20;

export const DEFAULT_PLATES_LB: readonly number[] = [45, 35, 25, 10, 5, 2.5];
export const DEFAULT_PLATES_KG: readonly number[] = [25, 20, 15, 10, 5, 2.5, 1.25];

export const STANDARD_PLATES_LB: readonly number[] = [55, 45, 35, 25, 10, 5, 2.5];
export const STANDARD_PLATES_KG: readonly number[] = [25, 20, 15, 10, 5, 2.5, 1.25];

export const STANDARD_BAR_WEIGHTS_LB: readonly number[] = [45, 35];
export const STANDARD_BAR_WEIGHTS_KG: readonly number[] = [20, 15];

export interface PlateCount {
  weight: number;
  count: number;
}

export interface CalculatePlatesInput {
  targetWeight: number;
  barWeight?: number;
  availablePlates?: readonly number[];
  unit: WeightUnit;
}

export interface CalculatePlatesResult {
  targetWeight: number;
  achievableWeight: number;
  remainder: number;
  barWeight: number;
  perSide: PlateCount[];
  isBelowBar: boolean;
  isExact: boolean;
}

const EPSILON = 1e-6;

function roundWeight(value: number): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function normalizePlateInventory(plates: readonly number[]): number[] {
  const unique = new Set<number>();
  for (const w of plates) {
    if (Number.isFinite(w) && w > 0) {
      unique.add(roundWeight(w));
    }
  }
  return Array.from(unique).sort((a, b) => b - a);
}

export function calculatePlates(input: CalculatePlatesInput): CalculatePlatesResult {
  const defaultBar = input.unit === 'kg' ? DEFAULT_BAR_WEIGHT_KG : DEFAULT_BAR_WEIGHT_LB;
  const defaultPlates = input.unit === 'kg' ? DEFAULT_PLATES_KG : DEFAULT_PLATES_LB;

  const barWeight =
    input.barWeight !== undefined && Number.isFinite(input.barWeight) && input.barWeight >= 0
      ? roundWeight(input.barWeight)
      : defaultBar;

  const targetWeight = Number.isFinite(input.targetWeight) ? roundWeight(input.targetWeight) : 0;
  const plates = normalizePlateInventory(input.availablePlates ?? defaultPlates);

  if (targetWeight < barWeight - EPSILON) {
    return {
      targetWeight,
      achievableWeight: barWeight,
      remainder: roundWeight(targetWeight - barWeight),
      barWeight,
      perSide: [],
      isBelowBar: true,
      isExact: false,
    };
  }

  let remainingPerSide = roundWeight((targetWeight - barWeight) / 2);
  const perSide: PlateCount[] = [];
  let loadedPerSide = 0;

  for (const plateWeight of plates) {
    if (remainingPerSide + EPSILON < plateWeight) {
      continue;
    }
    const count = Math.floor((remainingPerSide + EPSILON) / plateWeight);
    if (count > 0) {
      perSide.push({ weight: plateWeight, count });
      loadedPerSide = roundWeight(loadedPerSide + plateWeight * count);
      remainingPerSide = roundWeight(remainingPerSide - plateWeight * count);
    }
  }

  const achievableWeight = roundWeight(barWeight + loadedPerSide * 2);
  const remainder = roundWeight(targetWeight - achievableWeight);
  const isExact = Math.abs(remainder) <= EPSILON;

  return {
    targetWeight,
    achievableWeight,
    remainder: isExact ? 0 : remainder,
    barWeight,
    perSide,
    isBelowBar: false,
    isExact,
  };
}
