import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const TEST_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts_test_t05';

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

test.describe('Offline-First Unlimited Routines & Folders E2E', () => {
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

  test('creates a folder and routine with exercises, superset, rest timer, and target sets while offline, persists across offline reload, and syncs to PostgreSQL on reconnect', async ({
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
    await page.getByLabel('Username').fill('coach');
    await page.getByLabel('Display name').fill('Coach');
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

    // Create a routine folder while offline
    await page.getByRole('button', { name: 'New folder' }).click();
    const folderDialog = page.getByRole('dialog', { name: 'New folder' });
    await expect(folderDialog).toBeVisible();
    await folderDialog.getByLabel('Folder name').fill('Push / Pull / Legs');
    await folderDialog.getByRole('button', { name: 'Create folder' }).click();
    await expect(folderDialog).not.toBeVisible();

    await expect(page.getByRole('button', { name: /^Push \/ Pull \/ Legs/ })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('1 pending');

    // Create a routine inside the folder while offline
    await page.getByRole('button', { name: 'New routine' }).click();
    const editorDialog = page.getByRole('dialog', { name: 'New routine' });
    await expect(editorDialog).toBeVisible();

    await editorDialog.getByLabel('Routine name').fill('Push A');
    await editorDialog.getByLabel('Folder').selectOption({ label: 'Push / Pull / Legs' });
    await editorDialog.getByLabel('Routine notes').fill('Heavy compound start');

    // Add first exercise: Bench Press (Barbell)
    await editorDialog.getByRole('button', { name: 'Add exercise' }).click();
    const pickerDialog = page.getByRole('dialog', { name: 'Add exercise' });
    await expect(pickerDialog).toBeVisible();
    await pickerDialog.getByLabel('Search exercise library').fill('Bench Press (Barbell)');
    await pickerDialog.getByRole('button', { name: /Bench Press \(Barbell\)/ }).first().click();
    await expect(pickerDialog).not.toBeVisible();

    // Add second exercise: Overhead Press (Barbell)
    await editorDialog.getByRole('button', { name: 'Add exercise' }).click();
    await expect(pickerDialog).toBeVisible();
    await pickerDialog.getByLabel('Search exercise library').fill('Overhead Press (Barbell)');
    await pickerDialog
      .getByRole('button', { name: /Overhead Press \(Barbell\)/ })
      .first()
      .click();
    await expect(pickerDialog).not.toBeVisible();

    // Group the two exercises into a superset
    await editorDialog
      .getByRole('button', { name: 'Superset Bench Press (Barbell) with next exercise' })
      .click();
    await expect(editorDialog.getByText('Superset', { exact: true })).toBeVisible();

    // Configure rest timer (90s), unit override (kg), and note on Bench Press
    await editorDialog.getByLabel('Rest timer for Bench Press (Barbell)').selectOption('90');
    const unitGroup = editorDialog.getByRole('group', {
      name: 'Unit override for Bench Press (Barbell)',
    });
    await unitGroup.getByRole('button', { name: 'kg', exact: true }).click();
    await editorDialog.getByLabel('Notes for Bench Press (Barbell)').fill('Pause on chest');

    // Mark Set 1 as Warm-up (W) and fill target weight & reps
    await editorDialog
      .getByRole('button', { name: 'Set 1 type Normal for Bench Press (Barbell)' })
      .click();
    const setTypeSheet = page.getByRole('dialog', { name: 'Set type' });
    await expect(setTypeSheet).toBeVisible();
    await setTypeSheet.getByRole('button', { name: 'Warm-up' }).click();
    await expect(setTypeSheet).not.toBeVisible();

    await editorDialog.getByLabel('Set 1 weight for Bench Press (Barbell)').fill('60');
    await editorDialog.getByLabel('Set 1 reps for Bench Press (Barbell)').fill('10');

    // Save routine offline
    await editorDialog.getByRole('button', { name: 'Create routine' }).click();
    await expect(editorDialog).not.toBeVisible();

    // Verify instant local persistence and superset preview ("Bench Press + Overhead Press")
    await expect(page.getByText('Push A', { exact: true })).toBeVisible();
    await expect(page.getByText('Bench Press + Overhead Press')).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('2 pending');

    // Reload while STILL OFFLINE -> verify persistence from Service Worker + IndexedDB
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Workout' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Push \/ Pull \/ Legs/ })).toBeVisible();
    await expect(page.getByText('Push A', { exact: true })).toBeVisible();
    await expect(page.getByText('Bench Press + Overhead Press')).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('2 pending');

    // Open routine editor offline to confirm details survived reload
    await page.getByText('Push A', { exact: true }).click();
    const editDialog = page.getByRole('dialog', { name: 'Edit routine' });
    await expect(editDialog).toBeVisible();
    await expect(editDialog.getByText('Superset', { exact: true })).toBeVisible();
    await expect(editDialog.getByLabel('Rest timer for Bench Press (Barbell)')).toHaveValue('90');
    await expect(editDialog.getByLabel('Notes for Bench Press (Barbell)')).toHaveValue(
      'Pause on chest',
    );
    await expect(editDialog.getByLabel('Set 1 weight for Bench Press (Barbell)')).toHaveValue('60');
    await expect(editDialog.getByLabel('Set 1 reps for Bench Press (Barbell)')).toHaveValue('10');
    await editDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(editDialog).not.toBeVisible();

    // Go back ONLINE -> outbox automatically syncs to PostgreSQL
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    // Verify folder and routine are persisted in PostgreSQL via GET /api/routines
    const apiRes = await page.request.get(`${baseUrl}/api/routines`);
    expect(apiRes.status()).toBe(200);
    const body = (await apiRes.json()) as {
      folders: Array<{ id: string; name: string; deletedAt: string | null }>;
      routines: Array<{
        id: string;
        folderId: string | null;
        name: string;
        notes: string | null;
        exercises: Array<{
          exerciseId: string;
          restTimerSeconds: number | null;
          unitOverride: string | null;
          supersetGroupId: string | null;
          notes: string | null;
          targetSets: Array<{
            setType: string;
            targetWeight: number | null;
            targetReps: number | null;
          }>;
        }>;
        deletedAt: string | null;
      }>;
    };

    const syncedFolder = body.folders.find((f) => f.name === 'Push / Pull / Legs');
    expect(syncedFolder).toBeDefined();
    expect(syncedFolder?.deletedAt).toBeNull();

    const syncedRoutine = body.routines.find((r) => r.name === 'Push A');
    expect(syncedRoutine).toBeDefined();
    expect(syncedRoutine?.folderId).toBe(syncedFolder?.id);
    expect(syncedRoutine?.notes).toBe('Heavy compound start');
    expect(syncedRoutine?.deletedAt).toBeNull();
    expect(syncedRoutine?.exercises).toHaveLength(2);

    const [ex1, ex2] = syncedRoutine!.exercises;
    expect(ex1?.supersetGroupId).toBeTruthy();
    expect(ex1?.supersetGroupId).toBe(ex2?.supersetGroupId);
    expect(ex1?.restTimerSeconds).toBe(90);
    expect(ex1?.unitOverride).toBe('kg');
    expect(ex1?.notes).toBe('Pause on chest');
    expect(ex1?.targetSets[0]).toMatchObject({
      setType: 'warmup',
      targetWeight: 60,
      targetReps: 10,
    });
  });
});
