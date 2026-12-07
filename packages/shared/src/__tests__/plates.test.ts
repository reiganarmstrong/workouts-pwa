import { describe, expect, it } from 'vitest';
import {
  calculatePlates,
  DEFAULT_BAR_WEIGHT_KG,
  DEFAULT_BAR_WEIGHT_LB,
  DEFAULT_PLATES_KG,
  DEFAULT_PLATES_LB,
} from '../plates.js';

describe('calculatePlates', () => {
  it('calculates exact standard lb loads with default 45 lb bar and plate inventory', () => {
    const result = calculatePlates({
      targetWeight: 225,
      barWeight: DEFAULT_BAR_WEIGHT_LB,
      availablePlates: DEFAULT_PLATES_LB,
      unit: 'lb',
    });

    expect(result).toEqual({
      targetWeight: 225,
      achievableWeight: 225,
      remainder: 0,
      barWeight: 45,
      perSide: [{ weight: 45, count: 2 }],
      isBelowBar: false,
      isExact: true,
    });
  });

  it('calculates multi-plate lb loads including 2.5 lb micro plates', () => {
    const result = calculatePlates({
      targetWeight: 315,
      barWeight: DEFAULT_BAR_WEIGHT_LB,
      availablePlates: DEFAULT_PLATES_LB,
      unit: 'lb',
    });
    expect(result.achievableWeight).toBe(315);
    expect(result.isExact).toBe(true);
    expect(result.perSide).toEqual([{ weight: 45, count: 3 }]);

    const mixed = calculatePlates({
      targetWeight: 190,
      barWeight: 45,
      availablePlates: DEFAULT_PLATES_LB,
      unit: 'lb',
    });
    // (190 - 45) / 2 = 72.5 -> 45 + 25 + 2.5
    expect(mixed.achievableWeight).toBe(190);
    expect(mixed.remainder).toBe(0);
    expect(mixed.isExact).toBe(true);
    expect(mixed.perSide).toEqual([
      { weight: 45, count: 1 },
      { weight: 25, count: 1 },
      { weight: 2.5, count: 1 },
    ]);
  });

  it('calculates exact kg loads with default 20 kg bar and 1.25 kg plates', () => {
    const result = calculatePlates({
      targetWeight: 102.5,
      barWeight: DEFAULT_BAR_WEIGHT_KG,
      availablePlates: DEFAULT_PLATES_KG,
      unit: 'kg',
    });
    // (102.5 - 20) / 2 = 41.25 -> 25 + 15 + 1.25
    expect(result).toEqual({
      targetWeight: 102.5,
      achievableWeight: 102.5,
      remainder: 0,
      barWeight: 20,
      perSide: [
        { weight: 25, count: 1 },
        { weight: 15, count: 1 },
        { weight: 1.25, count: 1 },
      ],
      isBelowBar: false,
      isExact: true,
    });
  });

  it('returns empty perSide when target equals bar weight', () => {
    const result = calculatePlates({
      targetWeight: 45,
      barWeight: 45,
      availablePlates: DEFAULT_PLATES_LB,
      unit: 'lb',
    });

    expect(result).toEqual({
      targetWeight: 45,
      achievableWeight: 45,
      remainder: 0,
      barWeight: 45,
      perSide: [],
      isBelowBar: false,
      isExact: true,
    });
  });

  it('flags target weights below bar weight', () => {
    const result = calculatePlates({
      targetWeight: 30,
      barWeight: 45,
      availablePlates: DEFAULT_PLATES_LB,
      unit: 'lb',
    });

    expect(result).toEqual({
      targetWeight: 30,
      achievableWeight: 45,
      remainder: -15,
      barWeight: 45,
      perSide: [],
      isBelowBar: true,
      isExact: false,
    });
  });

  it('returns nearest achievable load and remainder for unachievable weights', () => {
    const result = calculatePlates({
      targetWeight: 187,
      barWeight: 45,
      availablePlates: DEFAULT_PLATES_LB,
      unit: 'lb',
    });
    // (187 - 45) / 2 = 71 -> 45 + 25 = 70 per side -> 185 total, remainder 2
    expect(result).toEqual({
      targetWeight: 187,
      achievableWeight: 185,
      remainder: 2,
      barWeight: 45,
      perSide: [
        { weight: 45, count: 1 },
        { weight: 25, count: 1 },
      ],
      isBelowBar: false,
      isExact: false,
    });
  });

  it('supports custom bar weights and unsorted/custom plate inventories', () => {
    // 35 lb women's bar, no 45 lb plates available (only 25, 10, 5)
    const result = calculatePlates({
      targetWeight: 135,
      barWeight: 35,
      availablePlates: [5, 25, 10, 25], // unsorted with duplicate
      unit: 'lb',
    });
    // (135 - 35) / 2 = 50 -> 25 x 2
    expect(result).toEqual({
      targetWeight: 135,
      achievableWeight: 135,
      remainder: 0,
      barWeight: 35,
      perSide: [{ weight: 25, count: 2 }],
      isBelowBar: false,
      isExact: true,
    });
  });

  it('handles empty plate inventory gracefully', () => {
    const result = calculatePlates({
      targetWeight: 100,
      barWeight: 45,
      availablePlates: [],
      unit: 'lb',
    });

    expect(result).toEqual({
      targetWeight: 100,
      achievableWeight: 45,
      remainder: 55,
      barWeight: 45,
      perSide: [],
      isBelowBar: false,
      isExact: false,
    });
  });
});
