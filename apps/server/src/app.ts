import fs from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  bootstrapRequestSchema,
  createInviteRequestSchema,
  loginRequestSchema,
  passkeyLoginOptionsRequestSchema,
  passkeyLoginVerifyRequestSchema,
  passkeyRegisterVerifyRequestSchema,
  pushSubscriptionDeleteSchema,
  pushSubscriptionInputSchema,
  registerRequestSchema,
  scheduleTimerPushRequestSchema,
  strongImportRequestSchema,
  syncPushRequestSchema,
} from '@workouts/shared';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import {
  generateOpaqueToken,
  hashPassword,
  hashSessionToken,
  timingSafeEqualStrings,
  verifyPassword,
  verifyPasswordAgainstDummy,
} from './auth/crypto.js';
import { getConnInfo } from '@hono/node-server/conninfo';
import { LoginThrottle, type LoginThrottleOptions } from './auth/login-throttle.js';
import { computeInviteStatus, serializeInvite } from './auth/invites.js';
import {
  consumeWebAuthnChallenge,
  resolveWebAuthnConfig,
  serializePasskey,
  type WebAuthnConfig,
} from './auth/passkeys.js';
import {
  clearSessionCookie,
  createSession,
  deleteSessionByCookie,
  requireUser,
  resolveSessionUser,
  serializeUser,
  setSessionCookie,
} from './auth/session.js';
import type { Database } from './db/client.js';
import {
  invites,
  passkeys,
  pushSubscriptions,
  scheduledTimerPushes,
  users,
  webauthnChallenges,
} from './db/schema.js';
import { jsonError } from './http/errors.js';
import type { VapidConfig } from './push/config.js';
import {
  confirmStrongCsvImport,
  exportUserAccountJson,
  exportUserWorkoutsCsv,
  previewStrongCsvImport,
} from './import-export/handlers.js';
import { processSyncRequest } from './sync/engine.js';
import { listActiveExercises } from './sync/exercises-handler.js';
import { listActiveRoutinesAndFolders } from './sync/routines-handler.js';
import { listActiveWorkouts } from './sync/workouts-handler.js';

const BOOTSTRAP_LOCK_ID = 48291041;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AppConfig {
  db: Database;
  cookieSecure: boolean;
  sessionTtlDays: number;
  bootstrapSecret?: string;
  staticDir?: string;
  webauthn?: Partial<WebAuthnConfig>;
  vapid?: VapidConfig | null;
  now?: () => Date;
  loginThrottle?: LoginThrottleOptions;
}

function clientAddress(c: Context): string {
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    // app.request() in tests has no underlying socket
    return 'unknown';
  }
}

export function createApp(config: AppConfig): Hono {
  const app = new Hono();
  const getNow = config.now ?? (() => new Date());
  const webauthnConfig = resolveWebAuthnConfig(config.webauthn);
  const requireAuth = requireUser({ db: config.db, getNow });
  const requireAdmin = requireUser({ db: config.db, getNow }, { admin: true });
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

  app.get('/api/invites', requireAdmin, async (c) => {
    const now = c.get('now');

    const rows = await config.db.select().from(invites).orderBy(desc(invites.createdAt));
    return c.json({ invites: rows.map((row) => serializeInvite(row, now)) });
  });

  app.post('/api/invites', requireAdmin, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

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
        tokenHash: hashSessionToken(token),
        tokenHint: token.slice(-8),
        createdByUserId: user.id,
        expiresAt,
        createdAt: now,
      })
      .returning();

    if (!created) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to create invite');
    }

    return c.json({ invite: serializeInvite(created, now, token) }, 201);
  });

  app.delete('/api/invites/:id', requireAdmin, async (c) => {
    const now = c.get('now');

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
      .where(eq(invites.tokenHash, hashSessionToken(token)))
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

  app.get('/api/passkeys', requireAuth, async (c) => {
    const user = c.get('user');

    const rows = await config.db
      .select()
      .from(passkeys)
      .where(eq(passkeys.userId, user.id))
      .orderBy(desc(passkeys.createdAt));

    return c.json({ passkeys: rows.map(serializePasskey) });
  });

  app.delete('/api/passkeys/:id', requireAuth, async (c) => {
    const user = c.get('user');

    const id = c.req.param('id');
    if (!UUID_REGEX.test(id)) {
      return jsonError(c, 404, 'NOT_FOUND', 'Passkey not found');
    }

    const [deleted] = await config.db
      .delete(passkeys)
      .where(and(eq(passkeys.id, id), eq(passkeys.userId, user.id)))
      .returning({ id: passkeys.id });

    if (!deleted) {
      return jsonError(c, 404, 'NOT_FOUND', 'Passkey not found');
    }

    return c.json({ ok: true }, 200);
  });

  app.post('/api/auth/passkeys/register/options', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const existingPasskeys = await config.db
      .select({
        credentialId: passkeys.credentialId,
        transports: passkeys.transports,
      })
      .from(passkeys)
      .where(eq(passkeys.userId, user.id));

    const options = await generateRegistrationOptions({
      rpName: webauthnConfig.rpName,
      rpID: webauthnConfig.rpId,
      userID: new TextEncoder().encode(user.id),
      userName: user.username,
      userDisplayName: user.displayName,
      attestationType: 'none',
      excludeCredentials: existingPasskeys.map((pk) => ({
        id: pk.credentialId,
        transports: pk.transports,
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    const expiresAt = new Date(now.getTime() + webauthnConfig.challengeTtlSeconds * 1000);
    const [challengeRow] = await config.db
      .insert(webauthnChallenges)
      .values({
        userId: user.id,
        type: 'registration',
        challenge: options.challenge,
        expiresAt,
        createdAt: now,
      })
      .returning();

    if (!challengeRow) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to create WebAuthn challenge');
    }

    return c.json({
      challengeId: challengeRow.id,
      options,
    });
  });

  app.post('/api/auth/passkeys/register/verify', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const rawBody = await c.req.json().catch(() => null);
    const parsed = passkeyRegisterVerifyRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid passkey registration payload',
        parsed.error.flatten(),
      );
    }

    const consumed = await consumeWebAuthnChallenge(config.db, {
      challengeId: parsed.data.challengeId,
      expectedType: 'registration',
      expectedUserId: user.id,
      now,
    });

    if (consumed.kind === 'not_found') {
      return jsonError(c, 400, 'INVALID_CHALLENGE', 'Passkey registration challenge not found');
    }
    if (consumed.kind === 'used') {
      return jsonError(c, 400, 'CHALLENGE_USED', 'Passkey registration challenge was already used');
    }
    if (consumed.kind === 'expired') {
      return jsonError(c, 400, 'CHALLENGE_EXPIRED', 'Passkey registration challenge has expired');
    }

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: parsed.data.response as unknown as RegistrationResponseJSON,
        expectedChallenge: consumed.challenge,
        expectedOrigin: webauthnConfig.origins,
        expectedRPID: webauthnConfig.rpId,
        requireUserVerification: false,
      });
    } catch (err) {
      return jsonError(
        c,
        400,
        'WEBAUTHN_VERIFICATION_FAILED',
        err instanceof Error ? err.message : 'Passkey registration verification failed',
      );
    }

    if (!verification.verified || !verification.registrationInfo) {
      return jsonError(
        c,
        400,
        'WEBAUTHN_VERIFICATION_FAILED',
        'Passkey registration could not be verified',
      );
    }

    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;

    const [existingCredential] = await config.db
      .select({ id: passkeys.id })
      .from(passkeys)
      .where(eq(passkeys.credentialId, credential.id))
      .limit(1);

    if (existingCredential) {
      return jsonError(c, 409, 'PASSKEY_ALREADY_REGISTERED', 'This passkey is already registered');
    }

    const label = parsed.data.label ?? 'Passkey';
    const [created] = await config.db
      .insert(passkeys)
      .values({
        userId: user.id,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: credential.transports ?? [],
        deviceType: credentialDeviceType,
        backedUp: credentialBackedUp,
        label,
        createdAt: now,
        lastUsedAt: null,
      })
      .returning();

    if (!created) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to save passkey');
    }

    return c.json({ passkey: serializePasskey(created) }, 201);
  });

  app.post('/api/auth/passkeys/login/options', async (c) => {
    const now = getNow();
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = passkeyLoginOptionsRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid passkey login options payload',
        parsed.error.flatten(),
      );
    }

    let matchedUserId: string | null = null;
    let allowCredentials: Array<{ id: string; transports?: string[] }> | undefined;

    if (parsed.data.username) {
      const [userRow] = await config.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, parsed.data.username))
        .limit(1);

      if (userRow) {
        matchedUserId = userRow.id;
        const userPasskeys = await config.db
          .select({
            credentialId: passkeys.credentialId,
            transports: passkeys.transports,
          })
          .from(passkeys)
          .where(eq(passkeys.userId, userRow.id));

        if (userPasskeys.length > 0) {
          allowCredentials = userPasskeys.map((pk) => ({
            id: pk.credentialId,
            transports: pk.transports,
          }));
        }
      }
    }

    const options = await generateAuthenticationOptions({
      rpID: webauthnConfig.rpId,
      userVerification: 'preferred',
      allowCredentials,
    });

    const expiresAt = new Date(now.getTime() + webauthnConfig.challengeTtlSeconds * 1000);
    const [challengeRow] = await config.db
      .insert(webauthnChallenges)
      .values({
        userId: matchedUserId,
        type: 'authentication',
        challenge: options.challenge,
        expiresAt,
        createdAt: now,
      })
      .returning();

    if (!challengeRow) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to create WebAuthn challenge');
    }

    return c.json({
      challengeId: challengeRow.id,
      options,
    });
  });

  app.post('/api/auth/passkeys/login/verify', async (c) => {
    const now = getNow();
    const rawBody = await c.req.json().catch(() => null);
    const parsed = passkeyLoginVerifyRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid passkey login payload',
        parsed.error.flatten(),
      );
    }

    const consumed = await consumeWebAuthnChallenge(config.db, {
      challengeId: parsed.data.challengeId,
      expectedType: 'authentication',
      now,
    });

    if (consumed.kind === 'not_found') {
      return jsonError(c, 400, 'INVALID_CHALLENGE', 'Passkey sign-in challenge not found');
    }
    if (consumed.kind === 'used') {
      return jsonError(c, 400, 'CHALLENGE_USED', 'Passkey sign-in challenge was already used');
    }
    if (consumed.kind === 'expired') {
      return jsonError(c, 400, 'CHALLENGE_EXPIRED', 'Passkey sign-in challenge has expired');
    }

    const responseObj = parsed.data.response as unknown as AuthenticationResponseJSON;
    const credentialId = typeof responseObj?.id === 'string' ? responseObj.id : '';
    if (!credentialId) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Missing passkey credential ID');
    }

    const [match] = await config.db
      .select({
        passkey: passkeys,
        user: users,
      })
      .from(passkeys)
      .innerJoin(users, eq(passkeys.userId, users.id))
      .where(eq(passkeys.credentialId, credentialId))
      .limit(1);

    if (!match) {
      return jsonError(c, 401, 'PASSKEY_NOT_FOUND', 'Passkey is not recognized or has been revoked');
    }

    if (consumed.userId !== null && consumed.userId !== match.user.id) {
      return jsonError(c, 401, 'WEBAUTHN_VERIFICATION_FAILED', 'Passkey does not match user');
    }

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: responseObj,
        expectedChallenge: consumed.challenge,
        expectedOrigin: webauthnConfig.origins,
        expectedRPID: webauthnConfig.rpId,
        requireUserVerification: false,
        credential: {
          id: match.passkey.credentialId,
          publicKey: new Uint8Array(Buffer.from(match.passkey.publicKey, 'base64url')),
          counter: match.passkey.counter,
          transports: match.passkey.transports,
        },
      });
    } catch (err) {
      return jsonError(
        c,
        401,
        'WEBAUTHN_VERIFICATION_FAILED',
        err instanceof Error ? err.message : 'Passkey authentication verification failed',
      );
    }

    if (!verification.verified) {
      return jsonError(
        c,
        401,
        'WEBAUTHN_VERIFICATION_FAILED',
        'Passkey authentication could not be verified',
      );
    }

    const storedCounter = match.passkey.counter;
    const newCounter = verification.authenticationInfo.newCounter;
    if ((storedCounter > 0 || newCounter > 0) && newCounter <= storedCounter) {
      return jsonError(
        c,
        401,
        'COUNTER_REPLAY_DETECTED',
        'Passkey signature counter did not advance',
      );
    }

    await config.db
      .update(passkeys)
      .set({
        counter: newCounter,
        deviceType: verification.authenticationInfo.credentialDeviceType,
        backedUp: verification.authenticationInfo.credentialBackedUp,
        lastUsedAt: now,
      })
      .where(eq(passkeys.id, match.passkey.id));

    const session = await createSession(config.db, match.user.id, config.sessionTtlDays, now);
    setSessionCookie(c, session.token, session.expiresAt, config.cookieSecure, now);

    return c.json({ user: serializeUser(match.user) }, 200);
  });

  app.post('/api/sync', requireAuth, async (c) => {
    const user = c.get('user');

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

    const response = await processSyncRequest(config.db, user.id, parsed.data, getNow);
    return c.json(response, 200);
  });

  app.get('/api/exercises', requireAuth, async (c) => {
    const user = c.get('user');

    const exerciseList = await listActiveExercises(config.db, user.id);
    return c.json({ exercises: exerciseList }, 200);
  });

  app.get('/api/routines', requireAuth, async (c) => {
    const user = c.get('user');

    const result = await listActiveRoutinesAndFolders(config.db, user.id);
    return c.json(result, 200);
  });

  app.get('/api/workouts', requireAuth, async (c) => {
    const user = c.get('user');

    const workoutList = await listActiveWorkouts(config.db, user.id);
    return c.json({ workouts: workoutList }, 200);
  });

  app.get('/api/push/vapid-public-key', requireAuth, async (c) => {
    const publicKey = config.vapid?.publicKey ?? null;
    return c.json({
      configured: Boolean(publicKey),
      publicKey,
    });
  });

  app.get('/api/push/subscriptions', requireAuth, async (c) => {
    const user = c.get('user');

    const rows = await config.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, user.id))
      .orderBy(desc(pushSubscriptions.createdAt));

    return c.json({
      subscriptions: rows.map((row) => ({
        id: row.id,
        endpoint: row.endpoint,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  });

  app.post('/api/push/subscriptions', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const rawBody = await c.req.json().catch(() => null);
    const parsed = pushSubscriptionInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid push subscription payload',
        parsed.error.flatten(),
      );
    }

    const userAgent =
      parsed.data.userAgent ?? c.req.header('user-agent')?.slice(0, 512) ?? null;

    const [saved] = await config.db
      .insert(pushSubscriptions)
      .values({
        userId: user.id,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        userAgent,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [pushSubscriptions.userId, pushSubscriptions.endpoint],
        set: {
          p256dh: parsed.data.keys.p256dh,
          auth: parsed.data.keys.auth,
          userAgent,
        },
      })
      .returning();

    if (!saved) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to save push subscription');
    }

    return c.json(
      {
        subscription: {
          id: saved.id,
          endpoint: saved.endpoint,
          userAgent: saved.userAgent,
          createdAt: saved.createdAt.toISOString(),
        },
      },
      201,
    );
  });

  app.delete('/api/push/subscriptions', requireAuth, async (c) => {
    const user = c.get('user');

    const queryEndpoint = c.req.query('endpoint');
    const rawBody = queryEndpoint
      ? { endpoint: queryEndpoint }
      : await c.req.json().catch(() => null);
    const parsed = pushSubscriptionDeleteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid push subscription delete payload',
        parsed.error.flatten(),
      );
    }

    await config.db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, user.id),
          eq(pushSubscriptions.endpoint, parsed.data.endpoint),
        ),
      );

    return c.json({ ok: true }, 200);
  });

  app.post('/api/timers/schedule', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const rawBody = await c.req.json().catch(() => null);
    const parsed = scheduleTimerPushRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid timer schedule payload',
        parsed.error.flatten(),
      );
    }

    const endsAt = new Date(parsed.data.endsAt);
    const label = parsed.data.label ?? null;

    const [saved] = await config.db
      .insert(scheduledTimerPushes)
      .values({
        userId: user.id,
        timerId: parsed.data.timerId,
        endsAt,
        label,
        status: 'pending',
        createdAt: now,
        sentAt: null,
      })
      .onConflictDoUpdate({
        target: [scheduledTimerPushes.userId, scheduledTimerPushes.timerId],
        set: {
          endsAt,
          label,
          status: 'pending',
          sentAt: null,
        },
      })
      .returning();

    if (!saved) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to schedule timer push');
    }

    return c.json(
      {
        timer: {
          id: saved.id,
          timerId: saved.timerId,
          endsAt: saved.endsAt.toISOString(),
          label: saved.label,
          status: saved.status,
          createdAt: saved.createdAt.toISOString(),
          sentAt: saved.sentAt ? saved.sentAt.toISOString() : null,
        },
      },
      200,
    );
  });

  app.delete('/api/timers/:timerId', requireAuth, async (c) => {
    const user = c.get('user');

    const timerId = c.req.param('timerId').trim();
    if (!timerId || timerId.length > 128) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid timerId');
    }

    const updated = await config.db
      .update(scheduledTimerPushes)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(scheduledTimerPushes.userId, user.id),
          eq(scheduledTimerPushes.timerId, timerId),
          eq(scheduledTimerPushes.status, 'pending'),
        ),
      )
      .returning({ id: scheduledTimerPushes.id });

    return c.json({ ok: true, cancelled: updated.length > 0 }, 200);
  });

  app.post('/api/import/strong-csv/preview', requireAuth, async (c) => {
    const user = c.get('user');

    const rawBody = await c.req.json().catch(() => null);
    const parsed = strongImportRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid Strong CSV import payload',
        parsed.error.flatten(),
      );
    }

    const preview = await previewStrongCsvImport(config.db, user.id, parsed.data);
    return c.json(preview, 200);
  });

  app.post('/api/import/strong-csv/confirm', requireAuth, async (c) => {
    const user = c.get('user');

    const rawBody = await c.req.json().catch(() => null);
    const parsed = strongImportRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'Invalid Strong CSV import payload',
        parsed.error.flatten(),
      );
    }

    const result = await confirmStrongCsvImport(config.db, user.id, parsed.data, getNow);
    return c.json(result, 200);
  });

  app.get('/api/export/csv', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const tz = strongImportRequestSchema.shape.timeZone.safeParse(c.req.query('tz'));
    if (!tz.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Unknown time zone', tz.error.flatten());
    }
    const csv = await exportUserWorkoutsCsv(config.db, user.id, { timeZone: tz.data });
    const dateStamp = now.toISOString().slice(0, 10);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="workouts-${dateStamp}.csv"`);
    return c.body(csv, 200);
  });

  app.get('/api/export/json', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const bundle = await exportUserAccountJson(config.db, user.id, now);
    const dateStamp = now.toISOString().slice(0, 10);
    c.header('Content-Type', 'application/json; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="workouts-backup-${dateStamp}.json"`);
    return c.body(JSON.stringify(bundle, null, 2), 200);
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
