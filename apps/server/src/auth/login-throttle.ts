export interface LoginThrottleOptions {
  /** Failed attempts allowed inside the window before further attempts are refused. */
  maxFailures: number;
  windowMs: number;
}

export const DEFAULT_LOGIN_THROTTLE: LoginThrottleOptions = {
  maxFailures: 10,
  windowMs: 15 * 60 * 1000,
};

interface Entry {
  failures: number;
  windowStartMs: number;
}

/**
 * In-memory fixed-window limiter for failed password logins, keyed by client IP + username.
 * Process-local by design: the app runs as a single instance.
 */
export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly options: LoginThrottleOptions = DEFAULT_LOGIN_THROTTLE) {}

  /** Seconds until the key may try again, or 0 when it is not blocked. */
  retryAfterSeconds(key: string, now: Date): number {
    const entry = this.current(key, now.getTime());
    if (!entry || entry.failures < this.options.maxFailures) return 0;
    const remainingMs = entry.windowStartMs + this.options.windowMs - now.getTime();
    return Math.max(1, Math.ceil(remainingMs / 1000));
  }

  recordFailure(key: string, now: Date): void {
    const nowMs = now.getTime();
    const entry = this.current(key, nowMs);
    if (entry) {
      entry.failures += 1;
    } else {
      this.entries.set(key, { failures: 1, windowStartMs: nowMs });
    }
    this.prune(nowMs);
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  private current(key: string, nowMs: number): Entry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (nowMs - entry.windowStartMs >= this.options.windowMs) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  private prune(nowMs: number): void {
    if (this.entries.size < 10_000) return;
    for (const [key, entry] of this.entries) {
      if (nowMs - entry.windowStartMs >= this.options.windowMs) this.entries.delete(key);
    }
  }
}
