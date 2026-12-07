import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDatabase, type DatabaseConnection } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test';

function extractCookieHeader(res: Response): string {
  const setCookies = res.headers.getSetCookie();
  const sessionCookie = setCookies.find((c) => c.startsWith('workouts_session='));
  if (!sessionCookie) return '';
  return sessionCookie.split(';')[0] ?? '';
}

describe('Auth & Invites HTTP + PostgreSQL integration', () => {
  let conn: DatabaseConnection;

  beforeAll(async () => {
    conn = createDatabase(TEST_DATABASE_URL);
    await runMigrations(conn.db);
  });

  beforeEach(async () => {
    await conn.db.execute(sql`TRUNCATE TABLE invites, sessions, users RESTART IDENTITY CASCADE`);
  });

  afterAll(async () => {
    await conn.close();
  });

  it('reports healthy database and needsBootstrap=true on a fresh deployment', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
    });

    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({
      ok: true,
      status: 'ok',
      database: 'ok',
    });

    const statusRes = await app.request('/api/auth/status');
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({
      needsBootstrap: true,
      bootstrapSecretRequired: false,
      user: null,
    });

    const meRes = await app.request('/api/auth/me');
    expect(meRes.status).toBe(401);
  });

  it('bootstraps the first Admin user, persists session cookie, and rejects subsequent bootstraps', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
    });

    const bootstrapRes = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Alex',
        displayName: 'Alex Mercer',
        password: 'super-secure-password',
      }),
    });

    expect(bootstrapRes.status).toBe(201);
    const setCookieHeader = bootstrapRes.headers.getSetCookie().find((c) => c.startsWith('workouts_session='));
    expect(setCookieHeader).toBeDefined();
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('SameSite=Lax');

    const bootstrapBody = (await bootstrapRes.json()) as { user: { username: string; displayName: string; role: string } };
    expect(bootstrapBody.user).toMatchObject({
      username: 'alex',
      displayName: 'Alex Mercer',
      role: 'admin',
    });

    const cookie = extractCookieHeader(bootstrapRes);
    const meRes = await app.request('/api/auth/me', {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual(bootstrapBody);

    const statusRes = await app.request('/api/auth/status', {
      headers: { Cookie: cookie },
    });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({
      needsBootstrap: false,
      bootstrapSecretRequired: false,
      user: bootstrapBody.user,
    });

    const secondBootstrap = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'intruder',
        password: 'another-password-123',
      }),
    });
    expect(secondBootstrap.status).toBe(409);
  });

  it('enforces BOOTSTRAP_SECRET when configured', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: true,
      sessionTtlDays: 90,
      bootstrapSecret: 'top-secret-bootstrap-key',
    });

    const statusRes = await app.request('/api/auth/status');
    expect(await statusRes.json()).toMatchObject({
      needsBootstrap: true,
      bootstrapSecretRequired: true,
    });

    const wrongRes = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'super-secure-password',
        bootstrapSecret: 'wrong-key',
      }),
    });
    expect(wrongRes.status).toBe(403);

    const okRes = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'super-secure-password',
        bootstrapSecret: 'top-secret-bootstrap-key',
      }),
    });
    expect(okRes.status).toBe(201);
    const setCookieHeader = okRes.headers.getSetCookie().find((c) => c.startsWith('workouts_session='));
    expect(setCookieHeader).toContain('Secure');
  });

  it('supports password login, rejects bad credentials, and invalidates session on logout', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
    });

    await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        displayName: 'Alice',
        password: 'correct-horse-battery',
      }),
    });

    const badPassRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice',
        password: 'wrong-password',
      }),
    });
    expect(badPassRes.status).toBe(401);

    const unknownUserRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'nobody',
        password: 'correct-horse-battery',
      }),
    });
    expect(unknownUserRes.status).toBe(401);

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Alice',
        password: 'correct-horse-battery',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { user: { username: string; role: string } };
    expect(loginBody.user).toMatchObject({ username: 'alice', role: 'admin' });

    const cookie = extractCookieHeader(loginRes);
    const meBeforeLogout = await app.request('/api/auth/me', {
      headers: { Cookie: cookie },
    });
    expect(meBeforeLogout.status).toBe(200);

    const logoutRes = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(logoutRes.status).toBe(200);

    const meAfterLogout = await app.request('/api/auth/me', {
      headers: { Cookie: cookie },
    });
    expect(meAfterLogout.status).toBe(401);
  });

  it('blocks open signup and enforces Admin-only invite management and single-use redemption', async () => {
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
    });

    const bootstrapRes = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        displayName: 'Admin User',
        password: 'admin-password-123',
      }),
    });
    const adminCookie = extractCookieHeader(bootstrapRes);

    // Unauthenticated cannot list or create invites
    expect((await app.request('/api/invites')).status).toBe(401);
    expect(
      (
        await app.request('/api/invites', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expiresInHours: 24 }),
        })
      ).status,
    ).toBe(401);

    // Open signup without valid invite token is rejected
    const openSignupRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteToken: 'nonexistent-token',
        username: 'stranger',
        password: 'password-1234',
      }),
    });
    expect(openSignupRes.status).toBe(403);

    // Unknown invite token validation
    const unknownInviteRes = await app.request('/api/invites/nonexistent-token');
    expect(unknownInviteRes.status).toBe(200);
    expect(await unknownInviteRes.json()).toEqual({
      valid: false,
      status: 'not_found',
      expiresAt: null,
    });

    // Admin creates invite
    const createInviteRes = await app.request('/api/invites', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCookie,
      },
      body: JSON.stringify({ expiresInHours: 24 }),
    });
    expect(createInviteRes.status).toBe(201);
    const { invite } = (await createInviteRes.json()) as {
      invite: { id: string; token: string; status: string };
    };
    expect(invite.status).toBe('active');
    expect(invite.token.length).toBeGreaterThanOrEqual(20);

    // Admin lists invites
    const listRes = await app.request('/api/invites', {
      headers: { Cookie: adminCookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { invites: Array<{ id: string; status: string }> };
    expect(listBody.invites).toHaveLength(1);
    expect(listBody.invites[0]?.id).toBe(invite.id);

    // Public invite token validation
    const validateRes = await app.request(`/api/invites/${invite.token}`);
    expect(validateRes.status).toBe(200);
    expect(await validateRes.json()).toMatchObject({
      valid: true,
      status: 'active',
    });

    // Invited family member registers with valid token
    const registerRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteToken: invite.token,
        username: 'family1',
        displayName: 'Family Member',
        password: 'family-password-123',
      }),
    });
    expect(registerRes.status).toBe(201);
    const registerBody = (await registerRes.json()) as {
      user: { username: string; displayName: string; role: string };
    };
    expect(registerBody.user).toMatchObject({
      username: 'family1',
      displayName: 'Family Member',
      role: 'member',
    });

    const memberCookie = extractCookieHeader(registerRes);
    expect(
      (await app.request('/api/auth/me', { headers: { Cookie: memberCookie } })).status,
    ).toBe(200);

    // Non-admin member cannot manage invites
    expect(
      (await app.request('/api/invites', { headers: { Cookie: memberCookie } })).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/invites', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: memberCookie },
          body: JSON.stringify({ expiresInHours: 24 }),
        })
      ).status,
    ).toBe(403);

    // Invite is now marked used and cannot be reused
    const usedValidateRes = await app.request(`/api/invites/${invite.token}`);
    expect(await usedValidateRes.json()).toMatchObject({
      valid: false,
      status: 'used',
    });

    const reuseRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteToken: invite.token,
        username: 'family2',
        password: 'family-password-456',
      }),
    });
    expect(reuseRes.status).toBe(410);

    // Duplicate username with a fresh invite returns 409 and does NOT consume the invite
    const freshInviteRes = await app.request('/api/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ expiresInHours: 24 }),
    });
    const { invite: freshInvite } = (await freshInviteRes.json()) as {
      invite: { id: string; token: string };
    };

    const dupRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteToken: freshInvite.token,
        username: 'family1',
        password: 'another-password-123',
      }),
    });
    expect(dupRes.status).toBe(409);

    const stillValidRes = await app.request(`/api/invites/${freshInvite.token}`);
    expect(await stillValidRes.json()).toMatchObject({
      valid: true,
      status: 'active',
    });
  });

  it('rejects revoked and expired invites', async () => {
    let currentTime = new Date('2026-05-01T12:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 90,
      now: () => currentTime,
    });

    const bootstrapRes = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'admin-password-123',
      }),
    });
    const adminCookie = extractCookieHeader(bootstrapRes);

    // Create two invites: one to revoke, one to expire
    const res1 = await app.request('/api/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ expiresInHours: 24 }),
    });
    const { invite: toRevoke } = (await res1.json()) as { invite: { id: string; token: string } };

    const res2 = await app.request('/api/invites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ expiresInHours: 1 }),
    });
    const { invite: toExpire } = (await res2.json()) as { invite: { id: string; token: string } };

    // Revoke first invite
    const revokeRes = await app.request(`/api/invites/${toRevoke.id}`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie },
    });
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toMatchObject({
      invite: { id: toRevoke.id, status: 'revoked' },
    });

    expect(await (await app.request(`/api/invites/${toRevoke.token}`)).json()).toMatchObject({
      valid: false,
      status: 'revoked',
    });

    const regRevokedRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteToken: toRevoke.token,
        username: 'revokeduser',
        password: 'password-1234',
      }),
    });
    expect(regRevokedRes.status).toBe(410);

    // Advance clock past 1-hour expiry
    currentTime = new Date('2026-05-01T14:00:00.000Z');

    expect(await (await app.request(`/api/invites/${toExpire.token}`)).json()).toMatchObject({
      valid: false,
      status: 'expired',
    });

    const regExpiredRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteToken: toExpire.token,
        username: 'expireduser',
        password: 'password-1234',
      }),
    });
    expect(regExpiredRes.status).toBe(410);
  });

  it('rejects expired session cookies', async () => {
    let currentTime = new Date('2026-05-01T00:00:00.000Z');
    const app = createApp({
      db: conn.db,
      cookieSecure: false,
      sessionTtlDays: 7,
      now: () => currentTime,
    });

    const bootstrapRes = await app.request('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'admin-password-123',
      }),
    });
    const cookie = extractCookieHeader(bootstrapRes);

    // Still valid after 6 days
    currentTime = new Date('2026-05-07T00:00:00.000Z');
    expect((await app.request('/api/auth/me', { headers: { Cookie: cookie } })).status).toBe(200);

    // Expired after 8 days
    currentTime = new Date('2026-05-09T00:00:00.000Z');
    expect((await app.request('/api/auth/me', { headers: { Cookie: cookie } })).status).toBe(401);
    const statusBody = (await (
      await app.request('/api/auth/status', { headers: { Cookie: cookie } })
    ).json()) as { user: unknown; needsBootstrap: boolean };
    expect(statusBody.needsBootstrap).toBe(false);
    expect(statusBody.user).toBeNull();
  });
});
