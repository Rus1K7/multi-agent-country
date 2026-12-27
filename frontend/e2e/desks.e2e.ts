import { test, expect, startPlan } from './seat';

test('кабинет руководителя отделён от Минфина и доступен из меню ролей', async ({ enter }) => {
  const page = await enter('minfin');
  const account = page.locator('.ng-account');
  const color = () =>
    account.locator('.desk-icon').evaluate((el) => getComputedStyle(el).getPropertyValue('--desk'));
  await expect(account.locator('b')).toHaveText('Минфин');
  const finance = await color();
  expect(finance).toBeTruthy();
  await page.getByRole('button', { name: 'Сменить роль' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Все ведомства').selectOption('ministr');
  await expect(dialog.getByLabel('Логин')).toHaveValue('ministr');
  await dialog.getByLabel('Пароль').fill(process.env.DEMO_PASSWORD!);
  await dialog.getByRole('button', { name: 'Войти' }).click();
  await expect(account.locator('b')).toHaveText('Руководитель Минфина');
  await expect(account).toContainText('Подписывает роспись');
  await expect(page).toHaveTitle('Руководитель Минфина · Нордгард');
  expect(await color()).not.toBe(finance);
  await expect(page.getByRole('button', { name: 'Новый учебный план' })).toHaveCount(0);
  await page.getByRole('button', { name: 'В Минфин' }).click();
  await dialog.getByRole('button', { name: 'Открыть кабинет' }).click();
  await expect(account.locator('b')).toHaveText('Минфин');
  expect(await color()).toBe(finance);
});

test('телефон — от примера к ответу и сравнению двух расчётов', async ({ enter }) => {
  const page = await enter('minfin');
  await page.setViewportSize({ width: 390, height: 844 });
  const processId = await startPlan(page);
  await page.getByRole('button', { name: 'Открыть Миннауки' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.desk-pass b')).toHaveText('Миннауки');
  await dialog.getByLabel('Пароль').fill(process.env.DEMO_PASSWORD!);
  await dialog.getByRole('button', { name: 'Войти' }).click();
  const task = page.locator('.exchange-task');
  await expect(task.getByLabel('Гарантированный охват')).toBeInViewport();
  await task.getByRole('button', { name: 'Заполнить пример' }).click();
  await expect(task.getByLabel('Код документа')).toHaveValue('RES-7');
  await task.getByRole('button', { name: 'Отправить ответ' }).click();
  await page.getByRole('button', { name: 'К результату Минфина' }).click();
  await dialog.getByRole('button', { name: 'Открыть кабинет' }).click();
  await expect(page.getByLabel('Согласование', { exact: true })).toHaveValue(processId);
  const runs = page.locator('.run-line');
  await expect(runs).toHaveCount(2);
  await expect(runs.first().locator('.exchange-choice')).toHaveText('B + D');
  await runs.last().click();
  await expect(page.locator('.scenarios h3')).toContainText('Расчёт № 1');
  await runs.first().click();
  await expect(page.locator('.scenarios h3')).toContainText('Расчёт № 2');
  await page.getByRole('button', { name: 'Меню' }).click();
  await dialog.getByRole('link', { name: 'Ведомства' }).click();
  await expect(page.locator('.story-row').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
