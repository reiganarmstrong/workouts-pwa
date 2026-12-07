import {
  bootstrapRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
} from '@workouts/shared';
import { count, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  hashPassword,
  hashSessionToken,
  timingSafeEqualStrings,
  verifyPassword,
  verifyPasswordAgainstDummy,
} from '../auth/crypto.js';
import { getConnInfo } from '@hono/node-server/conninfo';
import { LoginThrottle } from '../auth/login-throttle.js';
import { computeInviteStatus } from '../auth/invites.js';
import {
  clearSessionCookie,
  createSession,
  deleteSessionByCookie,
  resolveSessionUser,
  serializeUser,
  setSessionCookie,
} from '../auth/session.js';
import { invites, users } from '../db/schema.js';
import { jsonError } from '../http/errors.js';
import { parseJson } from '../http/validation.js';
import type { RouteDeps } from './deps.js';

const BOOTSTRAP_LOCK_ID = 48291041;

function clientAddress(c: Context): string {
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    // app.request() in tests has no underlying socket
    return 'unknown';
  }
}

/** Health, session status, bootstrap, password login/logout and invite registration. */
export function authRoutes({ config, getNow, requireAuth }: RouteDeps): Hono {
  const app = new Hono();
  const loginThrottle = new LoginThrottle(config.loginThrottle);

  app.get('/api/health', async (c) => {
    await config.db.execute(sql`SELECT 1`);
    return c.json({ ok: true, status: 'ok', database: 'ok' });
  });

  app.get('/api/auth/status', async (c) => {
    const now = getNow();
    const [countRow] = await config.db.select({ total: count() }).from(users);
    const totalUsers = Number(countRow?.total ?? 0);
    const user = totalUsers > 0 ? await resolveSessionUser(c, config.db, now) : null;

    return c.json({
      needsBootstrap: totalUsers === 0,
      bootstrapSecretRequired: Boolean(config.bootstrapSecret),
      user,
    });
  });

  app.post('/api/auth/bootstrap', async (c) => {
    const parsed = await parseJson(c, bootstrapRequestSchema, 'Invalid bootstrap payload');
    if (!parsed.success) return parsed.response;

    if (config.bootstrapSecret) {
      const provided = parsed.data.bootstrapSecret ?? '';
      if (!timingSafeEqualStrings(provided, config.bootstrapSecret)) {
        return jsonError(c, 403, 'INVALID_BOOTSTRAP_SECRET', 'Invalid bootstrap secret');
      }
    }

    const now = getNow();
    const passwordHash = await hashPassword(parsed.data.password);
    const displayName = parsed.data.displayName ?? parsed.data.username;

    const created = await config.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${BOOTSTRAP_LOCK_ID})`);
      const [countRow] = await tx.select({ total: count() }).from(users);
      if (Number(countRow?.total ?? 0) > 0) {
        return null;
      }

      const [userRow] = await tx
        .insert(users)
        .values({
          username: parsed.data.username,
          displayName,
          passwordHash,
          role: 'admin',
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      return userRow ?? null;
    });

    if (!created) {
      return jsonError(
        c,
        409,
        'ALREADY_BOOTSTRAPPED',
        'An admin account already exists. Ask an admin for an invite link.',
      );
    }

    const session = await createSession(config.db, created.id, config.sessionTtlDays, now);
    setSessionCookie(c, session.token, session.expiresAt, config.cookieSecure, now);

    return c.json({ user: serializeUser(created) }, 201);
  });

  app.post('/api/auth/login', async (c) => {
    const parsed = await parseJson(c, loginRequestSchema, 'Invalid login payload');
    if (!parsed.success) return parsed.response;

    const now = getNow();
    const throttleKey = `${clientAddress(c)}|${parsed.data.username}`;
    const retryAfter = loginThrottle.retryAfterSeconds(throttleKey, now);
    if (retryAfter > 0) {
      c.header('Retry-After', String(retryAfter));
      return jsonError(
        c,
        429,
        'TOO_MANY_ATTEMPTS',
        'Too many failed sign-in attempts. Try again later.',
      );
    }

    const [userRow] = await config.db
      .select()
      .from(users)
      .where(eq(users.username, parsed.data.username))
      .limit(1);

    const valid = userRow
      ? await verifyPassword(userRow.passwordHash, parsed.data.password)
      : (await verifyPasswordAgainstDummy(parsed.data.password), false);
    if (!userRow || !valid) {
      loginThrottle.recordFailure(throttleKey, now);
      return jsonError(c, 401, 'INVALID_CREDENTIALS', 'Invalid username or password');
    }
    loginThrottle.reset(throttleKey);

    const session = await createSession(config.db, userRow.id, config.sessionTtlDays, now);
    setSessionCookie(c, session.token, session.expiresAt, config.cookieSecure, now);

    return c.json({ user: serializeUser(userRow) }, 200);
  });

  app.post('/api/auth/logout', async (c) => {
    await deleteSessionByCookie(c, config.db);
    clearSessionCookie(c, config.cookieSecure);
    return c.json({ ok: true }, 200);
  });

  app.get('/api/auth/me', requireAuth, async (c) => {
    return c.json({ user: c.get('user') });
  });

  app.post('/api/auth/register', async (c) => {
    const parsed = await parseJson(c, registerRequestSchema, 'Invalid registration payload');
    if (!parsed.success) return parsed.response;

    const now = getNow();
    const passwordHash = await hashPassword(parsed.data.password);
    const displayName = parsed.data.displayName ?? parsed.data.username;

    type RegisterOutcome =
      | { kind: 'ok'; user: typeof users.$inferSelect }
      | { kind: 'not_found' }
      | { kind: 'inactive'; status: 'used' | 'revoked' | 'expired' }
      | { kind: 'username_taken' };

    const outcome: RegisterOutcome = await config.db.transaction(async (tx) => {
      const [inviteRow] = await tx
        .select()
        .from(invites)
        .where(eq(invites.tokenHash, hashSessionToken(parsed.data.inviteToken)))
        .for('update')
        .limit(1);

      if (!inviteRow) {
        return { kind: 'not_found' };
      }

      const status = computeInviteStatus(inviteRow, now);
      if (status !== 'active') {
        return { kind: 'inactive', status };
      }

      const [existingUser] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, parsed.data.username))
        .limit(1);

      if (existingUser) {
        return { kind: 'username_taken' };
      }

      const [createdUser] = await tx
        .insert(users)
        .values({
          username: parsed.data.username,
          displayName,
          passwordHash,
          role: 'member',
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (!createdUser) {
        throw new Error('Failed to insert registered user');
      }

      await tx
        .update(invites)
        .set({
          usedAt: now,
          usedByUserId: createdUser.id,
        })
        .where(eq(invites.id, inviteRow.id));

      return { kind: 'ok', user: createdUser };
    });

    if (outcome.kind === 'not_found') {
      return jsonError(
        c,
        403,
        'INVALID_INVITE',
        'A valid invite link is required to create an account',
      );
    }

    if (outcome.kind === 'inactive') {
      const message =
        outcome.status === 'used'
          ? 'This invite link has already been used'
          : outcome.status === 'revoked'
            ? 'This invite link has been revoked'
            : 'This invite link has expired';
      return jsonError(c, 410, `INVITE_${outcome.status.toUpperCase()}`, message);
    }

    if (outcome.kind === 'username_taken') {
      return jsonError(c, 409, 'USERNAME_TAKEN', 'That username is already taken');
    }

    const session = await createSession(config.db, outcome.user.id, config.sessionTtlDays, now);
    setSessionCookie(c, session.token, session.expiresAt, config.cookieSecure, now);

    return c.json({ user: serializeUser(outcome.user) }, 201);
  });

  return app;
}
