import { expect, test } from '@playwright/test';
import {
  bootstrapAdminAndReady,
  setNetworkOffline,
  startE2EServer,
  type E2EServer,
} from './helpers';

test.describe('Offline-First Unlimited Routines & Folders E2E', () => {
  let server: E2EServer;

  test.beforeAll(async () => {
    server = await startE2EServer();
  });

  test.afterAll(async () => {
    await server?.stop();
  });

  test('creates a folder and routine with exercises, superset, rest timer, and target sets while offline, persists across offline reload, and syncs to PostgreSQL on reconnect', async ({
    page,
    context,
  }) => {
    await bootstrapAdminAndReady(page, server.baseUrl, 'coach', 'Coach');
    await setNetworkOffline(page, context, true);

    // Create a routine folder while offline
    await page.getByRole('button', { name: 'New folder' }).click();
    const folderDialog = page.getByRole('dialog', { name: 'New folder' });
    await folderDialog.getByLabel('Folder name').fill('Push / Pull / Legs');
    await folderDialog.getByRole('button', { name: 'Create folder' }).click();
    await expect(folderDialog).not.toBeVisible();
    await expect(page.getByRole('button', { name: /^Push \/ Pull \/ Legs/ })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('1 pending');

    // Create a routine inside the folder while offline
    await page.getByRole('button', { name: 'New routine' }).click();
    const editorDialog = page.getByRole('dialog', { name: 'New routine' });
    await editorDialog.getByLabel('Routine name').fill('Push A');
    await editorDialog.getByLabel('Folder').selectOption({ label: 'Push / Pull / Legs' });
    await editorDialog.getByLabel('Routine notes').fill('Heavy compound start');

    const pickerDialog = page.getByRole('dialog', { name: 'Add exercise' });
    await editorDialog.getByRole('button', { name: 'Add exercise' }).click();
    await pickerDialog.getByLabel('Search exercise library').fill('Bench Press (Barbell)');
    await pickerDialog.getByRole('button', { name: /Bench Press \(Barbell\)/ }).first().click();
    await expect(pickerDialog).not.toBeVisible();

    await editorDialog.getByRole('button', { name: 'Add exercise' }).click();
    await pickerDialog.getByLabel('Search exercise library').fill('Overhead Press (Barbell)');
    await pickerDialog.getByRole('button', { name: /Overhead Press \(Barbell\)/ }).first().click();
    await expect(pickerDialog).not.toBeVisible();

    // Group into superset and configure rest timer, unit override, notes, and warmup target set
    await editorDialog
      .getByRole('button', { name: 'Superset Bench Press (Barbell) with next exercise' })
      .click();
    await expect(editorDialog.getByText('Superset', { exact: true })).toBeVisible();

    await editorDialog.getByLabel('Rest timer for Bench Press (Barbell)').selectOption('90');
    await editorDialog
      .getByRole('group', { name: 'Unit override for Bench Press (Barbell)' })
      .getByRole('button', { name: 'kg', exact: true })
      .click();
    await editorDialog.getByLabel('Notes for Bench Press (Barbell)').fill('Pause on chest');

    await editorDialog
      .getByRole('button', { name: 'Set 1 type Normal for Bench Press (Barbell)' })
      .click();
    await page.getByRole('dialog', { name: 'Set type' }).getByRole('button', { name: 'Warm-up' }).click();
    await editorDialog.getByLabel('Set 1 weight for Bench Press (Barbell)').fill('60');
    await editorDialog.getByLabel('Set 1 reps for Bench Press (Barbell)').fill('10');

    await editorDialog.getByRole('button', { name: 'Create routine' }).click();
    await expect(editorDialog).not.toBeVisible();

    await expect(page.getByText('Push A', { exact: true })).toBeVisible();
    await expect(page.getByText('Bench Press + Overhead Press')).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('2 pending');

    // Reload while STILL OFFLINE -> verify persistence from Service Worker + IndexedDB
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Workout' })).toBeVisible();
    await expect(page.getByText('Push A', { exact: true })).toBeVisible();
    await expect(page.getByTestId('sync-status')).toContainText('2 pending');

    await page.getByText('Push A', { exact: true }).click();
    const editDialog = page.getByRole('dialog', { name: 'Edit routine' });
    await expect(editDialog.getByText('Superset', { exact: true })).toBeVisible();
    await expect(editDialog.getByLabel('Rest timer for Bench Press (Barbell)')).toHaveValue('90');
    await expect(editDialog.getByLabel('Notes for Bench Press (Barbell)')).toHaveValue('Pause on chest');
    await expect(editDialog.getByLabel('Set 1 weight for Bench Press (Barbell)')).toHaveValue('60');
    await expect(editDialog.getByLabel('Set 1 reps for Bench Press (Barbell)')).toHaveValue('10');
    await editDialog.getByRole('button', { name: 'Cancel' }).click();

    // Go back ONLINE -> outbox automatically syncs to PostgreSQL
    await setNetworkOffline(page, context, false);
    await expect(page.getByTestId('sync-status')).toContainText('Synced', { timeout: 10_000 });

    const apiRes = await page.request.get(`${server.baseUrl}/api/routines`);
    expect(apiRes.status()).toBe(200);
    const body = (await apiRes.json()) as {
      folders: Array<{ id: string; name: string; deletedAt: string | null }>;
      routines: Array<{
        folderId: string | null;
        name: string;
        notes: string | null;
        deletedAt: string | null;
        exercises: Array<{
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
      }>;
    };

    const syncedFolder = body.folders.find((f) => f.name === 'Push / Pull / Legs');
    const syncedRoutine = body.routines.find((r) => r.name === 'Push A');
    expect(syncedFolder?.deletedAt).toBeNull();
    expect(syncedRoutine).toMatchObject({
      folderId: syncedFolder?.id,
      name: 'Push A',
      notes: 'Heavy compound start',
      deletedAt: null,
    });
    const [ex1, ex2] = syncedRoutine!.exercises;
    expect(ex1?.supersetGroupId).toBeTruthy();
    expect(ex1?.supersetGroupId).toBe(ex2?.supersetGroupId);
    expect(ex1).toMatchObject({
      restTimerSeconds: 90,
      unitOverride: 'kg',
      notes: 'Pause on chest',
    });
    expect(ex1?.targetSets[0]).toMatchObject({
      setType: 'warmup',
      targetWeight: 60,
      targetReps: 10,
    });
  });
});
