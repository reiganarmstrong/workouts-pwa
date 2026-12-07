import type { User } from '@workouts/shared';
import { and, eq, gt } from 'drizzle-orm';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import type { Database } from '../db/client.js';
import { sessions, users, type UserRow } from '../db/schema.js';
import { jsonError } from '../http/errors.js';
import { generateOpaqueToken, hashSessionToken } from './crypto.js';

export const SESSION_COOKIE_NAME = 'workouts_session';

export function serializeUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function resolveSessionUser(
  c: Context,
  db: Database,
  now: Date,
): Promise<User | null> {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawToken) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken);
  const rows = await db
    .select({
      user: users,
      sessionId: sessions.id,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  const match = rows[0];
  if (!match) {
    return null;
  }

  return serializeUser(match.user);
}

/** Context variables set by {@link requireUser} for downstream handlers. */
export interface AuthEnv {
  Variables: {
    user: User;
    /** Request clock reading used to validate the session; reuse it for the rest of the request. */
    now: Date;
  };
}

export interface RequireUserDeps {
  db: Database;
  getNow: () => Date;
}

/**
 * Route guard: resolves the session cookie into a user, responding
 * 401 UNAUTHORIZED when there is no valid session and, with `admin: true`,
 * 403 FORBIDDEN for non-admins. On success sets `user` and `now` on the context.
 * Does not refresh or touch the session cookie.
 */
export function requireUser(deps: RequireUserDeps, options: { admin?: boolean } = {}) {
  return createMiddleware<AuthEnv>(async (c, next) => {
    const now = deps.getNow();
    const user = await resolveSessionUser(c, deps.db, now);
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (options.admin && user.role !== 'admin') {
      return jsonError(c, 403, 'FORBIDDEN', 'Admin access required');
    }
    c.set('user', user);
    c.set('now', now);
    await next();
  });
}

export async function createSession(
  db: Database,
  userId: string,
  sessionTtlDays: number,
  now: Date,
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateOpaqueToken(32);
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(now.getTime() + sessionTtlDays * 24 * 60 * 60 * 1000);

  await db.insert(sessions).values({
    userId,
    tokenHash,
    expiresAt,
    createdAt: now,
    lastSeenAt: now,
  });

  return { token, expiresAt };
}

export function setSessionCookie(
  c: Context,
  token: string,
  expiresAt: Date,
  cookieSecure: boolean,
  now: Date,
): void {
  const maxAgeSeconds = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: cookieSecure,
    path: '/',
    maxAge: maxAgeSeconds,
    expires: expiresAt,
  });
}

export function clearSessionCookie(c: Context, cookieSecure: boolean): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: cookieSecure,
    path: '/',
  });
}

export async function deleteSessionByCookie(c: Context, db: Database): Promise<void> {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}
