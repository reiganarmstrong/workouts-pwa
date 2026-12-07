import { expect, test } from '@playwright/test';
import {
  bootstrapAdminAndReady,
  setNetworkOffline,
  startE2EServer,
  type E2EServer,
} from './helpers';

test.describe('Offline-First Active Workout Logging, Supersets & Crash-Proof Persistence E2E', () => {
  let server: E2EServer;

  test.beforeAll(async () => {
    server = await startE2EServer();
  });

  test.afterAll(async () => {
    await server?.stop();
  });

  test('starts a workout offline, logs sets across reload with crash-proof IndexedDB restore, finishes, reconnects, and syncs to PostgreSQL', async ({
    page,
    context,
  }) => {
    await bootstrapAdminAndReady(page, server.baseUrl);
    await setNetworkOffline(page, context, true);

    // Start an empty workout while offline
    await page.getByRole('button', { name: 'Start empty workout' }).click();
    const sheet = page.getByTestId('active-workout-sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Workout name').fill('Offline Push Session');

    // Add Bench Press (Barbell) and Plank (duration)
    const picker = page.getByRole('dialog', { name: 'Add exercise' });
    await sheet.getByRole('button', { name: 'Add exercise' }).click();
    await picker.getByLabel('Search exercise library').fill('Bench Press (Barbell)');
    await picker.getByRole('button', { name: /Bench Press \(Barbell\)/ }).first().click();
    await expect(picker).not.toBeVisible();

    await sheet.getByRole('button', { name: 'Add exercise' }).click();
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

    // Add Set 2 on Bench Press (205 x 5, unchecked)
    await benchBlock.getByRole('button', { name: 'Add set' }).click();
    const benchSet2 = benchBlock.getByTestId('set-row-0-1');
    await benchSet2.getByLabel(/Set 2 weight/).fill('205');
    await benchSet2.getByLabel(/Set 2 reps/).fill('5');

    // Log Plank Set 1: 1:15 duration, check off
    const plankSet1 = sheet.getByTestId('active-exercise-1').getByTestId('set-row-1-0');
    await plankSet1.getByLabel(/Set 1 duration/).fill('1:15');
    await plankSet1.getByLabel('Complete set 1').click();
    await expect(plankSet1).toHaveAttribute('data-completed', 'true');

    // Minimize workout: auto-started rest timer takes priority; skipping reveals minimized bar
    await sheet.getByRole('button', { name: 'Minimize workout' }).click();
    await expect(sheet).not.toBeVisible();
    const restBar = page.getByTestId('rest-timer-bar');
    await expect(restBar).toBeVisible();
    await restBar.getByRole('button', { name: 'Skip rest timer' }).click();
    await expect(restBar).not.toBeVisible();
    const miniBar = page.getByTestId('minimized-workout-bar');
    await expect(miniBar).toContainText('Offline Push Session');
    await miniBar.click();
    await expect(sheet).toBeVisible();

    // Wait 1.2s so elapsed clock advances past 0:00, then reload while STILL OFFLINE
    await page.waitForTimeout(1200);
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
    await sheet.getByRole('button', { name: 'Finish' }).click();
    const finishDialog = page.getByRole('alertdialog', { name: 'Finish workout' });
    await finishDialog.getByRole('button', { name: 'Finish' }).click();
    await expect(sheet).not.toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('Offline');
    await expect(page.getByTestId('sync-status')).toContainText('1 pending');

    // Reconnect ONLINE and verify sync to PostgreSQL
    await setNetworkOffline(page, context, false);
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    const apiData = (await (
      await page.request.get(`${server.baseUrl}/api/workouts`)
    ).json()) as {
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

    expect(apiData.workouts).toHaveLength(1);
    const saved = apiData.workouts[0]!;
    expect(saved.name).toBe('Offline Push Session');
    expect(saved.durationSeconds).toBeGreaterThanOrEqual(1);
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

    // Previous performance column populates on a subsequent workout
    await page.getByRole('button', { name: 'Start empty workout' }).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Add exercise' }).click();
    await picker.getByLabel('Search exercise library').fill('Bench Press (Barbell)');
    await picker.getByRole('button', { name: /Bench Press \(Barbell\)/ }).first().click();
    await expect(sheet.getByTestId('set-row-0-0')).toContainText('185 × 8');

    await sheet.getByRole('button', { name: 'Discard workout' }).click();
    await page.getByRole('alertdialog', { name: 'Discard workout' }).getByRole('button', { name: 'Discard' }).click();
    await expect(sheet).not.toBeVisible();
  });
});
