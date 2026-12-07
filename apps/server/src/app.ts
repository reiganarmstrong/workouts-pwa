import fs from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import {
  bootstrapRequestSchema,
  createInviteRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  syncPushRequestSchema,
} from '@workouts/shared';
import { count, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  generateOpaqueToken,
  hashPassword,
  timingSafeEqualStrings,
  verifyPassword,
} from './auth/crypto.js';
import { computeInviteStatus, serializeInvite } from './auth/invites.js';
import {
  clearSessionCookie,
  createSession,
  deleteSessionByCookie,
  resolveSessionUser,
  serializeUser,
  setSessionCookie,
} from './auth/session.js';
import type { Database } from './db/client.js';
import { invites, users } from './db/schema.js';
import { jsonError } from './http/errors.js';
import { processSyncRequest } from './sync/engine.js';
import { listActiveExercises } from './sync/exercises-handler.js';

const BOOTSTRAP_LOCK_ID = 48291041;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AppConfig {
  db: Database;
  cookieSecure: boolean;
  sessionTtlDays: number;
  bootstrapSecret?: string;
  staticDir?: string;
  now?: () => Date;
}

export function createApp(config: AppConfig): Hono {
  const app = new Hono();
  const getNow = config.now ?? (() => new Date());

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
    const rawBody = await c.req.json().catch(() => null);
    const parsed = bootstrapRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid bootstrap payload',
        parsed.error.flatten(),
      );
    }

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
    const rawBody = await c.req.json().catch(() => null);
    const parsed = loginRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid login payload', parsed.error.flatten());
    }

    const [userRow] = await config.db
      .select()
      .from(users)
      .where(eq(users.username, parsed.data.username))
      .limit(1);

    if (!userRow) {
      return jsonError(c, 401, 'INVALID_CREDENTIALS', 'Invalid username or password');
    }

    const valid = await verifyPassword(userRow.passwordHash, parsed.data.password);
    if (!valid) {
      return jsonError(c, 401, 'INVALID_CREDENTIALS', 'Invalid username or password');
    }

    const now = getNow();
    const session = await createSession(config.db, userRow.id, config.sessionTtlDays, now);
    setSessionCookie(c, session.token, session.expiresAt, config.cookieSecure, now);

    return c.json({ user: serializeUser(userRow) }, 200);
  });

  app.post('/api/auth/logout', async (c) => {
    await deleteSessionByCookie(c, config.db);
    clearSessionCookie(c, config.cookieSecure);
    return c.json({ ok: true }, 200);
  });

  app.get('/api/auth/me', async (c) => {
    const user = await resolveSessionUser(c, config.db, getNow());
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Authentication required');
    }
    return c.json({ user });
  });

  app.post('/api/auth/register', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = registerRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid registration payload',
        parsed.error.flatten(),
      );
    }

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
        .where(eq(invites.token, parsed.data.inviteToken))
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

  app.get('/api/invites', async (c) => {
    const now = getNow();
    const user = await resolveSessionUser(c, config.db, now);
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (user.role !== 'admin') {
      return jsonError(c, 403, 'FORBIDDEN', 'Admin access required');
    }

    const rows = await config.db.select().from(invites).orderBy(desc(invites.createdAt));
    return c.json({ invites: rows.map((row) => serializeInvite(row, now)) });
  });

  app.post('/api/invites', async (c) => {
    const now = getNow();
    const user = await resolveSessionUser(c, config.db, now);
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (user.role !== 'admin') {
      return jsonError(c, 403, 'FORBIDDEN', 'Admin access required');
    }

    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = createInviteRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid invite options',
        parsed.error.flatten(),
      );
    }

    const token = generateOpaqueToken(24);
    const expiresAt = new Date(now.getTime() + parsed.data.expiresInHours * 60 * 60 * 1000);

    const [created] = await config.db
      .insert(invites)
      .values({
        token,
        createdByUserId: user.id,
        expiresAt,
        createdAt: now,
      })
      .returning();

    if (!created) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to create invite');
    }

    return c.json({ invite: serializeInvite(created, now) }, 201);
  });

  app.delete('/api/invites/:id', async (c) => {
    const now = getNow();
    const user = await resolveSessionUser(c, config.db, now);
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Authentication required');
    }
    if (user.role !== 'admin') {
      return jsonError(c, 403, 'FORBIDDEN', 'Admin access required');
    }

    const id = c.req.param('id');
    if (!UUID_REGEX.test(id)) {
      return jsonError(c, 404, 'NOT_FOUND', 'Invite not found');
    }

    const [existing] = await config.db.select().from(invites).where(eq(invites.id, id)).limit(1);
    if (!existing) {
      return jsonError(c, 404, 'NOT_FOUND', 'Invite not found');
    }

    if (existing.revokedAt !== null || existing.usedAt !== null) {
      return c.json({ invite: serializeInvite(existing, now) }, 200);
    }

    const [updated] = await config.db
      .update(invites)
      .set({ revokedAt: now })
      .where(eq(invites.id, id))
      .returning();

    return c.json({ invite: serializeInvite(updated ?? existing, now) }, 200);
  });

  app.get('/api/invites/:token', async (c) => {
    const now = getNow();
    const token = c.req.param('token');
    const [row] = await config.db
      .select()
      .from(invites)
      .where(eq(invites.token, token))
      .limit(1);

    if (!row) {
      return c.json({
        valid: false,
        status: 'not_found',
        expiresAt: null,
      });
    }

    const status = computeInviteStatus(row, now);
    return c.json({
      valid: status === 'active',
      status,
      expiresAt: row.expiresAt.toISOString(),
    });
  });

  app.post('/api/sync', async (c) => {
    const now = getNow();
    const user = await resolveSessionUser(c, config.db, now);
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Authentication required');
    }

    const rawBody = await c.req.json().catch(() => null);
    const parsed = syncPushRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid sync payload',
        parsed.error.flatten(),
      );
    }

    const response = await processSyncRequest(config.db, user.id, parsed.data, now);
    return c.json(response, 200);
  });

  app.get('/api/exercises', async (c) => {
    const now = getNow();
    const user = await resolveSessionUser(c, config.db, now);
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Authentication required');
    }

    const exerciseList = await listActiveExercises(config.db, user.id);
    return c.json({ exercises: exerciseList }, 200);
  });

  if (config.staticDir && fs.existsSync(config.staticDir)) {
    const rootDir = path.resolve(config.staticDir);
    const indexPath = path.join(rootDir, 'index.html');

    app.use(
      '*',
      serveStatic({
        root: path.relative(process.cwd(), rootDir) || '.',
      }),
    );

    app.get('*', async (c) => {
      if (c.req.path.startsWith('/api/')) {
        return jsonError(c, 404, 'NOT_FOUND', 'API endpoint not found');
      }
      if (fs.existsSync(indexPath)) {
        const html = await fs.promises.readFile(indexPath, 'utf8');
        return c.html(html);
      }
      return c.notFound();
    });
  }

  return app;
}
