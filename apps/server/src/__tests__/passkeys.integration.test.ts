import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  bootstrapAdmin,
  createTestApp,
  createTestClient,
  extractCookieHeader,
  registerInvitedMember,
  setupTestDatabase,
  type TestClient,
} from './helpers.js';

function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString('base64url');
}

function cborBytes(buf: Buffer): Buffer {
  if (buf.length < 24) return Buffer.concat([Buffer.from([0x40 + buf.length]), buf]);
  if (buf.length < 256) return Buffer.concat([Buffer.from([0x58, buf.length]), buf]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(buf.length, 0);
  return Buffer.concat([Buffer.from([0x59]), len, buf]);
}

function cborText(str: string): Buffer {
  const bytes = Buffer.from(str, 'utf8');
  return bytes.length < 24
    ? Buffer.concat([Buffer.from([0x60 + bytes.length]), bytes])
    : Buffer.concat([Buffer.from([0x78, bytes.length]), bytes]);
}

function encodeCoseEs256PublicKey(publicKey: crypto.KeyObject): Buffer {
  const jwk = publicKey.export({ format: 'jwk' });
  return Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
    cborBytes(Buffer.from(jwk.x as string, 'base64url')),
    Buffer.from([0x22]),
    cborBytes(Buffer.from(jwk.y as string, 'base64url')),
  ]);
}

function encodeNoneAttestationObject(authData: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from([0xa3]),
    cborText('fmt'),
    cborText('none'),
    cborText('attStmt'),
    Buffer.from([0xa0]),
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
    const credIdLen = Buffer.alloc(2);
    credIdLen.writeUInt16BE(this.credentialIdBytes.length, 0);

    const authData = Buffer.concat([
      rpIdHash,
      Buffer.from([flags]),
      signCountBuf,
      Buffer.alloc(16, 0),
      credIdLen,
      this.credentialIdBytes,
      encodeCoseEs256PublicKey(this.publicKey),
    ]);

    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key' as const,
      authenticatorAttachment: 'platform' as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: toBase64Url(clientDataJSON),
        attestationObject: toBase64Url(encodeNoneAttestationObject(authData)),
        transports,
      },
    };
  }

  createAuthenticationResponse(
    challenge: string,
    overrides?: { counter?: number; origin?: string; rpId?: string; tamperSignature?: boolean },
  ) {
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin: overrides?.origin ?? this.origin,
        crossOrigin: false,
      }),
      'utf8',
    );
    const rpIdHash = crypto
      .createHash('sha256')
      .update(overrides?.rpId ?? this.rpId)
      .digest();
    let flags = 0x01 | 0x04; // UP | UV
    if (this.backupEligible) flags |= 0x08;
    if (this.backupState) flags |= 0x10;

    const signCountBuf = Buffer.alloc(4);
    signCountBuf.writeUInt32BE(overrides?.counter ?? this.counter, 0);
    const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([flags]), signCountBuf]);
    const clientDataHash = crypto.createHash('sha256').update(clientDataJSON).digest();
    const signature = crypto.sign(
      'sha256',
      Buffer.concat([authenticatorData, clientDataHash]),
      this.privateKey,
    );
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

async function enrollPasskey(
  client: TestClient,
  authn: VirtualPasskeyAuthenticator,
  label: string,
) {
  const optRes = await client.post('/api/auth/passkeys/register/options');
  expect(optRes.status).toBe(200);
  const opt = (await optRes.json()) as {
    challengeId: string;
    options: { challenge: string; rp: { id: string; name: string }; user: { name: string } };
  };
  const regPayload = authn.createRegistrationResponse(opt.options.challenge);
  const verifyRes = await client.post('/api/auth/passkeys/register/verify', {
    challengeId: opt.challengeId,
    label,
    response: regPayload,
  });
  expect(verifyRes.status).toBe(201);
  const { passkey } = (await verifyRes.json()) as {
    passkey: {
      id: string;
      label: string;
      deviceType: string;
      backedUp: boolean;
      lastUsedAt: string | null;
    };
  };
  return { opt, regPayload, passkey };
}

describe('Passkey (WebAuthn) HTTP + PostgreSQL integration', () => {
  const ctx = setupTestDatabase();

  it('requires authentication for passkey management and registration endpoints', async () => {
    const anon = createTestClient(createTestApp(ctx.db));

    expect((await anon.get('/api/passkeys')).status).toBe(401);
    expect((await anon.post('/api/auth/passkeys/register/options')).status).toBe(401);
    expect((await anon.post('/api/auth/passkeys/register/verify', {})).status).toBe(401);
  });

  it('enrolls a passkey with real ECDSA P-256 verification and lists it in GET /api/passkeys', async () => {
    const app = createTestApp(ctx.db, {
      webauthn: { rpId: 'localhost', rpName: 'Workouts', origins: ['http://localhost:5173'] },
    });
    const alice = await bootstrapAdmin(app, 'alice');
    const authn = new VirtualPasskeyAuthenticator({
      rpId: 'localhost',
      origin: 'http://localhost:5173',
    });

    const { opt, passkey } = await enrollPasskey(alice.client, authn, 'iPhone 15 Pro');
    expect(opt.options.rp).toEqual({ id: 'localhost', name: 'Workouts' });
    expect(opt.options.user.name).toBe('alice');
    expect(passkey).toMatchObject({
      label: 'iPhone 15 Pro',
      deviceType: 'multiDevice',
      backedUp: true,
      lastUsedAt: null,
    });

    const listBody = (await (await alice.client.get('/api/passkeys')).json()) as {
      passkeys: Array<{ id: string; label: string }>;
    };
    expect(listBody.passkeys).toHaveLength(1);
    expect(listBody.passkeys[0]).toMatchObject({ id: passkey.id, label: 'iPhone 15 Pro' });
  });

  it('signs in with a passkey (discoverable and username-hinted), updates lastUsedAt, and rejects tampered signatures', async () => {
    let currentTime = new Date('2026-06-01T10:00:00.000Z');
    const app = createTestApp(ctx.db, {
      cookieSecure: true,
      webauthn: {
        rpId: 'workouts.tailnet.ts.net',
        rpName: 'Workouts',
        origins: ['https://workouts.tailnet.ts.net'],
      },
      now: () => currentTime,
    });
    const anon = createTestClient(app);
    const alice = await bootstrapAdmin(app, 'alice');
    const authn = new VirtualPasskeyAuthenticator({
      rpId: 'workouts.tailnet.ts.net',
      origin: 'https://workouts.tailnet.ts.net',
    });
    await enrollPasskey(alice.client, authn, 'iPhone Face ID');

    // Username-hinted login options include allowCredentials
    const hintedOpt = (await (
      await anon.post('/api/auth/passkeys/login/options', { username: 'alice' })
    ).json()) as {
      challengeId: string;
      options: { challenge: string; allowCredentials?: Array<{ id: string }> };
    };
    expect(hintedOpt.options.allowCredentials?.map((c) => c.id)).toContain(authn.credentialId);

    // Tampered signature is rejected
    expect(
      (
        await anon.post('/api/auth/passkeys/login/verify', {
          challengeId: hintedOpt.challengeId,
          response: authn.createAuthenticationResponse(hintedOpt.options.challenge, {
            tamperSignature: true,
          }),
        })
      ).status,
    ).toBe(401);

    // Discoverable login succeeds, sets Secure/HttpOnly/SameSite=Lax cookie, and updates lastUsedAt
    currentTime = new Date('2026-06-01T10:05:00.000Z');
    const loginOpt = (await (await anon.post('/api/auth/passkeys/login/options', {})).json()) as {
      challengeId: string;
      options: { challenge: string; allowCredentials?: unknown[] };
    };
    expect(loginOpt.options.allowCredentials ?? []).toHaveLength(0);

    const loginVerifyRes = await anon.post('/api/auth/passkeys/login/verify', {
      challengeId: loginOpt.challengeId,
      response: authn.createAuthenticationResponse(loginOpt.options.challenge),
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

    const passkeyClient = createTestClient(app, extractCookieHeader(loginVerifyRes));
    const listBody = (await (await passkeyClient.get('/api/passkeys')).json()) as {
      passkeys: Array<{ lastUsedAt: string | null }>;
    };
    expect(listBody.passkeys[0]?.lastUsedAt).toBe('2026-06-01T10:05:00.000Z');
  });

  it('enforces replay-counter increment when counter > 0 and rejects expired or reused challenges', async () => {
    let currentTime = new Date('2026-06-01T12:00:00.000Z');
    const app = createTestApp(ctx.db, {
      webauthn: {
        rpId: 'localhost',
        rpName: 'Workouts',
        origins: ['http://localhost:5173'],
        challengeTtlSeconds: 60,
      },
      now: () => currentTime,
    });
    const anon = createTestClient(app);
    const alice = await bootstrapAdmin(app, 'alice');
    const authn = new VirtualPasskeyAuthenticator({
      rpId: 'localhost',
      origin: 'http://localhost:5173',
      initialCounter: 5,
    });

    // Expired registration challenge rejected
    const expiredRegOpt = (await (
      await alice.client.post('/api/auth/passkeys/register/options')
    ).json()) as { challengeId: string; options: { challenge: string } };
    currentTime = new Date('2026-06-01T12:02:00.000Z');
    expect(
      (
        await alice.client.post('/api/auth/passkeys/register/verify', {
          challengeId: expiredRegOpt.challengeId,
          label: 'YubiKey',
          response: authn.createRegistrationResponse(expiredRegOpt.options.challenge),
        })
      ).status,
    ).toBe(400);

    // Valid registration succeeds; reusing same challenge rejected
    const { opt: regOpt, regPayload } = await enrollPasskey(alice.client, authn, 'YubiKey');
    expect(
      (
        await alice.client.post('/api/auth/passkeys/register/verify', {
          challengeId: regOpt.challengeId,
          label: 'YubiKey Replay',
          response: regPayload,
        })
      ).status,
    ).toBe(400);

    // Login with counter 5 -> 6 succeeds; reusing same login challenge rejected
    const loginOpt1 = (await (await anon.post('/api/auth/passkeys/login/options', {})).json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    authn.counter = 6;
    expect(
      (
        await anon.post('/api/auth/passkeys/login/verify', {
          challengeId: loginOpt1.challengeId,
          response: authn.createAuthenticationResponse(loginOpt1.options.challenge),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await anon.post('/api/auth/passkeys/login/verify', {
          challengeId: loginOpt1.challengeId,
          response: authn.createAuthenticationResponse(loginOpt1.options.challenge),
        })
      ).status,
    ).toBe(400);

    // Stale/replayed counter (6 -> 6) rejected
    const loginOpt2 = (await (await anon.post('/api/auth/passkeys/login/options', {})).json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    expect(
      (
        await anon.post('/api/auth/passkeys/login/verify', {
          challengeId: loginOpt2.challengeId,
          response: authn.createAuthenticationResponse(loginOpt2.options.challenge, { counter: 6 }),
        })
      ).status,
    ).toBe(401);

    // Expired login challenge rejected
    const loginOpt3 = (await (await anon.post('/api/auth/passkeys/login/options', {})).json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    currentTime = new Date('2026-06-01T12:05:00.000Z');
    authn.counter = 7;
    expect(
      (
        await anon.post('/api/auth/passkeys/login/verify', {
          challengeId: loginOpt3.challengeId,
          response: authn.createAuthenticationResponse(loginOpt3.options.challenge),
        })
      ).status,
    ).toBe(400);
  });

  it('isolates passkeys per user, revokes passkeys via DELETE /api/passkeys/:id, and blocks revoked or wrong-origin logins', async () => {
    const app = createTestApp(ctx.db, {
      webauthn: { rpId: 'localhost', rpName: 'Workouts', origins: ['http://localhost:5173'] },
    });
    const anon = createTestClient(app);
    const admin = await bootstrapAdmin(app, 'admin');
    const member = await registerInvitedMember(app, admin.client, 'member');

    const adminAuthn = new VirtualPasskeyAuthenticator({
      rpId: 'localhost',
      origin: 'http://localhost:5173',
    });
    const memberAuthn = new VirtualPasskeyAuthenticator({
      rpId: 'localhost',
      origin: 'http://localhost:5173',
    });

    const { passkey: adminPasskey } = await enrollPasskey(admin.client, adminAuthn, 'Admin iPhone');
    await enrollPasskey(member.client, memberAuthn, 'Member iPad');

    // Each user sees only their own passkey
    const adminList = (await (await admin.client.get('/api/passkeys')).json()) as {
      passkeys: Array<{ label: string }>;
    };
    expect(adminList.passkeys.map((p) => p.label)).toEqual(['Admin iPhone']);

    const memberList = (await (await member.client.get('/api/passkeys')).json()) as {
      passkeys: Array<{ label: string }>;
    };
    expect(memberList.passkeys.map((p) => p.label)).toEqual(['Member iPad']);

    // Unauthenticated, cross-user, and invalid-UUID deletes rejected
    expect((await anon.delete(`/api/passkeys/${adminPasskey.id}`)).status).toBe(401);
    expect((await member.client.delete(`/api/passkeys/${adminPasskey.id}`)).status).toBe(404);
    expect((await admin.client.delete('/api/passkeys/not-a-uuid')).status).toBe(404);

    // Wrong origin login rejected
    const wrongOriginOpt = (await (
      await anon.post('/api/auth/passkeys/login/options', {})
    ).json()) as { challengeId: string; options: { challenge: string } };
    expect(
      (
        await anon.post('/api/auth/passkeys/login/verify', {
          challengeId: wrongOriginOpt.challengeId,
          response: adminAuthn.createAuthenticationResponse(wrongOriginOpt.options.challenge, {
            origin: 'https://evil.example',
          }),
        })
      ).status,
    ).toBe(401);

    // Admin revokes their passkey -> removed from list and can no longer sign in
    expect((await admin.client.delete(`/api/passkeys/${adminPasskey.id}`)).status).toBe(200);
    expect(
      ((await (await admin.client.get('/api/passkeys')).json()) as { passkeys: unknown[] })
        .passkeys,
    ).toHaveLength(0);

    const revokedOpt = (await (await anon.post('/api/auth/passkeys/login/options', {})).json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    expect(
      (
        await anon.post('/api/auth/passkeys/login/verify', {
          challengeId: revokedOpt.challengeId,
          response: adminAuthn.createAuthenticationResponse(revokedOpt.options.challenge),
        })
      ).status,
    ).toBe(401);
  });
});
