import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { expect, type BrowserContext, type Page } from '@playwright/test';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test';

const repoRoot = path.resolve(__dirname, '..');
const serverDir = path.join(repoRoot, 'apps/server');
const serverEntry = path.join(serverDir, 'dist/index.js');
const staticDir = path.join(repoRoot, 'apps/web/dist');

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind ephemeral port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

function resetTestDatabase(): void {
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import pg from 'pg';
      const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      try {
        await pool.query('TRUNCATE TABLE scheduled_timer_pushes, push_subscriptions, user_preferences, workouts, routines, routine_folders, exercises, webauthn_challenges, passkeys, invites, sessions, users RESTART IDENTITY CASCADE');
      } catch (err) {
        if (err?.code !== '42P01') throw err;
      } finally {
        await pool.end();
      }
      `,
    ],
    {
      cwd: serverDir,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: 'inherit',
    },
  );
}

export interface E2EServer {
  baseUrl: string;
  stop(): Promise<void>;
}

export async function startE2EServer(): Promise<E2EServer> {
  resetTestDatabase();
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const serverProc: ChildProcess = spawn(process.execPath, [serverEntry], {
    cwd: repoRoot,
    env: {
      ...process.env,
      DATABASE_URL: TEST_DATABASE_URL,
      PORT: String(port),
      COOKIE_SECURE: 'false',
      STATIC_DIR: staticDir,
    },
    stdio: 'pipe',
  });

  serverProc.stderr?.on('data', (chunk) => {
    process.stderr.write(chunk);
  });

  await waitForHealth(baseUrl);

  return {
    baseUrl,
    async stop() {
      if (!serverProc.killed) {
        serverProc.kill('SIGTERM');
        await new Promise<void>((resolve) => {
          serverProc.once('exit', () => resolve());
          setTimeout(() => resolve(), 3000);
        });
      }
    },
  };
}

export async function bootstrapAdminAndReady(
  page: Page,
  baseUrl: string,
  username = 'lifter',
  displayName = 'Lifter',
): Promise<void> {
  await page.goto(baseUrl);
  await page.evaluate(async () => {
    if ('serviceWorker' in navigator) {
      await navigator.serviceWorker.ready;
    }
  });

  await expect(page.getByRole('heading', { name: 'Set up Workouts' })).toBeVisible();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Display name').fill(displayName);
  await page.getByLabel('Password').fill('strong-password-123');
  await page.getByRole('button', { name: 'Create admin account' }).click();

  await expect(page.getByRole('heading', { name: 'Workout' })).toBeVisible();
  await expect(page.getByTestId('sync-status')).toContainText('Synced');

  // Reload once while online so the Service Worker actively controls this client
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Workout' })).toBeVisible();
  const swControlled = await page.evaluate(() => Boolean(navigator.serviceWorker?.controller));
  expect(swControlled).toBe(true);
}

export async function setNetworkOffline(
  page: Page,
  context: BrowserContext,
  offline: boolean,
): Promise<void> {
  await context.setOffline(offline);
  await page.evaluate((isOffline) => {
    window.dispatchEvent(new Event(isOffline ? 'offline' : 'online'));
  }, offline);
}
