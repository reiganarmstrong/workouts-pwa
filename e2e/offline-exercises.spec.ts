import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t04';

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
        await pool.query('TRUNCATE TABLE exercises, invites, sessions, users RESTART IDENTITY CASCADE');
      } catch (err) {
        // Tables may not exist yet before first migration run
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

test.describe('Offline-First Exercise Library E2E', () => {
  let serverProc: ChildProcess | null = null;
  let baseUrl = '';

  test.beforeAll(async () => {
    resetTestDatabase();
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;

    serverProc = spawn(process.execPath, [serverEntry], {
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
  });

  test.afterAll(async () => {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        serverProc?.once('exit', () => resolve());
        setTimeout(() => resolve(), 3000);
      });
    }
  });

  test('creates a custom exercise while offline, persists across offline reload, and syncs to PostgreSQL on reconnect', async ({
    page,
    context,
  }) => {
    await page.goto(baseUrl);

    // Wait for the PWA service worker to install so offline reload is served from cache
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready;
      }
    });

    // Bootstrap admin account
    await expect(page.getByRole('heading', { name: 'Set up Workouts' })).toBeVisible();
    await page.getByLabel('Username').fill('lifter');
    await page.getByLabel('Display name').fill('Lifter');
    await page.getByLabel('Password').fill('strong-password-123');
    await page.getByRole('button', { name: 'Create admin account' }).click();

    // Navigate to Exercises tab
    await page.getByRole('link', { name: 'Exercises' }).click();
    await expect(page.getByRole('heading', { name: 'Exercises' })).toBeVisible();

    // Verify seeded built-in exercises synced into IndexedDB
    await expect(page.getByTestId('sync-status')).toContainText('Synced');
    await expect(page.getByRole('button', { name: /^Bench Press \(Barbell\)/ })).toBeVisible();

    // Verify search works instantaneously
    await page.getByLabel('Search exercises').fill('Bulgarian');
    await expect(page.getByRole('button', { name: /Bulgarian Split Squat/ })).toBeVisible();
    await page.getByLabel('Clear search').click();

    // Reload once while online so the Service Worker actively controls this client
    await page.reload();
    await expect(page.getByRole('button', { name: /^Bench Press \(Barbell\)/ })).toBeVisible();
    const swControlled = await page.evaluate(() => Boolean(navigator.serviceWorker?.controller));
    expect(swControlled).toBe(true);

    // Go OFFLINE
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    // Create a custom exercise while completely offline
    await page.getByRole('button', { name: 'New exercise' }).click();
    const dialog = page.getByRole('dialog', { name: 'New exercise' });
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Exercise name').fill('Offline Zercher Squat');
    await dialog.getByLabel('Muscle group').selectOption('quadriceps');
    await dialog.getByLabel('Equipment').selectOption('barbell');
    await dialog.getByLabel('Tracking type').selectOption('weight_reps');
    await dialog.getByRole('button', { name: 'kg', exact: true }).click();
    await dialog.getByLabel('Notes').fill('Created with zero signal');
    await dialog.getByRole('button', { name: 'Create exercise' }).click();

    // Verify instant local persistence and pending outbox indicator
    await expect(page.getByRole('button', { name: /Offline Zercher Squat/ })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('1 pending');

    // Reload the PWA while STILL OFFLINE -> served from Service Worker + IndexedDB
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Exercises' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Offline Zercher Squat/ })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('1 pending');

    // Go back ONLINE -> outbox automatically syncs to PostgreSQL
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    // Verify the custom exercise is persisted in PostgreSQL via the live HTTP API
    const apiRes = await page.request.get(`${baseUrl}/api/exercises`);
    expect(apiRes.status()).toBe(200);
    const body = (await apiRes.json()) as {
      exercises: Array<{
        name: string;
        muscleGroup: string;
        equipment: string;
        trackingType: string;
        unitOverride: string | null;
        notes: string | null;
        isBuiltIn: boolean;
        deletedAt: string | null;
      }>;
    };
    const syncedCustom = body.exercises.find((e) => e.name === 'Offline Zercher Squat');
    expect(syncedCustom).toMatchObject({
      name: 'Offline Zercher Squat',
      muscleGroup: 'quadriceps',
      equipment: 'barbell',
      trackingType: 'weight_reps',
      unitOverride: 'kg',
      notes: 'Created with zero signal',
      isBuiltIn: false,
      deletedAt: null,
    });
  });
});
