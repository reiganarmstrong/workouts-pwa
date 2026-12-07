import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t06';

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
        await pool.query('TRUNCATE TABLE workouts, routines, routine_folders, exercises, invites, sessions, users RESTART IDENTITY CASCADE');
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

test.describe('Offline-First Active Workout Logging, Supersets & Crash-Proof Persistence E2E', () => {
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

  test('starts a workout offline, logs sets across reload with crash-proof IndexedDB restore, finishes, reconnects, and syncs to PostgreSQL', async ({
    page,
    context,
  }) => {
    await page.goto(baseUrl);

    // Wait for PWA service worker installation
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

    // Lands on Workout tab; wait for initial sync of built-in exercises
    await expect(page.getByRole('heading', { name: 'Workout' })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('Synced');

    // Reload once while online so the Service Worker actively controls this client
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Workout' })).toBeVisible();
    const swControlled = await page.evaluate(() => Boolean(navigator.serviceWorker?.controller));
    expect(swControlled).toBe(true);

    // Go OFFLINE
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    // Start an empty workout while offline
    await page.getByRole('button', { name: 'Start empty workout' }).click();
    const sheet = page.getByTestId('active-workout-sheet');
    await expect(sheet).toBeVisible();

    // Rename workout
    await sheet.getByLabel('Workout name').fill('Offline Push Session');

    // Add Bench Press (Barbell)
    await sheet.getByRole('button', { name: 'Add exercise' }).click();
    const picker = page.getByRole('dialog', { name: 'Add exercise' });
    await expect(picker).toBeVisible();
    await picker.getByLabel('Search exercise library').fill('Bench Press (Barbell)');
    await picker.getByRole('button', { name: /Bench Press \(Barbell\)/ }).first().click();
    await expect(picker).not.toBeVisible();

    // Add Plank (duration tracking type)
    await sheet.getByRole('button', { name: 'Add exercise' }).click();
    await expect(picker).toBeVisible();
    await picker.getByLabel('Search exercise library').fill('Plank');
    await picker.getByRole('button', { name: /^Plank/ }).first().click();
    await expect(picker).not.toBeVisible();

    // Group Bench Press + Plank into a Superset
    await sheet.getByRole('button', { name: /Exercise options for Bench Press/ }).click();
    await page.getByRole('button', { name: 'Superset with next exercise' }).click();
    await expect(sheet.getByText('Superset', { exact: true })).toBeVisible();

    // Log Bench Press Set 1: 185 x 8, Warm-up, RPE 8, check off
    const benchBlock = sheet.getByTestId('active-exercise-0');
    const benchSet1 = benchBlock.getByTestId('set-row-0-0');
    await benchSet1.getByLabel(/Set 1 weight/).fill('185');
    await benchSet1.getByLabel(/Set 1 reps/).fill('8');
    await benchSet1.getByLabel(/Set 1 type/).click();
    await page.getByRole('button', { name: 'Warm-up' }).click();
    await benchSet1.getByLabel(/Set 1 RPE/).click();
    await page.getByRole('dialog', { name: 'RPE' }).getByRole('button', { name: '8', exact: true }).click();
    await benchSet1.getByLabel('Complete set 1').click();
    await expect(benchSet1).toHaveAttribute('data-completed', 'true');

    // Add Set 2 on Bench Press and enter 205 x 5 (unchecked)
    await benchBlock.getByRole('button', { name: 'Add set' }).click();
    const benchSet2 = benchBlock.getByTestId('set-row-0-1');
    await benchSet2.getByLabel(/Set 2 weight/).fill('205');
    await benchSet2.getByLabel(/Set 2 reps/).fill('5');

    // Log Plank Set 1: 1:15 duration, check off
    const plankBlock = sheet.getByTestId('active-exercise-1');
    const plankSet1 = plankBlock.getByTestId('set-row-1-0');
    await plankSet1.getByLabel(/Set 1 duration/).fill('1:15');
    await plankSet1.getByLabel('Complete set 1').click();
    await expect(plankSet1).toHaveAttribute('data-completed', 'true');

    // Minimize workout: auto-started rest timer takes priority above tab bar (§4.4);
    // skipping it reveals the minimized workout bar
    await sheet.getByRole('button', { name: 'Minimize workout' }).click();
    await expect(sheet).not.toBeVisible();
    const restBar = page.getByTestId('rest-timer-bar');
    await expect(restBar).toBeVisible();
    await restBar.getByRole('button', { name: 'Skip rest timer' }).click();
    await expect(restBar).not.toBeVisible();
    const miniBar = page.getByTestId('minimized-workout-bar');
    await expect(miniBar).toBeVisible();
    await expect(miniBar).toContainText('Offline Push Session');
    await miniBar.click();
    await expect(sheet).toBeVisible();

    // Wait 1.2s so elapsed clock advances past 0:00
    await page.waitForTimeout(1200);

    // Reload the PWA while STILL OFFLINE — crash-proof IndexedDB restore!
    await page.reload();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByLabel('Workout name')).toHaveValue('Offline Push Session');
    await expect(sheet.getByText('Superset', { exact: true })).toBeVisible();

    const restoredBenchSet1 = sheet.getByTestId('set-row-0-0');
    await expect(restoredBenchSet1).toHaveAttribute('data-completed', 'true');
    await expect(restoredBenchSet1.getByLabel(/Set 1 weight/)).toHaveValue('185');
    await expect(restoredBenchSet1.getByLabel(/Set 1 reps/)).toHaveValue('8');
    await expect(restoredBenchSet1.getByLabel(/Set 1 type/)).toContainText('W');
    await expect(restoredBenchSet1.getByLabel(/Set 1 RPE/)).toContainText('8');

    const restoredBenchSet2 = sheet.getByTestId('set-row-0-1');
    await expect(restoredBenchSet2).toHaveAttribute('data-completed', 'false');
    await expect(restoredBenchSet2.getByLabel(/Set 2 weight/)).toHaveValue('205');
    await expect(restoredBenchSet2.getByLabel(/Set 2 reps/)).toHaveValue('5');

    const restoredPlankSet1 = sheet.getByTestId('set-row-1-0');
    await expect(restoredPlankSet1).toHaveAttribute('data-completed', 'true');
    await expect(restoredPlankSet1.getByLabel(/Set 1 duration/)).toHaveValue('1:15');

    const elapsedText = await sheet.getByTestId('active-workout-elapsed').textContent();
    expect(elapsedText).toMatch(/^\d+:\d{2}$/);
    expect(elapsedText).not.toBe('0:00');

    // Complete Set 2 and finish workout while offline
    await restoredBenchSet2.getByLabel('Complete set 2').click();
    await expect(restoredBenchSet2).toHaveAttribute('data-completed', 'true');

    await sheet.getByRole('button', { name: 'Finish' }).click();
    const finishDialog = page.getByRole('alertdialog', { name: 'Finish workout' });
    await expect(finishDialog).toBeVisible();
    await finishDialog.getByRole('button', { name: 'Finish' }).click();
    await expect(sheet).not.toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('Offline');
    await expect(page.getByTestId('sync-status')).toContainText('1 pending');

    // Reconnect ONLINE and verify sync to PostgreSQL
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    // Confirm server persistence via GET /api/workouts
    const apiData = await page.evaluate(async () => {
      const res = await fetch('/api/workouts', { credentials: 'include' });
      return (await res.json()) as {
        workouts: Array<{
          name: string;
          durationSeconds: number;
          exercises: Array<{
            supersetGroupId: string | null;
            sets: Array<{
              setType: string;
              weight: number | null;
              reps: number | null;
              durationSeconds: number | null;
              rpe: number | null;
              isCompleted: boolean;
            }>;
          }>;
        }>;
      };
    });

    expect(apiData.workouts).toHaveLength(1);
    const saved = apiData.workouts[0]!;
    expect(saved.name).toBe('Offline Push Session');
    expect(saved.durationSeconds).toBeGreaterThanOrEqual(1);
    expect(saved.exercises).toHaveLength(2);
    expect(saved.exercises[0]?.supersetGroupId).not.toBeNull();
    expect(saved.exercises[0]?.supersetGroupId).toBe(saved.exercises[1]?.supersetGroupId);
    expect(saved.exercises[0]?.sets[0]).toMatchObject({
      setType: 'warmup',
      weight: 185,
      reps: 8,
      rpe: 8,
      isCompleted: true,
    });
    expect(saved.exercises[0]?.sets[1]).toMatchObject({
      setType: 'normal',
      weight: 205,
      reps: 5,
      isCompleted: true,
    });
    expect(saved.exercises[1]?.sets[0]).toMatchObject({
      durationSeconds: 75,
      isCompleted: true,
    });

    // Verify Previous performance column populates on a subsequent workout
    await page.getByRole('button', { name: 'Start empty workout' }).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Add exercise' }).click();
    await picker.getByLabel('Search exercise library').fill('Bench Press (Barbell)');
    await picker.getByRole('button', { name: /Bench Press \(Barbell\)/ }).first().click();
    await expect(sheet.getByTestId('set-row-0-0')).toContainText('185 × 8');

    // Discard the second workout cleanly
    await sheet.getByRole('button', { name: 'Discard workout' }).click();
    await page.getByRole('alertdialog', { name: 'Discard workout' }).getByRole('button', { name: 'Discard' }).click();
    await expect(sheet).not.toBeVisible();
  });
});
