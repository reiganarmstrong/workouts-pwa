import { useCallback, useEffect, useRef, useState } from 'react';

const WAKE_LOCK_PREF_KEY = 'workouts:wake-lock-default';

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
  removeEventListener?: (type: 'release', listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request(type: 'screen'): Promise<WakeLockSentinelLike>;
  };
}

export function isWakeLockSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return 'wakeLock' in navigator && Boolean((navigator as NavigatorWithWakeLock).wakeLock?.request);
}

export function getWakeLockDefaultPreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(WAKE_LOCK_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setWakeLockDefaultPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WAKE_LOCK_PREF_KEY, enabled ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent('workouts:wake-lock-pref-change', { detail: enabled }));
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function useWakeLockPreference(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => getWakeLockDefaultPreference());

  useEffect(() => {
    const onCustom = (ev: Event) => {
      const detail = (ev as CustomEvent<boolean>).detail;
      if (typeof detail === 'boolean') {
        setEnabled(detail);
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === WAKE_LOCK_PREF_KEY) {
        setEnabled(ev.newValue === 'true');
      }
    };
    window.addEventListener('workouts:wake-lock-pref-change', onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('workouts:wake-lock-pref-change', onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const update = useCallback((next: boolean) => {
    setEnabled(next);
    setWakeLockDefaultPreference(next);
  }, []);

  return [enabled, update];
}

/**
 * Manages a Screen Wake Lock while `shouldHold` is true.
 * Automatically re-acquires the lock when the tab/PWA returns to foreground (`visibilitychange`).
 */
export function useWakeLock(shouldHold: boolean): {
  supported: boolean;
  isLocked: boolean;
} {
  const supported = isWakeLockSupported();
  const [isLocked, setIsLocked] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  const release = useCallback(async () => {
    const sentinel = sentinelRef.current;
    sentinelRef.current = null;
    setIsLocked(false);
    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch {
        // ignore release errors
      }
    }
  }, []);

  const acquire = useCallback(async () => {
    if (!supported || !shouldHold) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (sentinelRef.current && !sentinelRef.current.released) return;

    try {
      const wakeLockApi = (navigator as NavigatorWithWakeLock).wakeLock;
      if (!wakeLockApi) return;
      const sentinel = await wakeLockApi.request('screen');
      sentinelRef.current = sentinel;
      setIsLocked(true);
      sentinel.addEventListener?.('release', () => {
        if (sentinelRef.current === sentinel) {
          sentinelRef.current = null;
          setIsLocked(false);
        }
      });
    } catch {
      setIsLocked(false);
    }
  }, [supported, shouldHold]);

  useEffect(() => {
    if (shouldHold && supported) {
      void acquire();
    } else {
      void release();
    }

    return () => {
      void release();
    };
  }, [shouldHold, supported, acquire, release]);

  useEffect(() => {
    if (!shouldHold || !supported) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [shouldHold, supported, acquire]);

  return { supported, isLocked };
}
