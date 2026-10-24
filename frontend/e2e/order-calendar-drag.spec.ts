import { expect, test } from '@playwright/test';
import { login, skipReason } from './helpers';

/**
 * Moving a promise date by dragging it on the month grid.
 *
 * ### Why this cannot be a unit test
 *
 * The jsdom tests drive the drag with a stand-in `DataTransfer`, so they prove
 * the wiring and the guards but not the browser's own drag behaviour — whether a
 * `draggable` button actually starts a drag, whether `dragover` fires often
 * enough for the drop to be allowed, whether the drop lands on the cell the
 * pointer was over. Those are the parts that break in the real world, and only a
 * real browser answers them.
 *
 * ### It puts the job back
 *
 * The grid draws the shop's real board, so this test finds a job that is already
 * on screen, moves it one day, and moves it back before it finishes — the same
 * courtesy `order-edit-conflict.spec.ts` pays by creating its own row. It skips
 * rather than fails when the visible month happens to hold no jobs, because an
 * empty month is not a defect.
 *
 * NOT YET RUN, for the same reason as the other two specs: this suite needs
 * `E2E_BASE_URL`, `E2E_EMAIL` and `E2E_PASSWORD`, and refuses to default them so
 * that pointing it at the live shop stays a deliberate act.
 */

const reason = skipReason();
test.skip(reason !== null, reason ?? '');

test('a dragged job asks first, then moves and stays moved', async ({ page }) => {
  await login(page);
  await page.goto('/orders?layout=month');

  // The grid is the month's, so wait for it rather than for a network idle.
  const cells = page.locator('[data-date]');
  await expect(cells.first()).toBeVisible({ timeout: 30_000 });

  const chip = page.locator('button[draggable="true"]').first();
  if ((await chip.count()) === 0) {
    test.skip(true, 'no dated jobs in the visible month — nothing to drag');
  }

  const from = await chip.evaluate((element) => {
    const cell = element.closest('[data-date]');
    return cell?.getAttribute('data-date') ?? '';
  });
  expect(from, 'a chip must sit in a dated cell').not.toBe('');

  // The next day along, found by its key rather than by position, so the target is
  // unambiguous whatever the grid's layout is doing.
  const nextDay = new Date(`${from}T00:00:00Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const to = nextDay.toISOString().slice(0, 10);
  const target = page.locator(`[data-date="${to}"]`);

  await chip.dragTo(target);

  // The drop only proposes: the dialog names the job and both dates in full.
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Move this job?');
  await expect(dialog).toContainText('Currently due');

  await dialog.getByRole('button', { name: 'Move job' }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // It landed, and it stayed: the calendar re-reads the window after a write, so
  // this is the server's answer rather than an optimistic paint.
  await expect(page.locator(`[data-date="${to}"] button[draggable="true"]`).first()).toBeVisible({
    timeout: 30_000,
  });

  // Put it back, so the shop's board is left exactly as it was found.
  const moved = page.locator(`[data-date="${to}"] button[draggable="true"]`).first();
  await moved.dragTo(page.locator(`[data-date="${from}"]`));
  await page.getByRole('dialog').getByRole('button', { name: 'Move job' }).click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
});
