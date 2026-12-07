import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDatabase, type DatabaseConnection } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t03';

function extractCookieHeader(res: Response): string {
  const setCookies = res.headers.getSetCookie();
  const sessionCookie = setCookies.find((c) => c.startsWith('workouts_session='));
  if (!sessionCookie) return '';
  return sessionCookie.split(';')[0] ?? '';
}

function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString('base64url');
}

function cborBytes(buf: Buffer): Buffer {
  if (buf.length < 24) {
    return Buffer.concat([Buffer.from([0x40 + buf.length]), buf]);
  }
  if (buf.length < 256) {
    return Buffer.concat([Buffer.from([0x58, buf.length]), buf]);
  }
  const len = Buffer.alloc(2);
  len.writeUInt16BE(buf.length, 0);
  return Buffer.concat([Buffer.from([0x59]), len, buf]);
}

function cborText(str: string): Buffer {
  const bytes = Buffer.from(str, 'utf8');
  if (bytes.length < 24) {
    return Buffer.concat([Buffer.from([0x60 + bytes.length]), bytes]);
  }
  return Buffer.concat([Buffer.from([0x78, bytes.length]), bytes]);
}

function encodeCoseEs256PublicKey(publicKey: crypto.KeyObject): Buffer {
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x as string, 'base64url');
  const y = Buffer.from(jwk.y as string, 'base64url');
  return Buffer.concat([
    Buffer.from([0xa5]), // map(5)
    Buffer.from([0x01, 0x02]), // 1 (kty): 2 (EC2)
    Buffer.from([0x03, 0x26]), // 3 (alg): -7 (ES256)
    Buffer.from([0x20, 0x01]), // -1 (crv): 1 (P-256)
    Buffer.from([0x21]),
    cborBytes(x), // -2 (x)
    Buffer.from([0x22]),
    cborBytes(y), // -3 (y)
  ]);
}

function encodeNoneAttestationObject(authData: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from([0xa3]), // map(3)
    cborText('fmt'),
    cborText('none'),
    cborText('attStmt'),
    Buffer.from([0xa0]), // empty map
    cborText('authData'),
    cborBytes(authData),
  ]);
}

class VirtualPasskeyAuthenticator {
  readonly credentialIdBytes: Buffer;
  readonly credentialId: string;
  readonly privateKey: crypto.KeyObject;
  readonly publicKey: crypto.KeyObject;
  readonly rpId: string;
  readonly origin: string;
  readonly backupEligible: boolean;
  readonly backupState: boolean;
  counter: number;

  constructor(opts: {
    rpId: string;
    origin: string;
    initialCounter?: number;
    backupEligible?: boolean;
    backupState?: boolean;
  }) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
    });
    this.privateKey = privateKey;
    this.publicKey = publicKey;
    this.credentialIdBytes = crypto.randomBytes(32);
    this.credentialId = toBase64Url(this.credentialIdBytes);
    this.rpId = opts.rpId;
    this.origin = opts.origin;
    this.counter = opts.initialCounter ?? 0;
    this.backupEligible = opts.backupEligible ?? true;
    this.backupState = opts.backupState ?? true;
  }

  createRegistrationResponse(challenge: string, transports: string[] = ['internal']) {
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge,
        origin: this.origin,
        crossOrigin: false,
      }),
      'utf8',
    );

    const rpIdHash = crypto.createHash('sha256').update(this.rpId).digest();
    let flags = 0x01 | 0x04 | 0x40; // UP | UV | AT
    if (this.backupEligible) flags |= 0x08;
    if (this.backupState) flags |= 0x10;

    const signCountBuf = Buffer.alloc(4);
    signCountBuf.writeUInt32BE(this.counter, 0);

    const aaguid = Buffer.alloc(16, 0);
    const credIdLen = Buffer.alloc(2);
    credIdLen.writeUInt16BE(this.credentialIdBytes.length, 0);
    const cosePubKey = encodeCoseEs256PublicKey(this.publicKey);

    const authData = Buffer.concat([
      rpIdHash,
      Buffer.from([flags]),
      signCountBuf,
      aaguid,
      credIdLen,
      this.credentialIdBytes,
      cosePubKey,
    ]);

    const attestationObject = encodeNoneAttestationObject(authData);

    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key' as const,
      authenticatorAttachment: 'platform' as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: toBase64Url(clientDataJSON),
        attestationObject: toBase64Url(attestationObject),
        transports,
      },
    };
  }

  createAuthenticationResponse(
    challenge: string,
    overrides?: { counter?: number; origin?: string; rpId?: string; tamperSignature?: boolean },
  ) {
    const useOrigin = overrides?.origin ?? this.origin;
    const useRpId = overrides?.rpId ?? this.rpId;
    const useCounter = overrides?.counter ?? this.counter;

    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin: useOrigin,
        crossOrigin: false,
      }),
      'utf8',
    );

    const rpIdHash = crypto.createHash('sha256').update(useRpId).digest();
    let flags = 0x01 | 0x04; // UP | UV
    if (this.backupEligible) flags |= 0x08;
    if (this.backupState) flags |= 0x10;

    const signCountBuf = Buffer.alloc(4);
    signCountBuf.writeUInt32BE(useCounter, 0);

    const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([flags]), signCountBuf]);
    const clientDataHash = crypto.createHash('sha256').update(clientDataJSON).digest();
    const signedData = Buffer.concat([authenticatorData, clientDataHash]);
    const signature = crypto.sign('sha256', signedData, this.privateKey);
    if (overrides?.tamperSignature) {
      signature[signature.length - 1] = (signature[signature.length - 1] ?? 0) ^ 0xff;
    }

    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key' as const,
      authenticatorAttachment: 'platform' as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: toBase64Url(clientDataJSON),
        authenticatorData: toBase64Url(authenticatorData),
        signature: toBase64Url(signature),
      },
    };
  }
}

describe('Passkey (WebAuthn) HTTP + PostgreSQL integration', () => {
  let conn: DatabaseConnection;

  beforeAll(async () => {
    conn = createDatabase(TEST_DATABASE_URL);
    await runMigrations(conn.db);
  });

  beforeEach(async () => {
    await conn.db.execute(
      sql`TRUNCATE TABLE webauthn_challenges, passkeys, invites, sessions, users RESTART IDENTITY CASCADE`,
    );
  });

  afterAll(async () => {
    await conn.close();
  });

  it('requires authentication for passkey management and registration endpoints', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
    });

    expect((await app.request('/api/passkeys')).status).toBe(401);
    expect(
      (await app.request('/api/auth/passkeys/register/options', { method: 'POST' })).status,
    ).toBe(401);
    expect(
      (
        await app.request('/api/auth/passkeys/register/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(401);
  });

  it('enrolls a passkey with real ECDSA P-256 verification and lists it in GET /api/passkeys', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      webauthn: {
        rpId: 'localhost',
        rpName: 'Workouts',
        origins: ['http://localhost:5173'],
      },
    });

    const bootstrapRes = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        displayName: 'Alice',
        password: 'super-secure-password',
      }),
    });
    expect(bootstrapRes.status).toBe(201);
    const cookie = extractCookieHeader(bootstrapRes);

    const optRes = await app.request('/api/auth/passkeys/register/options', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(optRes.status).toBe(200);
    const optBody = (await optRes.json()) as {
      challengeId: string;
      options: { challenge: string; rp: { id: string; name: string }; user: { name: string } };
    };
    expect(optBody.challengeId).toBeTruthy();
    expect(optBody.options.rp).toEqual({ id: 'localhost', name: 'Workouts' });
    expect(optBody.options.user.name).toBe('alice');

    const authn = new VirtualPasskeyAuthenticator({
      rpId: 'localhost',
      origin: 'http://localhost:5173',
      backupEligible: true,
      backupState: true,
    });
    const regPayload = authn.createRegistrationResponse(optBody.options.challenge);

    const verifyRes = await app.request('/api/auth/passkeys/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        challengeId: optBody.challengeId,
        label: 'iPhone 15 Pro',
        response: regPayload,
      }),
    });
    expect(verifyRes.status).toBe(201);
    const verifyBody = (await verifyRes.json()) as {
      passkey: {
        id: string;
        label: string;
        deviceType: string;
        backedUp: boolean;
        lastUsedAt: string | null;
      };
    };
    expect(verifyBody.passkey).toMatchObject({
      label: 'iPhone 15 Pro',
      deviceType: 'multiDevice',
      backedUp: true,
      lastUsedAt: null,
    });

    const listRes = await app.request('/api/passkeys', {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { passkeys: Array<{ id: string; label: string }> };
    expect(listBody.passkeys).toHaveLength(1);
    expect(listBody.passkeys[0]?.id).toBe(verifyBody.passkey.id);
    expect(listBody.passkeys[0]?.label).toBe('iPhone 15 Pro');
  });

  it('signs in with a passkey (discoverable and username-hinted), updates lastUsedAt, and rejects tampered signatures', async () => {
    let currentTime = new Date('2026-06-01T10:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: true,
      sessionTtlDays: 90,
      webauthn: {
        rpId: 'workouts.tailnet.ts.net',
        rpName: 'Workouts',
        origins: ['https://workouts.tailnet.ts.net'],
      },
      now: () => currentTime,
    });

    const bootstrapRes = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        displayName: 'Alice',
        password: 'super-secure-password',
      }),
    });
    const adminCookie = extractCookieHeader(bootstrapRes);

    // Register passkey on Tailscale HTTPS domain
    const regOptRes = await app.request('/api/auth/passkeys/register/options', {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    const regOpt = (await regOptRes.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const authn = new VirtualPasskeyAuthenticator({
      rpId: 'workouts.tailnet.ts.net',
      origin: 'https://workouts.tailnet.ts.net',
      initialCounter: 0,
    });
    const regVerifyRes = await app.request('/api/auth/passkeys/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        challengeId: regOpt.challengeId,
        label: 'iPhone Face ID',
        response: authn.createRegistrationResponse(regOpt.options.challenge),
      }),
    });
    expect(regVerifyRes.status).toBe(201);

    // Username-hinted login options should include allowCredentials
    const hintedOptRes = await app.request('/api/auth/passkeys/login/options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice' }),
    });
    expect(hintedOptRes.status).toBe(200);
    const hintedOpt = (await hintedOptRes.json()) as {
      challengeId: string;
      options: { challenge: string; allowCredentials?: Array<{ id: string }> };
    };
    expect(hintedOpt.options.allowCredentials?.map((c) => c.id)).toContain(authn.credentialId);

    // Tampered signature must be rejected
    const badSigRes = await app.request('/api/auth/passkeys/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: hintedOpt.challengeId,
        response: authn.createAuthenticationResponse(hintedOpt.options.challenge, {
          tamperSignature: true,
        }),
      }),
    });
    expect(badSigRes.status).toBe(401);

    // Discoverable login (no username hint) succeeds and sets session cookie + updates lastUsedAt
    currentTime = new Date('2026-06-01T10:05:00.000Z');
    const loginOptRes = await app.request('/api/auth/passkeys/login/options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(loginOptRes.status).toBe(200);
    const loginOpt = (await loginOptRes.json()) as {
      challengeId: string;
      options: { challenge: string; allowCredentials?: unknown[] };
    };
    expect(loginOpt.options.allowCredentials ?? []).toHaveLength(0);

    const loginVerifyRes = await app.request('/api/auth/passkeys/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: loginOpt.challengeId,
        response: authn.createAuthenticationResponse(loginOpt.options.challenge),
      }),
    });
    expect(loginVerifyRes.status).toBe(200);
    const setCookieHeader = loginVerifyRes.headers
      .getSetCookie()
      .find((c) => c.startsWith('workouts_session='));
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('Secure');
    expect(setCookieHeader).toContain('SameSite=Lax');

    const loginBody = (await loginVerifyRes.json()) as { user: { username: string } };
    expect(loginBody.user.username).toBe('alice');

    const passkeySessionCookie = extractCookieHeader(loginVerifyRes);
    const listRes = await app.request('/api/passkeys', {
      headers: { Cookie: passkeySessionCookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      passkeys: Array<{ lastUsedAt: string | null }>;
    };
    expect(listBody.passkeys[0]?.lastUsedAt).toBe('2026-06-01T10:05:00.000Z');
  });

  it('enforces replay-counter increment when counter > 0 and rejects expired or reused challenges', async () => {
    let currentTime = new Date('2026-06-01T12:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      webauthn: {
        rpId: 'localhost',
        rpName: 'Workouts',
        origins: ['http://localhost:5173'],
        challengeTtlSeconds: 60,
      },
      now: () => currentTime,
    });

    const bootstrapRes = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        password: 'super-secure-password',
      }),
    });
    const cookie = extractCookieHeader(bootstrapRes);

    // Expired registration challenge is rejected
    const expiredRegOpt = (await (
      await app.request('/api/auth/passkeys/register/options', {
        method: 'POST',
        headers: { Cookie: cookie },
      })
    ).json()) as { challengeId: string; options: { challenge: string } };

    const authn = new VirtualPasskeyAuthenticator({
      rpId: 'localhost',
      origin: 'http://localhost:5173',
      initialCounter: 5,
    });

    currentTime = new Date('2026-06-01T12:02:00.000Z');
    const expiredRegVerify = await app.request('/api/auth/passkeys/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        challengeId: expiredRegOpt.challengeId,
        label: 'YubiKey',
        response: authn.createRegistrationResponse(expiredRegOpt.options.challenge),
      }),
    });
    expect(expiredRegVerify.status).toBe(400);

    // Valid registration succeeds
    const regOpt = (await (
      await app.request('/api/auth/passkeys/register/options', {
        method: 'POST',
        headers: { Cookie: cookie },
      })
    ).json()) as { challengeId: string; options: { challenge: string } };

    const regPayload = authn.createRegistrationResponse(regOpt.options.challenge);
    const regVerify = await app.request('/api/auth/passkeys/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        challengeId: regOpt.challengeId,
        label: 'YubiKey',
        response: regPayload,
      }),
    });
    expect(regVerify.status).toBe(201);

    // Reusing the same registration challenge is rejected
    const reusedRegVerify = await app.request('/api/auth/passkeys/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        challengeId: regOpt.challengeId,
        label: 'YubiKey Replay',
        response: regPayload,
      }),
    });
    expect(reusedRegVerify.status).toBe(400);

    // Login with counter incremented (5 -> 6) succeeds
    const loginOpt1 = (await (
      await app.request('/api/auth/passkeys/login/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as { challengeId: string; options: { challenge: string } };

    authn.counter = 6;
    const loginVerify1 = await app.request('/api/auth/passkeys/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: loginOpt1.challengeId,
        response: authn.createAuthenticationResponse(loginOpt1.options.challenge),
      }),
    });
    expect(loginVerify1.status).toBe(200);

    // Reusing the same login challenge is rejected
    const reusedLogin = await app.request('/api/auth/passkeys/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: loginOpt1.challengeId,
        response: authn.createAuthenticationResponse(loginOpt1.options.challenge),
      }),
    });
    expect(reusedLogin.status).toBe(400);

    // Login with stale/replayed counter (6 -> 6) is rejected
    const loginOpt2 = (await (
      await app.request('/api/auth/passkeys/login/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as { challengeId: string; options: { challenge: string } };

    const replayVerify = await app.request('/api/auth/passkeys/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: loginOpt2.challengeId,
        response: authn.createAuthenticationResponse(loginOpt2.options.challenge, { counter: 6 }),
      }),
    });
    expect(replayVerify.status).toBe(401);

    // Expired login challenge is rejected
    const loginOpt3 = (await (
      await app.request('/api/auth/passkeys/login/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as { challengeId: string; options: { challenge: string } };

    currentTime = new Date('2026-06-01T12:05:00.000Z');
    authn.counter = 7;
    const expiredLogin = await app.request('/api/auth/passkeys/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: loginOpt3.challengeId,
        response: authn.createAuthenticationResponse(loginOpt3.options.challenge),
      }),
    });
    expect(expiredLogin.status).toBe(400);
  });

  it('isolates passkeys per user, revokes passkeys via DELETE /api/passkeys/:id, and blocks revoked or wrong-origin logins', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      webauthn: {
        rpId: 'localhost',
        rpName: 'Workouts',
        origins: ['http://localhost:5173'],
      },
    });

    // Bootstrap admin
    const adminBootstrap = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'admin-password-123',
      }),
    });
    const adminCookie = extractCookieHeader(adminBootstrap);

    // Create invite & register member
    const inviteRes = await app.request('/api/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ expiresInHours: 24 }),
    });
    const { invite } = (await inviteRes.json()) as { invite: { token: string } };
    const memberReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteToken: invite.token,
        username: 'member',
        password: 'member-password-123',
      }),
    });
    const memberCookie = extractCookieHeader(memberReg);

    // Admin enrolls a passkey
    const adminOpt = (await (
      await app.request('/api/auth/passkeys/register/options', {
        method: 'POST',
        headers: { Cookie: adminCookie },
      })
    ).json()) as { challengeId: string; options: { challenge: string } };
    const adminAuthn = new VirtualPasskeyAuthenticator({
      rpId: 'localhost',
      origin: 'http://localhost:5173',
    });
    const adminPasskeyRes = await app.request('/api/auth/passkeys/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        challengeId: adminOpt.challengeId,
        label: 'Admin iPhone',
        response: adminAuthn.createRegistrationResponse(adminOpt.options.challenge),
      }),
    });
    expect(adminPasskeyRes.status).toBe(201);
    const { passkey: adminPasskey } = (await adminPasskeyRes.json()) as {
      passkey: { id: string };
    };

    // Member enrolls a passkey
    const memberOpt = (await (
      await app.request('/api/auth/passkeys/register/options', {
        method: 'POST',
        headers: { Cookie: memberCookie },
      })
    ).json()) as { challengeId: string; options: { challenge: string } };
    const memberAuthn = new VirtualPasskeyAuthenticator({
      rpId: 'localhost',
      origin: 'http://localhost:5173',
    });
    const memberPasskeyRes = await app.request('/api/auth/passkeys/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberCookie },
      body: JSON.stringify({
        challengeId: memberOpt.challengeId,
        label: 'Member iPad',
        response: memberAuthn.createRegistrationResponse(memberOpt.options.challenge),
      }),
    });
    expect(memberPasskeyRes.status).toBe(201);

    // Each user only sees their own passkey
    const adminList = (await (
      await app.request('/api/passkeys', { headers: { Cookie: adminCookie } })
    ).json()) as { passkeys: Array<{ id: string; label: string }> };
    expect(adminList.passkeys).toHaveLength(1);
    expect(adminList.passkeys[0]?.label).toBe('Admin iPhone');

    const memberList = (await (
      await app.request('/api/passkeys', { headers: { Cookie: memberCookie } })
    ).json()) as { passkeys: Array<{ id: string; label: string }> };
    expect(memberList.passkeys).toHaveLength(1);
    expect(memberList.passkeys[0]?.label).toBe('Member iPad');

    // Unauthenticated delete is 401
    expect(
      (await app.request(`/api/passkeys/${adminPasskey.id}`, { method: 'DELETE' })).status,
    ).toBe(401);

    // Member cannot delete Admin's passkey (404)
    expect(
      (
        await app.request(`/api/passkeys/${adminPasskey.id}`, {
          method: 'DELETE',
          headers: { Cookie: memberCookie },
        })
      ).status,
    ).toBe(404);

    // Invalid UUID returns 404
    expect(
      (
        await app.request('/api/passkeys/not-a-uuid', {
          method: 'DELETE',
          headers: { Cookie: adminCookie },
        })
      ).status,
    ).toBe(404);

    // Wrong origin login is rejected (401)
    const wrongOriginOpt = (await (
      await app.request('/api/auth/passkeys/login/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as { challengeId: string; options: { challenge: string } };
    const wrongOriginVerify = await app.request('/api/auth/passkeys/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: wrongOriginOpt.challengeId,
        response: adminAuthn.createAuthenticationResponse(wrongOriginOpt.options.challenge, {
          origin: 'https://evil.example',
        }),
      }),
    });
    expect(wrongOriginVerify.status).toBe(401);

    // Admin revokes their own passkey
    const revokeRes = await app.request(`/api/passkeys/${adminPasskey.id}`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie },
    });
    expect(revokeRes.status).toBe(200);

    const adminListAfter = (await (
      await app.request('/api/passkeys', { headers: { Cookie: adminCookie } })
    ).json()) as { passkeys: unknown[] };
    expect(adminListAfter.passkeys).toHaveLength(0);

    // Revoked passkey can no longer sign in
    const revokedOpt = (await (
      await app.request('/api/auth/passkeys/login/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as { challengeId: string; options: { challenge: string } };
    const revokedLogin = await app.request('/api/auth/passkeys/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: revokedOpt.challengeId,
        response: adminAuthn.createAuthenticationResponse(revokedOpt.options.challenge),
      }),
    });
    expect(revokedLogin.status).toBe(401);
  });
});
