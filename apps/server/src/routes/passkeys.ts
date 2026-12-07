import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  passkeyLoginOptionsRequestSchema,
  passkeyLoginVerifyRequestSchema,
  passkeyRegisterVerifyRequestSchema,
} from '@workouts/shared';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { consumeWebAuthnChallenge, serializePasskey } from '../auth/passkeys.js';
import { createSession, serializeUser, setSessionCookie } from '../auth/session.js';
import { passkeys, users, webauthnChallenges } from '../db/schema.js';
import { jsonError } from '../http/errors.js';
import { parseJson } from '../http/validation.js';
import { UUID_REGEX, type RouteDeps } from './deps.js';

/** Passkey (WebAuthn) management, registration and sign-in. */
export function passkeyRoutes({ config, getNow, requireAuth, webauthnConfig }: RouteDeps): Hono {
  const app = new Hono();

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

    const parsed = await parseJson(
      c,
      passkeyRegisterVerifyRequestSchema,
      'Invalid passkey registration payload',
    );
    if (!parsed.success) return parsed.response;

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
    const parsed = await parseJson(
      c,
      passkeyLoginOptionsRequestSchema,
      'Invalid passkey login options payload',
      { emptyBody: {} },
    );
    if (!parsed.success) return parsed.response;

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
    const parsed = await parseJson(
      c,
      passkeyLoginVerifyRequestSchema,
      'Invalid passkey login payload',
    );
    if (!parsed.success) return parsed.response;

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
      return jsonError(
        c,
        401,
        'PASSKEY_NOT_FOUND',
        'Passkey is not recognized or has been revoked',
      );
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

  return app;
}
