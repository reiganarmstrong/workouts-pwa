import { expect, test, type Locator } from '@playwright/test';
import {
  bootstrapAdminAndReady,
  setNetworkOffline,
  startE2EServer,
  type E2EServer,
} from './helpers';

async function readSeconds(countdown: Locator): Promise<number> {
  const text = (await countdown.textContent())?.trim() ?? '';
  const match = /^(\d+):(\d{2})$/.exec(text);
  expect(match, `countdown text "${text}"`).not.toBeNull();
  return Number(match![1]) * 60 + Number(match![2]);
}

test.describe('Offline rest timer persistence E2E', () => {
  let server: E2EServer;

  test.beforeAll(async () => {
    server = await startE2EServer();
  });

  test.afterAll(async () => {
    await server?.stop();
  });

  test('keeps a rest timer started offline running with the right remaining time across a reload', async ({
    page,
    context,
  }) => {
    await bootstrapAdminAndReady(page, server.baseUrl);
    await setNetworkOffline(page, context, true);

    await page.getByRole('button', { name: 'Start empty workout' }).click();
    const sheet = page.getByTestId('active-workout-sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Add exercise' }).click();
    const picker = page.getByRole('dialog', { name: 'Add exercise' });
    await picker.getByLabel('Search exercise library').fill('Bench Press (Barbell)');
    await picker.getByRole('button', { name: /Bench Press \(Barbell\)/ }).first().click();
    await expect(picker).not.toBeVisible();

    // Default rest for a new exercise is 1:30
    const set1 = sheet.getByTestId('set-row-0-0');
    await set1.getByLabel(/Set 1 weight/).fill('135');
    await set1.getByLabel(/Set 1 reps/).fill('10');
    const beforeStart = Date.now();
    await set1.getByLabel('Complete set 1').click();
    const afterStart = Date.now();

    const countdown = page.getByTestId('rest-timer-countdown').first();
    await expect(countdown).toBeVisible();

    await page.waitForTimeout(3000);
    await page.reload();

    await expect(countdown).toBeVisible();
    const beforeRead = Date.now();
    const remaining = await readSeconds(countdown);
    const afterRead = Date.now();

    // Started with 90s; it must have kept counting through the reload, not reset or stopped.
    const lowest = 90 - (afterRead - beforeStart) / 1000 - 1;
    const highest = 90 - (beforeRead - afterStart) / 1000 + 1;
    expect(remaining).toBeGreaterThanOrEqual(Math.floor(lowest));
    expect(remaining).toBeLessThanOrEqual(Math.ceil(highest));
    expect(remaining).toBeLessThan(88);

    await expect
      .poll(async () => readSeconds(countdown), { timeout: 5_000 })
      .toBeLessThan(remaining);
  });
});
