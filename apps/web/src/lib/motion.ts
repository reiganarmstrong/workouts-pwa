import { useEffect, useState } from 'react';

/**
 * Design system §4.6: present on a spring curve; dismiss quickly on a
 * decelerating curve. Keep in sync with --dismiss-ms / --dismiss-ease in globals.css.
 */
export const PRESENT_MS = 380;
export const DISMISS_MS = 380;
export const ALERT_PRESENT_MS = 260;
export const ALERT_DISMISS_MS = 200;
export const ACCESSORY_PRESENT_MS = 320;
export const DISMISS_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
export const SPRING_EASE = 'cubic-bezier(0.2, 0.9, 0.25, 1)';

/**
 * Animation speed chosen in Settings, saved per device. 2 plays animations in
 * half the time, 0.5 in twice the time, 0 turns them off. CSS reads it through
 * --motion-scale (a duration multiplier); JS timings go through motionMs().
 */
export const ANIMATION_SPEEDS = [0, 0.5, 1, 1.5, 2] as const;
export type AnimationSpeed = (typeof ANIMATION_SPEEDS)[number];

const SPEED_STORAGE_KEY = 'workouts.animationSpeed';

function readStoredSpeed(): AnimationSpeed {
  try {
    const raw = window.localStorage.getItem(SPEED_STORAGE_KEY);
    const speed = raw === null ? 1 : Number(raw);
    return ANIMATION_SPEEDS.find((option) => option === speed) ?? 1;
  } catch {
    return 1;
  }
}

let animationSpeed: AnimationSpeed = typeof window === 'undefined' ? 1 : readStoredSpeed();

function applyAnimationSpeed() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  const scale = animationSpeed === 0 ? 0 : 1 / animationSpeed;
  root.setProperty('--motion-scale', String(scale));
  // Write concrete ms values directly so WebKit/Safari doesn't drop animations
  // using calc(<time> * var(--motion-scale)) when speed changes at runtime.
  root.setProperty('--present-ms', `${motionMs(PRESENT_MS)}ms`);
  root.setProperty('--dismiss-ms', `${motionMs(DISMISS_MS)}ms`);
  root.setProperty('--alert-present-ms', `${motionMs(ALERT_PRESENT_MS)}ms`);
  root.setProperty('--alert-dismiss-ms', `${motionMs(ALERT_DISMISS_MS)}ms`);
  root.setProperty('--accessory-present-ms', `${motionMs(ACCESSORY_PRESENT_MS)}ms`);
}
applyAnimationSpeed();

export function getAnimationSpeed(): AnimationSpeed {
  return animationSpeed;
}

export function setAnimationSpeed(speed: AnimationSpeed): void {
  animationSpeed = speed;
  try {
    window.localStorage.setItem(SPEED_STORAGE_KEY, String(speed));
  } catch {
    // Private mode or blocked storage: still applies for this session.
  }
  applyAnimationSpeed();
}

/** A base duration adjusted for the chosen animation speed. */
export function motionMs(ms: number): number {
  return animationSpeed === 0 ? 0 : Math.round(ms / animationSpeed);
}

/** True when animations should be skipped: the OS setting, or speed set to Off. */
export function prefersReducedMotion(): boolean {
  if (animationSpeed === 0) return true;
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Keeps an overlay mounted long enough to play its exit animation.
 * `mounted` says whether to render it; `closing` is true while it animates out.
 */
export function usePresence(open: boolean, exitMs: number = DISMISS_MS) {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);

  // Adjust state during render (not in an effect) so there's no frame where the
  // overlay is missing on open, or already gone on close.
  if (open && (!mounted || closing)) {
    setMounted(true);
    setClosing(false);
  } else if (!open && mounted && !closing) {
    setClosing(true);
  }

  useEffect(() => {
    if (!closing) return;
    const timeout = window.setTimeout(
      () => {
        setMounted(false);
        setClosing(false);
      },
      prefersReducedMotion() ? 0 : motionMs(exitMs),
    );
    return () => window.clearTimeout(timeout);
  }, [closing, exitMs]);

  return { mounted, closing };
}

/**
 * Plays an exit animation for a node React has just removed, by animating a
 * static, inert copy of it. Used where the component's data is already gone when
 * it closes (e.g. the active workout after Finish), so it can't stay mounted.
 *
 * Call it from a layout-effect cleanup. The check runs in a microtask, after the
 * commit, and does nothing if the node is still in the document (React
 * StrictMode's simulated unmount) or if the user prefers reduced motion.
 */
export function playExitSnapshot(
  node: HTMLElement | null,
  options: { className: string; durationMs?: number; scrollTop?: number },
): void {
  if (!node || typeof document === 'undefined' || prefersReducedMotion()) return;

  queueMicrotask(() => {
    if (node.isConnected) return;

    const clone = node.cloneNode(true) as HTMLElement;

    // cloneNode copies attributes, not live form values.
    const sourceFields = node.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input, textarea',
    );
    const cloneFields = clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input, textarea',
    );
    sourceFields.forEach((field, index) => {
      const target = cloneFields[index];
      if (target) target.value = field.value;
    });

    // A purely visual copy: hidden from assistive tech, tests and taps.
    for (const element of [clone, ...clone.querySelectorAll<HTMLElement>('[id], [data-testid]')]) {
      element.removeAttribute('id');
      element.removeAttribute('data-testid');
    }
    clone.setAttribute('aria-hidden', 'true');
    clone.inert = true;
    clone.style.pointerEvents = 'none';
    clone.classList.add(options.className);

    document.body.appendChild(clone);

    if (options.scrollTop) {
      const scroller = clone.querySelector<HTMLElement>('[data-scroll-restore]');
      if (scroller) scroller.scrollTop = options.scrollTop;
    }

    const remove = () => clone.remove();
    clone.addEventListener('animationend', remove, { once: true });
    window.setTimeout(remove, motionMs(options.durationMs ?? DISMISS_MS) + 100);
  });
}

/**
 * Returns `value`, or the last non-null value while it's null. Lets a sheet keep
 * showing its item while it animates closed after the parent clears the selection.
 */
export function useRetainedValue<T>(value: T | null | undefined): T | null {
  const [retained, setRetained] = useState<T | null>(value ?? null);
  if (value != null && value !== retained) {
    setRetained(value);
  }
  return value ?? retained;
}
