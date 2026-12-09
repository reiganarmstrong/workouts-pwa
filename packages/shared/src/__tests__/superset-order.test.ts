import { describe, expect, it } from 'vitest';
import {
  groupExercisesForDisplay,
  moveExercise,
  normalizeSupersets,
  supersetWithNext,
  ungroupFromSuperset,
} from '../superset-order.js';

interface Item {
  id: string;
  sortOrder: number;
  supersetGroupId: string | null;
}

/** Build items from a compact spec: 'A', 'B:g1' → B in superset g1. */
function build(...spec: string[]): Item[] {
  return spec.map((s, idx) => {
    const [id, group] = s.split(':');
    return { id: id!, sortOrder: idx, supersetGroupId: group ?? null };
  });
}

/** Render items back to the compact spec, asserting sortOrder is sequential. */
function spec(items: Item[]): string[] {
  items.forEach((it, idx) => expect(it.sortOrder).toBe(idx));
  return items.map((it) => (it.supersetGroupId ? `${it.id}:${it.supersetGroupId}` : it.id));
}

const indexOf = (items: Item[], id: string) => items.findIndex((it) => it.id === id);

describe('moveExercise', () => {
  it('swaps standalone exercises', () => {
    const items = build('A', 'B', 'C');
    expect(spec(moveExercise(items, 1, 'up'))).toEqual(['B', 'A', 'C']);
    expect(spec(moveExercise(items, 1, 'down'))).toEqual(['A', 'C', 'B']);
  });

  it('jumps a standalone exercise over a whole superset instead of splitting it', () => {
    const items = build('A:g', 'B:g', 'C');
    expect(spec(moveExercise(items, 2, 'up'))).toEqual(['C', 'A:g', 'B:g']);

    const below = build('C', 'A:g', 'B:g');
    expect(spec(moveExercise(below, 0, 'down'))).toEqual(['A:g', 'B:g', 'C']);
  });

  it('reorders members within their superset', () => {
    const items = build('X', 'A:g', 'B:g', 'C:g');
    expect(spec(moveExercise(items, 2, 'up'))).toEqual(['X', 'B:g', 'A:g', 'C:g']);
    expect(spec(moveExercise(items, 2, 'down'))).toEqual(['X', 'A:g', 'C:g', 'B:g']);
  });

  it('moves the whole superset when an edge member moves outward', () => {
    const items = build('X', 'A:g', 'B:g', 'Y');
    expect(spec(moveExercise(items, indexOf(items, 'A'), 'up'))).toEqual(['A:g', 'B:g', 'X', 'Y']);
    expect(spec(moveExercise(items, indexOf(items, 'B'), 'down'))).toEqual([
      'X',
      'Y',
      'A:g',
      'B:g',
    ]);
  });

  it('swaps adjacent supersets as whole blocks', () => {
    const items = build('A:g', 'B:g', 'C:h', 'D:h', 'E:h');
    expect(spec(moveExercise(items, indexOf(items, 'C'), 'up'))).toEqual([
      'C:h',
      'D:h',
      'E:h',
      'A:g',
      'B:g',
    ]);
  });

  it('returns the same array when the move is a no-op', () => {
    const items = build('A:g', 'B:g', 'C');
    expect(moveExercise(items, 0, 'up')).toBe(items);
    expect(moveExercise(items, 2, 'down')).toBe(items);
    // Last member of a trailing superset can't go further down.
    const trailing = build('C', 'A:g', 'B:g');
    expect(moveExercise(trailing, 2, 'down')).toBe(trailing);
  });
});

describe('ungroupFromSuperset', () => {
  it('pulls a middle member out below the superset instead of splitting it', () => {
    const items = build('A:g', 'B:g', 'C:g', 'D');
    expect(spec(ungroupFromSuperset(items, 'B'))).toEqual(['A:g', 'C:g', 'B', 'D']);
  });

  it('dissolves a two-exercise superset in place', () => {
    const items = build('A:g', 'B:g', 'C');
    expect(spec(ungroupFromSuperset(items, 'A'))).toEqual(['A', 'B', 'C']);
  });
});

describe('supersetWithNext', () => {
  it('groups two standalone exercises', () => {
    const result = supersetWithNext(build('A', 'B', 'C'), 0);
    expect(result[0]!.supersetGroupId).not.toBeNull();
    expect(result[0]!.supersetGroupId).toBe(result[1]!.supersetGroupId);
    expect(result[2]!.supersetGroupId).toBeNull();
  });

  it('joins an existing superset that follows', () => {
    expect(spec(supersetWithNext(build('A', 'B:g', 'C:g'), 0))).toEqual(['A:g', 'B:g', 'C:g']);
  });

  it('merges two supersets into one', () => {
    expect(spec(supersetWithNext(build('A:g', 'B:g', 'C:h', 'D:h'), 1))).toEqual([
      'A:g',
      'B:g',
      'C:g',
      'D:g',
    ]);
  });
});

describe('normalizeSupersets', () => {
  it('repairs a superset that was split by other exercises', () => {
    expect(spec(normalizeSupersets(build('A:g', 'X', 'B:g', 'Y')))).toEqual([
      'A:g',
      'B:g',
      'X',
      'Y',
    ]);
  });

  it('clears single-member supersets', () => {
    expect(spec(normalizeSupersets(build('A:g', 'B', 'C:h', 'D:h')))).toEqual([
      'A',
      'B',
      'C:h',
      'D:h',
    ]);
  });
});

describe('groupExercisesForDisplay', () => {
  it('groups contiguous superset members and keeps original indexes', () => {
    const groups = groupExercisesForDisplay(build('A', 'B:g', 'C:g', 'D'));
    expect(groups.map((g) => [g.supersetGroupId, g.items.map((i) => i.index)])).toEqual([
      [null, [0]],
      ['g', [1, 2]],
      [null, [3]],
    ]);
  });
});
