import { expect, test, type Locator, type Page } from '@playwright/test';
import { appOrigin, welcomeOrigin } from '../playwright.responsive.config';
import { customer, design, directoryUser, fixtureApi, insightHistoryRecord, item, order, transaction } from './fixtures';
import { buy12Get1FreeQuantity } from '../src/features/orders/utils/quantityDiscount';
import { formatOrderRef } from '../src/shared/lib/orderRef';

async function fitsWidth(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )).toBeLessThanOrEqual(1);
}

async function fitsViewport(page: Page, target: Locator) {
  await expect(target).toBeInViewport({ ratio: 0.99 });
  const bounds = await target.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
}

async function expectBulkErrorToast(page: Page, subject: string) {
  const toast = page.locator('[role="alert"][aria-live="assertive"]').filter({ hasText: subject });
  await expect(toast).toBeVisible();
  await expect(page.locator('main [role="alert"]').first()).toBeVisible();
}

async function openCustomOrderCheckout(page: Page) {
  const basket = page.locator('#pos-basket');
  await basket.getByRole('button', { name: 'Add customer, notes and due date', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Order Details' });
  await details.getByRole('textbox', { name: 'Customer name' }).fill('Mode Switch Customer');
  await details.getByLabel('Phone number').fill('09171234567');
  await details.getByLabel('Due date').fill('2026-12-15');
  await details.getByRole('button', { name: 'Close modal' }).click();
  await basket.getByRole('button', { name: 'Create Order' }).click();
  await expect(basket.getByRole('button', { name: 'Back to cart' })).toBeVisible();
}

async function fillCreateUserForm(dialog: Locator, email: string) {
  await dialog.getByRole('textbox', { name: /Staff identity/ }).fill('Avery Print Staff');
  await dialog.getByRole('textbox', { name: /Email/ }).fill(email);
  await dialog.getByRole('textbox', { name: /Phone/ }).fill('09171234567');
  await dialog.getByLabel(/Branch/).selectOption({ label: 'Balayan' });
  await expect(dialog.getByRole('textbox', { name: 'Position' })).toHaveCount(0);
  await dialog.locator('input[type="password"]').fill('AverySecure!2026');
}

async function chooseAndCropCreateUserPhoto(page: Page, dialog: Locator) {
  await dialog.getByRole('button', { name: 'Choose photo' }).click();
  await dialog.getByLabel('Choose a profile photo').setInputFiles({
    name: 'profile.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64'),
  });

  const cropDialog = page.getByRole('dialog', { name: 'Crop photo' });
  await expect(cropDialog.getByText('profile.png')).toBeVisible();
  await cropDialog.getByRole('button', { name: 'Apply' }).click();
  await expect(cropDialog).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Replace photo' })).toBeVisible();
}

async function mockCreateUserPhotoApi(page: Page, failFirstComplete = false) {
  const events: string[] = [];
  let createCalls = 0;
  let prepareCalls = 0;
  let completeCalls = 0;
  let photoMetadata: Record<string, unknown> | null = null;

  await page.route('**/api/v1/users', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    createCalls += 1;
    events.push('create');
    const payload = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 201, json: { data: {
      ...directoryUser,
      id: 'created-profile-user',
      name: payload.name,
      email: payload.email,
      phone: payload.phone,
      role: payload.role,
      branchId: payload.branchId,
      access: payload.access,
      imageUrl: null,
    } } });
  });

  await page.route('**/api/v1/users/created-profile-user/photo', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    prepareCalls += 1;
    events.push('photo-intent');
    photoMetadata = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 201, json: { data: {
      uploadUrl: `${appOrigin}/profile-photo-upload`,
      uploadTicket: `fixture-upload-${prepareCalls}`,
    } } });
  });

  await page.route(`${appOrigin}/profile-photo-upload`, async route => {
    if (route.request().method() !== 'PUT') return route.fallback();
    events.push('photo-bytes');
    return route.fulfill({ status: 200, body: '' });
  });

  await page.route('**/api/v1/users/created-profile-user/photo/complete', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    completeCalls += 1;
    events.push('photo-complete');
    if (failFirstComplete && completeCalls === 1) {
      return route.fulfill({ status: 503, json: { error: { message: 'Photo storage is temporarily unavailable.' } } });
    }
    return route.fulfill({ json: { data: {
      id: 'created-profile-user',
      imageUrl: `${appOrigin}/profile-photo.png`,
    } } });
  });

  return {
    events,
    getStats: () => ({ createCalls, prepareCalls, completeCalls, photoMetadata }),
  };
}

for (const width of [320, 390, 768, 1023, 1024, 1440]) {
  test('shell and stock list at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    await fixtureApi(page, 'admin');
    await page.goto('/inventory');

    const stock = page.getByRole('button', { name: item.name, exact: true });
    await expect(stock).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Inventory', level: 1 })).toBeVisible();
    await expect(page.locator('.app-page-toolbar')).toHaveCount(0);
    await expect(page.locator('header [role="status"]')).toBeVisible();
    await expect(page.getByRole('button', { name: width < 1024 ? 'Open navigation' : 'Collapse Sidebar' })).toBeVisible();
    await fitsWidth(page);
    if (width < 1024) {
      const trigger = page.getByRole('button', { name: 'Open navigation' });
      const touchTarget = await trigger.boundingBox();
      expect(touchTarget!.height).toBeGreaterThanOrEqual(44);
      expect(touchTarget!.width).toBeGreaterThanOrEqual(44);
      await expect(page.getByRole('navigation')).toHaveCount(0);
      await trigger.click();
      const drawer = page.getByRole('dialog', { name: 'Navigation' });
      const brand = drawer.locator('.app-sidebar-brand');
      await expect(brand.getByText('IC Printing Services', { exact: true })).toBeVisible();
      await expect(brand.getByText('(Balayan)', { exact: true })).toBeVisible();
      expect(await brand.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.flexDirection, style.alignItems, style.textAlign];
      })).toEqual(['column', 'center', 'center']);
      const close = drawer.getByRole('button', { name: 'Close navigation' });
      await expect(close).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(drawer.getByRole('link', { name: 'Settings' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(trigger).toBeFocused();
    } else {
      const brand = page.getByRole('complementary').locator('.app-sidebar-brand');
      await expect(brand.getByText('IC Printing Services', { exact: true })).toBeVisible();
      await expect(brand.getByText('(Balayan)', { exact: true })).toBeVisible();
      expect(await brand.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.flexDirection, style.alignItems, style.textAlign];
      })).toEqual(['column', 'center', 'center']);
      await expect(page.getByRole('navigation').getByRole('link', { name: 'Inventory' })).toBeVisible();
    }

    const bell = page.getByRole('button', { name: 'Notifications' });
    await bell.click();
    await fitsViewport(page, page.locator('#notification-trigger .app-header-panel'));
    await page.keyboard.press('Escape');
    await expect(bell).toBeFocused();
    const account = page.getByRole('button', { name: /Account menu/ });
    await account.click();
    await fitsViewport(page, page.locator('#user-profile-trigger .app-header-panel'));
  });
}

test('inventory item forms select existing UOMs and categories without management controls', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/inventory');
  await page.getByRole('button', { name: 'Add Stock' }).click();

  const itemDialog = page.getByRole('dialog', { name: 'Add New Item' });
  const uomSelector = itemDialog.getByLabel('Unit of Measure');
  const categorySelector = itemDialog.getByLabel('Category');
  await expect(uomSelector.locator('option', { hasText: 'Create a new UOM' })).toHaveCount(0);
  await expect(categorySelector.locator('option', { hasText: 'Create a new category' })).toHaveCount(0);
  await expect(itemDialog.getByRole('button', { name: 'Manage units of measure' })).toHaveCount(0);
  await expect(itemDialog.getByRole('button', { name: 'Manage inventory categories' })).toHaveCount(0);
  await uomSelector.selectOption('ream');
  await categorySelector.selectOption('Paper');
  await expect(uomSelector).toHaveValue('ream');
  await expect(categorySelector).toHaveValue('Paper');
  await expect(page.getByRole('dialog', { name: 'New UOM' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'New Category' })).toHaveCount(0);
  await fitsWidth(page);
});

test('inventory taxonomy settings tab and catalog pages are hidden', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');
  await page.goto('/settings');
  await expect(page.getByRole('tab', { name: 'Inventory', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Inventory catalogs' })).toHaveCount(0);

  for (const path of ['/uoms', '/inventory/categories']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add UOM' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add category' })).toHaveCount(0);
  }
});

for (const width of [320, 390]) {
  test('dashboard intake date labels do not overlap at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    await fixtureApi(page, 'admin');
    await page.goto('/dashboard');
    const labels = page.getByRole('application').last().locator('text').filter({ hasText: /^(Oct|Nov) \d+$/ });
    await expect(labels.first()).toBeVisible();
    const positions = await labels.evaluateAll(elements => elements.map(element => {
      const box = element.getBoundingClientRect();
      return { x: box.x, width: box.width, text: element.textContent };
    }));
    expect(positions.length).toBeGreaterThan(0);
    for (let index = 1; index < positions.length; index++) {
      expect(positions[index - 1].x + positions[index - 1].width).toBeLessThanOrEqual(positions[index].x + 1);
    }
    await fitsWidth(page);
  });
}

for (const width of [320, 390]) {
  test('mobile calendar day cells stay large enough to tap at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await fixtureApi(page, 'staff');
    await page.goto('/orders?layout=month&cursor=2026-11-06');
    const days = page.getByRole('button', { name: /November 2026, \d+ (order|orders)/ });
    await expect(days.first()).toBeVisible();
    const firstDay = await days.first().boundingBox();
    expect(firstDay).not.toBeNull();
    expect(firstDay!.height).toBeGreaterThanOrEqual(44);
    expect(firstDay!.width).toBeGreaterThanOrEqual(44);
    await fitsWidth(page);

    await page.getByRole('button', { name: 'Sunday, 8 November 2026, 1 order', exact: true }).click();
    const populatedDay = page.getByRole('dialog', { name: /November 2026/ });
    await expect(populatedDay.getByText(order.customer, { exact: true })).toBeVisible();
    await fitsViewport(page, populatedDay.locator('.surface-modal'));
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Monday, 9 November 2026, 0 orders', exact: true }).click();
    const emptyDay = page.getByRole('dialog', { name: /November 2026/ });
    await expect(emptyDay.getByText('No orders here.', { exact: true })).toBeVisible();
    await fitsViewport(page, emptyDay.locator('.surface-modal'));
  });
}

test("Custom Orders calendar fills today's date circle in both themes", async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-06T12:00:00'));
  await fixtureApi(page, 'admin');

  for (const layout of ['month', 'week']) {
    await page.goto(`/orders?view=custom&layout=${layout}&cursor=2026-11-06`);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      const currentDay = page.locator('[aria-current="date"]:visible');
      await expect(currentDay).toHaveCount(1);
      const number = currentDay.getByText('6', { exact: true });
      await expect(number).toBeVisible();
      const { width: diameter, height } = (await number.boundingBox())!;
      expect(diameter).toBe(height);
      expect(await number.evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThanOrEqual(diameter / 2);

      await page.emulateMedia({ colorScheme: 'light' });
      await expect(number).toHaveCSS('background-color', 'rgb(0, 0, 0)');
      await expect(number).toHaveCSS('color', 'rgb(255, 255, 255)');
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(number).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(number).toHaveCSS('color', 'rgb(0, 0, 0)');
    }
  }
});

test('calendar month jump focuses the current month and restores its title trigger', async ({ page }) => {
  await fixtureApi(page, 'staff');

  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/orders?layout=month&cursor=2026-11-06');
    const trigger = page.getByRole('button', { name: /November 2026.*jump to a month/i });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Jump to a month' });
    const currentMonth = dialog.getByRole('button', { name: 'November 2026', exact: true });
    await expect(currentMonth).toBeFocused();
    await expect(currentMonth).toHaveAttribute('aria-current', 'true');
    const bounds = await dialog.locator('.surface-modal').boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await fitsWidth(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  }
});

test.describe('touch workflows', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

  test('staff cannot access Inventory and can open an order without hover', async ({ page }) => {
    await fixtureApi(page, 'staff');
    await page.goto('/inventory');
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Orders', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Open navigation' }).tap();
    const navigation = page.getByRole('dialog', { name: 'Navigation' });
    await expect(navigation.getByRole('link', { name: 'Inventory', exact: true })).toHaveCount(0);
    await expect(navigation.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await navigation.getByRole('link', { name: 'Orders', exact: true }).tap();
    await expect(navigation).toBeHidden();
    const customer = page.getByRole('button', { name: order.customer, exact: true });
    await expect(customer).toBeVisible();
    const selected = page.getByRole('checkbox', { name: 'Select order ' + order.id });
    await selected.check();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(selected).toBeChecked();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await customer.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await fitsWidth(page);
  });

  test('calendar opens the day and saves a new promise date by touch', async ({ page }) => {
    await fixtureApi(page, 'staff');
    await page.goto('/orders?layout=month&cursor=2026-11-06');
    await page.getByRole('button', { name: /8 November 2026, 1 order/ }).tap();
    const dayDialog = page.getByRole('dialog');
    await expect(dayDialog.getByRole('button', { name: new RegExp(order.customer) }).first()).toBeFocused();
    await page.getByRole('button', { name: 'Move ' + order.customer + ' to another day' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Move this job?' });
    const field = dialog.getByRole('textbox', { name: 'New promise date' });
    await expect(field).toBeVisible();
    await field.press('ArrowDown');
    await expect(dialog.getByRole('gridcell', { name: '2026-11-08', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog.getByRole('grid')).toBeHidden();
    await field.tap();
    await dialog.getByRole('gridcell', { name: '2026-11-09', exact: true }).tap();
    const [save] = await Promise.all([
      page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith('/orders/' + order.id)),
      dialog.getByRole('button', { name: 'Move job' }).tap(),
    ]);
    expect(save.postDataJSON().dueDate).toBe('2026-11-09');
    await expect(page.getByRole('button', { name: /9 November 2026, 1 order/ })).toBeVisible();

    await page.getByRole('button', { name: /10 November 2026, 0 orders/ }).tap();
    const emptyDayDialog = page.getByRole('dialog');
    await expect(emptyDayDialog.getByRole('button', { name: 'Close modal' })).toBeFocused();
  });

  test('POS shows the configured VAT rate without allowing cart-level changes', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'staff');
    await page.route('**/api/v1/branding/current', route => route.fulfill({ json: { data: {
      businessName: 'IC Printing Services', address: 'Balayan', vatRate: 10,
      currencySymbol: '₱', logoUrl: null,
      quantityDiscountTiers: [
        { minQuantity: 6, maxQuantity: 10, percent: 5 },
        { minQuantity: 11, maxQuantity: 20, percent: 8 },
        { minQuantity: 21, maxQuantity: 50, percent: 10 },
        { minQuantity: 51, maxQuantity: 100, percent: 15 },
      ],
      buyXGetOneThreshold: 12,
    } } }));
    await page.goto('/pos');
    const catalogView = page.getByRole('button', { name: 'Catalog view' });
    await catalogView.click();
    await page.getByRole('menuitemradio', { name: 'Image View' }).click();
    await page.getByRole('button', { name: new RegExp(item.name) }).click();
    const basket = page.locator('#pos-basket');
    await basket.getByRole('button', { name: 'Details' }).click();
    await expect(basket.getByText('VAT rate (%)')).toBeVisible();
    await expect(basket.getByText('10%', { exact: true })).toBeVisible();
    await expect(basket.getByText('VAT (10%)', { exact: true })).toBeVisible();
    await expect(basket.getByRole('spinbutton', { name: 'VAT rate' })).toHaveCount(0);
  });

  test('POS keeps its basket across rotation, resize and explicit draft restore', async ({ page }) => {
    await fixtureApi(page, 'staff');
    await page.goto('/pos');
    const catalogView = page.getByRole('button', { name: 'Catalog view' });
    await expect(catalogView).toHaveText('List View');
    await catalogView.tap();
    await page.getByRole('menuitemradio', { name: 'Image View' }).tap();
    await expect(catalogView).toHaveText('Image View');
    await page.getByRole('button', { name: new RegExp(item.name) }).tap();
    const review = page.getByRole('button', { name: /Review basket.*(?:1 item|12 items)/ });
    await review.tap();
    const basket = page.locator('#pos-basket');
    await expect(basket).toBeFocused();
    await page.setViewportSize({ width: 844, height: 390 });
    const checkout = basket.getByRole('button', { name: 'Quick Pay' });
    await checkout.scrollIntoViewIfNeeded();
    const action = await checkout.boundingBox();
    const footer = await page.getByRole('button', { name: /Back to catalog.*1 item/ }).boundingBox();
    expect(action!.y + action!.height).toBeLessThanOrEqual(footer!.y + 1);
    await fitsWidth(page);

    await page.setViewportSize({ width: 1279, height: 850 });
    await expect(page.getByRole('button', { name: /Back to catalog.*1 item/ })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 850 });
    await expect(page.getByRole('button', { name: /Back to catalog/ })).toBeHidden();
    await expect(basket.getByText(item.name, { exact: true })).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Search catalog' }).or(page.getByRole('textbox', { name: 'Search catalog' }))).toBeVisible();

    // Model a saved retail basket from before free units were removed.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((entry) => entry.startsWith('printsync:pos-draft:v1:'));
      if (!key) throw new Error('No retail draft was saved');
      const entry = JSON.parse(localStorage.getItem(key)!);
      entry.draft.cart[0] = { ...entry.draft.cart[0], qty: 12, buy12Get1Enabled: true, lineDiscount: 250 };
      localStorage.setItem(key, JSON.stringify(entry));
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const restore = page.getByRole('dialog', { name: 'Restore unfinished sale?' });
    await expect(restore).toBeVisible();
    await restore.getByRole('button', { name: 'Restore draft' }).tap();
    await expect(review).toBeVisible();
    await expect(catalogView).toHaveText('Image View');
    await review.tap();
    await expect(basket).toContainText('₱3000.00');
    await expect(basket).not.toContainText('free');
  });

  test('Retail POS checks out and prints without a payment method, including after refusal', async ({ page }) => {
    await fixtureApi(page, 'staff');
    await page.addInitScript(() => localStorage.setItem('printsync:last-payment-method', 'Card'));
    const attempts: unknown[] = [];
    await page.route('**/api/v1/payments/transactions', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const payload = route.request().postDataJSON();
      attempts.push(payload);
      expect(payload.paymentMethod).toBe('Cash');
      expect(payload.paymentAmount).toBe(payload.total);
      if (attempts.length === 1) {
        return route.fulfill({ status: 409, json: { error: { message: 'The payment was declined.' } } });
      }
      return route.fulfill({ json: { data: {
        id: 'fixture-payment', status: 'completed', items: payload.items,
        subtotal: payload.subtotal, discount: payload.discount, tax: payload.tax,
        total: payload.total, paymentMethod: payload.paymentMethod,
        paymentAmount: payload.paymentAmount, customer: payload.customer ?? '',
        date: '2026-11-07T04:00:00.000Z',
      } } });
    });
    await page.goto('/pos');
    await page.getByRole('button', { name: new RegExp(item.name) }).tap();
    await page.getByRole('button', { name: /Review basket.*1 item/ }).tap();
    const panel = page.locator('#pos-basket');
    await panel.getByRole('button', { name: 'Quick Pay' }).tap();
    const confirm = panel.getByRole('button', { name: 'Confirm & Pay' });
    const tendered = panel.getByRole('spinbutton', { name: 'Amount tendered' });
    await expect(panel.getByText('Payment method', { exact: true })).toHaveCount(0);
    await expect(panel.getByRole('radio', { name: /^(Cash|Card)$/ })).toHaveCount(0);
    await expect(panel.getByText('Grand Total', { exact: true })).toBeVisible();
    await expect(panel.getByText('Paid Amount', { exact: true })).toBeVisible();
    await expect(panel.getByText('Change', { exact: true })).toBeVisible();
    await tendered.fill('0');
    await expect(panel.getByText('Remaining', { exact: true })).toBeVisible();
    await expect(confirm).toBeDisabled();
    await tendered.fill('1000');
    await expect(panel.getByText('Change', { exact: true })).toBeVisible();
    await confirm.tap();
    await expect(panel.getByRole('alert')).toContainText('The payment was declined.');
    await expect(panel.getByText(new RegExp(item.name))).toBeVisible();
    await expect(confirm).toBeEnabled();
    await confirm.tap();
    await expect(panel.getByRole('heading', { level: 2, name: 'Transaction Successful' })).toBeVisible();
    await expect(panel.getByRole('status').getByRole('heading', { level: 2, name: 'Transaction Successful' })).toBeVisible();
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    await panel.getByRole('button', { name: 'Print Receipt' }).tap();
    const receipt = page.getByRole('dialog', { name: 'Receipt' }).locator('#receipt-content');
    await expect(receipt.getByText('Amount Paid', { exact: true })).toBeVisible();
    await expect(receipt).not.toContainText(/Paid via|\b(?:Cash|Card)\b/i);
  });

  test('POS reconciles a committed sale after its payment response is lost', async ({ page }) => {
    await fixtureApi(page, 'staff');
    let attempt: Record<string, unknown> | null = null;
    let paymentPosts = 0;
    await page.route('**/api/v1/payments/transactions', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      paymentPosts += 1;
      attempt = route.request().postDataJSON();
      return route.fulfill({ status: 503, json: { error: { message: 'The connection was interrupted.' } } });
    });
    await page.route('**/api/v1/payments/transactions/by-key/**', async route => {
      const payload = attempt;
      if (!payload) return route.fulfill({ status: 404, json: { error: { message: 'Attempt not found.' } } });
      return route.fulfill({ json: { data: {
        id: 'fixture-reconciled-payment', status: 'completed',
        items: payload.items, subtotal: payload.subtotal, discount: payload.discount,
        tax: payload.tax, total: payload.total, paymentMethod: payload.paymentMethod,
        paymentAmount: payload.paymentAmount, customer: payload.customer ?? '',
        date: '2026-11-07T04:00:00.000Z',
      } } });
    });
    await page.goto('/pos');
    await page.getByRole('button', { name: new RegExp(item.name) }).tap();
    await page.getByRole('button', { name: /Review basket.*1 item/ }).tap();
    const panel = page.locator('#pos-basket');
    await panel.getByRole('button', { name: 'Quick Pay' }).tap();
    await panel.getByRole('button', { name: 'Confirm & Pay' }).tap();
    await expect(panel.getByRole('heading', { name: 'Transaction Successful' })).toBeVisible();
    await expect(panel.getByText(/earlier attempt did go through\. Do not ring it up again\./)).toBeVisible();
    expect(paymentPosts).toBe(1);
  });

  test('POS preserves a pending legacy Card checkout across an upgrade and reload', async ({ page }) => {
    await fixtureApi(page, 'staff');
    const attempts: Array<Record<string, unknown>> = [];
    await page.route('**/api/v1/payments/transactions', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const payload = route.request().postDataJSON();
      attempts.push(payload);
      if (attempts.length === 1) {
        return route.fulfill({ status: 503, json: { error: { message: 'The connection was interrupted.' } } });
      }
      return route.fulfill({ json: { data: {
        id: 'fixture-retried-payment', status: 'completed', items: payload.items,
        subtotal: payload.subtotal, discount: payload.discount, tax: payload.tax,
        total: payload.total, paymentMethod: payload.paymentMethod,
        paymentAmount: payload.paymentAmount, customer: payload.customer ?? '',
        date: '2026-11-07T04:00:00.000Z',
      } } });
    });
    await page.route('**/api/v1/payments/transactions/by-key/**', route => route.fulfill({ json: { data: null } }));
    await page.goto('/pos');
    await page.getByRole('button', { name: new RegExp(item.name) }).tap();
    await page.getByRole('button', { name: /Review basket.*1 item/ }).tap();
    const panel = page.locator('#pos-basket');
    await panel.getByRole('button', { name: 'Quick Pay' }).tap();
    const confirm = panel.getByRole('button', { name: 'Confirm & Pay' });
    await confirm.tap();
    await expect(panel.getByRole('alert')).toContainText('Could not confirm');
    await expect(panel.getByRole('alert')).toContainText('retry the same checkout only');
    await expect(confirm).toBeEnabled();
    await page.getByRole('button', { name: /Back to catalog/ }).tap();
    await expect(page.getByRole('radio', { name: 'Custom' })).toBeDisabled();
    await page.getByRole('button', { name: /Review basket.*1 item/ }).tap();
    await expect(panel.getByRole('alert')).toContainText('retry the same checkout only');

    // Simulate a pending attempt written by the pre-upgrade checkout.
    const legacyRequest = { ...attempts[0], paymentMethod: 'Card' };
    await page.evaluate((idempotencyKey) => {
      const storageKey = Object.keys(localStorage).find(key => key.startsWith('printsync:pos-attempt:v1:'));
      if (!storageKey) throw new Error('No pending checkout was saved');
      const saved = JSON.parse(localStorage.getItem(storageKey)!);
      if (saved.key !== idempotencyKey || !saved.pending) throw new Error('Unexpected saved checkout');
      saved.payload.paymentMethod = 'Card';
      localStorage.setItem(storageKey, JSON.stringify(saved));
    }, attempts[0]!.idempotencyKey);
    await page.reload();
    await page.getByRole('dialog', { name: 'Restore unfinished sale?' }).getByRole('button', { name: 'Restore draft' }).tap();
    await page.getByRole('button', { name: /Review basket.*1 item/ }).tap();
    await panel.getByRole('button', { name: 'Quick Pay' }).tap();
    await expect(panel.getByRole('radio', { name: /^(Cash|Card)$/ })).toHaveCount(0);
    await confirm.tap();
    await expect(panel.getByRole('heading', { name: 'Transaction Successful' })).toBeVisible();
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(legacyRequest);
  });

  test('POS flags the short-stock item and refreshes the catalogue after refusal', async ({ page }) => {
    await fixtureApi(page, 'staff');
    let catalogueReads = 0;
    await page.route('**/api/v1/inventory*', async route => {
      if (route.request().method() === 'GET') catalogueReads += 1;
      return route.fallback();
    });
    await page.route('**/api/v1/payments/transactions', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      return route.fulfill({ status: 409, json: { error: {
        code: 'INSUFFICIENT_STOCK',
        message: 'Insufficient stock for this sale.',
        details: { itemId: item.id, itemName: item.name, available: 1, requested: 2 },
      } } });
    });
    await page.goto('/pos');
    await page.getByRole('button', { name: new RegExp(item.name) }).tap();
    await page.getByRole('button', { name: /Review basket.*1 item/ }).tap();
    const panel = page.locator('#pos-basket');
    await panel.getByRole('button', { name: 'Quick Pay' }).tap();
    const beforeCheckout = catalogueReads;
    await panel.getByRole('button', { name: 'Confirm & Pay' }).tap();
    const stockWarning = panel.getByRole('alert').filter({ hasText: 'Only 1 left in stock' });
    await expect(stockWarning).toContainText('2 requested');
    await expect(panel.locator('span.text-ink-red-8').filter({ hasText: item.name })).toBeVisible();
    await expect.poll(() => catalogueReads).toBeGreaterThan(beforeCheckout);
  });

  test('POS finds customers beyond the first page and protects linked contacts', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'staff');
    await page.route('**/api/v1/customers?*', async (route) => {
      const pageNumber = Number(new URL(route.request().url()).searchParams.get('page'));
      const customers = pageNumber === 1
        ? Array.from({ length: 100 }, (_, index) => ({ id: `customer-${index}`, name: `Customer ${index}`, phone: '', email: '', notes: '', updatedAt: '' }))
        : [{ id: 'customer-101', name: 'Pat Santos', phone: '09123456789', email: 'pat@example.test', notes: '', updatedAt: '' }];
      await route.fulfill({ json: { data: { data: customers, page: pageNumber, limit: 100, total: 101 } } });
    });
    await page.goto('/pos');
    await page.getByRole('radio', { name: 'Custom' }).click();
    await page.getByRole('button', { name: 'Add customer, notes and due date', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Order Details' });
    const name = dialog.getByRole('textbox', { name: 'Customer name' });
    await expect(name).toBeEnabled();
    await name.fill('Pat Santos');
    await page.getByRole('button', { name: /Pat Santos/ }).click();
    const phone = dialog.getByLabel('Phone number');
    const email = dialog.getByLabel('Email address');
    await expect(phone).toHaveValue('09123456789');
    await expect(email).toHaveValue('pat@example.test');
    await expect(phone).toHaveAttribute('readonly', '');
    await expect(email).toHaveAttribute('readonly', '');
    await name.fill('Another customer');
    await expect(phone).toBeEditable();
    await expect(phone).toHaveValue('');
    await phone.fill('09abc123456789123');
    await expect(phone).toHaveValue('09123456789');
    await email.fill('new@example.test');
    await name.fill('Another customer revised');
    await expect(phone).toHaveValue('09123456789');
    await expect(email).toHaveValue('new@example.test');
  });

  test('retail checkout omits customer details and custom order details restore focus', async ({ page }) => {
    await fixtureApi(page, 'staff');
    await page.setViewportSize({ width: 320, height: 850 });
    await page.goto('/pos');
    await expect(page.getByRole('button', { name: 'Add customer (Optional)', exact: true })).toHaveCount(0);
    await page.getByRole('radio', { name: 'Custom' }).click();
    await page.getByRole('button', { name: new RegExp(item.name) }).click();
    await page.getByRole('button', { name: /Review basket/ }).click();

    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      const trigger = page.getByRole('button', { name: 'Add customer, notes and due date', exact: true });
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: 'Order Details' });
      const customerField = dialog.getByRole('textbox', { name: 'Customer name' });
      await expect(customerField).toBeFocused();
      const bounds = await dialog.locator('.surface-modal').boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
      await fitsWidth(page);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
  });

  test('POS design selector focuses the first template and restores the cart trigger', async ({ page }) => {
    await fixtureApi(page, 'staff', 'with-rows');
    await page.setViewportSize({ width: 320, height: 850 });
    await page.goto('/pos');
    await page.getByRole('radio', { name: 'Custom' }).click();
    await page.getByRole('button', { name: new RegExp(item.name) }).click();
    await page.getByRole('button', { name: /Review basket/ }).click();

    for (const width of [320, 768, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      const trigger = page.getByRole('button', { name: 'Select design', exact: true });
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: 'Select Design Template' });
      const firstTemplate = dialog.getByRole('button', { name: new RegExp(design.name) });
      await expect(firstTemplate).toBeFocused();
      const bounds = await dialog.locator('.surface-modal').boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
      await fitsWidth(page);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
  });

  test('POS manager uploads a design from the selector, previews it, and selects it', async ({ page }) => {
    const fixture = await fixtureApi(page, 'admin');
    await page.setViewportSize({ width: 320, height: 850 });
    await page.goto('/pos');
    await page.getByRole('radio', { name: 'Custom' }).click();
    await page.getByRole('button', { name: new RegExp(item.name) }).click();
    await page.getByRole('button', { name: /Review basket/ }).click();

    await page.getByRole('button', { name: 'Select design', exact: true }).click();
    const selector = page.getByRole('dialog', { name: 'Select Design Template' });
    await selector.getByRole('button', { name: 'Add Design' }).click();
    const addDialog = page.getByRole('dialog', { name: 'Add Design' });
    await addDialog.getByRole('textbox', { name: 'Design Name' }).fill('Blue Snowflake');
    await addDialog.getByRole('combobox', { name: 'Category' }).selectOption('Graphic');
    await addDialog.getByRole('combobox', { name: 'Month' }).selectOption('12');

    const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ZkAAAAASUVORK5CYII=', 'base64');
    await addDialog.getByLabel('Design Image').setInputFiles({ name: 'blue-snowflake.png', mimeType: 'image/png', buffer: imageBytes });
    const preview = addDialog.getByRole('img', { name: 'Blue Snowflake' });
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(1);
    await expect(preview).toHaveAttribute('src', /^blob:/);

    await addDialog.getByRole('button', { name: 'Upload and Select' }).click();
    await expect(addDialog).toBeHidden();
    await expect(page.locator('#pos-basket').getByRole('button', { name: 'Blue Snowflake', exact: true })).toBeVisible();

    const uploadState = fixture.getDesignUploadState();
    expect(uploadState.metadata).toEqual({ fileName: 'blue-snowflake.png', contentType: 'image/png', sizeBytes: imageBytes.byteLength });
    expect(uploadState.uploadedBytes).toBe(imageBytes.byteLength);
    expect(uploadState.createdDesign).toMatchObject({
      name: 'Blue Snowflake',
      category: 'Graphic',
      month: 12,
      imageUrl: 'https://fixtures.invalid/uploaded-design.png',
      assetType: 'image/png',
      assetSizeBytes: imageBytes.byteLength,
    });
  });

  test('POS DTF and sublimation printing charges calculate from size and quantity', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'staff');
    await page.goto('/pos');
    await page.getByRole('radio', { name: 'Custom' }).click();
    await page.getByRole('button', { name: new RegExp(item.name) }).click();
    const basket = page.locator('#pos-basket');
    await expect(basket.getByRole('button', { name: item.name, exact: true })).toBeVisible();
    await basket.getByRole('button', { name: item.name, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: item.name });
    const printType = dialog.getByRole('combobox', { name: `Print type for ${item.name}` });
    const frontSize = dialog.getByRole('combobox', { name: `Front print size for ${item.name}` });
    const printSides = dialog.getByRole('combobox', { name: `Print sides for ${item.name}` });
    const backSize = dialog.getByRole('combobox', { name: `Back print size for ${item.name}` });
    const printingCost = dialog.getByRole('spinbutton', { name: `Printing cost for ${item.name}` });

    await printType.selectOption('dtf');
    await expect(frontSize).toHaveValue('4x4');
    await expect(printSides).toHaveValue('front-only');
    await expect(backSize).toBeDisabled();
    await expect(printingCost).toHaveValue('60');
    await expect(frontSize.locator('option')).toHaveCount(8);
    await expect(frontSize.locator('option[value="2x2"]')).toContainText('₱40');
    await expect(frontSize.locator('option[value="5x5"]')).toContainText('₱75');
    await expect(frontSize.locator('option[value="10x12"]')).toContainText('₱190');

    await dialog.getByRole('button', { name: `Increase ${item.name}` }).click();
    await expect(printingCost).toHaveValue('120');
    await frontSize.selectOption('a3');
    await expect(printingCost).toHaveValue('440');

    await printSides.selectOption('front-back');
    await expect(backSize).toBeEnabled();
    await expect(backSize).toHaveValue('a4');
    await expect(backSize.locator('option')).toHaveCount(9);
    await expect(printingCost).toHaveValue('760');
    await backSize.selectOption('10x12');
    await expect(printingCost).toHaveValue('820');
    await backSize.selectOption('12x16');
    await expect(printingCost).toHaveValue('1080');

    await printType.selectOption('sublimation');
    await expect(dialog.getByText('Full sublimation · ₱250.00 per garment; garment price is separate.')).toBeVisible();
    await expect(printingCost).toHaveValue('500');
    await printingCost.fill('999.66');
    await expect(printingCost).toHaveValue('999.66');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(basket.getByRole('button', { name: 'Hide details', exact: true })).toBeVisible();
    await expect(basket.getByText('+₱999.66', { exact: true })).toBeVisible();
  });

  test('POS customer-supplied apparel quantity can be stepped and typed while printing charges scale', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'staff');
    await page.route('**/api/v1/branding/current', route => route.fulfill({ json: { data: {
      businessName: 'IC Printing Services - Balayan', address: 'Balayan', logoUrl: null,
      vatRate: 0, currencySymbol: '₱',
      quantityDiscountTiers: [{ minQuantity: 1, maxQuantity: 10, percent: 5 }],
      buyXGetOneThreshold: 12,
    } } }));
    await page.goto('/pos');
    await page.getByRole('radio', { name: 'Custom' }).click();

    const basket = page.locator('#pos-basket');
    const orderDetails = basket.getByRole('button', { name: 'Add customer, notes and due date', exact: true });
    const addApparel = basket.getByRole('button', { name: 'Add customer-supplied apparel', exact: true });
    const orderDetailsBounds = (await orderDetails.boundingBox())!;
    const addApparelBounds = (await addApparel.boundingBox())!;
    expect(addApparelBounds.y).toBeGreaterThan(orderDetailsBounds.y + orderDetailsBounds.height);
    await addApparel.click();
    const addDialog = page.getByRole('dialog', { name: 'Customer-supplied apparel' });
    await expect(addDialog.getByRole('textbox', { name: 'Garment name' })).toBeVisible();
    await expect(addDialog.getByText('Garment description', { exact: true })).toHaveCount(0);
    await addDialog.getByRole('textbox', { name: 'Garment name' }).fill('Customer polo');
    await addDialog.getByRole('button', { name: 'Add apparel' }).click();

    await expect(basket.getByText('Customer supplied', { exact: true })).toBeVisible();
    await expect(basket.getByText('Customer supplied · printing only', { exact: true })).toHaveCount(0);
    await basket.getByRole('button', { name: 'Customer polo', exact: true }).click();
    const details = page.getByRole('dialog', { name: 'Customer polo' });
    await expect(details.getByText('None', { exact: true })).toHaveCount(0);
    await expect(details.locator('img')).toHaveCount(0);
    await expect(details.locator('.flex.flex-col.gap-3').getByRole('heading', { name: 'Customer polo', exact: true })).toHaveCount(0);
    await expect(details.getByText(/Rate \(/)).toHaveCount(0);
    await expect(details.getByRole('spinbutton', { name: 'Rate for Customer polo' })).toHaveCount(0);
    await expect(details.getByRole('checkbox', { name: 'Apply Buy 12, Get 1 free to Customer polo' })).toHaveCount(0);
    await expect(details.getByRole('checkbox', { name: 'Apply quantity discount to Customer polo' })).toHaveCount(0);
    await expect(details.getByText('Buy 12, Get 1 free', { exact: true })).toHaveCount(0);
    await expect(details.getByText('Apply quantity discount', { exact: true })).toHaveCount(0);
    await details.getByRole('combobox', { name: 'Print type for Customer polo' }).selectOption('sublimation');
    const printingCost = details.getByRole('spinbutton', { name: 'Printing cost for Customer polo' });
    await expect(printingCost).toHaveValue('250');
    await expect(details.getByLabel('Line total for Customer polo')).toHaveText('₱250.00');

    await details.getByRole('button', { name: 'Increase Customer polo' }).click();
    await expect(details.getByRole('button', { name: 'Quantity for Customer polo: 2. Click to type a value.' })).toBeVisible();
    await expect(printingCost).toHaveValue('500');
    await expect(details.getByLabel('Line total for Customer polo')).toHaveText('₱500.00');

    await details.getByRole('button', { name: 'Quantity for Customer polo: 2. Click to type a value.' }).click();
    const quantity = details.getByRole('spinbutton', { name: 'Quantity for Customer polo' });
    await quantity.fill('4');
    await quantity.press('Enter');
    await expect(printingCost).toHaveValue('1000');
    await expect(details.getByLabel('Line total for Customer polo')).toHaveText('₱1000.00');

    await page.keyboard.press('Escape');
    await expect(basket.getByLabel('Line total for Customer polo')).toHaveText('₱1000.00');
    await basket.getByRole('button', { name: 'Increase Customer polo' }).click();
    await expect(basket.getByLabel('Line total for Customer polo')).toHaveText('₱1250.00');
    await basket.getByRole('button', { name: 'Customer polo', exact: true }).click();
    const reopenedDetails = page.getByRole('dialog', { name: 'Customer polo' });
    await expect(reopenedDetails.getByRole('button', { name: 'Quantity for Customer polo: 5. Click to type a value.' })).toBeVisible();
    await expect(reopenedDetails.getByRole('spinbutton', { name: 'Printing cost for Customer polo' })).toHaveValue('1250');
    await expect(reopenedDetails.getByLabel('Line total for Customer polo')).toHaveText('₱1250.00');
  });

  test('POS item details opens on a safe quantity control and restores its cart trigger', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await fixtureApi(page, 'staff');
    await page.goto('/pos');
    await page.getByRole('button', { name: new RegExp(item.name) }).tap();
    await page.getByRole('button', { name: /Review basket.*1 item/ }).tap();

    const basket = page.locator('#pos-basket');
    const trigger = basket.getByRole('button', { name: item.name, exact: true });
    await expect(trigger).toBeVisible();
    await trigger.tap();

    const dialog = page.getByRole('dialog', { name: item.name });
    await expect(dialog.getByRole('heading', { name: item.name, exact: true })).toHaveCount(1);
    await expect(dialog.getByText('None', { exact: true })).toHaveCount(0);
    const quantity = dialog.getByRole('button', { name: `Quantity for ${item.name}: 1. Click to type a value.` });
    await expect(quantity).toBeFocused();
    await fitsWidth(page);

    const increase = dialog.getByRole('button', { name: `Increase ${item.name}` });
    await page.keyboard.press('Tab');
    await expect(increase).toBeFocused();
    expect(await increase.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe('none');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('retail POS no longer offers Buy X, Get 1 free and checks out only the paid quantity', async ({ page }) => {
    expect(buy12Get1FreeQuantity(12)).toBe(1);
    expect(buy12Get1FreeQuantity(24)).toBe(2);
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'staff');
    await page.route('**/api/v1/branding/current', route => route.fulfill({ json: { data: {
      businessName: 'IC Printing Services - Balayan', address: 'Balayan', logoUrl: null,
      vatRate: 0, currencySymbol: '$',
      quantityDiscountTiers: [{ minQuantity: 6, maxQuantity: 10, percent: 5 }],
      buyXGetOneThreshold: 6,
    } } }));
    let checkoutPayload: Record<string, any> | undefined;
    await page.route('**/api/v1/payments/transactions', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const payload = route.request().postDataJSON();
      checkoutPayload = payload;
      return route.fulfill({ json: { data: {
        id: 'fixture-bogo-sale', status: 'completed', items: payload.items,
        subtotal: payload.subtotal, discount: payload.discount,
        tax: payload.tax, total: payload.total,
        paymentMethod: payload.paymentMethod, paymentAmount: payload.paymentAmount,
        customer: '', date: '2026-11-07T04:00:00.000Z',
      } } });
    });
    await page.goto('/pos');
    await page.getByRole('button', { name: new RegExp(item.name) }).click();
    const basket = page.locator('#pos-basket');
    for (let quantity = 1; quantity < 6; quantity += 1) {
      await basket.getByRole('button', { name: `Increase ${item.name}` }).click();
    }
    await basket.getByRole('button', { name: item.name, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: item.name });
    await expect(dialog.getByRole('checkbox', { name: `Apply Buy 12, Get 1 free to ${item.name}` })).toHaveCount(0);
    await expect(dialog.getByText('Buy 12, Get 1 free', { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('checkbox', { name: `Apply quantity discount to ${item.name}` })).toHaveCount(0);
    await expect(dialog.getByRole('spinbutton', { name: `Discount for ${item.name}` })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(basket.getByLabel('1 free')).toHaveCount(0);
    await basket.getByRole('button', { name: 'Quick Pay' }).click();
    await expect(basket).toContainText('₱');
    await expect(basket).not.toContainText('$');
    await expect(basket).toContainText(`6x ${item.name}`);
    await expect(basket).not.toContainText('free');
    await page.locator('#pos-basket').getByRole('button', { name: 'Confirm & Pay' }).click();
    await expect(page.locator('#pos-basket').getByRole('heading', { level: 2, name: 'Transaction Successful' })).toBeVisible();
    expect(checkoutPayload?.items).toEqual([expect.objectContaining({ quantity: 6, lineDiscount: 0 })]);
    expect(checkoutPayload?.subtotal).toBe(1500);
    expect(checkoutPayload?.discount).toBe(75);
  });

  test('custom POS keeps Buy X, Get 1 free on custom order lines', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'staff');
    await page.goto('/pos');
    await page.getByRole('radio', { name: 'Custom' }).click();
    await page.getByRole('button', { name: new RegExp(item.name) }).click();
    const basket = page.locator('#pos-basket');
    await expect(basket.getByRole('button', { name: item.name, exact: true })).toBeVisible();
    for (let quantity = 1; quantity < 12; quantity += 1) {
      await basket.getByRole('button', { name: `Increase ${item.name}` }).click();
    }
    await basket.getByRole('button', { name: item.name, exact: true }).click();
    const details = page.getByRole('dialog', { name: item.name });
    await expect(details.getByRole('checkbox', { name: `Apply Buy 12, Get 1 free to ${item.name}` })).toBeChecked();
    await expect(details.getByText('1 free · 13 units supplied')).toBeVisible();
  });

  test('retail POS applies quantity discount across different cart items', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'staff');
    const secondItem = { ...item, id: 'fixture-stock-second', sku: 'SECOND-SKU', name: 'Second cart item' };
    await page.route('**/api/v1/inventory*', route => route.fulfill({
      json: { data: { data: [item, secondItem], total: 2, page: 1, limit: 20 } },
    }));
    await page.route('**/api/v1/branding/current', route => route.fulfill({ json: { data: {
      businessName: 'IC Printing Services - Balayan', address: 'Balayan', logoUrl: null,
      vatRate: 0, currencySymbol: '$',
      quantityDiscountTiers: [{ minQuantity: 6, maxQuantity: 10, percent: 5 }],
      buyXGetOneThreshold: 12,
    } } }));
    let checkoutPayload: Record<string, any> | undefined;
    await page.route('**/api/v1/payments/transactions', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const payload = route.request().postDataJSON();
      checkoutPayload = payload;
      return route.fulfill({ json: { data: {
        id: 'fixture-cart-quantity-discount', status: 'completed', items: payload.items,
        subtotal: payload.subtotal, discount: payload.discount,
        tax: payload.tax, total: payload.total,
        paymentMethod: payload.paymentMethod, paymentAmount: payload.paymentAmount,
        customer: '', date: '2026-11-07T04:00:00.000Z',
      } } });
    });

    await page.goto('/pos');
    await page.getByRole('button', { name: new RegExp(item.name) }).click();
    await page.getByRole('button', { name: new RegExp(secondItem.name) }).click();
    const basket = page.locator('#pos-basket');
    for (let quantity = 1; quantity < 3; quantity += 1) {
      await basket.getByRole('button', { name: `Increase ${item.name}` }).click();
      await basket.getByRole('button', { name: `Increase ${secondItem.name}` }).click();
    }
    const quantityDiscountToggle = basket.getByRole('checkbox', { name: 'Apply cart quantity discount' });
    await expect(quantityDiscountToggle).toBeChecked();
    await quantityDiscountToggle.uncheck();
    await expect(basket).not.toContainText('Cart quantity discount');
    await expect(basket).toContainText('₱1500.00');
    await quantityDiscountToggle.check();
    await expect(basket).toContainText('−₱75.00');
    await expect(basket.getByText('Discount', { exact: true })).toHaveCount(0);
    await expect(basket.getByText('After discount', { exact: true })).toBeVisible();
    await basket.getByRole('button', { name: 'Quick Pay' }).click();
    await expect(basket).toContainText('Cart quantity discount');
    await expect(basket).toContainText('−₱75.00');
    await basket.getByRole('button', { name: 'Confirm & Pay' }).click();
    await expect(basket.getByRole('heading', { name: 'Transaction Successful' })).toBeVisible();
    expect(checkoutPayload?.items).toHaveLength(2);
    expect(checkoutPayload?.subtotal).toBe(1500);
    expect(checkoutPayload?.discount).toBe(75);
  });

  test('POS date picker keeps its controls touch-sized and within phone viewports', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await fixtureApi(page, 'staff');
    await page.goto('/pos');
    await page.getByRole('radio', { name: 'Custom' }).click();
    await page.getByRole('button', { name: new RegExp(item.name) }).tap();
    await page.getByRole('button', { name: /Review basket/ }).tap();
    await page.getByRole('button', { name: 'Add customer, notes and due date' }).tap();

    const details = page.getByRole('dialog', { name: 'Order Details' });
    const dueDate = details.getByRole('textbox', { name: 'Due date' });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const inputBounds = await dueDate.boundingBox();
      expect(inputBounds).not.toBeNull();
      await expect.poll(async () => (await dueDate.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

      await dueDate.click();
      const calendar = page.getByRole('dialog', { name: 'Due date calendar' });
      await expect(calendar).toBeVisible();
      const panelBounds = await calendar.boundingBox();
      expect(panelBounds).not.toBeNull();
      expect(panelBounds!.x).toBeGreaterThanOrEqual(0);
      expect(panelBounds!.x + panelBounds!.width).toBeLessThanOrEqual(width);
      await fitsWidth(page);

      const assertTouchTarget = async (target: import('@playwright/test').Locator) => {
        await expect.poll(async () => {
          const bounds = await target.boundingBox();
          return bounds ? Math.min(bounds.height, bounds.width) : 0;
        }).toBeGreaterThanOrEqual(44);
      };
      await assertTouchTarget(calendar.getByRole('button', { name: 'Previous month' }));
      await assertTouchTarget(calendar.getByRole('button', { name: 'Choose month' }));
      await assertTouchTarget(calendar.getByRole('button', { name: 'Choose year' }));
      await assertTouchTarget(calendar.getByRole('button', { name: 'Next month' }));
      await assertTouchTarget(calendar.getByRole('button', { name: 'Today' }));
      await assertTouchTarget(calendar.locator('button[data-day]:not(:disabled)').first());

      await calendar.getByRole('button', { name: 'Choose month' }).click();
      const monthGrid = calendar.getByRole('grid').first();
      const selectedMonth = monthGrid.locator('button[aria-selected="true"]');
      await expect(selectedMonth).toBeFocused();
      await assertTouchTarget(selectedMonth);
      await calendar.getByRole('button', { name: 'Choose year' }).click();
      const yearGrid = calendar.getByRole('grid').first();
      const selectedYear = yearGrid.locator('button[aria-selected="true"]');
      await expect(selectedYear).toBeFocused();
      await assertTouchTarget(selectedYear);

      await page.keyboard.press('Escape');
      await expect(calendar).toBeHidden();
      await expect(dueDate).toBeFocused();
    }
  });

  test('short landscape keeps both the edit form and its actions reachable', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await fixtureApi(page, 'admin');
    await page.goto('/inventory');
    await page.getByRole('button', { name: 'Add Stock' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Add New Item' });
    const imageUpload = dialog.locator('input[type="file"]');
    expect(await imageUpload.evaluate(element => (element as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
    const material = dialog.getByRole('textbox', { name: /Item Name/ });
    await material.fill('Fixture material');
    expect(await material.evaluate(el => getComputedStyle(el).fontSize)).toBe('16px');
    const price = dialog.getByRole('spinbutton', { name: 'Unit Price (₱)', exact: true });
    await price.fill('1250');
    const increase = dialog.getByRole('button', { name: 'Unit Price (₱): increase' });
    await increase.tap();
    await expect(price).toHaveValue('1251');
    expect((await increase.boundingBox())!.width).toBeGreaterThanOrEqual(44);
    const save = dialog.getByRole('button', { name: 'Create Item' });
    await save.scrollIntoViewIfNeeded();
    await fitsViewport(page, save);
    await dialog.getByRole('button', { name: 'Cancel' }).tap();
    await expect(page.getByRole('button', { name: 'Add Stock' })).toBeFocused();
  });

  for (const width of [320, 390]) {
    test('stock form focuses its required field and restores focus after Escape at ' + width + 'px', async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await fixtureApi(page, 'admin');
      await page.goto('/inventory');
      const addStock = page.getByRole('button', { name: 'Add Stock' });
      await addStock.click();

      const dialog = page.getByRole('dialog', { name: 'Add New Item' });
      const materialName = dialog.getByRole('textbox', { name: /Item Name/ });
      await expect(materialName).toBeFocused();
      const imageUpload = dialog.locator('input[type="file"]');
      const uploadBounds = await imageUpload.boundingBox();
      expect(uploadBounds).not.toBeNull();
      expect(await imageUpload.evaluate(element => (element as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
      await expect(imageUpload).toHaveAccessibleName('Item Image');
      const preview = dialog.locator('.aspect-square');
      const previewBounds = await preview.boundingBox();
      expect(previewBounds).not.toBeNull();
      expect(previewBounds!.width).toBeLessThanOrEqual(Math.min(width * 0.6, 220) + 1);
      expect(previewBounds!.height).toBeLessThanOrEqual(Math.min(width * 0.6, 220) + 1);
      await fitsWidth(page);
      const save = dialog.getByRole('button', { name: 'Create Item' });
      await save.scrollIntoViewIfNeeded();
      await fitsViewport(page, save);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(addStock).toBeFocused();
    });
  }

  test('sales chart data exposes the displayed figures at phone width', async ({ page }) => {
    await fixtureApi(page, 'admin');
    await page.goto('/analytics/sales');
    await page.getByText('View chart data', { exact: true }).tap();
    const data = page.getByRole('table', { name: 'Sales comparison chart data' });
    await expect(data.getByText(/2,750/)).toBeVisible();
    await fitsWidth(page);
  });

  test('public welcome and sign-in work in short landscape', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await fixtureApi(page, 'signed-out');
    await page.goto(welcomeOrigin + '/welcome/');
    await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', '/login');
    await fitsWidth(page);

    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Sign in to PRINTSYNC' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Email' }).fill('fixture@example.test');
    await page.getByLabel(/Password/).fill('invalid-password');
    await page.getByRole('button', { name: 'Show password' }).press('Enter');
    await expect(page.getByLabel(/Password/)).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Sign in', exact: true }).press('Enter');
    const error = page.getByText('Email or password does not match.');
    await error.scrollIntoViewIfNeeded();
    await expect(error).toBeInViewport();
    await fitsWidth(page);
  });
});

for (const width of [390, 1280]) {
  test('Analytics charts display weekly date ranges at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.clock.setFixedTime(new Date(2027, 0, 2, 12));
    await fixtureApi(page, 'admin');
    const weeks = [
      { key: '2026 W45', label: '2026 Nov 2-8' },
      { key: '2026 W49', label: '2026 Nov 30-Dec 6' },
      { key: '2026 W53', label: '2026 Dec 28-2027 Jan 3' },
    ] as const;
    await page.route('**/api/v1/analytics/sales-timeline?*', route => {
      if (new URL(route.request().url()).searchParams.get('bucket') !== 'week') return route.fallback();
      return route.fulfill({ json: { data: {
        bucket: 'week',
        buckets: weeks.map(({ key }, index) => ({ label: key, revenue: 100 * (index + 1), transactionCount: index + 1 })),
      } } });
    });
    await page.route('**/api/v1/analytics/product-trends?*', route => {
      if (new URL(route.request().url()).searchParams.get('bucket') !== 'week') return route.fallback();
      return route.fulfill({ json: { data: {
        bucket: 'week',
        buckets: weeks.map(({ key }, index) => ({ label: key, items: [{ name: 'Shirt', quantity: index + 1 }] })),
      } } });
    });

    await page.goto('/analytics/sales');
    const timelineA = page.getByRole('combobox', { name: 'Timeline A' });
    const timelineB = page.getByRole('combobox', { name: 'Timeline B' });
    await expect(timelineB).toHaveValue(weeks[2].label);
    await expect(timelineA.getByRole('option')).toHaveText(weeks.map(({ label }) => label));
    await expect(timelineB).toHaveValue(weeks[2].label);
    await expect(page.getByText('In progress — sales so far, not the full period.')).toBeVisible();
    await timelineA.selectOption(weeks[0].label);
    await expect(page.getByRole('application').locator('text').filter({ hasText: weeks[2].label })).toBeVisible();
    await page.getByText('View chart data', { exact: true }).click();
    const salesData = page.getByRole('table', { name: 'Sales comparison chart data' });
    await expect(salesData.getByText(weeks[0].label, { exact: true })).toBeVisible();
    await expect(salesData.getByText(weeks[2].label, { exact: true })).toBeVisible();
    await expect(salesData.getByText(/300/)).toBeVisible();
    const salesBars = page.locator('.recharts-bar-rectangle path');
    await expect(salesBars).not.toHaveCount(0);
    expect(await salesBars.evaluateAll(nodes => [...new Set(nodes.map(node => node.getAttribute('fill')))])).toEqual(['#0a84ff']);
    await fitsWidth(page);

    await page.goto('/analytics/products');
    await expect(page.getByRole('radio', { name: 'Weekly' })).toBeChecked();
    await expect(page.getByText('In progress — sales so far, not the full period.')).toBeVisible();
    await expect(page.getByRole('application').locator('text').filter({ hasText: weeks[2].label })).toBeVisible();
    const productTrendLines = page.locator('.recharts-line-curve');
    await expect(productTrendLines).not.toHaveCount(0);
    expect(await productTrendLines.first().getAttribute('stroke')).toBe('#008f87');
    expect(await productTrendLines.evaluateAll(nodes => nodes.map(node => node.getAttribute('stroke')))).not.toContain('#6e6e73');
    await page.getByText('View chart data', { exact: true }).click();
    const productData = page.getByRole('table', { name: 'Product trend chart data' });
    for (const { label } of weeks) {
      await expect(productData.getByText(label, { exact: true })).toBeVisible();
    }
    await fitsWidth(page);
  });
}

test('analytics period choices default to Weekly and persist separately for each page and user', async ({ page }) => {
  await fixtureApi(page, 'admin');

  const expectSelected = async (label: string) => {
    await expect(page.getByRole('radio', { name: label })).toBeChecked();
  };

  await page.goto('/analytics/sales');
  await expectSelected('Weekly');
  await page.getByRole('radio', { name: 'Monthly' }).click();
  await page.reload();
  await expectSelected('Monthly');

  await page.goto('/analytics/products');
  await expectSelected('Weekly');
  await page.getByRole('radio', { name: 'Yearly' }).click();
  await page.reload();
  await expectSelected('Yearly');

  await page.goto('/analytics/forecast');
  await expectSelected('Weekly');
  await page.getByRole('radio', { name: 'Monthly' }).click();
  await page.reload();
  await expectSelected('Monthly');

  await page.goto('/analytics/sales');
  await expectSelected('Monthly');
  await page.goto('/analytics/products');
  await expectSelected('Yearly');

  // A different signed-in account in this browser gets its own default rather
  // than inheriting the first account's saved choice.
  const otherUserPage = await page.context().newPage();
  await fixtureApi(otherUserPage, 'admin');
  await otherUserPage.route('**/api/v1/auth/session', route => route.fulfill({ json: { data: { user: {
    id: 'second-admin', role: 'admin', name: 'Second fixture user', email: 'second@example.test',
    branchId: 'balayan', canViewAllBranches: true,
    permissions: ['orders.read', 'orders.update', 'inventory.read', 'customers.read', 'pos.read', 'payments.read', 'settings.read', 'analytics.read', 'dashboard.read', 'audit.read', 'users.manage', 'inventory.manage', 'customers.manage', 'designs.manage', 'orders.create', 'orders.delete', 'orders.cancel', 'payments.create', 'payments.void', 'payments.delete', 'order_payments.delete'],
  } } } }));
  await otherUserPage.goto('/analytics/sales');
  await expect(otherUserPage.getByRole('radio', { name: 'Weekly' })).toBeChecked();
  await otherUserPage.close();
});

for (const width of [390, 1280]) {
  test('POS returns to the cart after switching checkout modes at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await fixtureApi(page, 'staff');
    await page.route('**/api/v1/payments/transactions', route => route.request().method() === 'POST'
      ? route.fulfill({ status: 409, json: { error: { message: 'The payment was declined.' } } })
      : route.fallback());
    await page.goto('/pos');
    const basket = page.locator('#pos-basket');
    const retail = page.getByRole('radio', { name: 'Retail' });
    const custom = page.getByRole('radio', { name: 'Custom' });
    const addItem = page.getByRole('button', { name: new RegExp(item.name) });
    const backToCatalog = page.getByRole('button', { name: /Back to catalog/ });
    const reviewBasket = page.getByRole('button', { name: /Review basket/ });
    const confirmation = page.getByRole('dialog', { name: 'Discard this unfinished basket and switch mode?' });
    const compact = width < 1280;

    await custom.click();
    await expect(custom).toBeChecked();
    await retail.click();
    await expect(retail).toBeChecked();

    await addItem.click();
    if (compact) await reviewBasket.click();
    await basket.getByRole('button', { name: 'Quick Pay' }).click();
    await basket.getByLabel('Amount tendered', { exact: true }).fill('500');
    await basket.getByRole('button', { name: 'Confirm & Pay' }).click();
    await expect(basket.getByRole('alert')).toContainText('The payment was declined.');
    if (compact) await backToCatalog.click();
    await custom.click();
    await confirmation.getByRole('button', { name: 'Keep current mode' }).click();
    await expect(retail).toBeChecked();
    if (compact) await reviewBasket.click();
    await expect(basket.getByLabel('Amount tendered', { exact: true })).toHaveValue('500');

    if (compact) await backToCatalog.click();
    await custom.click();
    await confirmation.getByRole('button', { name: 'Discard and switch' }).click();
    await expect(basket.getByText('No items in cart.', { exact: true })).toBeVisible();
    await expect(basket.getByRole('button', { name: 'Back to cart' })).toHaveCount(0);
    await expect(basket.getByRole('alert')).toHaveCount(0);
    await expect(basket.getByRole('button', { name: 'Create Order' })).toBeDisabled();

    if (compact) await backToCatalog.click();
    await expect(custom).toBeChecked();
    await addItem.click();
    if (compact) await reviewBasket.click();
    await openCustomOrderCheckout(page);
    if (compact) await backToCatalog.click();
    await retail.click();
    await confirmation.getByRole('button', { name: 'Discard and switch' }).click();
    await expect(basket.getByText('No items in cart.', { exact: true })).toBeVisible();
    await expect(basket.getByRole('button', { name: 'Back to cart' })).toHaveCount(0);
    await expect(basket.getByRole('button', { name: 'Quick Pay' })).toBeDisabled();

    if (compact) await backToCatalog.click();
    await expect(retail).toBeChecked();
    await addItem.click();
    if (compact) await reviewBasket.click();
    await basket.getByRole('button', { name: 'Quick Pay' }).click();
    await expect(basket.getByLabel('Amount tendered', { exact: true })).toHaveValue('');
    await expect(basket.getByRole('alert')).toHaveCount(0);
  });
}

test('POS keeps an unresolved custom order in checkout until its original request is retried', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'staff');
  const attempts: unknown[] = [];
  let releaseRequest!: () => void;
  const requestHeld = new Promise<void>(resolve => { releaseRequest = resolve; });
  await page.route('**/api/v1/orders', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const payload = route.request().postDataJSON();
    attempts.push(payload);
    if (attempts.length === 1) {
      await requestHeld;
      return route.fulfill({ status: 503, json: { error: { message: 'The connection was interrupted.' } } });
    }
    return route.fulfill({ status: 201, json: { data: { ...order, ...payload, id: 'mode-switch-order' } } });
  });
  await page.goto('/pos');
  const retail = page.getByRole('radio', { name: 'Retail' });
  const custom = page.getByRole('radio', { name: 'Custom' });
  const basket = page.locator('#pos-basket');
  await custom.click();
  await page.getByRole('button', { name: new RegExp(item.name) }).click();
  await openCustomOrderCheckout(page);
  const confirm = basket.getByRole('button', { name: 'Create Order' });
  await confirm.click();
  try {
    await expect.poll(() => attempts.length).toBe(1);
    await expect(retail).toBeDisabled();
  } finally {
    releaseRequest();
  }
  await expect(basket.getByRole('alert')).toContainText('The order may have been saved');
  await expect(retail).toBeDisabled();
  await expect(basket.getByRole('button', { name: 'Back to cart' })).toBeDisabled();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(basket.getByRole('heading', { name: 'Order Created' })).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(expect.objectContaining({ idempotencyKey: expect.any(String) }));
  expect(attempts[1]).toEqual(attempts[0]);
  await basket.getByRole('button', { name: 'Next sale' }).last().click();
  await expect(retail).toBeEnabled();
  await retail.click();
  await expect(retail).toBeChecked();
  await expect(basket.getByText('No items in cart.', { exact: true })).toBeVisible();
});

test('POS accepts a selected customer with a 10-digit phone for custom order checkout', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'staff');
  await page.route('**/api/v1/customers?*', route => route.fulfill({
    json: { data: { data: [{ ...customer, id: 'ten-digit-customer', name: 'Pat Santos', phone: '9171234567' }], page: 1, limit: 100, total: 1 } },
  }));
  let orderPayload: Record<string, unknown> | undefined;
  await page.route('**/api/v1/orders', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    orderPayload = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 201, json: { data: { ...order, ...orderPayload, id: 'created-ten-digit-order' } } });
  });
  await page.goto('/pos');
  await page.getByRole('radio', { name: 'Custom' }).click();
  await page.getByRole('button', { name: new RegExp(item.name) }).click();
  await page.getByRole('button', { name: 'Add customer, notes and due date', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Order Details' });
  await details.getByRole('textbox', { name: 'Customer name' }).fill('Pat Santos');
  await page.getByRole('button', { name: /Pat Santos/ }).click();
  await expect(details.getByLabel('Phone number')).toHaveValue('9171234567');
  await details.getByLabel('Due date').fill('2026-11-30');
  await details.getByRole('button', { name: 'Close modal' }).click();

  const basket = page.locator('#pos-basket');
  await basket.getByRole('button', { name: 'Create Order' }).click();
  await expect(basket.getByText('Grand Total', { exact: true })).toBeVisible();
  await expect(basket.getByText(/^(Paid Amount|Change|Remaining)$/)).toHaveCount(0);
  await basket.getByRole('button', { name: 'Create Order' }).click();

  await expect.poll(() => orderPayload).toBeDefined();
  expect(orderPayload?.customerId).toBe('ten-digit-customer');
  await expect(page.getByText(/needs a 10- or 11-digit phone number/)).toHaveCount(0);
});

test('POS accepts a 10-digit phone when creating a new custom-order customer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'staff');
  await page.route('**/api/v1/customers?*', route => route.fulfill({
    json: { data: { data: [], page: 1, limit: 100, total: 0 } },
  }));
  let orderPayload: Record<string, unknown> | undefined;
  await page.route('**/api/v1/orders', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    orderPayload = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 201, json: { data: { ...order, ...orderPayload, id: 'created-new-ten-digit-order' } } });
  });
  await page.goto('/pos');
  await page.getByRole('radio', { name: 'Custom' }).click();
  await page.getByRole('button', { name: new RegExp(item.name) }).click();
  await page.getByRole('button', { name: 'Add customer, notes and due date', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Order Details' });
  await details.getByRole('textbox', { name: 'Customer name' }).fill('New Ten Digit Customer');
  await details.getByLabel('Phone number').fill('9171234567');
  await details.getByLabel('Due date').fill('2026-11-30');
  await details.getByRole('button', { name: 'Close modal' }).click();

  const basket = page.locator('#pos-basket');
  await basket.getByRole('button', { name: 'Create Order' }).click();
  await basket.getByRole('button', { name: 'Create Order' }).click();

  await expect.poll(() => orderPayload).toBeDefined();
  expect(orderPayload?.customer).toBe('New Ten Digit Customer');
  expect(orderPayload?.customerPhone).toBe('9171234567');
  await expect(page.getByText(/10- or 11-digit phone number for this customer/)).toHaveCount(0);
});

test('minimized navigation exposes link labels on keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'admin');
  await page.goto('/dashboard');

  await page.getByRole('button', { name: 'Minimize sidebar' }).click();
  const settingsLink = page.getByRole('navigation').getByRole('link', { name: 'Settings' });
  const tooltip = page.getByRole('tooltip', { name: 'Settings' });
  await settingsLink.hover();
  await expect(tooltip).toBeVisible();
  await settingsLink.focus();
  await expect(settingsLink).toBeFocused();
  await expect(tooltip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/settings$/);
});

test('public order tracking omits payment receipts and the redundant status pill', async ({ page }) => {
  await fixtureApi(page, 'signed-out');
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your order, at a glance.' })).toBeVisible();

  const form = page.locator('.landing-tracking-form');
  expect(await form.getByLabel('Last 4 phone digits').count()).toBe(0);
  const orderIdPrefix = form.getByLabel('Order ID prefix');
  await expect(orderIdPrefix).toHaveAttribute('pattern', '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}');
  await orderIdPrefix.fill('a2cd679a-aa0');
  expect(await orderIdPrefix.evaluate((element: HTMLInputElement) => element.validity.valid)).toBe(false);
  await orderIdPrefix.fill('A2CD679A-AA0C');
  const lookupRequest = page.waitForRequest(request => request.url().endsWith('/api/v1/public/order-tracking'));
  await form.getByRole('button', { name: 'Find my order' }).click();
  const submittedLookup = await lookupRequest;
  expect(submittedLookup.postDataJSON()).toEqual({ orderIdPrefix: 'a2cd679a-aa0c' });
  await expect(page).not.toHaveURL(/a2cd679a-aa0c/i);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 860 });
    await expect(page.getByRole('heading', { name: order.status })).toBeVisible();
    await expect(page.locator('.landing-status-chip')).toHaveCount(0);
    await expect(page.getByText('Balance due')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment receipts', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0);
    await fitsWidth(page);
  }

  await page.getByRole('button', { name: 'View order receipt' }).click();
  const receiptDialog = page.getByRole('dialog', { name: 'Order Receipt' });
  await expect(receiptDialog).toBeVisible();
  const receipt = receiptDialog.locator('#receipt-content');
  await expect(receipt).toContainText('IC Printing Services');
  await expect(receipt).not.toContainText('IC Printing Services - Balayan');
  await expect(receipt).toContainText('Balayan, Batangas');
  await expect(receipt).toContainText('CUSTOM ORDER SUMMARY');
  await expect(receipt).toContainText('Team shirt');
  await expect(receipt).toContainText('Cash payment');
  await expect(receiptDialog.getByRole('button', { name: 'Print or save receipt' })).toBeVisible();
  await expect(receipt).not.toContainText('Notes:');
  await receiptDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(receiptDialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear order status' }).click();
  await expect(page.locator('.landing-tracking-result')).toHaveCount(0);
  await expect(page.getByText('ORDER STATUS', { exact: true })).toHaveCount(0);
  await expect(orderIdPrefix).toHaveValue('A2CD679A-AA0C');

  await form.getByLabel('Order ID prefix').fill('ffffffff-ffff');
  await form.getByRole('button', { name: 'Find my order' }).click();
  await expect(page.getByRole('alert')).toHaveText('We could not find an order starting with those characters. Check them and try again.');
  await fitsWidth(page);
});

for (const theme of ['light', 'dark'] as const) {
  test('keyboard focus ring is rendered on the inventory toolbar in ' + theme + ' theme', async ({ page }) => {
    await page.addInitScript((selectedTheme) => localStorage.setItem('theme', selectedTheme), theme);
    await fixtureApi(page, 'admin', 'with-rows');
    await page.goto('/inventory');
    const refresh = page.getByRole('button', { name: 'Refresh' });
    await expect(refresh).toBeEnabled();
    await refresh.focus();
    await expect(refresh).toBeFocused();
    const focusStyle = await refresh.evaluate(element => ({
      ring: getComputedStyle(element).boxShadow,
      theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
      focusVisible: element.matches(':focus-visible'),
    }));
    expect(focusStyle.theme).toBe(theme);
    expect(focusStyle.focusVisible).toBe(true);
    expect(focusStyle.ring).not.toBe('none');
  });
}

test('UUID order references use the Production Detail prefix and preserve readable legacy IDs', () => {
  const lsTorresOrderId = '5f55737f-0e27-44b8-8c3d-e54d443d23e1';
  expect(formatOrderRef(lsTorresOrderId)).toBe('#5f55737f');
  expect(formatOrderRef(lsTorresOrderId.toUpperCase())).toBe('#5f55737f');
  expect(formatOrderRef('ORD-0001')).toBe('#ORD-0001');
});

test('Order Production Detail shows the order printing cost in Job Specifications', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'admin');
  await page.route('**/api/v1/orders/fixture-order', route => route.fulfill({
    json: {
      data: {
        ...order,
        amount: 400,
        cartDiscount: 30,
        vatRate: 10,
        printingCost: 40,
        lineItems: order.lineItems.map(lineItem => ({ ...lineItem, unitPrice: 180, lineDiscount: 10, printingCost: 40 })),
      },
    },
  }));
  await page.goto('/orders/fixture-order');

  const specifications = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Job Specifications' }),
  });
  const printingRow = specifications.locator('div.flex.justify-between').filter({ hasText: 'Printing cost' });
  const vatRow = specifications.locator('div.flex.justify-between').filter({ hasText: 'VAT (10%)' });
  const unitPriceRow = specifications.locator('div.flex.justify-between').filter({ hasText: 'Unit Price' });
  await expect(unitPriceRow.getByText('₱180.00', { exact: true })).toBeVisible();
  await expect(printingRow.getByText('₱40.00', { exact: true })).toBeVisible();
  await expect(vatRow.getByText('VAT (10%)', { exact: true })).toBeVisible();
  await expect(vatRow.getByText('₱40.00', { exact: true })).toBeVisible();
});

test('Branch Comparison refreshes Balayan and combined revenue after a payment and undo', async ({ page }) => {
  await page.clock.install();
  await fixtureApi(page, 'admin');
  let balayanRevenue = 1800;
  await page.route('**/api/v1/analytics/branch-comparison', route => {
    expect(new URL(route.request().url()).search).toBe('');
    return route.fulfill({ json: { data: {
      branches: [
        { branchId: 'balayan', name: 'Balayan', revenue: balayanRevenue, transactionCount: 3, orderCount: 2, averageTransactionValue: balayanRevenue / 3 },
        { branchId: 'nasugbu', name: 'Nasugbu', revenue: 950, transactionCount: 3, orderCount: 2, averageTransactionValue: 950 / 3 },
      ],
      combined: { revenue: balayanRevenue + 950, transactionCount: 6, orderCount: 4, averageTransactionValue: (balayanRevenue + 950) / 6 },
    } } });
  });
  await page.goto('/analytics');
  const revenue = (branch: string) => page.getByRole('row', { name: new RegExp(branch) }).getByRole('cell').nth(1);
  await expect(revenue('Balayan')).toHaveText('₱1,800.00');

  // A payment from the other branch has no event on this session's stream.
  balayanRevenue += 0.25;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(revenue('Balayan')).toHaveText('₱1,800.25');
  await expect(revenue('All branches')).toHaveText('₱2,750.25');
  await expect(revenue('Nasugbu')).toHaveText('₱950.00');

  balayanRevenue -= 0.25;
  await page.clock.fastForward(60_000);
  await expect(revenue('Balayan')).toHaveText('₱1,800.00');
  await expect(revenue('All branches')).toHaveText('₱2,750.00');
});

test('a returning staff session does not flash the public landing page while restoring', async ({ page }) => {
  await fixtureApi(page, 'admin');
  await page.route('**/api/v1/auth/session', async route => {
    await page.waitForTimeout(300);
    return route.fulfill({ json: { data: { user: {
      id: 'admin', role: 'admin', name: 'Responsive fixture user', email: 'fixture@example.test',
      branchId: 'balayan', canViewAllBranches: true,
      permissions: ['orders.read', 'orders.update', 'inventory.read', 'customers.read', 'pos.read', 'payments.read', 'settings.read', 'analytics.read', 'dashboard.read', 'audit.read', 'users.manage', 'inventory.manage', 'customers.manage', 'designs.manage', 'orders.create', 'orders.delete', 'orders.cancel', 'payments.create', 'payments.void', 'payments.delete', 'order_payments.delete'],
    } } } });
  });

  await page.goto('/');

  await expect(page.getByRole('status', { name: 'Checking your session' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Make your team stand out.' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
});

test('administrators can open the Audit Log from navigation and by direct link', async ({ page }) => {
  const auditReads: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/audit-logs')) auditReads.push(request.url());
  });

  await fixtureApi(page, 'admin', 'with-rows');
  await page.goto('/');

  const auditLink = page.getByRole('link', { name: 'Audit Log', exact: true });
  await expect(auditLink).toBeVisible();
  await auditLink.click();
  await expect(page).toHaveURL(/\/audit$/);
  await expect(page.getByRole('heading', { name: 'Audit Log', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByText('Fixture audit order', { exact: true })).toBeVisible();

  await page.goto('/audit');
  await expect(page).toHaveURL(/\/audit$/);
  await expect(page.getByRole('heading', { name: 'Audit Log', exact: true, level: 1 })).toBeVisible();
  expect(auditReads.length).toBeGreaterThan(0);
});

test('staff cannot see or open the admin-only Audit Log', async ({ page }) => {
  const auditReads: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/audit-logs')) auditReads.push(request.url());
  });

  await fixtureApi(page, 'staff', 'with-rows');
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Audit Log', exact: true })).toHaveCount(0);

  await page.goto('/audit');
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole('heading', { name: 'Orders', exact: true, level: 1 })).toBeVisible();
  expect(auditReads).toEqual([]);
});

test('login page omits the business services description', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'signed-out');
  await page.goto('/login');

  await expect(page.getByRole('heading', { name: 'Sign in to PRINTSYNC' })).toBeVisible();
  await expect(page.getByText('Full sublimation, jerseys, tarpaulins, T-shirts, and custom uniforms for teams, schools, and businesses.', { exact: true })).toHaveCount(0);
});

for (const [theme, expectedColor] of [
  ['light', 'rgb(124, 124, 124)'],
  ['dark', 'rgb(122, 122, 122)'],
] as const) {
  test(`login home icon blends into the ${theme} background`, async ({ page }) => {
    await page.addInitScript((selectedTheme) => localStorage.setItem('theme', selectedTheme), theme);
    await fixtureApi(page, 'signed-out');
    await page.goto('/login');

    const homeLink = page.getByRole('link', { name: 'Back to home' });
    await expect(homeLink).toBeVisible();
    await expect(homeLink).toHaveText('');
    await expect(homeLink.locator('svg')).toBeVisible();
    await expect(homeLink).toHaveCSS('color', expectedColor);
  });
}

test('Order Production Detail shows only the custom design in Visual Assets', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');
  await page.route('**/api/v1/orders/fixture-order', route => route.fulfill({
    json: {
      data: {
        ...order,
        lineItems: order.lineItems.map(lineItem => ({ ...lineItem, designId: design.id })),
      },
    },
  }));
  await page.goto('/orders/fixture-order');

  const assets = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Visual Assets' }),
  });
  await expect(assets.getByText('Custom design', { exact: true })).toBeVisible();
  await expect(assets.getByText('Product', { exact: true })).toHaveCount(0);
  await expect(assets.getByRole('img', { name: 'Custom design' })).toHaveAttribute('src', design.imageUrl);
});

test('customer-supplied order unit price excludes printing charges and VAT', async ({ page }) => {
  await fixtureApi(page, 'staff');
  await page.route('**/api/v1/orders/fixture-order', route => route.fulfill({
    json: {
      data: {
        ...order,
        quantity: 20,
        amount: 5600,
        printingCost: 5000,
        vatRate: 12,
        lineItems: [{
          name: 'Customer supplied: Chinese collar jacket',
          quantity: 20,
          unitPrice: 0,
          customerSupplied: true,
          printingCost: 5000,
        }],
      },
    },
  }));
  await page.goto('/orders/fixture-order');

  const specifications = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Job Specifications' }),
  });
  const unitPriceRow = specifications.locator('div.flex.justify-between').filter({ hasText: 'Unit Price' });
  await expect(unitPriceRow.getByText('₱0.00', { exact: true })).toBeVisible();
  await expect(specifications.getByText('₱5600.00', { exact: true })).toBeVisible();
});

test('Order Production Detail shows each design beside its printing process', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 850 });
  await fixtureApi(page, 'staff');
  await page.route('**/api/v1/orders/fixture-order', route => route.fulfill({
    json: {
      data: {
        ...order,
        lineItems: [
          { name: 'Jersey', quantity: 1, unitPrice: 250, printType: 'sublimation', designName: 'Blue Hawks' },
          { name: 'Shirt', quantity: 1, unitPrice: 250, printType: 'dtf', designName: 'Team Emblem' },
          { name: 'Polo', quantity: 1, unitPrice: 250, printType: 'sublimation' },
          { name: 'Cap', quantity: 1, unitPrice: 250, designName: 'Club Crest' },
          { name: 'Paper', quantity: 1, unitPrice: 250 },
        ],
      },
    },
  }));
  await page.goto('/orders/fixture-order');

  const specifications = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Job Specifications' }),
  });
  await expect(specifications.getByRole('button', { name: 'Jersey Sublimation: Blue Hawks', exact: true })).toBeVisible();
  await expect(specifications.getByRole('button', { name: 'Shirt DTF: Team Emblem', exact: true })).toBeVisible();
  await expect(specifications.getByRole('button', { name: 'Polo Sublimation', exact: true })).toBeVisible();
  await expect(specifications.getByRole('button', { name: 'Cap Design: Club Crest', exact: true })).toBeVisible();
  await expect(specifications.getByRole('button', { name: 'Paper', exact: true })).toBeVisible();
  await fitsWidth(page);
});

test('stale work-phase conflict shows an error toast while the Order Production Detail page is scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await fixtureApi(page, 'admin');
  await page.route('**/api/v1/orders/fixture-order', route => {
    if (route.request().method() === 'PATCH') {
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: 'ORDER_CONFLICT',
            message: 'This order was changed by another user.',
            details: {
              orderId: order.id,
              expectedUpdatedAt: order.updatedAt,
              currentUpdatedAt: '2026-11-05T05:00:00Z',
            },
          },
        },
      });
    }
    return route.fulfill({ json: { data: { ...order, customer: 'Bernard Ignacio' } } });
  });
  await page.goto('/orders/fixture-order');

  const pageScroller = page.locator('main .scrollbar-thin');
  await pageScroller.evaluate(element => { element.scrollTop = 300; });
  await expect.poll(() => pageScroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Move to the next phase' }).click();
  await page.getByRole('dialog', { name: 'Update Work Phase' }).getByRole('button', { name: 'Confirm' }).click();

  const message = "Someone else changed Bernard Ignacio's order first, so this move was not applied. The board has been refreshed — check the current phase and try again.";
  const toast = page.getByRole('alert').filter({ hasText: message }).first();
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute('aria-live', 'assertive');
  const contextualMessage = page.getByRole('main').getByText(message);
  await expect(contextualMessage).toBeVisible();
  await expect(contextualMessage).not.toBeInViewport();
  expect(await pageScroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
});

test('Order Production Detail adds and clears notes during production', async ({ page }) => {
  await fixtureApi(page, 'staff');
  let saved = { ...order };
  const notes = 'Check alignment.\nKeep one proof.';
  await page.route('**/api/v1/orders/fixture-order', async route => {
    if (route.request().method() === 'PATCH') {
      const patch = route.request().postDataJSON();
      expect(patch).toEqual({ expectedUpdatedAt: saved.updatedAt, notes: patch.notes === '' ? '' : notes });
      saved = { ...saved, notes: patch.notes, updatedAt: new Date(Date.parse(saved.updatedAt) + 1000).toISOString() };
    }
    await route.fulfill({ json: { data: saved } });
  });
  await page.goto('/orders/fixture-order');
  const section = page.getByRole('region', { name: 'Production Notes' });
  await section.getByRole('button', { name: 'Add Notes' }).click();
  await section.getByRole('textbox').fill(notes);
  await section.getByRole('button', { name: 'Save Notes' }).click();
  await expect(section.getByText('Check alignment.')).toBeVisible();

  await page.reload();
  await section.getByRole('button', { name: 'Edit Notes' }).click();
  await expect(section.getByRole('textbox')).toHaveValue(notes);
  await section.getByRole('textbox').clear();
  await section.getByRole('button', { name: 'Save Notes' }).click();
  await expect(section.getByRole('button', { name: 'Add Notes' })).toBeVisible();

  saved = { ...saved, status: 'Delivered' };
  await page.reload();
  await expect(page.getByText('Delivered', { exact: true }).first()).toBeVisible();
  await expect(section.getByRole('button', { name: 'Add Notes' })).toHaveCount(0);
});

test('Order Production Detail records and undoes payments without showing the method', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtureApi(page, 'admin');
  const legacyPayment = {
    id: 'legacy-payment',
    orderId: order.id,
    amount: 250,
    method: 'Card',
    notes: 'Initial deposit',
    change: 0,
    createdAt: '2026-11-06T04:00:00Z',
  };
  const newPayment = {
    ...legacyPayment,
    id: 'final-payment',
    method: 'Cash',
    notes: 'Final installment',
    change: 50,
    createdAt: '2026-11-07T04:00:00Z',
  };
  let paidInFull = false;
  await page.route('**/api/v1/orders/fixture-order', route => route.fulfill({
    json: { data: paidInFull ? { ...order, totalPaid: 500, balanceDue: 0 } : order },
  }));
  await page.route('**/api/v1/order-payments/fixture-order', route => route.fulfill({
    json: { data: paidInFull ? [newPayment, legacyPayment] : [legacyPayment] },
  }));
  await page.route('**/api/v1/order-payments', route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({
      orderId: order.id, amount: 250, method: 'Cash', notes: 'Final installment', tendered: 300,
    });
    paidInFull = true;
    return route.fulfill({ status: 201, json: { data: newPayment } });
  });
  await page.route('**/api/v1/order-payments/final-payment', route => {
    expect(route.request().method()).toBe('DELETE');
    paidInFull = false;
    return route.fulfill({ status: 204 });
  });

  await page.goto('/orders/fixture-order');
  const history = page.getByRole('region', { name: 'Payment History' });
  await expect(history.getByText('Initial deposit')).toBeVisible();
  await expect(history.getByText('2026-11-06')).toBeVisible();
  await expect(history.getByText('Card', { exact: true })).toHaveCount(0);
  await expect(history.getByRole('button', { name: 'Undo payment of ₱250.00 on 2026-11-06 (Initial deposit)' })).toBeVisible();
  await expect(history.getByText('Payment method', { exact: true })).toHaveCount(0);
  await expect(history.getByRole('combobox')).toHaveCount(0);
  await fitsWidth(page);

  await history.getByRole('spinbutton', { name: 'Amount tendered' }).fill('300');
  await history.getByRole('textbox', { name: 'Notes' }).fill('Final installment');
  const record = history.getByRole('button', { name: 'Record Payment' });
  await record.click();
  await expect(history.getByText('Change ₱50.00')).toBeVisible();
  await expect(history.getByText('Cash', { exact: true })).toHaveCount(0);
  await expect(record).toBeDisabled();

  const undo = history.getByRole('button', { name: 'Undo payment of ₱250.00 on 2026-11-07 (Final installment)', exact: true });
  await expect(undo).toHaveAttribute('title', 'Undo payment of ₱250.00 on 2026-11-07 (Final installment)');
  await undo.click();
  const confirmation = page.getByRole('dialog', { name: 'Undo Recorded Payment' });
  await expect(confirmation.getByText('payment of ₱250.00 on 2026-11-07 (Final installment)', { exact: true })).toBeVisible();
  await confirmation.getByRole('button', { name: 'Confirm' }).click();
  await expect(history.getByText('Final installment')).toHaveCount(0);
  await expect(record).toBeEnabled();
});

test('Order Production Detail refresh button reloads the order and shows only its icon', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'admin');
  let reads = 0;
  await page.route('**/api/v1/orders/fixture-order', route => {
    reads += 1;
    const freshOrder = reads > 1 ? { ...order, customer: 'Refreshed Fixture Customer' } : order;
    return route.fulfill({ json: { data: freshOrder } });
  });
  await page.goto('/orders/fixture-order');

  const refreshButton = page.getByRole('button', { name: 'Refresh order' });
  await expect(refreshButton).toBeVisible();
  await expect(refreshButton).toHaveText('');
  await expect(refreshButton.locator('svg')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: order.customer, exact: true })).toBeVisible();
  await refreshButton.click();

  await expect.poll(() => reads).toBe(2);
  await expect(page.getByRole('heading', { level: 2, name: 'Refreshed Fixture Customer', exact: true })).toBeVisible();
});

test('editing an order with a linked customer does not require a duplicate phone value', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');
  const linkedOrder = { ...order, status: 'Pending' as const, customer: customer.name, customerId: customer.id };
  let updatePayload: Record<string, unknown> | null = null;
  await page.route('**/api/v1/orders', route => route.fulfill({ json: { data: { data: [linkedOrder], page: 1, limit: 20, total: 1 } } }));
  await page.route('**/api/v1/orders/fixture-order', route => {
    if (route.request().method() === 'PATCH') {
      updatePayload = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({ json: { data: { ...linkedOrder, ...updatePayload, updatedAt: '2026-11-06T04:00:00Z' } } });
    }
    return route.fulfill({ json: { data: linkedOrder } });
  });

  await page.goto('/orders/fixture-order');
  await page.getByRole('button', { name: 'Edit Order' }).click();
  const basket = page.locator('#pos-basket');
  await expect(basket.getByRole('button', { name: 'Update Order' })).toBeEnabled();
  await basket.getByRole('button', { name: 'Update Order' }).click();
  await page.getByRole('button', { name: 'Update Order', exact: true }).last().click();

  await expect.poll(() => updatePayload).not.toBeNull();
  await expect(page.getByText(/needs a 10- or 11-digit phone number/)).toHaveCount(0);
});

test('admin cancels a Pending custom order only after confirmation and sees it locked', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'admin');
  await page.route('**/api/v1/orders/fixture-order', route => route.fulfill({
    json: { data: { ...order, status: 'Pending' } },
  }));
  await page.route('**/api/v1/orders/fixture-order/cancel', route => route.fulfill({
    json: { data: { ...order, status: 'Cancelled', totalPaid: 0, balanceDue: 0 } },
  }));
  await page.goto('/orders/fixture-order');

  await page.getByRole('button', { name: 'Cancel Order' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Cancel Custom Order' });
  await expect(confirmation).toBeVisible();
  await expect(confirmation.getByText(/tracked inventory will be returned/i)).toBeVisible();
  await confirmation.getByRole('button', { name: 'Confirm' }).click();

  await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel Order' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit Order' })).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Update Work Phase' })).toHaveCount(0);
  await expect(page.getByText('Order cancelled', { exact: true })).toBeVisible();
});

for (const [group, widths] of [
  ['phone', [320, 390]],
  ['tablet', [768, 1024]],
  ['desktop', [1280, 1440]],
] as const) {
test('admin routes retain page identity and fit at ' + group + ' widths', async ({ page }) => {
  test.setTimeout(120_000);
  const routes = [
    { path: '/dashboard', title: 'Dashboard' },
    { path: '/orders', title: 'Orders' },
    { path: '/orders?layout=month&cursor=2026-11-06', title: 'Orders' },
    { path: '/orders?view=retail', title: 'Orders' },
    { path: '/orders?view=archived', title: 'Orders' },
    {
      path: '/orders/fixture-order',
      title: 'Order Production Detail',
      subsectionTitles: ['Job Specifications', 'Visual Assets', 'Update Work Phase', 'Payment History'],
    },
    { path: '/inventory', title: 'Inventory' },
    { path: '/inventory?surface=designs', title: 'Inventory' },
    { path: '/pos', title: 'Point of Sale' },
    { path: '/analytics', title: 'Analytics' },
    {
      path: '/analytics/sales',
      title: 'Sales Performance',
      sectionTitle: 'Sales Performance',
      sectionDescription: 'Revenue for each selected timeline. Timeline A is the baseline; Difference and Growth show how Timeline B compares.',
    },
    { path: '/analytics/products', title: 'Product Trends', sectionTitle: 'Product Trends' },
    { path: '/analytics/forecast', title: 'Inventory Forecast', sectionTitle: 'Inventory Forecast' },
    { path: '/analytics/sales/history', title: 'Sales Performance History' },
    { path: '/analytics/products/history', title: 'Product Trends History' },
    { path: '/analytics/forecast/history', title: 'Inventory Forecast History' },
    { path: '/customers', title: 'Customers' },
    { path: '/users', title: 'Users' },
    { path: '/audit', title: 'Audit Log' },
    { path: '/settings', title: 'Settings' },
  ];
  const runtimeErrors: string[] = [];
  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  await fixtureApi(page, 'admin', 'with-rows');

  for (const width of widths) {
    await page.setViewportSize({ width, height: 860 });
    for (const route of routes) {
      await page.goto(route.path);
      await expect(page.getByRole('heading', { level: 1, name: route.title, exact: true })).toBeVisible();
      if ('sectionTitle' in route) {
        await expect(page.getByRole('heading', { level: 2, name: route.sectionTitle, exact: true })).toBeVisible();
      }
      if (route.subsectionTitles) {
        for (const subsection of route.subsectionTitles) {
          await expect(page.getByRole('heading', { level: 3, name: subsection, exact: true })).toBeVisible();
        }
      }
      if (route.sectionDescription) {
        await expect(page.getByText(route.sectionDescription, { exact: true })).toBeVisible();
      }
      await fitsWidth(page);
    }
  }
  expect(runtimeErrors).toEqual([]);
});
}

for (const width of [320, 1280]) {
  test('Retail Sales opens the table from legacy calendar links at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    await fixtureApi(page, 'admin', 'with-rows');
    await page.route('**/api/v1/payments/transactions*', route => route.fulfill({
      json: { data: { data: [{ ...transaction, paymentMethod: 'Card' }], total: 1, page: 1, limit: 20 } },
    }));

    for (const layout of ['month', 'week']) {
      await page.goto(`/orders?view=retail&layout=${layout}&cursor=2026-11-06`);
      const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Ref ID' }) });
      const sale = table.getByRole('row', { name: new RegExp(transaction.id.slice(-8)) });
      await expect(sale).toBeVisible();
      await expect(table.getByRole('columnheader', { name: 'Method' })).toHaveCount(0);
      await expect(sale.getByRole('cell', { name: /Method.*Card/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Retail sales view' })).toHaveCount(0);
      await expect(page.getByRole('group', { name: /Retail sales by (month|week)/ })).toHaveCount(0);
      await fitsWidth(page);

      await sale.click();
      const details = page.getByRole('dialog', { name: 'Transaction Details' });
      await expect(details.getByText('#' + transaction.id, { exact: true })).toBeVisible();
      await details.getByRole('button', { name: 'View Receipt' }).click();
      await expect(details).toBeHidden();
      const receiptDialog = page.getByRole('dialog', { name: 'Receipt' });
      const receipt = receiptDialog.locator('#receipt-content');
      await expect(receipt.getByText('Amount Paid', { exact: true })).toBeVisible();
      await expect(receipt).not.toContainText(/Paid via|\bCard\b/i);
      await receiptDialog.getByRole('button', { name: 'Close', exact: true }).click();

      await page.getByRole('radio', { name: 'Custom Orders' }).click();
      await expect(page.getByRole('button', { name: 'Orders view' })).toHaveText(layout === 'month' ? 'Month View' : 'Week View');
      await page.getByRole('radio', { name: 'Retail Sales' }).click();
      await expect(sale).toBeVisible();
    }
  });
}

test('custom order month cells show nine chips before the overflow list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await fixtureApi(page, 'admin', 'with-rows');
  await page.goto('/orders?layout=month&cursor=2026-11-06');

  const dayCell = page.locator('td[data-date="2026-11-08"]');
  await expect(dayCell.getByRole('button', { name: /Calendar Customer/ })).toHaveCount(9);
  const more = dayCell.getByRole('button', { name: 'Show all 11 orders on 2026-11-08' });
  await expect(more).toHaveText('+2 more');
  await more.click();
  const dayDialog = page.getByRole('dialog', { name: 'Sunday, 8 November 2026' });
  expect(await dayDialog.getByRole('button', { name: /Calendar Customer/ }).count()).toBeGreaterThanOrEqual(11);
});

test('page and card headings follow the shell heading hierarchy', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');
  const routes = [
    { path: '/dashboard', title: 'Dashboard', sections: ['Needs attention', 'Order intake'] },
    { path: '/analytics', title: 'Analytics', sections: ['Operational Summary', 'Analyses'] },
    { path: '/analytics/sales', title: 'Sales Performance', sections: ['Sales Performance', 'Sales Comparison Chart'] },
    { path: '/analytics/products', title: 'Product Trends', sections: ['Product Trends'] },
    { path: '/analytics/forecast', title: 'Inventory Forecast', sections: ['Inventory Forecast'] },
    { path: '/settings', title: 'Settings', sections: ['Receipt details', 'Business Defaults'] },
  ];

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    for (const route of routes) {
      await page.goto(route.path);
      await expect(page.getByRole('heading', { level: 1, name: route.title, exact: true })).toBeVisible();
      for (const section of route.sections) {
        await expect(page.getByRole('heading', { level: 2, name: section, exact: true })).toBeVisible();
      }
      if (route.path === '/settings') {
        const businessTab = page.getByRole('tab', { name: 'Business', exact: true });
        await expect(businessTab).toHaveAttribute('aria-selected', 'true');
        await businessTab.focus();
        await businessTab.press('ArrowRight');
        await expect(page.getByRole('tab', { name: 'Appearance' })).toBeFocused();
        await expect(page.getByRole('heading', { level: 2, name: 'Appearance' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Receipt details' })).toBeHidden();
        await fitsWidth(page);

        const appearancePanel = page.getByRole('tabpanel', { name: 'Appearance' });
        await expect(appearancePanel.getByRole('checkbox', { name: 'Light' })).toBeVisible();
        await expect(appearancePanel.getByRole('checkbox', { name: 'Dark' })).toBeVisible();
        await expect(appearancePanel.getByRole('checkbox', { name: 'Use system setting' })).toBeVisible();
        const lightTheme = appearancePanel.getByRole('checkbox', { name: 'Light' });
        await lightTheme.check();
        await expect(lightTheme).toBeChecked();
        await appearancePanel.getByRole('checkbox', { name: 'Dark' }).check();
        await expect(lightTheme).not.toBeChecked();
        await expect(appearancePanel.getByRole('checkbox', { name: 'Dark' })).toBeChecked();

        await page.getByRole('tab', { name: 'Data Export', exact: true }).click();
        const exportPanel = page.getByRole('tabpanel', { name: 'Data Export' });
        const exportButton = exportPanel.getByRole('button', { name: /Export Orders/ });
        const periodControl = exportPanel.getByRole('button', { name: 'Download period' });
        expect((await exportButton.boundingBox())!.x).toBeLessThan((await periodControl.boundingBox())!.x);

        for (const name of ['Notifications', 'Data Export']) {
          await page.getByRole('tab', { name, exact: true }).click();
          await expect(page.getByRole('tabpanel', { name })).toBeVisible();
          await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
          await fitsWidth(page);
        }
      }
      await fitsWidth(page);
    }
  }
});

for (const { role, entry, destination } of [
  { role: 'staff', entry: '/login', destination: 'orders' },
  { role: 'staff', entry: '/dashboard?branch=all', destination: 'orders' },
  { role: 'admin', entry: '/login', destination: 'dashboard' },
] as const) {
  test(`${role} sign-in from ${entry} opens ${destination}`, async ({ page }) => {
    await fixtureApi(page, 'signed-out');
    await page.route('**/api/v1/auth/login', route => route.fulfill({
      json: { data: { user: {
        id: role, role, name: 'Responsive fixture user', email: 'fixture@example.test',
        branchId: 'balayan', canViewAllBranches: role === 'admin',
        // Include the historical grant to exercise sign-in before migration rollout.
        permissions: ['orders.read', 'dashboard.read'],
      } } },
    }));

    const summaryRequests: string[] = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/api/v1/orders/summary') summaryRequests.push(request.url());
    });
    await page.goto(entry);
    await page.getByRole('heading', { name: 'Sign in to PRINTSYNC' }).waitFor();
    await page.getByRole('textbox', { name: /Email address/ }).fill('fixture@example.test');
    await page.locator('input[type="password"]').fill('fixture-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${destination}$`));

    if (role === 'staff') {
      await expect(page.getByRole('heading', { level: 1, name: 'Orders', exact: true })).toBeVisible();
      await expect(page.locator('a[href^="/dashboard"]')).toHaveCount(0);
      expect(summaryRequests).toHaveLength(0);
    } else {
      await expect(page.getByRole('heading', { name: 'Order intake' })).toBeVisible();
      expect(summaryRequests.length).toBeGreaterThan(0);
    }
  });
}

test('staff routes remain usable across devices and admin-only deep links return to the permitted Orders page', async ({ page }) => {
  test.setTimeout(60_000);
  const allowedRoutes = [
    { path: '/orders', title: 'Orders' },
    { path: '/orders/fixture-order', title: 'Order Production Detail' },
    { path: '/pos', title: 'Point of Sale' },
    { path: '/customers', title: 'Customers' },
  ];
  const deniedRoutes = ['/dashboard', '/inventory', '/analytics', '/users', '/audit', '/settings'];
  const runtimeErrors: string[] = [];
  const summaryRequests: string[] = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/orders/summary') summaryRequests.push(request.url());
  });
  await fixtureApi(page, 'staff', 'with-rows');

  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    for (const route of allowedRoutes) {
      await page.goto(route.path);
      await expect(page.getByRole('heading', { level: 1, name: route.title, exact: true })).toBeVisible();
      await fitsWidth(page);
      await expect(page.locator('a[href^="/dashboard"]')).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Inventory', exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Users', exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Audit Log', exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0);
    }
    for (const path of deniedRoutes) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/orders$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Orders', exact: true })).toBeVisible();
      await fitsWidth(page);
    }
  }
  for (const alias of ['/Dashboard', '/%64ashboard', '/dashboard/?branch=all']) {
    await page.goto(alias);
    await expect(page).toHaveURL(/\/orders$/);
  }
  expect(summaryRequests).toHaveLength(0);
  expect(runtimeErrors).toEqual([]);
});

test.describe('branch context routing', () => {
  test('shows last-loaded warnings after list refresh failures across modules', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'admin', 'with-rows');

    const cases = [
      { route: '/orders', endpoint: '/api/v1/orders', row: order.customer, warning: 'Showing the last loaded orders.' },
      { route: '/customers', endpoint: '/api/v1/customers', row: customer.name, warning: 'Showing the last loaded customers.' },
      { route: '/users', endpoint: '/api/v1/users', row: directoryUser.name, warning: 'Showing the last loaded users.' },
      { route: '/analytics/sales/history', endpoint: '/api/v1/analytics/insights', row: insightHistoryRecord.report.overview, warning: 'Showing the last loaded history.' },
    ];

    for (const testCase of cases) {
      let failRefresh = false;
      const failHandler = async (route: import('@playwright/test').Route) => {
        if (new URL(route.request().url()).pathname !== testCase.endpoint) return route.fallback();
        if (!failRefresh) return route.fallback();
        return route.fulfill({ status: 503, json: { error: { message: 'The list could not be refreshed.' } } });
      };
      await page.route('**/api/v1/**', failHandler);
      await page.goto(testCase.route);
      await expect(page.getByText(testCase.row, { exact: true })).toBeVisible();
      failRefresh = true;
      await page.getByRole('button', { name: 'Refresh' }).click();
      await expect(page.getByRole('alert')).toContainText(testCase.warning);
      await expect(page.getByText(testCase.row, { exact: true })).toBeVisible();
      await page.unroute('**/api/v1/**', failHandler);
    }
  });

  test('keeps loaded stock and actions visible after refresh fails', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'admin');
    let failInventoryReads = false;
    await page.route('**/api/v1/inventory*', route =>
      failInventoryReads
        ? route.fulfill({ status: 503, json: { error: { message: 'Stock could not be refreshed.' } } })
        : route.fallback(),
    );
    await page.goto('/inventory');

    const itemRow = page.getByRole('row').filter({ hasText: item.sku });
    await expect(itemRow).toBeVisible();
    failInventoryReads = true;
    await page.getByRole('button', { name: 'Refresh' }).click();

    await expect(page.getByRole('alert')).toContainText('Showing the last loaded stock.');
    await expect(itemRow).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Stock' })).toBeVisible();
  });

  test('keeps branch scope visible while dashboard and inventory are loading or failing', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'admin');

    let releaseSummary: () => void = () => {};
    const summaryGate = new Promise<void>(resolve => { releaseSummary = resolve; });
    await page.route('**/api/v1/orders/summary*', async route => {
      await summaryGate;
      await route.fallback();
    });
    await page.goto('/dashboard?branch=all');
    await expect(page.getByRole('button', { name: 'Branch scope' })).toBeVisible();
    releaseSummary();
    await expect(page.getByText('Due today', { exact: true })).toBeVisible();

    await page.unroute('**/api/v1/orders/summary*');
    await page.route('**/api/v1/inventory*', route =>
      route.fulfill({ status: 503, json: { error: { message: 'Temporary inventory failure.' } } }),
    );
    await page.goto('/inventory?branch=all');
    await expect(page.getByRole('button', { name: 'Branch scope' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  test('Dashboard loads its summary after choosing All branches', async ({ page }) => {
    await fixtureApi(page, 'admin');
    await page.goto('/dashboard');
    await expect(page.getByText('Due today', { exact: true })).toBeVisible();

    const allBranchesSummary = page.waitForRequest(request =>
      request.url().includes('/api/v1/orders/summary') && request.url().includes('branch=all'),
    );
    await page.getByRole('button', { name: 'Branch scope' }).click();
    await page.getByRole('menuitemradio', { name: 'All branches' }).click();
    await expect(page).toHaveURL(/\/dashboard\?branch=all$/);
    await allBranchesSummary;
    await expect(page.getByText('Due today', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toHaveCount(0);
  });

  test('shows the same labeled branch scope control across operational reports', async ({ page }) => {
    await fixtureApi(page, 'admin');

    for (const width of [320, 768, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      for (const route of ['/dashboard', '/orders', '/inventory', '/analytics']) {
        await page.goto(route);
        await expect(page.getByRole('button', { name: 'Branch scope' })).toBeVisible();
        await expect(page.getByText('Branch', { exact: true }).first()).toBeVisible();
        await fitsWidth(page);
      }
    }

    await fixtureApi(page, 'staff');
    await page.goto('/orders');
    await expect(page.getByRole('button', { name: 'Branch scope' })).toHaveCount(0);
  });

  test('sidebar daily work pages follow the requested order', async ({ page }) => {
    await fixtureApi(page, 'admin');
    await page.goto('/dashboard');

    const dailyWork = page.getByRole('group', { name: 'Daily work' });
    const links = dailyWork.getByRole('link');
    await expect(links).toHaveCount(5);
    const paths = await links.evaluateAll(anchors =>
      anchors.map(anchor => new URL((anchor as HTMLAnchorElement).href).pathname),
    );
    expect(paths).toEqual(['/dashboard', '/inventory', '/pos', '/orders', '/customers']);
  });

  test('keeps a selected branch across dashboard links and supported sidebar pages', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await fixtureApi(page, 'admin');
    await page.goto('/dashboard?branch=all');

    await page.getByRole('link', { name: /open the unpaid list/i }).click();
    await expect(page).toHaveURL(/\/orders\?unpaid=true&branch=all$/);
    const navigation = page.getByRole('navigation');
    await expect(navigation.getByRole('link', { name: 'Analytics' })).toHaveAttribute('href', '/analytics?branch=all');
    await expect(navigation.getByRole('link', { name: 'Point of Sale' })).toHaveAttribute('href', '/pos');
    const summaryRequest = page.waitForRequest((request) => request.url().includes('/api/v1/analytics/summary'));
    await navigation.getByRole('link', { name: 'Analytics' }).click();
    await expect(page).toHaveURL(/\/analytics\?branch=all$/);
    await expect(page.getByRole('button', { name: 'Branch scope' })).toBeVisible();
    expect((await summaryRequest).url()).toContain('branch=all');

    await navigation.getByRole('link', { name: 'Inventory' }).click();
    await expect(page).toHaveURL(/\/inventory\?branch=all$/);
  });

  test('carries branch context from a nested analytics page to another module', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await fixtureApi(page, 'admin');
    await page.goto('/analytics/sales?branch=all');

    await page.getByRole('navigation').getByRole('link', { name: 'Inventory' }).click();
    await expect(page).toHaveURL(/\/inventory\?branch=all$/);
  });

  test('keeps the selected branch when returning from an analytics report', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await fixtureApi(page, 'admin');
    await page.goto('/analytics/sales?branch=all');

    const branchPicker = page.getByRole('button', { name: 'Branch scope' });
    await expect(branchPicker).toBeVisible();
    await branchPicker.click();
    await page.getByRole('menuitemradio', { name: 'Nasugbu' }).click();
    await expect(page).toHaveURL(/\/analytics\/sales\?branch=nasugbu$/);
    await page.getByRole('link', { name: 'Back to Analytics' }).click();
    await expect(page).toHaveURL(/\/analytics\?branch=nasugbu$/);
  });

  test('admins can manage inventory across branch scopes', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'admin');
    await page.goto('/inventory?branch=all');
    await expect(page.getByRole('button', { name: 'Branch scope' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Stock' })).toBeVisible();
    const itemRow = page.getByRole('row').filter({ hasText: item.sku });
    await itemRow.click();
    await expect(page.getByText('Balayan', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Restock', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit Full Form' })).toBeVisible();

    const inventoryRequest = page.waitForRequest(request => request.url().includes('/api/v1/inventory?') && request.url().includes('branch=nasugbu'));
    await page.goto('/inventory?branch=nasugbu');
    expect((await inventoryRequest).url()).toContain('branch=nasugbu');
    await expect(page.getByRole('button', { name: 'Add Stock' })).toBeVisible();

    await page.goto('/inventory');
    await expect(page.getByRole('button', { name: 'Add Stock' })).toBeVisible();
  });

  test('POS opened from All branches shows only the signed-in admin\'s assigned branch inventory', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'admin');
    const otherBranchItem = { ...item, id: 'nasugbu-stock', sku: 'NASUGBU-STOCK', name: 'Nasugbu branch paper', branchId: 'nasugbu' };
    await page.route('**/api/v1/inventory*', route => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({ json: { data: { data: [item, otherBranchItem], page: 1, limit: 100, total: 2 } } });
    });

    await page.goto('/pos?branch=all');

    await expect(page.getByRole('button', { name: new RegExp(item.name) })).toBeVisible();
    await expect(page.getByText(otherBranchItem.name, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('searchbox', { name: 'Search catalog' }).or(page.getByRole('textbox', { name: 'Search catalog' }))).toBeVisible();
  });

  test('restock failures show an assertive toast and keep the inline recovery message', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'admin', 'with-rows');
    const failureMessage = 'The stock adjustment was refused. Try again.';
    await page.route(`**/api/v1/inventory/${item.id}/movements*`, route => route.fulfill({
      status: 409,
      json: { error: { code: 'CONFLICT', message: failureMessage } },
    }));

    await page.goto('/inventory');
    await page.getByRole('row').filter({ hasText: item.sku }).click();
    const restockDialog = page.getByRole('dialog', { name: `Restock ${item.name}` });
    await restockDialog.getByRole('button', { name: 'Restock', exact: true }).click();

    const toast = page.getByRole('alert').filter({ hasText: failureMessage }).first();
    await expect(toast).toBeVisible();
    await expect(toast).toHaveAttribute('aria-live', 'assertive');
    await expect(restockDialog.getByText(failureMessage)).toBeVisible();
    await expect(restockDialog).toBeVisible();
  });

  test('order bulk-delete failures show a toast and retain the affected customer inline', async ({ page }) => {
    await fixtureApi(page, 'admin', 'with-rows');
    await page.route('**/api/v1/orders/**', async route => {
      const request = route.request();
      if (request.method() === 'DELETE' && new URL(request.url()).pathname === `/api/v1/orders/${order.id}`) {
        return route.fulfill({ status: 500, json: { error: { message: 'Synthetic delete failure' } } });
      }
      return route.fallback();
    });
    await page.goto('/orders');
    await page.getByRole('checkbox', { name: `Select order ${order.id}` }).check();
    await page.getByRole('button', { name: 'Delete 1 selected order' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirm Deletion' });
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog).toBeHidden();
    await expectBulkErrorToast(page, 'orders could not be deleted');
  });

  test('retail sale void failures show a toast and retain the sale inline', async ({ page }) => {
    await fixtureApi(page, 'admin', 'with-rows');
    await page.route('**/api/v1/payments/transactions/**', async route => {
      const request = route.request();
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith(`/${transaction.id}/void`)) {
        return route.fulfill({ status: 500, json: { error: { message: 'Synthetic void failure' } } });
      }
      return route.fallback();
    });
    await page.goto('/orders?view=retail');
    const saleRef = `#${transaction.id.replace('TRX-', '').slice(-8)}`;
    await page.getByRole('checkbox', { name: `Select ${saleRef}` }).check();
    await page.getByRole('button', { name: 'Void 1 selected sale' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirm Void' });
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog).toBeHidden();
    await expectBulkErrorToast(page, 'sales could not be voided');
  });

  test('archived-record restore failures show a toast and retain the record inline', async ({ page }) => {
    await fixtureApi(page, 'admin', 'with-rows');
    await page.route('**/api/v1/orders/**', async route => {
      const request = route.request();
      if (request.method() === 'POST' && new URL(request.url()).pathname === `/api/v1/orders/${order.id}/restore`) {
        return route.fulfill({ status: 500, json: { error: { message: 'Synthetic restore failure' } } });
      }
      return route.fallback();
    });
    await page.goto('/orders?view=archived');
    await page.getByRole('checkbox', { name: `Select ${formatOrderRef(order.id)}` }).check();
    await page.getByRole('button', { name: 'Restore 1 selected record' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirm Restore' });
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog).toBeHidden();
    await expectBulkErrorToast(page, 'records could not be restored');
  });

  test('inventory bulk-delete failures show a toast and retain the SKU inline', async ({ page }) => {
    await fixtureApi(page, 'admin', 'with-rows');
    await page.route('**/api/v1/inventory/**', async route => {
      const request = route.request();
      if (request.method() === 'DELETE' && new URL(request.url()).pathname === `/api/v1/inventory/${item.id}`) {
        return route.fulfill({ status: 500, json: { error: { message: 'Synthetic delete failure' } } });
      }
      return route.fallback();
    });
    await page.goto('/inventory');
    await page.getByRole('checkbox', { name: `Select ${item.sku}` }).check();
    await page.getByRole('button', { name: 'Delete 1 selected stock item' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirm Deletion' });
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog).toBeHidden();
    await expectBulkErrorToast(page, 'stock items could not be deleted');
  });

  test('insight-history bulk-delete failures show a toast and retain the report inline', async ({ page }) => {
    await fixtureApi(page, 'admin', 'with-rows');
    await page.route('**/api/v1/analytics/insights/**', async route => {
      const request = route.request();
      if (request.method() === 'DELETE' && new URL(request.url()).pathname === `/api/v1/analytics/insights/${insightHistoryRecord.id}`) {
        return route.fulfill({ status: 500, json: { error: { message: 'Synthetic delete failure' } } });
      }
      return route.fallback();
    });
    await page.goto('/analytics/sales/history');
    const checkbox = page.getByRole('checkbox', { name: /Select the insight generated/ });
    await checkbox.check();
    await page.getByRole('button', { name: 'Delete 1 selected generated insight' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirm Deletion' });
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog).toBeHidden();
    await expectBulkErrorToast(page, 'generated insights could not be deleted');
  });

  test('admins can select and manage custom orders and retail sales across branches', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'admin', 'with-rows');
    const writes: Array<{ method: string; url: string }> = [];
    await page.route('**/api/v1/orders/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.pathname === `/api/v1/orders/${order.id}/archive`) {
        writes.push({ method: request.method(), url: request.url() });
        return route.fulfill({ status: 204 });
      }
      if (request.method() === 'DELETE' && url.pathname === `/api/v1/orders/${order.id}`) {
        writes.push({ method: request.method(), url: request.url() });
        return route.fulfill({ status: 204 });
      }
      return route.fallback();
    });
    await page.route('**/api/v1/payments/transactions/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.pathname === `/api/v1/payments/transactions/${transaction.id}/void`) {
        writes.push({ method: request.method(), url: request.url() });
        return route.fulfill({ json: { data: { ...transaction, status: 'voided' } } });
      }
      return route.fallback();
    });

    await page.goto('/orders?branch=all');
    const orderCheckbox = page.getByRole('checkbox', { name: `Select order ${order.id}` });
    await expect(orderCheckbox).toBeEnabled();
    await orderCheckbox.check();
    await page.getByRole('button', { name: 'Archive 1 selected order' }).click();
    const archiveOrderDialog = page.getByRole('dialog', { name: 'Confirm Archive' });
    await archiveOrderDialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(archiveOrderDialog).toBeHidden();
    expect(writes.at(-1)?.url).toContain('branch=balayan');
    expect(writes.at(-1)?.url).not.toContain('branch=all');

    await page.goto('/orders?branch=all');
    await page.getByRole('checkbox', { name: `Select order ${order.id}` }).check();
    await page.getByRole('button', { name: 'Delete 1 selected order' }).click();
    const deleteOrderDialog = page.getByRole('dialog', { name: 'Confirm Deletion' });
    await deleteOrderDialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(deleteOrderDialog).toBeHidden();
    expect(writes.at(-1)?.method).toBe('DELETE');
    expect(writes.at(-1)?.url).toContain('branch=balayan');
    expect(writes.at(-1)?.url).not.toContain('branch=all');

    await page.goto('/orders?view=retail&branch=all');
    const saleRef = `#${transaction.id.replace('TRX-', '').slice(-8)}`;
    const saleCheckbox = page.getByRole('checkbox', { name: `Select ${saleRef}` });
    await expect(saleCheckbox).toBeEnabled();
    await saleCheckbox.check();
    await page.getByRole('button', { name: 'Void 1 selected sale' }).click();
    const voidDialog = page.getByRole('dialog', { name: 'Confirm Void' });
    await voidDialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(voidDialog).toBeHidden();
    expect(writes.at(-1)?.method).toBe('POST');
    expect(writes.at(-1)?.url).toContain('/void?branch=balayan');
    expect(writes.at(-1)?.url).not.toContain('branch=all');
  });

  test('admins can edit, select, create, and delete customers in the all-branches view', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 850 });
    await fixtureApi(page, 'admin', 'with-rows');
    const writes: Array<{ method: string; url: string }> = [];
    await page.route('**/api/v1/customers**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.slice('/api/v1'.length);
      if (request.method() === 'GET' && path.endsWith('/order-count')) {
        return route.fulfill({ json: { data: { orderCount: 0 } } });
      }
      if (request.method() === 'PATCH' || request.method() === 'POST' || request.method() === 'DELETE') {
        writes.push({ method: request.method(), url: request.url() });
        if (request.method() === 'DELETE') return route.fulfill({ status: 204 });
        const body = request.postDataJSON() as Record<string, unknown>;
        return route.fulfill({ status: request.method() === 'POST' ? 201 : 200, json: { data: { ...customer, ...body } } });
      }
      return route.fallback();
    });

    await page.goto('/customers?branch=all');
    await expect(page.getByRole('button', { name: 'Branch scope' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Date Created' })).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Name' })).toBeVisible();
    const checkbox = page.getByRole('checkbox', { name: `Select ${customer.name}` });
    await expect(checkbox).toBeEnabled();
    await checkbox.check();
    await expect(page.getByRole('button', { name: 'Delete 1 selected customer' })).toBeEnabled();
    await checkbox.uncheck();

    await page.getByRole('button', { name: customer.name, exact: true }).click();
    const editDialog = page.getByRole('dialog', { name: 'Edit Customer' });
    const customerFieldLabels = await editDialog.locator('form label').allTextContents();
    expect(customerFieldLabels.map((label) => label.replace(/\* \(required\)/g, '').trim())).toEqual(['Full name', 'Phone number', 'Email address', 'Notes']);
    const phoneField = editDialog.getByRole('textbox', { name: 'Phone number' });
    await expect(phoneField).toHaveAttribute('required', '');
    await phoneField.fill('');
    await editDialog.getByRole('button', { name: 'Save Changes' }).click();
    expect(writes).toHaveLength(0);
    const notesField = editDialog.getByRole('textbox', { name: 'Notes' });
    await expect(notesField).toHaveAttribute('rows', '3');
    await expect(notesField).toHaveCSS('resize', 'vertical');
    await phoneField.fill(customer.phone);
    await editDialog.getByRole('textbox', { name: 'Email address' }).fill('updated@example.test');
    await editDialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(editDialog).toBeHidden();

    await page.getByRole('checkbox', { name: `Select ${customer.name}` }).check();
    await page.getByRole('button', { name: 'Delete 1 selected customer' }).click();
    const deleteDialog = page.getByRole('dialog', { name: 'Confirm Deletion' });
    await deleteDialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(deleteDialog).toBeHidden();

    await page.getByRole('button', { name: 'Add Customer' }).click();
    const createDialog = page.getByRole('dialog', { name: 'Add Customer' });
    await createDialog.getByRole('textbox', { name: 'Full name' }).fill('All Branches Customer');
    await createDialog.getByRole('textbox', { name: 'Phone number' }).fill('09123456780');
    await createDialog.getByRole('button', { name: 'Add Customer' }).click();
    await expect(createDialog).toBeHidden();

    expect(writes.map(({ method }) => method)).toEqual(['PATCH', 'DELETE', 'POST']);
    for (const write of writes) {
      expect(write.url).toContain('branch=balayan');
      expect(write.url).not.toContain('branch=all');
    }
  });
});

test.describe('settings context', () => {
test('shows only receipt address in receipt details and explains branch VAT defaults on phone and desktop', async ({ page }) => {
    await fixtureApi(page, 'admin');

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      await page.goto('/settings');
      const businessPanel = page.getByRole('tabpanel', { name: 'Business' });
      await expect(businessPanel.getByRole('heading', { name: 'Receipt details' })).toBeVisible();
      await expect(businessPanel.getByText('This branch address is printed on receipts.')).toBeVisible();
      await expect(businessPanel.getByText('Company name is fixed.')).toHaveCount(0);
      await expect(businessPanel.getByText('Company name', { exact: true })).toHaveCount(0);
      await expect(businessPanel.getByLabel(/Address/)).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Business logo', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Upload image' })).toHaveCount(0);
      await expect(page.getByLabel('Currency Symbol')).toHaveCount(0);
      await expect(page.getByText('This rate applies to POS carts at this branch and can only be changed here by an administrator.')).toBeVisible();
      await expect(businessPanel.getByRole('spinbutton', { name: 'Default VAT Rate (%)' })).toBeVisible();
      await expect(businessPanel.getByRole('button', { name: 'Save VAT rate' })).toBeVisible();
      await fitsWidth(page);
    }
  });

  test('saves editable quantity discount ranges and the Buy X threshold', async ({ page }) => {
    await fixtureApi(page, 'admin');
    let savedPayload: Record<string, unknown> | undefined;
    await page.route('**/api/v1/settings', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      savedPayload = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({ json: { data: {
        ...savedPayload,
        businessName: 'IC Printing Services', address: 'Balayan', logoUrl: null,
        vatRate: 0, currencySymbol: '₱', updatedAt: '2026-11-15T00:00:00Z',
      } } });
    });
    await page.goto('/settings');
    await page.getByRole('spinbutton', { name: 'Discount tier 1 minimum quantity' }).fill('4');
    await page.getByRole('spinbutton', { name: 'Discount tier 1 maximum quantity' }).fill('8');
    await page.getByRole('spinbutton', { name: 'Discount tier 1 percentage' }).fill('6.5');
    await page.getByRole('spinbutton', { name: 'Custom orders Buy X, get 1 free qualifying quantity' }).fill('6');
    await page.getByRole('button', { name: 'Save discount offers' }).click();
    await expect.poll(() => savedPayload).toBeDefined();
    expect(savedPayload).toMatchObject({
      quantityDiscountTiers: [
        { minQuantity: 4, maxQuantity: 8, percent: 6.5 },
        { minQuantity: 11, maxQuantity: 20, percent: 8 },
        { minQuantity: 21, maxQuantity: 50, percent: 10 },
        { minQuantity: 51, maxQuantity: 100, percent: 15 },
      ],
      buyXGetOneThreshold: 6,
    });
  });

  test('branch address save failures appear beside address fields', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await fixtureApi(page, 'admin');
    await page.route('**/api/v1/settings', async route => {
      if (route.request().method() === 'PATCH') {
        return route.fulfill({ status: 409, json: { error: { message: 'Address could not be saved right now.' } } });
      }
      return route.fallback();
    });
    await page.goto('/settings');
    const address = page.getByRole('textbox', { name: /Address/ });
    const addressSave = page.getByRole('button', { name: 'Save address' });
    const addressFields = addressSave.locator('xpath=../..');
    await address.fill('Balayan, Batangas');
    await page.getByRole('tab', { name: 'Notifications' }).click();
    await page.getByRole('tab', { name: 'Business', exact: true }).click();
    await addressSave.click();
    await expect(addressFields.getByRole('alert')).toContainText('Address could not be saved right now.');
    await expect(address).toHaveValue('Balayan, Batangas');
    await expect(page.getByRole('tabpanel', { name: 'Business' }).getByRole('heading', { name: 'Receipt details' })).toBeVisible();
  });
});

test('user form focuses staff identity and keeps its actions reachable across widths', async ({ page }) => {
  await fixtureApi(page, 'admin');

  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/users');
    const addUser = page.getByRole('button', { name: 'Add User' });
    await addUser.click();

    const dialog = page.getByRole('dialog', { name: 'Create User' });
    const identity = dialog.getByRole('textbox', { name: /Staff identity/ });
    await expect(identity).toBeFocused();
    await expect(dialog.getByText(/(?:Staff|Admin) Page Access/)).toHaveCount(0);
    const panel = dialog.locator('.surface-modal');
    const panelBounds = await panel.boundingBox();
    expect(panelBounds).not.toBeNull();
    expect(panelBounds!.x).toBeGreaterThanOrEqual(0);
    expect(panelBounds!.x + panelBounds!.width).toBeLessThanOrEqual(width);

    const create = dialog.getByRole('button', { name: 'Create User', exact: true });
    await create.scrollIntoViewIfNeeded();
    await fitsViewport(page, create);
    await fitsWidth(page);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(addUser).toBeFocused();
  }
});

test('user save blocks dismissal while pending and retains fields after refusal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtureApi(page, 'admin');

  let releaseSave!: () => void;
  const savePending = new Promise<void>(resolve => { releaseSave = resolve; });
  await page.route('**/api/v1/users', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    await savePending;
    return route.fulfill({
      status: 409,
      json: { error: { message: 'An account with this email already exists.' } },
    });
  });

  await page.goto('/users');
  const addUser = page.getByRole('button', { name: 'Add User' });
  await addUser.click();
  const dialog = page.getByRole('dialog', { name: 'Create User' });
  await dialog.getByRole('textbox', { name: /Staff identity/ }).fill('Avery Print Staff');
  await dialog.getByRole('textbox', { name: /Email/ }).fill('avery@example.test');
  await dialog.getByRole('textbox', { name: /Phone/ }).fill('09171234567');
  await dialog.getByLabel(/Branch/).selectOption({ label: 'Balayan' });
  await expect(dialog.getByRole('textbox', { name: 'Position' })).toHaveCount(0);
  await dialog.locator('input[type="password"]').fill('AverySecure!2026');

  const create = dialog.getByRole('button', { name: 'Create User', exact: true });
  const requestStarted = page.waitForRequest(request => request.url().includes('/api/v1/users') && request.method() === 'POST');
  await create.click();
  await requestStarted;
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: /Close/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();

  releaseSave();
  await expect(dialog.getByRole('alert')).toContainText('An account with this email already exists.');
  await expect(dialog.getByRole('textbox', { name: /Staff identity/ })).toHaveValue('Avery Print Staff');
  await expect(dialog.getByRole('textbox', { name: /Email/ })).toHaveValue('avery@example.test');
  await expect(dialog.getByRole('textbox', { name: /Phone/ })).toHaveValue('09171234567');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(addUser).toBeFocused();
});

test('Create User uploads the selected profile photo after the account is created', async ({ page }) => {
  await fixtureApi(page, 'admin');
  const photoApi = await mockCreateUserPhotoApi(page);
  await page.goto('/users');
  await page.getByRole('button', { name: 'Add User' }).click();

  const dialog = page.getByRole('dialog', { name: 'Create User' });
  await fillCreateUserForm(dialog, 'avery.photo@example.test');
  await chooseAndCropCreateUserPhoto(page, dialog);
  await dialog.getByRole('button', { name: 'Create User', exact: true }).click();
  await expect(dialog).toBeHidden();

  expect(photoApi.events).toEqual(['create', 'photo-intent', 'photo-bytes', 'photo-complete']);
  const stats = photoApi.getStats();
  expect(stats.createCalls).toBe(1);
  expect(stats.prepareCalls).toBe(1);
  expect(stats.completeCalls).toBe(1);
  expect(stats.photoMetadata?.fileName).toBe('profile.png');
  expect(['image/jpeg', 'image/webp']).toContain(stats.photoMetadata?.contentType);
  expect(stats.photoMetadata?.sizeBytes).toEqual(expect.any(Number));
  expect(stats.photoMetadata?.sizeBytes as number).toBeGreaterThan(0);
});

test('Create User keeps the new account and offers photo retry when upload fails', async ({ page }) => {
  await fixtureApi(page, 'admin');
  const photoApi = await mockCreateUserPhotoApi(page, true);
  await page.goto('/users');
  await page.getByRole('button', { name: 'Add User' }).click();

  const createDialog = page.getByRole('dialog', { name: 'Create User' });
  await fillCreateUserForm(createDialog, 'avery.photo.retry@example.test');
  await chooseAndCropCreateUserPhoto(page, createDialog);
  await createDialog.getByRole('button', { name: 'Create User', exact: true }).click();

  const editDialog = page.getByRole('dialog', { name: 'Edit User' });
  await expect(editDialog.getByRole('alert')).toContainText('The server could not confirm the change');
  await expect(editDialog.getByRole('button', { name: 'Retry upload' })).toBeVisible();
  expect(photoApi.getStats().createCalls).toBe(1);

  await editDialog.getByRole('button', { name: 'Retry upload' }).click();
  await expect(editDialog.getByRole('button', { name: 'Retry upload' })).toHaveCount(0);
  await expect(editDialog.getByRole('alert')).toHaveCount(0);
  await expect(editDialog.getByRole('button', { name: 'Save Changes' })).toBeVisible();
  expect(photoApi.events).toEqual([
    'create', 'photo-intent', 'photo-bytes', 'photo-complete',
    'photo-intent', 'photo-bytes', 'photo-complete',
  ]);
  expect(photoApi.getStats().createCalls).toBe(1);
  await editDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(editDialog).toBeHidden();
});

test('profile photo crop focuses Cancel, supports keyboard zoom, and returns to photo selection', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');
  let photoUploads = 0;
  await page.route('**/api/v1/users/*/photo', async route => {
    if (route.request().method() === 'POST') photoUploads += 1;
    return route.fallback();
  });

  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/users');
    const userRecord = page.getByRole('button', { name: directoryUser.name, exact: true });
    await userRecord.click();
    const editDialog = page.getByRole('dialog', { name: 'Edit User' });
    const choosePhoto = editDialog.getByRole('button', { name: 'Choose photo' });
    await choosePhoto.focus();
    await editDialog.getByLabel('Choose a profile photo').setInputFiles({
      name: 'profile.png',
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64'),
    });

    const cropDialog = page.getByRole('dialog', { name: 'Crop photo' });
    await expect(cropDialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    const cropPanel = cropDialog.locator('.surface-modal');
    const panelBounds = await cropPanel.boundingBox();
    expect(panelBounds).not.toBeNull();
    expect(panelBounds!.x).toBeGreaterThanOrEqual(0);
    expect(panelBounds!.x + panelBounds!.width).toBeLessThanOrEqual(width);
    await expect(cropDialog.getByText('profile.png')).toBeVisible();
    const zoom = cropDialog.getByRole('slider', { name: 'Zoom' });
    await expect(zoom).toHaveValue('1');
    await zoom.focus();
    await page.keyboard.press('ArrowRight');
    await expect(zoom).toHaveValue('1.01');
    await fitsWidth(page);

    await page.keyboard.press('Escape');
    await expect(cropDialog).toBeHidden();
    await expect(editDialog).toBeVisible();
    await expect(choosePhoto).toBeFocused();
    expect(photoUploads).toBe(0);
  }
});

test('destructive confirmation focuses Cancel and stays open during a pending request', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtureApi(page, 'admin', 'with-rows');
  let markDeleteStarted!: () => void;
  const deleteStarted = new Promise<void>(resolve => { markDeleteStarted = resolve; });
  let releaseDelete!: () => void;
  const pendingDelete = new Promise<void>(resolve => { releaseDelete = resolve; });
  await page.route('**/api/v1/customers/fixture-customer', async route => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    markDeleteStarted();
    await pendingDelete;
    return route.fulfill({ status: 409, json: { error: { message: 'This customer could not be deleted.' } } });
  });
  await page.goto('/customers');
  await page.getByRole('checkbox', { name: `Select ${customer.name}` }).check();
  const openConfirm = page.getByRole('button', { name: `Delete 1 selected customer` });
  await openConfirm.click();

  const dialog = page.getByRole('dialog', { name: 'Confirm Deletion' });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused();
  await expect(dialog.getByText(customer.name, { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(openConfirm).toBeFocused();

  await page.getByRole('button', { name: `Delete 1 selected customer` }).click();
  const reopened = page.getByRole('dialog', { name: 'Confirm Deletion' });
  await reopened.getByRole('button', { name: 'Confirm' }).click();
  await deleteStarted;
  await expect(reopened.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await expect(reopened.getByRole('button', { name: 'Close modal' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(reopened).toBeVisible();

  releaseDelete();
  await expect(reopened.getByRole('alert')).toContainText('This customer could not be deleted.');
  await expect(reopened.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  await reopened.getByRole('button', { name: 'Cancel' }).click();
  await expect(reopened).toBeHidden();
  await expect(page.getByRole('button', { name: 'Delete 1 selected customer' })).toBeFocused();
});

test('design create and edit forms focus their required name fields and restore focus', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');

  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/inventory?surface=designs&designView=list');
    await expect(page.getByRole('columnheader', { name: 'Added' })).toHaveCount(0);
    const upload = page.getByRole('button', { name: 'Upload Design' });
    await upload.click();

    const addDialog = page.getByRole('dialog', { name: 'Upload New Design' });
    await expect(addDialog.getByRole('textbox', { name: /Design Name/ })).toBeFocused();
    const addPanel = addDialog.locator('.surface-modal');
    const addBounds = await addPanel.boundingBox();
    expect(addBounds).not.toBeNull();
    expect(addBounds!.x).toBeGreaterThanOrEqual(0);
    expect(addBounds!.x + addBounds!.width).toBeLessThanOrEqual(width);
    await addDialog.getByRole('button', { name: 'Upload Design', exact: true }).scrollIntoViewIfNeeded();
    await fitsViewport(page, addDialog.getByRole('button', { name: 'Upload Design', exact: true }));
    await fitsWidth(page);
    await page.keyboard.press('Escape');
    await expect(addDialog).toBeHidden();
    await expect(upload).toBeFocused();

    const designRow = page.getByRole('button', { name: design.name, exact: true });
    await designRow.click();
    const editDialog = page.getByRole('dialog', { name: `Edit ${design.name}` });
    await expect(editDialog.getByRole('textbox', { name: /Design Name/ })).toBeFocused();
    await expect(editDialog.getByText('Created Date', { exact: true })).toHaveCount(0);
    const save = editDialog.getByRole('button', { name: 'Save Changes' });
    await save.scrollIntoViewIfNeeded();
    await fitsViewport(page, save);
    await fitsWidth(page);
    await page.keyboard.press('Escape');
    await expect(editDialog).toBeHidden();
    await expect(designRow).toBeFocused();
  }
});

for (const { assignedBranchId, targetBranchId, direction } of [
  { assignedBranchId: 'balayan', targetBranchId: 'nasugbu', direction: 'Balayan to Nasugbu' },
  { assignedBranchId: 'nasugbu', targetBranchId: 'balayan', direction: 'Nasugbu to Balayan' },
]) {
  test(`head-office admins can edit designs across branches (${direction})`, async ({ page }) => {
    await fixtureApi(page, 'admin', 'with-rows', assignedBranchId);
    const branchDesign = {
      ...design,
      branchId: targetBranchId,
      branchName: targetBranchId === 'balayan' ? 'Balayan' : 'Nasugbu',
    };
    const writes: Array<{ url: string; body: Record<string, unknown> }> = [];
    await page.route('**/api/v1/designs**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice('/api/v1'.length);
      if (request.method() === 'GET' && path === '/designs') {
        return route.fulfill({ json: { data: { data: [branchDesign], page: 1, limit: 20, total: 1 } } });
      }
      if (request.method() === 'PATCH' && path === `/designs/${branchDesign.id}`) {
        const body = request.postDataJSON() as Record<string, unknown>;
        writes.push({ url: request.url(), body });
        return route.fulfill({ json: { data: { ...branchDesign, ...body } } });
      }
      return route.fallback();
    });

    await page.goto(`/inventory?surface=designs&designView=list&branch=${targetBranchId}`);
    const designRow = page.getByRole('button', { name: branchDesign.name, exact: true });
    await expect(designRow).toBeVisible();
    await designRow.click();
    const editDialog = page.getByRole('dialog', { name: `Edit ${branchDesign.name}` });
    const nameField = editDialog.getByRole('textbox', { name: /Design Name/ });
    await expect(nameField).toBeEnabled();
    await nameField.fill(`${branchDesign.name} Updated`);
    await editDialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(editDialog).toBeHidden();

    expect(writes).toHaveLength(1);
    expect(new URL(writes[0].url).searchParams.get('branch')).toBe(targetBranchId);
    expect(writes[0].body.name).toBe(`${branchDesign.name} Updated`);
  });
}

for (const width of [320, 390]) {
  test('Orders toolbar keeps its controls touch-sized at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await fixtureApi(page, 'staff', 'with-rows');
    await page.goto('/orders');

    const targets = [
      ...await page.getByRole('radiogroup', { name: 'Order list' }).getByRole('radio').all(),
      ...await page.getByRole('radiogroup', { name: 'Filter by work phase' }).getByRole('radio').all(),
      page.getByRole('button', { name: 'Orders view' }),
      page.getByRole('textbox', { name: 'Search orders' }),
      page.getByRole('button', { name: /More filters/ }),
      page.getByRole('button', { name: 'Refresh' }),
      page.getByRole('button', { name: 'New POS Order' }),
    ];
    for (const target of targets) {
      await expect(target).toBeVisible();
      const box = await target.boundingBox();
      expect(box, 'Each Orders toolbar control should have a rendered target').not.toBeNull();
      expect(box!.height, 'Each Orders toolbar control should be at least 44px tall').toBeGreaterThanOrEqual(44);
    }
    await fitsWidth(page);
  });
}

test('Orders work phase switch has six tabs and filters both list and calendar views', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'admin', 'with-rows');
  await page.goto('/orders');

  const listSwitch = page.getByRole('radiogroup', { name: 'Order list' });
  const phaseSwitch = page.getByRole('radiogroup', { name: 'Filter by work phase' });
  const phaseNames = ['All', 'Pending', 'In Production', 'In Transit', 'Delivered', 'Cancelled'];
  await expect(phaseSwitch.getByRole('radio')).toHaveCount(phaseNames.length);
  for (const name of phaseNames) await expect(phaseSwitch.getByRole('radio', { name, exact: true })).toBeVisible();
  const listBounds = await listSwitch.boundingBox();
  const phaseBounds = await phaseSwitch.boundingBox();
  expect(listBounds).not.toBeNull();
  expect(phaseBounds).not.toBeNull();
  expect(phaseBounds!.y).toBeGreaterThanOrEqual(listBounds!.y + listBounds!.height);
  await expect(page.getByRole('combobox', { name: 'Filter by status' })).toHaveCount(0);

  const pendingRequest = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname === '/api/v1/orders' && url.searchParams.get('status') === 'Pending';
  });
  await phaseSwitch.getByRole('radio', { name: 'Pending', exact: true }).click();
  await pendingRequest;
  await expect(phaseSwitch.getByRole('radio', { name: 'Pending', exact: true })).toHaveAttribute('aria-checked', 'true');

  await page.goto('/orders?layout=month&cursor=2026-11-06');
  const calendarListSwitch = page.getByRole('radiogroup', { name: 'Order list' });
  const calendarPhaseSwitch = page.getByRole('radiogroup', { name: 'Filter by work phase' });
  const calendarListBounds = await calendarListSwitch.boundingBox();
  const calendarPhaseBounds = await calendarPhaseSwitch.boundingBox();
  expect(calendarListBounds).not.toBeNull();
  expect(calendarPhaseBounds).not.toBeNull();
  expect(calendarPhaseBounds!.y).toBeGreaterThanOrEqual(calendarListBounds!.y + calendarListBounds!.height);
  await expect(calendarPhaseSwitch.getByRole('radio')).toHaveCount(phaseNames.length);
  await expect(page.getByRole('combobox', { name: 'Filter by status' })).toHaveCount(0);

  const cancelledRequest = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname === '/api/v1/orders/calendar' && url.searchParams.get('status') === 'Cancelled';
  });
  await calendarPhaseSwitch.getByRole('radio', { name: 'Cancelled', exact: true }).click();
  await cancelledRequest;
  await expect(calendarPhaseSwitch.getByRole('radio', { name: 'Cancelled', exact: true })).toHaveAttribute('aria-checked', 'true');
});

test('Orders table places Delivered work after active orders', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'admin');
  const deliveredOrder = { ...order, id: 'delivered-order', customer: 'Delivered Client', status: 'Delivered' as const };
  const activeOrder = { ...order, id: 'active-order', customer: 'Open Client', status: 'Pending' as const };
  await page.route('**/api/v1/orders*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || url.pathname !== '/api/v1/orders') return route.fallback();
    return route.fulfill({ json: { data: { data: [deliveredOrder, activeOrder], page: 1, limit: 20, total: 2 } } });
  });

  await page.goto('/orders');

  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Open Client');
  await expect(rows.nth(0)).toContainText('Pending');
  await expect(rows.nth(1)).toContainText('Delivered Client');
  await expect(rows.nth(1)).toContainText('Delivered');
});

for (const width of [320, 390]) {
  test('Customer and Inventory controls stay touch-sized at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await fixtureApi(page, 'admin', 'with-rows');

    await page.goto('/customers');
    const customerToolbarTargets = [
      page.getByPlaceholder('Search...'),
      page.getByRole('button', { name: 'Refresh' }),
      page.getByRole('button', { name: 'Delete selected customers' }),
      page.getByRole('button', { name: 'Add Customer' }),
    ];
    for (const target of customerToolbarTargets) {
      await expect(target).toBeVisible();
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      expect(await target.evaluate(element => (element as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
    }
    await page.getByRole('button', { name: 'Add Customer' }).click();
    const customerDialog = page.getByRole('dialog', { name: 'Add Customer' });
    const customerFormTargets = [
      customerDialog.getByRole('textbox', { name: 'Full name' }),
      customerDialog.getByRole('textbox', { name: 'Phone number' }),
      customerDialog.getByRole('textbox', { name: 'Email address' }),
      customerDialog.getByRole('textbox', { name: 'Notes' }),
      customerDialog.getByRole('button', { name: 'Cancel' }),
      customerDialog.getByRole('button', { name: 'Add Customer' }),
    ];
    for (const target of customerFormTargets) {
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      expect(await target.evaluate(element => (element as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
    }
    await fitsWidth(page);

    await page.goto('/inventory');
    const inventorySurface = page.getByRole('radiogroup', { name: 'Inventory view' });
    const inventoryToolbarTargets = [
      ...await inventorySurface.getByRole('radio').all(),
      page.getByRole('button', { name: 'Stock view' }),
      page.getByRole('combobox', { name: 'Filter by stock level' }),
      page.getByPlaceholder('Search...'),
      page.getByRole('button', { name: 'Refresh' }),
      page.getByRole('button', { name: 'Delete selected stock items' }),
      page.getByRole('button', { name: 'Add Stock' }),
    ];
    for (const target of inventoryToolbarTargets) {
      await expect(target).toBeVisible();
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      expect(await target.evaluate(element => (element as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
    }
    for (const label of ['Refresh', 'Delete', 'Add Stock']) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    await fitsWidth(page);

    await page.getByRole('button', { name: 'Stock view' }).click();
    await page.getByRole('menuitemradio', { name: 'Image View' }).click();
    await expect(page.getByRole('button', { name: 'Stock view' })).toBeVisible();
    const imageSku = page.getByText(item.sku, { exact: true });
    const imageCategory = page.getByText(item.category, { exact: true });
    await expect(imageSku).toBeVisible();
    await expect(imageCategory).toBeVisible();
    const skuBounds = await imageSku.boundingBox();
    const categoryBounds = await imageCategory.boundingBox();
    expect(skuBounds).not.toBeNull();
    expect(categoryBounds).not.toBeNull();
    expect(categoryBounds!.y).toBeGreaterThanOrEqual(skuBounds!.y + skuBounds!.height);
    for (const target of [
      page.getByRole('button', { name: 'Stock view' }),
      page.getByRole('combobox', { name: 'Filter by stock level' }),
      page.getByPlaceholder('Search...'),
      page.getByRole('button', { name: 'Refresh' }),
      page.getByRole('button', { name: 'Delete selected stock items' }),
      page.getByRole('button', { name: 'Add Stock' }),
    ]) {
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      expect(await target.evaluate(element => (element as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
    }
    for (const label of ['Refresh', 'Delete', 'Add Stock']) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    await fitsWidth(page);

    await page.goto('/inventory?surface=designs');
    const designToolbarTargets = [
      ...await page.getByRole('radiogroup', { name: 'Inventory view' }).getByRole('radio').all(),
      page.getByRole('button', { name: 'Design view' }),
      page.getByPlaceholder('Search...'),
      page.getByRole('button', { name: 'Refresh' }),
      page.getByRole('button', { name: 'Delete selected designs' }),
      page.getByRole('button', { name: 'Upload Design' }),
    ];
    for (const target of designToolbarTargets) {
      await expect(target).toBeVisible();
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      expect(await target.evaluate(element => (element as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
    }
    for (const label of ['Refresh', 'Delete', 'Upload Design']) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    await fitsWidth(page);
  });
}

test('All branches insight history lists each branch and combined reports with labels', async ({ page }) => {
  await fixtureApi(page, 'admin');
  const records = [
    { ...insightHistoryRecord, id: 'balayan-insight', branchId: 'balayan', branchName: 'Balayan' },
    { ...insightHistoryRecord, id: 'nasugbu-insight', branchId: 'nasugbu', branchName: 'Nasugbu' },
    { ...insightHistoryRecord, id: 'combined-insight', branchId: null, branchName: null },
  ];
  await page.route('**/api/v1/analytics/insights?**', route => route.fulfill({
    json: { data: { items: records, total: records.length, page: 1, pageSize: 20 } },
  }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/analytics/sales/history?branch=all');

  const table = page.getByRole('table');
  await expect(table.locator('thead th')).toHaveText(['', 'Generated', 'Branch', 'Overview']);
  await expect(table.locator('tbody tr')).toHaveCount(3);
  await expect(table.getByText('Balayan', { exact: true })).toBeVisible();
  await expect(table.getByText('Nasugbu', { exact: true })).toBeVisible();
  await expect(table.getByText('All branches', { exact: true })).toBeVisible();
});

test('Inventory Reorder Recommendations restores Fit scores and thin-history labels', async ({ page }) => {
  await fixtureApi(page, 'admin');
  const forecastItems = [
    {
      name: 'Stable trend paper', sku: 'PAPER-STABLE', currentStock: 50, reorderLevel: 5,
      avgDailyDemand: 1, forecastDemand: 30, recommendedReorder: 0,
      unitPrice: 10, status: 'healthy' as const, r2: 0.82, thinHistory: false,
    },
    {
      name: 'Thin trend ink', sku: 'INK-THIN', currentStock: 2, reorderLevel: 5,
      avgDailyDemand: 1, forecastDemand: 30, recommendedReorder: 28,
      unitPrice: 10, status: 'critical' as const, r2: 0.62, thinHistory: true,
    },
    {
      name: 'Unscored trend fabric', sku: 'FABRIC-UNSCORED', currentStock: 20, reorderLevel: 5,
      avgDailyDemand: 0, forecastDemand: 0, recommendedReorder: 0,
      unitPrice: 10, status: 'healthy' as const, r2: null, thinHistory: false,
    },
    {
      name: 'Thin trend vinyl', sku: 'VINYL-THIN', currentStock: 1, reorderLevel: 5,
      avgDailyDemand: 0.2, forecastDemand: 6, recommendedReorder: 5,
      unitPrice: 10, status: 'critical' as const, r2: null, thinHistory: true,
    },
  ];
  await page.route('**/api/v1/analytics/inventory-forecast?**', route => route.fulfill({
    json: { data: { horizonDays: 30, items: forecastItems } },
  }));

  await page.goto('/analytics/forecast');
  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Fit', exact: true }) });
  await expect(table.getByRole('columnheader', { name: 'Fit', exact: true })).toBeAttached();

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    await expect(table.getByRole('columnheader', { name: 'Fit', exact: true })).toBeAttached();
    await expect(table.getByRole('row').filter({ hasText: 'Stable trend paper' }).locator('td').last()).toContainText('82%');
    await expect(table.getByRole('row').filter({ hasText: 'Thin trend ink' }).locator('td').last()).toContainText('62% · thin');
    await expect(table.getByRole('row').filter({ hasText: 'Unscored trend fabric' }).locator('td').last()).toContainText('—');
    await expect(table.getByRole('row').filter({ hasText: 'Thin trend vinyl' }).locator('td').last()).toContainText('thin');
    await expect(table.getByRole('row').filter({ hasText: 'Thin trend ink' }).locator('td').last()).toHaveAttribute('title', /fewer than three selling periods/);
    await fitsWidth(page);
  }
});

for (const [section, feature] of [['forecast', 'forecast'], ['sales', 'sales'], ['products', 'trend']]) {
  test(`Insight History for ${section} renders only Generated and Overview`, async ({ page }) => {
    await fixtureApi(page, 'admin');
    let finishLoading!: () => void;
    const loading = new Promise<void>(resolve => { finishLoading = resolve; });
    const record = { ...insightHistoryRecord, feature, createdByName: 'Legacy Insight Author' };
    await page.route('**/api/v1/analytics/insights?**', async route => {
      const params = new URL(route.request().url()).searchParams;
      expect(params.get('feature')).toBe(feature);
      await loading;
      const items = params.has('search') ? [] : [record];
      return route.fulfill({ json: { data: { items, total: items.length, page: 1, pageSize: 20 } } });
    });
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`/analytics/${section}/history?branch=balayan`);
    try {
      const skeleton = page.getByRole('status', { name: 'Loading table' });
      await expect(skeleton.getByRole('columnheader')).toHaveCount(3);
    } finally {
      finishLoading();
    }

    const table = page.getByRole('table');
    const row = table.locator('tbody tr');
    const overview = row.getByRole('button', { name: record.report.overview, exact: true });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 860 });
      await expect(table.locator('thead th')).toHaveText(['', 'Generated', 'Overview']);
      await expect(table.locator('colgroup col')).toHaveCount(3);
      await expect(row.getByRole('cell')).toHaveCount(3);
      await expect(row.locator('.record-label')).toHaveText(['Generated', 'Overview']);
      await expect(row).not.toContainText(/Legacy Insight Author|0\.9%/);
      await expect(overview).toBeVisible();
      await fitsWidth(page);
    }

    const checkbox = row.getByRole('checkbox');
    await checkbox.check();
    await expect(table.getByRole('columnheader', { name: '1 item selected' })).toHaveAttribute('colspan', '2');
    await expect(page.getByRole('button', { name: 'Delete 1 selected generated insight' })).toBeEnabled();
    await checkbox.uncheck();
    await overview.click();
    const dialog = page.getByRole('dialog', { name: 'Generated insight' });
    await expect(dialog.getByText(record.report.recommendedAction, { exact: true })).toBeVisible();
    await expect(dialog).not.toContainText(/Confidence|0\.9%/i);
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await page.getByPlaceholder('Search...').fill('No matching report');
    await expect(table.getByRole('cell', { name: 'No generated insights match your search.' })).toHaveAttribute('colspan', '3');
  });

  test(`Insight panel for ${section} hides confidence on new and previous insights`, async ({ page }) => {
    await fixtureApi(page, 'admin');
    if (feature === 'forecast') {
      await page.route('**/api/v1/analytics/inventory-forecast?**', route => route.fulfill({
        json: { data: { horizonDays: 30, items: [{
          name: 'Fixture paper', sku: 'PAPER', currentStock: 2, reorderLevel: 5,
          avgDailyDemand: 1, forecastDemand: 30, recommendedReorder: 28,
          unitPrice: 10, status: 'critical', r2: null, thinHistory: true,
        }] } },
      }));
    } else if (feature === 'trend') {
      await page.route('**/api/v1/analytics/product-trends?**', route => route.fulfill({
        json: { data: { bucket: 'month', buckets: [{ label: '2026-10', items: [{ name: 'Shirt', quantity: 5 }] }] } },
      }));
    }
    const saved = {
      ...insightHistoryRecord,
      feature,
      report: { ...insightHistoryRecord.report, overview: 'Previous insight overview', confidence: 83.7 },
    };
    const generated = {
      ...saved,
      id: 'new-fixture-insight',
      createdAt: '2026-11-06T04:00:00Z',
      report: { ...saved.report, overview: 'New insight overview', confidence: 97.1 },
    };
    await page.route('**/api/v1/analytics/insights?**', route => route.fulfill({
      json: { data: { items: [saved], total: 1, page: 1, pageSize: 20 } },
    }));
    await page.route('**/api/v1/analytics/insights', route => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON().feature).toBe(feature);
      return route.fulfill({ json: { data: generated } });
    });

    await page.goto(`/analytics/${section}`);
    const main = page.getByRole('main');
    await expect(main.getByText(saved.report.overview)).toBeVisible();
    await expect(main).not.toContainText(/Confidence|83\.7%/i);
    await main.getByRole('button', { name: 'Generate Insights' }).click();
    await expect(main.getByText(generated.report.overview)).toBeVisible();
    await expect(main).not.toContainText(/Confidence|97\.1%/i);

    await main.getByRole('button', { name: 'Insight history' }).click();
    await page.getByRole('menu', { name: 'Insight history' }).getByRole('menuitemradio', { checked: false }).click();
    await expect(main.getByText(saved.report.overview)).toBeVisible();
    await expect(main).not.toContainText(/Confidence|83\.7%/i);
  });
}

for (const width of [390, 1280]) {
  test('generated insight detail dialog respects its responsive maximum at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    await fixtureApi(page, 'admin', 'with-rows');
    await page.goto('/analytics/sales/history');
    await page.getByRole('button', { name: insightHistoryRecord.report.overview, exact: true }).click();

    const dialog = page.getByRole('dialog', { name: 'Generated insight' });
    await expect(dialog).toBeVisible();
    const panel = dialog.locator('.surface-modal');
    if (width > 640) {
      await expect.poll(async () => (await panel.boundingBox())?.width ?? 0).toBeGreaterThan(639);
    }
    const bounds = await panel.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.width).toBeLessThanOrEqual(640);
    if (width > 640) expect(bounds!.width).toBeGreaterThan(639);
    await fitsWidth(page);
  });
}

test('empty list messages distinguish no data from no search matches', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'admin', 'empty');

  await page.goto('/customers');
  await expect(page.getByText('No customers yet.', { exact: true })).toBeVisible();
  await page.locator('input[placeholder="Search..."]').fill('no such customer');
  await expect(page.getByText('No customers match your search.', { exact: true })).toBeVisible();

  await page.goto('/users');
  await expect(page.getByText('No users to display.', { exact: true })).toBeVisible();
  await page.locator('input[placeholder="Search..."]').fill('no such user');
  await expect(page.getByText('No users match your search.', { exact: true })).toBeVisible();
  await page.locator('input[placeholder="Search..."]').fill('');
  await page.goto('/users?usersView=image');
  await expect(page.getByText('No users to display.', { exact: true })).toBeVisible();

});

test('Users image cards open for keyboard users and restore focus after Escape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtureApi(page, 'admin', 'with-rows');
  await page.goto('/users?usersView=image');

  const editButton = page.getByRole('button', { name: `Edit ${directoryUser.name}` });
  await expect(editButton).toBeVisible();
  await fitsWidth(page);
  await editButton.focus();
  await expect(editButton).toBeFocused();
  expect(await editButton.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe('none');
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Edit User' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Position' })).toHaveCount(0);
  await expect(dialog.getByRole('textbox', { name: 'Full Name' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(editButton).toBeFocused();
});

test('Design image cards open for keyboard users and restore focus after Escape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtureApi(page, 'admin', 'with-rows');
  await page.goto('/inventory?surface=designs');
  const designView = page.getByRole('button', { name: 'Design view' });
  await expect(designView).toHaveText('List View');
  await expect(page.getByRole('row', { name: new RegExp(design.name) })).toBeVisible();
  await designView.click();
  await page.getByRole('menuitemradio', { name: 'Image View' }).click();
  await page.reload();
  await expect(designView).toHaveText('Image View');

  const editButton = page.getByRole('button', { name: `Edit design ${design.name}` });
  await expect(editButton).toBeVisible();
  await fitsWidth(page);
  await editButton.focus();
  await expect(editButton).toBeFocused();
  expect(await editButton.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe('none');
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: `Edit ${design.name}` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: /Design Name/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(editButton).toBeFocused();
});

test('customer save failure is announced and preserves the entered form values', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtureApi(page, 'admin');
  let resumeSave!: () => void;
  await page.route('**/api/v1/customers', async route => {
    if (route.request().method() === 'POST') {
      await new Promise<void>(resolve => { resumeSave = resolve; });
      return route.fulfill({ status: 409, json: { error: { message: 'A customer with this phone number already exists.' } } });
    }
    return route.fallback();
  });
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Add Customer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Customer' });
  await dialog.getByRole('textbox', { name: 'Full name' }).fill('Duplicate phone test');
  await dialog.getByRole('textbox', { name: 'Phone number' }).fill('09123456789');
  const addButton = dialog.getByRole('button', { name: 'Add Customer' });
  await Promise.all([
    page.waitForRequest(request => request.url().endsWith('/api/v1/customers') && request.method() === 'POST'),
    addButton.click(),
  ]);
  await expect(dialog.getByRole('status')).toHaveText('Saving customer…');
  await expect(dialog.getByRole('button', { name: 'Close modal' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Full name' })).toHaveValue('Duplicate phone test');
  resumeSave();
  const alert = dialog.getByRole('alert');
  await expect(alert).toContainText('A customer with this phone number already exists.');
  await expect(dialog.getByRole('textbox', { name: 'Full name' })).toHaveValue('Duplicate phone test');
  await expect(dialog.getByRole('textbox', { name: 'Phone number' })).toHaveValue('09123456789');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('customer edit refusal keeps the edited values available for correction', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtureApi(page, 'admin', 'with-rows');
  await page.route('**/api/v1/customers/**', async route => {
    if (route.request().method() === 'PATCH') {
      return route.fulfill({ status: 409, json: { error: { message: 'A customer with this phone number already exists.' } } });
    }
    return route.fallback();
  });
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Fixture Customer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Customer' });
  await dialog.getByRole('textbox', { name: 'Full name' }).fill('Edited Customer Name');
  await dialog.getByRole('textbox', { name: 'Phone number' }).fill('09111111111');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(dialog.getByRole('alert')).toContainText('A customer with this phone number already exists.');
  await expect(dialog.getByRole('textbox', { name: 'Full name' })).toHaveValue('Edited Customer Name');
  await expect(dialog.getByRole('textbox', { name: 'Phone number' })).toHaveValue('09111111111');
  await expect(dialog).toBeVisible();
});

test('customer name validation rejects whitespace before sending a request', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtureApi(page, 'admin');
  let createRequests = 0;
  await page.route('**/api/v1/customers', async route => {
    if (route.request().method() === 'POST') createRequests += 1;
    return route.fallback();
  });
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Add Customer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Customer' });
  const name = dialog.getByRole('textbox', { name: 'Full name' });
  await name.fill('   ');
  await dialog.getByRole('button', { name: 'Add Customer' }).click();
  await expect(name).toBeFocused();
  expect(await name.evaluate((element: HTMLInputElement) => element.validity.valid)).toBe(false);
  expect(await name.evaluate((element: HTMLInputElement) => element.validationMessage)).toBe('Enter a customer name.');
  expect(createRequests).toBe(0);
  await expect(dialog).toBeVisible();
});

test('customer creation accepts 10- and 11-digit phone numbers', async ({ page }) => {
  await fixtureApi(page, 'admin');
  const savedPhones: string[] = [];
  await page.route('**/api/v1/customers', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const payload = route.request().postDataJSON() as { name: string; phone: string; email: string; notes: string };
    savedPhones.push(payload.phone);
    return route.fulfill({ status: 201, json: { data: {
      ...customer,
      id: `customer-${savedPhones.length}`,
      name: payload.name,
      phone: payload.phone,
      email: payload.email,
      notes: payload.notes,
    } } });
  });
  await page.goto('/customers');

  for (const [index, phone] of ['9171234567', '09171234567'].entries()) {
    await page.getByRole('button', { name: 'Add Customer' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add Customer' });
    await dialog.getByRole('textbox', { name: 'Full name' }).fill(`Phone length customer ${index + 1}`);
    const phoneInput = dialog.getByRole('textbox', { name: 'Phone number' });
    await phoneInput.fill(phone);
    expect(await phoneInput.evaluate((element: HTMLInputElement) => element.validity.valid)).toBe(true);
    await dialog.getByRole('button', { name: 'Add Customer' }).click();
    await expect(dialog).toBeHidden();
  }

  expect(savedPhones).toEqual(['9171234567', '09171234567']);
});

test('customer create and edit dialogs focus Full name and restore their opening controls', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');

  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/customers');
    const addCustomer = page.getByRole('button', { name: 'Add Customer' });
    await addCustomer.click();

    const createDialog = page.getByRole('dialog', { name: 'Add Customer' });
    const createName = createDialog.getByRole('textbox', { name: 'Full name' });
    await expect(createDialog.getByRole('textbox', { name: 'Phone number' })).toHaveAttribute('required', '');
    await expect(createName).toBeFocused();
    const createBounds = await createDialog.locator('.surface-modal').boundingBox();
    expect(createBounds).not.toBeNull();
    expect(createBounds!.x).toBeGreaterThanOrEqual(0);
    expect(createBounds!.x + createBounds!.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await expect(createDialog).toBeHidden();
    await expect(addCustomer).toBeFocused();

    const customerRecord = page.getByRole('button', { name: customer.name, exact: true });
    await customerRecord.click();
    const editDialog = page.getByRole('dialog', { name: 'Edit Customer' });
    await expect(editDialog.getByRole('textbox', { name: 'Full name' })).toBeFocused();
    await expect(editDialog.getByRole('textbox', { name: 'Phone number' })).toHaveAttribute('required', '');
    const editBounds = await editDialog.locator('.surface-modal').boundingBox();
    expect(editBounds).not.toBeNull();
    expect(editBounds!.x).toBeGreaterThanOrEqual(0);
    expect(editBounds!.x + editBounds!.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await expect(editDialog).toBeHidden();
    await expect(customerRecord).toBeFocused();
    await fitsWidth(page);
  }
});

test('calendar move refusal stays announced and allows a corrected retry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixtureApi(page, 'staff');
  let refuseFirstMove = true;
  await page.route('**/api/v1/orders/' + order.id, async route => {
    if (route.request().method() === 'PATCH' && refuseFirstMove) {
      refuseFirstMove = false;
      return route.fulfill({ status: 409, json: { error: { message: 'This order was updated by another user. Review the current date and try again.' } } });
    }
    return route.fallback();
  });
  await page.goto('/orders?layout=month&cursor=2026-11-06');
  const dayCell = page.getByRole('button', { name: /8 November 2026, 1 order/ });
  await dayCell.click();
  const moveTrigger = page.getByRole('button', { name: 'Move ' + order.customer + ' to another day' });
  await moveTrigger.click();
  const dialog = page.getByRole('dialog', { name: 'Move this job?' });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(dayCell).toBeFocused();
  await dayCell.click();
  const reopenedMoveTrigger = page.getByRole('button', { name: 'Move ' + order.customer + ' to another day' });
  await reopenedMoveTrigger.click();
  const field = dialog.getByRole('textbox', { name: 'New promise date' });
  await field.fill('2026-11-09');
  await dialog.getByRole('button', { name: 'Move job' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Review the current date and try again.');
  await expect(field).toHaveValue('2026-11-09');
  await expect(dialog).toBeVisible();
  await field.fill('2026-11-10');
  const [retry] = await Promise.all([
    page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith('/orders/' + order.id)),
    dialog.getByRole('button', { name: 'Move job' }).click(),
  ]);
  expect(retry.postDataJSON().dueDate).toBe('2026-11-10');
  await expect(dialog).toBeHidden();
});

test('work phase confirmation starts on Cancel and restores focus', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/orders/' + order.id);
    const dialog = page.getByRole('dialog', { name: 'Update Work Phase' });

    const nextPhase = page.getByRole('button', { name: 'Move to the next phase' });
    const previousPhase = page.getByRole('button', { name: 'Move to the previous phase' });
    if (width < 640) {
      for (const control of [previousPhase, nextPhase]) {
        await expect(control).toHaveCSS('width', '44px');
        await expect(control).toHaveCSS('height', '44px');
      }
    }
    await nextPhase.click();
    let cancel = dialog.getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeFocused();
    await expect(dialog).toContainText('In Production');
    await expect(dialog).toContainText('In Transit');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(nextPhase).toBeFocused();

    await previousPhase.click();
    cancel = dialog.getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeFocused();
    await expect(dialog).toContainText('In Production');
    await expect(dialog).toContainText('Pending');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(previousPhase).toBeFocused();
  }

  await page.getByRole('button', { name: 'Move to the next phase' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Update Work Phase' });
  await confirmation.getByRole('button', { name: 'Confirm' }).click();
  const contactPrompt = page.getByRole('dialog', { name: 'Contact the Customer' });
  await expect(contactPrompt.getByRole('button', { name: 'Done' })).toBeFocused();
  await expect(contactPrompt).toContainText('No email or phone number on file for this customer.');
  await page.keyboard.press('Escape');
  await expect(contactPrompt).toBeHidden();
});

test('job ticket waits for payment details and marks a failed read before printing', async ({ page }) => {
  await fixtureApi(page, 'admin', 'with-rows');
  await page.route('**/api/v1/orders/fixture-order', route => route.fulfill({
    json: { data: { ...order, notes: 'Internal production note must stay off the ticket.' } },
  }));
  let ticketReads = 0;
  let ticketOpened = false;
  let markTicketReadStarted!: () => void;
  const ticketReadStarted = new Promise<void>((resolve) => { markTicketReadStarted = resolve; });
  let releaseTicketRead!: () => void;
  const pendingTicketRead = new Promise<void>((resolve) => { releaseTicketRead = resolve; });

  await page.route('**/api/v1/order-payments/fixture-order', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (!ticketOpened) return route.fulfill({ json: { data: [] } });
    ticketReads += 1;
    if (ticketReads === 1) {
      markTicketReadStarted();
      await pendingTicketRead;
      return route.fulfill({ status: 503, json: { error: { message: 'Payment history is unavailable.' } } });
    }
    return route.fulfill({ json: { data: [{
      id: 'fixture-order-payment',
      orderId: order.id,
      amount: 250,
      method: 'Cash',
      notes: '',
      change: 0,
      createdAt: '2026-11-06T04:00:00Z',
    }] } });
  });

  await page.goto('/orders/' + order.id);
  await expect(page.getByRole('button', { name: 'Print Job Ticket' })).toBeVisible();
  await expect(page.getByText('No payments recorded yet.', { exact: true })).toBeVisible();
  ticketOpened = true;
  await page.getByRole('button', { name: 'Print Job Ticket' }).click();
  const dialog = page.getByRole('dialog', { name: 'Job Ticket' });
  await ticketReadStarted;
  await expect(dialog.getByRole('status', { name: 'Loading payment history' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Print Job Ticket' })).toHaveCount(0);

  releaseTicketRead();
  await expect(dialog.getByRole('alert')).toContainText('Retry to include the recorded payment methods');
  await expect(dialog).toContainText('Payment method details unavailable. Verify the payment history.');
  await expect(dialog.getByRole('button', { name: 'Print Job Ticket' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Retry payment history' }).click();
  await expect.poll(() => ticketReads).toBe(2);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog).toContainText('Cash payment');
  await expect(dialog).not.toContainText('Payment method details unavailable.');
  await expect(dialog).not.toContainText('Internal production note must stay off the ticket.');
  await expect(dialog).not.toContainText('Notes:');
  await expect(dialog.getByRole('button', { name: 'Print Job Ticket' })).toBeVisible();
});

test('public landing photos do not zoom on hover and open full-size in a dismissible viewer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await fixtureApi(page, 'signed-out');
  await page.goto('/');

  const imageButtons = page.locator('.landing-image-open');
  await expect(imageButtons).toHaveCount(6);

  const shirtCardImage = page.getByRole('button', { name: 'View full image: Yellow and navy custom shirts displayed front and back' });
  await shirtCardImage.hover();
  await expect.poll(() => shirtCardImage.locator('img').evaluate((image: HTMLImageElement) => getComputedStyle(image).transform)).toBe('none');

  const thumbnailSource = await shirtCardImage.locator('img').getAttribute('src');
  await shirtCardImage.click();
  const viewer = page.getByRole('dialog', { name: 'Full-size image' });
  const fullImage = viewer.getByRole('img', { name: 'Yellow and navy custom shirts displayed front and back' });
  await expect(fullImage).toHaveAttribute('src', thumbnailSource!);
  await expect.poll(() => fullImage.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(fullImage).toHaveCSS('object-fit', 'contain');
  await expect(viewer.getByRole('button', { name: 'Close full-size image' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  expect(await page.locator('body').evaluate((element) => (element as HTMLElement).style.overflow)).toBe('');
});
