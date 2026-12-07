import { devices, expect, test } from '@playwright/test';
import { bootstrapAdminAndReady, startE2EServer, type E2EServer } from './helpers';

test.describe('Multi-user data isolation E2E', () => {
  let server: E2EServer;

  test.beforeAll(async () => {
    server = await startE2EServer();
  });

  test.afterAll(async () => {
    await server?.stop();
  });

  test("keeps one user's workouts and custom exercises out of another user's app after sync", async ({
    page,
    browser,
  }) => {
    // User A: custom exercise + a finished workout using it
    await bootstrapAdminAndReady(page, server.baseUrl, 'alice', 'Alice');

    await page.getByRole('link', { name: 'Exercises' }).click();
    await page.getByLabel('New exercise').click();
    const newExercise = page.getByRole('dialog', { name: 'New exercise' });
    await newExercise.getByLabel('Exercise name').fill('Alice Private Press');
    await newExercise.getByLabel('Muscle group').selectOption('chest');
    await newExercise.getByLabel('Equipment').selectOption('barbell');
    await newExercise.getByLabel('Tracking type').selectOption('weight_reps');
    await newExercise.getByRole('button', { name: 'Create exercise' }).click();
    await expect(page.getByRole('button', { name: /Alice Private Press/ })).toBeVisible();

    await page.getByRole('link', { name: 'Workout' }).click();
    await page.getByRole('button', { name: 'Start empty workout' }).click();
    const sheet = page.getByTestId('active-workout-sheet');
    await sheet.getByLabel('Workout name').fill('Alice Secret Session');
    await sheet.getByRole('button', { name: 'Add exercise' }).click();
    const picker = page.getByRole('dialog', { name: 'Add exercise' });
    await picker.getByLabel('Search exercise library').fill('Alice Private Press');
    await picker.getByRole('button', { name: /Alice Private Press/ }).first().click();
    const set1 = sheet.getByTestId('set-row-0-0');
    await set1.getByLabel(/Set 1 weight/).fill('100');
    await set1.getByLabel(/Set 1 reps/).fill('5');
    await set1.getByLabel('Complete set 1').click();
    await sheet.getByRole('button', { name: 'Finish' }).click();
    await page
      .getByRole('alertdialog', { name: 'Finish workout' })
      .getByRole('button', { name: 'Finish' })
      .click();
    await expect(sheet).not.toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    // Positive control: A sees her own data in History
    await page.getByRole('link', { name: 'History' }).click();
    await expect(page.getByTestId('history-workout-card')).toContainText('Alice Secret Session');

    const inviteRes = await page.request.post(`${server.baseUrl}/api/invites`, {
      data: { expiresInHours: 24 },
    });
    expect(inviteRes.status()).toBe(201);
    const { invite } = (await inviteRes.json()) as { invite: { token: string } };

    // User B: separate browser profile, registers through the invite link
    const contextB = await browser.newContext({ ...devices['iPhone 15'] });
    try {
      const pageB = await contextB.newPage();
      await pageB.goto(`${server.baseUrl}/invite/${invite.token}`);
      await pageB.getByLabel('Username').fill('bob');
      await pageB.getByLabel('Password').fill('strong-password-456');
      await pageB.getByRole('button', { name: 'Create account' }).click();
      await expect(pageB.getByRole('heading', { name: 'Workout' })).toBeVisible();
      await expect(pageB.getByTestId('sync-status')).toContainText('Synced', {
        timeout: 10_000,
      });

      await pageB.getByRole('link', { name: 'Exercises' }).click();
      await expect(pageB.getByRole('button', { name: /^Bench Press \(Barbell\)/ })).toBeVisible();
      await pageB.getByLabel('Search exercises').fill('Alice Private');
      await expect(pageB.getByRole('button', { name: /Alice Private Press/ })).toHaveCount(0);

      await pageB.getByRole('link', { name: 'History' }).click();
      await expect(pageB.getByText('No workouts logged')).toBeVisible();
      await expect(pageB.getByTestId('history-workout-card')).toHaveCount(0);

      const bobWorkouts = (await (
        await pageB.request.get(`${server.baseUrl}/api/workouts`)
      ).json()) as { workouts: unknown[] };
      expect(bobWorkouts.workouts).toEqual([]);
    } finally {
      await contextB.close();
    }
  });
});
