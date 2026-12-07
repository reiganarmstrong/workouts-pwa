import { expect, test } from '@playwright/test';
import {
  bootstrapAdminAndReady,
  setNetworkOffline,
  startE2EServer,
  type E2EServer,
} from './helpers';

test.describe('Workout History, Editing, PR Detection & Progress Charts E2E', () => {
  let server: E2EServer;

  test.beforeAll(async () => {
    server = await startE2EServer();
  });

  test.afterAll(async () => {
    await server?.stop();
  });

  test('logs workouts with live PR badges, edits history offline/online across reload & sync, renders exercise progress charts, and soft-deletes', async ({
    page,
    context,
  }) => {
    await bootstrapAdminAndReady(page, server.baseUrl);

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
      await expect(sheet.getByTestId('live-pr-badge').first()).toBeVisible();

      await sheet.getByRole('button', { name: 'Finish' }).click();
      const finishDialog = page.getByRole('alertdialog', { name: 'Finish workout' });
      await expect(finishDialog).toBeVisible();
      await finishDialog.getByRole('button', { name: 'Finish' }).click();
      await expect(sheet).not.toBeVisible();
    }

    // Complete Workout 1 (185 x 5) and Workout 2 (205 x 5 -> new PRs)
    await logBenchWorkout('Push Session 1', '185', '5');
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    await logBenchWorkout('Push Session 2', '205', '5');
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    // Open History tab
    await page.getByRole('link', { name: 'History' }).click();
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();

    const cards = page.getByTestId('history-workout-card');
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText('Push Session 2');
    await expect(cards.nth(0)).toContainText('205 lb × 5');
    await expect(cards.nth(0).getByTestId('pr-badge').first()).toBeVisible();
    await expect(cards.nth(1)).toContainText('Push Session 1');

    // Go OFFLINE and edit Push Session 2 in WorkoutDetailSheet
    await setNetworkOffline(page, context, true);

    await cards.nth(0).getByRole('button', { name: /Push Session 2/ }).click();
    const detailSheet = page.getByTestId('workout-detail-sheet');
    await expect(detailSheet).toBeVisible();

    await page.getByRole('dialog', { name: 'Push Session 2' }).getByRole('button', { name: 'Edit' }).click();
    await detailSheet.getByLabel('Edit workout name').fill('Push Session 2 Edited');
    await detailSheet.getByLabel('Edit workout notes').fill('Felt strong offline');
    await detailSheet.getByLabel('Edit set 1 weight').fill('210');
    await detailSheet.getByRole('button', { name: 'Save changes' }).click();

    await expect(detailSheet).toContainText('Push Session 2 Edited');
    await expect(detailSheet).toContainText('210 lb × 5');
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
    await setNetworkOffline(page, context, false);
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    const apiRes = await page.request.get(`${server.baseUrl}/api/workouts`);
    expect(apiRes.status()).toBe(200);
    const body = (await apiRes.json()) as {
      workouts: Array<{
        name: string;
        notes: string | null;
        deletedAt: string | null;
        exercises: Array<{ sets: Array<{ weight: number | null }> }>;
      }>;
    };
    const edited = body.workouts.find((w) => w.name === 'Push Session 2 Edited');
    expect(edited?.notes).toBe('Felt strong offline');
    expect(edited?.exercises[0]?.sets[0]?.weight).toBe(210);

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

    // Est. 1RM for 210 x 5 = 245 lb; verify metric switching updates readout
    await expect(exerciseDetail.getByTestId('chart-readout')).toContainText('245');
    await exerciseDetail.getByRole('button', { name: 'Max Weight' }).click();
    await expect(exerciseDetail.getByTestId('chart-readout')).toContainText('210');
    await exerciseDetail.getByRole('button', { name: 'Volume' }).click();
    await expect(exerciseDetail.getByTestId('chart-readout')).toContainText('1,050');
    await exerciseDetail.getByRole('button', { name: 'Max Reps' }).click();
    await expect(exerciseDetail.getByTestId('chart-readout')).toContainText('5');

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

    const afterDeleteBody = (await (
      await page.request.get(`${server.baseUrl}/api/workouts`)
    ).json()) as { workouts: Array<{ name: string; deletedAt: string | null }> };
    const activeWorkouts = afterDeleteBody.workouts.filter((w) => w.deletedAt === null);
    expect(activeWorkouts.map((w) => w.name)).toEqual(['Push Session 2 Edited']);
  });
});
