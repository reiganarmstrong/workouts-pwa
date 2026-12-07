import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t08';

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

test.describe('Workout History, Editing, PR Detection & Progress Charts E2E', () => {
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

  test('logs workouts with live PR badges, edits history offline/online across reload & sync, renders exercise progress charts, and soft-deletes', async ({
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

    await expect(page.getByRole('heading', { name: 'Workout' })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('Synced');

    // Reload once online so SW controls the client for offline tests later
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Workout' })).toBeVisible();

    // Helper to log a Bench Press workout
    async function logBenchWorkout(name: string, weight: string, reps: string) {
      await page.getByRole('button', { name: 'Start empty workout' }).click();
      const sheet = page.getByTestId('active-workout-sheet');
      await expect(sheet).toBeVisible();
      await sheet.getByLabel('Workout name').fill(name);

      await sheet.getByRole('button', { name: 'Add exercise' }).click();
      const picker = page.getByRole('dialog', { name: 'Add exercise' });
      await expect(picker).toBeVisible();
      await picker.getByLabel('Search exercise library').fill('Bench Press (Barbell)');
      await picker.getByRole('button', { name: /Bench Press \(Barbell\)/ }).first().click();
      await expect(picker).not.toBeVisible();

      const setRow = sheet.getByTestId('set-row-0-0');
      await setRow.getByLabel(/Set 1 weight/).fill(weight);
      await setRow.getByLabel(/Set 1 reps/).fill(reps);
      await setRow.getByLabel('Complete set 1').click();
      await expect(setRow).toHaveAttribute('data-completed', 'true');

      // Live PR badge should appear for this new best set!
      await expect(sheet.getByTestId('live-pr-badge').first()).toBeVisible();

      await sheet.getByRole('button', { name: 'Finish' }).click();
      const finishDialog = page.getByRole('alertdialog', { name: 'Finish workout' });
      await expect(finishDialog).toBeVisible();
      await finishDialog.getByRole('button', { name: 'Finish' }).click();
      await expect(sheet).not.toBeVisible();
    }

    // Complete Workout 1: 185 lb x 5
    await logBenchWorkout('Push Session 1', '185', '5');
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    // Complete Workout 2: 205 lb x 5 (beats Workout 1 -> new PRs!)
    await logBenchWorkout('Push Session 2', '205', '5');
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    // Open History tab
    await page.getByRole('link', { name: 'History' }).click();
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();

    const cards = page.getByTestId('history-workout-card');
    await expect(cards).toHaveCount(2);

    // Most recent workout appears first with PR badges
    await expect(cards.nth(0)).toContainText('Push Session 2');
    await expect(cards.nth(0)).toContainText('205 lb × 5');
    await expect(cards.nth(0).getByTestId('pr-badge').first()).toBeVisible();

    await expect(cards.nth(1)).toContainText('Push Session 1');
    await expect(cards.nth(1)).toContainText('185 lb × 5');

    // Go OFFLINE and edit Push Session 2 in WorkoutDetailSheet
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    await cards.nth(0).getByRole('button', { name: /Push Session 2/ }).click();
    const detailSheet = page.getByTestId('workout-detail-sheet');
    await expect(detailSheet).toBeVisible();

    await page.getByRole('dialog', { name: 'Push Session 2' }).getByRole('button', { name: 'Edit' }).click();
    await detailSheet.getByLabel('Edit workout name').fill('Push Session 2 Edited');
    await detailSheet.getByLabel('Edit workout notes').fill('Felt strong offline');
    await detailSheet.getByLabel('Edit set 1 weight').fill('210');
    await detailSheet.getByRole('button', { name: 'Save changes' }).click();

    await expect(detailSheet).toContainText('Push Session 2 Edited');
    await expect(detailSheet).toContainText('Felt strong offline');
    await expect(detailSheet).toContainText('210 lb × 5');

    // Close detail sheet
    await page.getByRole('dialog', { name: 'Push Session 2 Edited' }).getByRole('button', { name: 'Done' }).click();
    await expect(detailSheet).not.toBeVisible();

    // Reload while STILL OFFLINE and confirm persistence in IndexedDB
    await page.reload();
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
    await expect(page.getByTestId('history-workout-card').nth(0)).toContainText('Push Session 2 Edited');
    await expect(page.getByTestId('history-workout-card').nth(0)).toContainText('210 lb × 5');
    await expect(page.getByTestId('sync-status')).toContainText('Offline');
    await expect(page.getByTestId('sync-status')).toContainText('1 pending');

    // Reconnect ONLINE and verify sync to PostgreSQL
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    const apiRes = await page.request.get(`${baseUrl}/api/workouts`);
    expect(apiRes.status()).toBe(200);
    const body = (await apiRes.json()) as {
      workouts: Array<{
        name: string;
        notes: string | null;
        deletedAt: string | null;
        exercises: Array<{ sets: Array<{ weight: number | null; reps: number | null }> }>;
      }>;
    };
    const editedServerWorkout = body.workouts.find((w) => w.name === 'Push Session 2 Edited');
    expect(editedServerWorkout).toBeDefined();
    expect(editedServerWorkout?.notes).toBe('Felt strong offline');
    expect(editedServerWorkout?.exercises[0]?.sets[0]?.weight).toBe(210);

    // Open Bench Press (Barbell) ExerciseDetailSheet & Progress Chart from History card
    await page
      .getByTestId('history-workout-card')
      .nth(0)
      .getByRole('button', { name: /Bench Press \(Barbell\)/ })
      .click();

    const exerciseDetail = page.getByTestId('exercise-detail-sheet');
    await expect(exerciseDetail).toBeVisible();
    await expect(exerciseDetail.getByTestId('exercise-progress-chart')).toBeVisible();
    await expect(exerciseDetail.locator('svg.recharts-surface')).toBeVisible();

    // Verify metric switching updates readout
    // Est. 1RM for 210 x 5 = 210 * (1 + 5/30) = 245 lb
    await expect(exerciseDetail.getByTestId('chart-readout')).toContainText('245');
    await exerciseDetail.getByRole('button', { name: 'Max Weight' }).click();
    await expect(exerciseDetail.getByTestId('chart-readout')).toContainText('210');
    await exerciseDetail.getByRole('button', { name: 'Volume' }).click();
    await expect(exerciseDetail.getByTestId('chart-readout')).toContainText('1,050');
    await exerciseDetail.getByRole('button', { name: 'Max Reps' }).click();
    await expect(exerciseDetail.getByTestId('chart-readout')).toContainText('5');

    // Close exercise detail sheet
    await page.getByRole('dialog', { name: 'Bench Press (Barbell)' }).getByRole('button', { name: 'Done' }).click();
    await expect(exerciseDetail).not.toBeVisible();

    // Soft-delete Push Session 1 and verify it disappears and syncs
    await page.getByTestId('history-workout-card').nth(1).getByRole('button', { name: /Push Session 1/ }).click();
    await expect(detailSheet).toBeVisible();
    await detailSheet.getByRole('button', { name: 'Delete workout' }).click();
    await detailSheet.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(detailSheet).not.toBeVisible();

    await expect(page.getByTestId('history-workout-card')).toHaveCount(1);
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    const afterDeleteRes = await page.request.get(`${baseUrl}/api/workouts`);
    const afterDeleteBody = (await afterDeleteRes.json()) as {
      workouts: Array<{ name: string; deletedAt: string | null }>;
    };
    const activeWorkouts = afterDeleteBody.workouts.filter((w) => w.deletedAt === null);
    expect(activeWorkouts).toHaveLength(1);
    expect(activeWorkouts[0]?.name).toBe('Push Session 2 Edited');
  });
});
