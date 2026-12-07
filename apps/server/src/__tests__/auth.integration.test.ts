import { describe, expect, it } from 'vitest';
import {
  bootstrapAdmin,
  createTestApp,
  createTestClient,
  extractCookieHeader,
  setupTestDatabase,
} from './helpers.js';

describe('Auth & Invites HTTP + PostgreSQL integration', () => {
  const ctx = setupTestDatabase();

  it('reports healthy database, bootstraps the first Admin, persists session cookie, and rejects subsequent bootstraps', async () => {
    const app = createTestApp(ctx.db);
    const anon = createTestClient(app);

    const healthRes = await anon.get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({ ok: true, database: 'ok' });

    expect(await (await anon.get('/api/auth/status')).json()).toEqual({
      needsBootstrap: true,
      bootstrapSecretRequired: false,
      user: null,
    });
    expect((await anon.get('/api/auth/me')).status).toBe(401);

    const bootstrapRes = await anon.post('/api/auth/bootstrap', {
      username: 'Alex',
      displayName: 'Alex Mercer',
      password: 'super-secure-password',
    });
    expect(bootstrapRes.status).toBe(201);
    const setCookieHeader = bootstrapRes.headers
      .getSetCookie()
      .find((c) => c.startsWith('workouts_session='));
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('SameSite=Lax');

    const bootstrapBody = (await bootstrapRes.json()) as {
      user: { username: string; displayName: string; role: string };
    };
    expect(bootstrapBody.user).toMatchObject({
      username: 'alex',
      displayName: 'Alex Mercer',
      role: 'admin',
    });

    const authed = createTestClient(app, extractCookieHeader(bootstrapRes));
    expect((await authed.get('/api/auth/me')).status).toBe(200);
    expect(await (await authed.get('/api/auth/status')).json()).toEqual({
      needsBootstrap: false,
      bootstrapSecretRequired: false,
      user: bootstrapBody.user,
    });

    // Subsequent bootstrap is rejected
    const secondBootstrap = await anon.post('/api/auth/bootstrap', {
      username: 'intruder',
      password: 'another-password-123',
    });
    expect(secondBootstrap.status).toBe(409);
  });

  it('enforces BOOTSTRAP_SECRET when configured and sets Secure cookie flag', async () => {
    const app = createTestApp(ctx.db, {
      cookieSecure: true,
      bootstrapSecret: 'top-secret-bootstrap-key',
    });
    const anon = createTestClient(app);

    expect(await (await anon.get('/api/auth/status')).json()).toMatchObject({
      needsBootstrap: true,
      bootstrapSecretRequired: true,
    });

    expect(
      (
        await anon.post('/api/auth/bootstrap', {
          username: 'admin',
          password: 'super-secure-password',
          bootstrapSecret: 'wrong-key',
        })
      ).status,
    ).toBe(403);

    const okRes = await anon.post('/api/auth/bootstrap', {
      username: 'admin',
      password: 'super-secure-password',
      bootstrapSecret: 'top-secret-bootstrap-key',
    });
    expect(okRes.status).toBe(201);
    expect(
      okRes.headers.getSetCookie().find((c) => c.startsWith('workouts_session=')),
    ).toContain('Secure');
  });

  it('supports password login, rejects bad credentials, invalidates session on logout, and rejects expired sessions', async () => {
    let currentTime = new Date('2026-05-01T00:00:00.000Z');
    const app = createTestApp(ctx.db, { sessionTtlDays: 7, now: () => currentTime });
    const anon = createTestClient(app);

    const admin = await bootstrapAdmin(app, 'alice', 'correct-horse-battery');

    expect(
      (await anon.post('/api/auth/login', { username: 'alice', password: 'wrong-password' }))
        .status,
    ).toBe(401);
    expect(
      (
        await anon.post('/api/auth/login', {
          username: 'nobody',
          password: 'correct-horse-battery',
        })
      ).status,
    ).toBe(401);

    const loginRes = await anon.post('/api/auth/login', {
      username: 'Alice',
      password: 'correct-horse-battery',
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { user: { username: string; role: string } };
    expect(loginBody.user).toMatchObject({ username: 'alice', role: 'admin' });

    const session = createTestClient(app, extractCookieHeader(loginRes));
    expect((await session.get('/api/auth/me')).status).toBe(200);
    expect((await session.post('/api/auth/logout')).status).toBe(200);
    expect((await session.get('/api/auth/me')).status).toBe(401);

    // Original bootstrap session still valid at day 6, expired at day 8
    currentTime = new Date('2026-05-07T00:00:00.000Z');
    expect((await admin.client.get('/api/auth/me')).status).toBe(200);

    currentTime = new Date('2026-05-09T00:00:00.000Z');
    expect((await admin.client.get('/api/auth/me')).status).toBe(401);
    expect(await (await admin.client.get('/api/auth/status')).json()).toMatchObject({
      needsBootstrap: false,
      user: null,
    });
  });

  it('blocks open signup and enforces Admin-only invite management and single-use redemption', async () => {
    const app = createTestApp(ctx.db);
    const anon = createTestClient(app);
    const admin = await bootstrapAdmin(app, 'admin');

    // Unauthenticated & open signup rejected
    expect((await anon.get('/api/invites')).status).toBe(401);
    expect((await anon.post('/api/invites', { expiresInHours: 24 })).status).toBe(401);
    expect(
      (
        await anon.post('/api/auth/register', {
          inviteToken: 'nonexistent-token',
          username: 'stranger',
          password: 'password-1234',
        })
      ).status,
    ).toBe(403);
    expect(await (await anon.get('/api/invites/nonexistent-token')).json()).toMatchObject({
      valid: false,
      status: 'not_found',
    });

    // Admin creates & lists invite
    const createRes = await admin.client.post('/api/invites', { expiresInHours: 24 });
    expect(createRes.status).toBe(201);
    const { invite } = (await createRes.json()) as {
      invite: { id: string; token: string; status: string };
    };
    expect(invite.status).toBe('active');

    const listBody = (await (await admin.client.get('/api/invites')).json()) as {
      invites: Array<{ id: string; token: string | null; tokenHint: string }>;
    };
    expect(listBody.invites.map((i) => i.id)).toEqual([invite.id]);
    // Tokens are stored hashed: only the create response carries the raw token
    expect(listBody.invites[0]).toMatchObject({ token: null, tokenHint: invite.token.slice(-8) });
    expect(await (await anon.get(`/api/invites/${invite.token}`)).json()).toMatchObject({
      valid: true,
      status: 'active',
    });

    // Invited family member registers and cannot manage invites
    const regRes = await anon.post('/api/auth/register', {
      inviteToken: invite.token,
      username: 'family1',
      displayName: 'Family Member',
      password: 'family-password-123',
    });
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as {
      user: { username: string; displayName: string; role: string };
    };
    expect(regBody.user).toMatchObject({
      username: 'family1',
      displayName: 'Family Member',
      role: 'member',
    });

    const member = createTestClient(app, extractCookieHeader(regRes));
    expect((await member.get('/api/auth/me')).status).toBe(200);
    expect((await member.get('/api/invites')).status).toBe(403);
    expect((await member.post('/api/invites', { expiresInHours: 24 })).status).toBe(403);

    // Invite is single-use
    expect(await (await anon.get(`/api/invites/${invite.token}`)).json()).toMatchObject({
      valid: false,
      status: 'used',
    });
    expect(
      (
        await anon.post('/api/auth/register', {
          inviteToken: invite.token,
          username: 'family2',
          password: 'family-password-456',
        })
      ).status,
    ).toBe(410);

    // Duplicate username returns 409 without consuming the fresh invite
    const { invite: freshInvite } = (await (
      await admin.client.post('/api/invites', { expiresInHours: 24 })
    ).json()) as { invite: { token: string } };
    expect(
      (
        await anon.post('/api/auth/register', {
          inviteToken: freshInvite.token,
          username: 'family1',
          password: 'another-password-123',
        })
      ).status,
    ).toBe(409);
    expect(await (await anon.get(`/api/invites/${freshInvite.token}`)).json()).toMatchObject({
      valid: true,
      status: 'active',
    });
  });

  it('rejects revoked and expired invites', async () => {
    let currentTime = new Date('2026-05-01T12:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const anon = createTestClient(app);
    const admin = await bootstrapAdmin(app, 'admin');

    const { invite: toRevoke } = (await (
      await admin.client.post('/api/invites', { expiresInHours: 24 })
    ).json()) as { invite: { id: string; token: string } };
    const { invite: toExpire } = (await (
      await admin.client.post('/api/invites', { expiresInHours: 1 })
    ).json()) as { invite: { id: string; token: string } };

    const revokeRes = await admin.client.delete(`/api/invites/${toRevoke.id}`);
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toMatchObject({
      invite: { id: toRevoke.id, status: 'revoked' },
    });
    expect(await (await anon.get(`/api/invites/${toRevoke.token}`)).json()).toMatchObject({
      valid: false,
      status: 'revoked',
    });
    expect(
      (
        await anon.post('/api/auth/register', {
          inviteToken: toRevoke.token,
          username: 'revokeduser',
          password: 'password-1234',
        })
      ).status,
    ).toBe(410);

    // Advance clock past 1-hour expiry
    currentTime = new Date('2026-05-01T14:00:00.000Z');
    expect(await (await anon.get(`/api/invites/${toExpire.token}`)).json()).toMatchObject({
      valid: false,
      status: 'expired',
    });
    expect(
      (
        await anon.post('/api/auth/register', {
          inviteToken: toExpire.token,
          username: 'expireduser',
          password: 'password-1234',
        })
      ).status,
    ).toBe(410);
  });

  it('rate limits repeated failed logins per username with 429 until the window passes', async () => {
    let currentTime = new Date('2026-05-01T00:00:00.000Z');
    const app = createTestApp(ctx.db, { now: () => currentTime });
    const anon = createTestClient(app);
    await bootstrapAdmin(app, 'alice', 'correct-horse-battery');

    for (let i = 0; i < 10; i += 1) {
      const res = await anon.post('/api/auth/login', { username: 'alice', password: 'wrong' });
      expect(res.status).toBe(401);
    }

    const blocked = await anon.post('/api/auth/login', {
      username: 'alice',
      password: 'correct-horse-battery',
    });
    expect(blocked.status).toBe(429);
    expect((await blocked.json()) as unknown).toMatchObject({
      error: { code: 'TOO_MANY_ATTEMPTS' },
    });
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);

    // Other usernames are unaffected
    expect(
      (await anon.post('/api/auth/login', { username: 'bob', password: 'wrong' })).status,
    ).toBe(401);

    currentTime = new Date('2026-05-01T00:16:00.000Z');
    expect(
      (
        await anon.post('/api/auth/login', {
          username: 'alice',
          password: 'correct-horse-battery',
        })
      ).status,
    ).toBe(200);
  });
});
