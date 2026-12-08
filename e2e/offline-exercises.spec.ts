import { expect, test } from '@playwright/test';
import {
  bootstrapAdminAndReady,
  setNetworkOffline,
  startE2EServer,
  type E2EServer,
} from './helpers';

test.describe('Offline-First Exercise Library E2E', () => {
  let server: E2EServer;

  test.beforeAll(async () => {
    server = await startE2EServer();
  });

  test.afterAll(async () => {
    await server?.stop();
  });

  test('creates a custom exercise while offline, persists across offline reload, and syncs to PostgreSQL on reconnect', async ({
    page,
    context,
  }) => {
    await bootstrapAdminAndReady(page, server.baseUrl);

    // Navigate to Exercises tab and verify seeded built-ins + instant search
    await page.getByRole('link', { name: 'Exercises' }).click();
    await expect(page.getByRole('heading', { name: 'Exercises' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Bench Press \(Barbell\)/ })).toBeVisible();

    await page.getByLabel('Search exercises').fill('Bulgarian');
    await expect(
      page.getByRole('button', { name: /^Bulgarian Split Squat \(Dumbbell\)/ }),
    ).toBeVisible();
    await page.getByLabel('Clear search').click();

    // Go OFFLINE and create a custom exercise
    await setNetworkOffline(page, context, true);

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

    await expect(page.getByRole('button', { name: /Offline Zercher Squat/ })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('1 pending');

    // Reload while STILL OFFLINE -> served from Service Worker + IndexedDB
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Exercises' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Offline Zercher Squat/ })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('1 pending');

    // Reconnect ONLINE -> outbox automatically syncs to PostgreSQL
    await setNetworkOffline(page, context, false);
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    const apiRes = await page.request.get(`${server.baseUrl}/api/exercises`);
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
    expect(body.exercises.find((e) => e.name === 'Offline Zercher Squat')).toMatchObject({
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
