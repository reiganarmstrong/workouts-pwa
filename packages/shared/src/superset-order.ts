/**
 * Ordering rules for exercise lists that contain supersets (routines and
 * active workouts). A superset is a contiguous run of exercises sharing a
 * `supersetGroupId`; every operation here keeps that invariant, clears
 * single-member supersets and renumbers `sortOrder`.
 */

export interface SupersetOrderable {
  sortOrder: number;
  supersetGroupId: string | null;
}

export type MoveDirection = 'up' | 'down';

export interface ExerciseDisplayGroup<T> {
  supersetGroupId: string | null;
  items: Array<{ item: T; index: number }>;
}

/** Split a list into display blocks: each superset run, or a single standalone exercise. */
export function groupExercisesForDisplay<T extends SupersetOrderable>(
  items: readonly T[],
): ExerciseDisplayGroup<T>[] {
  const groups: ExerciseDisplayGroup<T>[] = [];
  items.forEach((item, index) => {
    const prev = groups[groups.length - 1];
    if (item.supersetGroupId !== null && prev?.supersetGroupId === item.supersetGroupId) {
      prev.items.push({ item, index });
    } else {
      groups.push({ supersetGroupId: item.supersetGroupId, items: [{ item, index }] });
    }
  });
  return groups;
}

/**
 * Make every superset contiguous (later stragglers are pulled up to join the
 * group's first run), drop supersets with fewer than two members and renumber
 * `sortOrder`.
 */
export function normalizeSupersets<T extends SupersetOrderable>(items: readonly T[]): T[] {
  const ordered: T[] = [];
  const placed = new Set<string>();
  for (const item of items) {
    const groupId = item.supersetGroupId;
    if (groupId === null) {
      ordered.push(item);
    } else if (!placed.has(groupId)) {
      placed.add(groupId);
      ordered.push(...items.filter((it) => it.supersetGroupId === groupId));
    }
  }

  const counts = new Map<string, number>();
  for (const item of ordered) {
    if (item.supersetGroupId) {
      counts.set(item.supersetGroupId, (counts.get(item.supersetGroupId) ?? 0) + 1);
    }
  }

  return ordered.map((item, idx) => ({
    ...item,
    sortOrder: idx,
    supersetGroupId:
      item.supersetGroupId && (counts.get(item.supersetGroupId) ?? 0) >= 2
        ? item.supersetGroupId
        : null,
  }));
}

/**
 * Move the exercise at `index` one step:
 * - inside a superset it swaps with its neighbour in the same superset;
 * - a superset's edge member moving outward carries the whole superset with it;
 * - a standalone exercise (or superset) jumps over the entire neighbouring block.
 *
 * Returns `items` unchanged (same reference) when the move is not possible.
 */
export function moveExercise<T extends SupersetOrderable>(
  items: readonly T[],
  index: number,
  direction: MoveDirection,
): T[] {
  const list = items as T[];
  const current = items[index];
  if (!current) return list;

  const step = direction === 'up' ? -1 : 1;
  const neighbour = items[index + step];
  if (!neighbour) return list;

  // Reorder within the same superset.
  if (current.supersetGroupId !== null && neighbour.supersetGroupId === current.supersetGroupId) {
    const next = [...items];
    next[index] = neighbour;
    next[index + step] = current;
    return normalizeSupersets(next);
  }

  // Otherwise swap the block containing `index` with the adjacent block.
  const groups = groupExercisesForDisplay(items);
  const blockIdx = groups.findIndex((g) => g.items.some((entry) => entry.index === index));
  const otherIdx = blockIdx + step;
  if (blockIdx < 0 || otherIdx < 0 || otherIdx >= groups.length) return list;

  const blocks = groups.map((g) => g.items.map((entry) => entry.item));
  [blocks[blockIdx], blocks[otherIdx]] = [blocks[otherIdx]!, blocks[blockIdx]!];
  return normalizeSupersets(blocks.flat());
}

/** Whether `moveExercise` would change anything. */
export function canMoveExercise<T extends SupersetOrderable>(
  items: readonly T[],
  index: number,
  direction: MoveDirection,
): boolean {
  return moveExercise(items, index, direction) !== items;
}

/**
 * Superset the exercise at `index` with the one after it. If either is
 * already in a superset, the two supersets are merged into one.
 */
export function supersetWithNext<T extends SupersetOrderable>(
  items: readonly T[],
  index: number,
  createId: () => string = () => crypto.randomUUID(),
): T[] {
  const current = items[index];
  const nextItem = items[index + 1];
  if (!current || !nextItem) return items as T[];

  const groupId = current.supersetGroupId ?? nextItem.supersetGroupId ?? createId();
  const merging = new Set(
    [current.supersetGroupId, nextItem.supersetGroupId].filter((g): g is string => g !== null),
  );
  return normalizeSupersets(
    items.map((it, idx) =>
      idx === index ||
      idx === index + 1 ||
      (it.supersetGroupId !== null && merging.has(it.supersetGroupId))
        ? { ...it, supersetGroupId: groupId }
        : it,
    ),
  );
}

/**
 * Remove one exercise from its superset. It is placed directly after the
 * remaining superset members (or before them, if it was first) so the
 * superset is never split around it.
 */
export function ungroupFromSuperset<T extends SupersetOrderable & { id: string }>(
  items: readonly T[],
  itemId: string,
): T[] {
  const index = items.findIndex((it) => it.id === itemId);
  const target = items[index];
  if (!target || target.supersetGroupId === null) return items as T[];

  const groupId = target.supersetGroupId;
  const released = { ...target, supersetGroupId: null };
  const rest = items.filter((it) => it.id !== itemId);
  const wasFirst = items[index - 1]?.supersetGroupId !== groupId;

  let insertAt: number;
  if (wasFirst) {
    insertAt = index;
  } else {
    let lastMember = -1;
    rest.forEach((it, idx) => {
      if (it.supersetGroupId === groupId) lastMember = idx;
    });
    insertAt = lastMember + 1;
  }

  rest.splice(insertAt, 0, released);
  return normalizeSupersets(rest);
}
