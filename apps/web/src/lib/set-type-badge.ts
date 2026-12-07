import { SET_TYPE_SHORT_LABELS, type SetType } from '@workouts/shared';

/** Badge colors per set type (design system §2.4 set-type tokens). */
export const SET_TYPE_BADGE_CLASSES: Record<SetType, string> = {
  normal: 'text-label bg-fill-tertiary',
  warmup: 'text-set-warmup bg-[color-mix(in_srgb,var(--set-warmup)_16%,transparent)]',
  failure: 'text-set-failure bg-[color-mix(in_srgb,var(--set-failure)_16%,transparent)]',
  drop: 'text-set-drop bg-[color-mix(in_srgb,var(--set-drop)_16%,transparent)]',
};

/**
 * Text and colors for a set-type badge. Normal sets show their running number among normal
 * sets; other types show their short label (W, F, D).
 */
export function setTypeBadge(
  setType: SetType,
  normalSetNumber: number,
): { text: string; className: string } {
  return {
    text: setType === 'normal' ? String(normalSetNumber) : SET_TYPE_SHORT_LABELS[setType],
    className: SET_TYPE_BADGE_CLASSES[setType],
  };
}
