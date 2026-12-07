import type { SyncPullResponse } from '@workouts/shared';
import { sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, expect } from 'vitest';
import { createApp, type AppConfig } from '../app.js';
import { createDatabase, type Database, type DatabaseConnection } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { seedBuiltInExercises } from '../db/seed-exercises.js';

export const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test';

export const DEFAULT_TEST_PASSWORD = 'password-123456';

export function extractCookieHeader(res: Response): string {
  const sessionCookie = res.headers
    .getSetCookie()
    .find((c) => c.startsWith('workouts_session='));
  return sessionCookie ? (sessionCookie.split(';')[0] ?? '') : '';
}

export function setupTestDatabase(options?: { seedExercises?: boolean }) {
  let conn: DatabaseConnection;

  beforeAll(async () => {
    conn = createDatabase(TEST_DATABASE_URL);
    await runMigrations(conn.db);
  });

  beforeEach(async () => {
    await conn.db.execute(
      sql`TRUNCATE TABLE scheduled_timer_pushes, push_subscriptions, user_preferences, workouts, routines, routine_folders, exercises, webauthn_challenges, passkeys, invites, sessions, users RESTART IDENTITY CASCADE`,
    );
    if (options?.seedExercises) {
      await seedBuiltInExercises(conn.db);
    }
  });

  afterAll(async () => {
    await conn.close();
  });

  return {
    get db(): Database {
      return conn.db;
    },
  };
}

export function createTestApp(
  db: Database,
  overrides: Partial<Omit<AppConfig, 'db'>> = {},
): Hono {
  return createApp({
    db,
    cookieSecure: false,
    sessionTtlDays: 90,
    ...overrides,
  });
}

export interface TestClient {
  readonly cookie: string;
  request(method: string, path: string, body?: unknown): Promise<Response>;
  get(path: string): Promise<Response>;
  post(path: string, body?: unknown): Promise<Response>;
  delete(path: string, body?: unknown): Promise<Response>;
  sync(
    mutations?: Array<Record<string, unknown>>,
    lastSyncedAt?: string | null,
  ): Promise<SyncPullResponse>;
}

export function createTestClient(app: Hono, cookie = ''): TestClient {
  const request = (method: string, path: string, body?: unknown): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return Promise.resolve(
      app.request(path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    );
  };

  return {
    cookie,
    request,
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body),
    delete: (path, body) => request('DELETE', path, body),
    async sync(mutations = [], lastSyncedAt = null) {
      const res = await request('POST', '/api/sync', { lastSyncedAt, mutations });
      expect(res.status).toBe(200);
      return (await res.json()) as SyncPullResponse;
    },
  };
}

export interface AuthenticatedTestUser {
  user: { id: string; username: string; displayName?: string; role?: string };
  cookie: string;
  client: TestClient;
}

export async function bootstrapAdmin(
  app: Hono,
  username = 'alice',
  password = DEFAULT_TEST_PASSWORD,
): Promise<AuthenticatedTestUser> {
  const res = await createTestClient(app).post('/api/auth/bootstrap', {
    username,
    displayName: username,
    password,
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { user: AuthenticatedTestUser['user'] };
  const cookie = extractCookieHeader(res);
  return { user: body.user, cookie, client: createTestClient(app, cookie) };
}

export async function loginUser(
  app: Hono,
  username: string,
  password = DEFAULT_TEST_PASSWORD,
): Promise<AuthenticatedTestUser> {
  const res = await createTestClient(app).post('/api/auth/login', { username, password });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { user: AuthenticatedTestUser['user'] };
  const cookie = extractCookieHeader(res);
  return { user: body.user, cookie, client: createTestClient(app, cookie) };
}

export async function registerInvitedMember(
  app: Hono,
  adminClient: TestClient,
  username: string,
  password = DEFAULT_TEST_PASSWORD,
): Promise<AuthenticatedTestUser> {
  const inviteRes = await adminClient.post('/api/invites', { expiresInHours: 24 });
  expect(inviteRes.status).toBe(201);
  const { invite } = (await inviteRes.json()) as { invite: { token: string } };

  const regRes = await createTestClient(app).post('/api/auth/register', {
    inviteToken: invite.token,
    username,
    displayName: username,
    password,
  });
  expect(regRes.status).toBe(201);
  const body = (await regRes.json()) as { user: AuthenticatedTestUser['user'] };
  const cookie = extractCookieHeader(regRes);
  return { user: body.user, cookie, client: createTestClient(app, cookie) };
}
