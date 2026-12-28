import { stage, numberOf, test, expect, startPlan } from './seat';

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
  await page.getByRole('button', { name: 'Все планы' }).click();
  await expect(dialog.getByRole('button', { name: 'Запустить учебный план' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'В Минфин', exact: true }).click();
  await dialog.getByRole('button', { name: 'Открыть кабинет' }).click();
  await expect(account.locator('b')).toHaveText('Минфин');
  expect(await color()).toBe(finance);
});

test('телефон — от примера к ответу и сравнению двух расчётов', async ({ enter }) => {
  const page = await enter('minfin');
  await page.setViewportSize({ width: 390, height: 844 });
  const processId = await startPlan(page);
  await page.getByRole('button', { name: 'Открыть Миннауки' }).click();
  const planTitle = (await page.locator('h1').first().innerText()).split(' · ')[0];
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.desk-pass b')).toHaveText('Миннауки');
  await dialog.getByLabel('Пароль').fill(process.env.DEMO_PASSWORD!);
  await dialog.getByRole('button', { name: 'Войти' }).click();
  const task = page.locator('.exchange-task');
  await expect(task.getByLabel('Гарантированный охват')).toBeInViewport();
  await expect(page.locator('h1')).toHaveText(planTitle);
  await page.getByRole('button', { name: 'Все планы' }).click();
  await expect(dialog.locator('.ng-plan-row[aria-current] b')).toHaveText(planTitle);
  await page.keyboard.press('Escape');
  await task.getByRole('button', { name: 'Заполнить пример' }).click();
  await expect(task.getByLabel('Код документа')).toHaveValue('RES-7');
  await task.getByRole('button', { name: 'Отправить ответ' }).click();
  await expect(page.locator('.sent-answers')).toContainText('RES-7');
  await page.getByRole('link', { name: 'Открыть в журнале' }).click();
  await expect(page.locator('.flow-letter')).toContainText('RES-7');
  await page.goBack();
  await page.getByRole('button', { name: 'К результату Минфина' }).click();
  await dialog.getByRole('button', { name: 'Открыть кабинет' }).click();
  await expect.poll(() => numberOf(page)).toBe(Number(processId.slice(1)));
  await page.getByRole('link', { name: 'Почему выбран набор B + D' }).click();
  await expect(page.locator('.insight-sets')).toBeVisible();
  await page.getByRole('combobox', { name: 'Часть расчёта' }).selectOption('Бюджет');
  await expect(page.locator('.insights-pane table').first()).toBeVisible();
  await page.getByRole('button', { name: 'К утверждению' }).click();
  await expect(page.getByRole('button', { name: 'Открыть Финконтроль' })).toBeVisible();
  await stage(page, 'Расчёт');
  const runs = page.locator('.run-line');
  await expect(runs).toHaveCount(2);
  await expect(runs.first().locator('.exchange-choice')).toHaveText('B + D');
  await runs.last().click();
  await expect(page.locator('.scenarios h3')).toContainText('Расчёт № 1');
  await runs.first().click();
  await expect(page.locator('.scenarios h3')).toContainText('Расчёт № 2');
  await stage(page, 'Обмен');
  await page.getByRole('button', { name: 'Журнал', exact: true }).click();
  await expect(page.locator('.story-row').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
test('переходы между планами, этапами, правилами и калькулятором не теряют место работы', async ({
  enter,
}) => {
  const page = await enter('minfin');
  const first = await startPlan(page);
  await page.getByRole('button', { name: 'Открыть Миннауки' }).waitFor();
  const second = await startPlan(page);
  await stage(page, 'Обмен');
  await page.getByRole('button', { name: 'Журнал', exact: true }).click();
  await expect(page.locator('.story-row').first()).toBeVisible();
  const older = page.url();
  await page.getByRole('button', { name: 'Все планы' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('searchbox').fill(first);
  await dialog
    .locator('.ng-plan-row')
    .filter({ hasText: new RegExp(first + '(?![0-9])') })
    .first()
    .click();
  await expect.poll(() => numberOf(page)).toBe(Number(first.slice(1)));
  await expect(page.getByRole('button', { name: 'Журнал', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.story-row').first()).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(older);
  await expect.poll(() => numberOf(page)).toBe(Number(second.slice(1)));
  await expect(page.locator('.story-row').first()).toBeVisible();
  await stage(page, 'Расчёт');
  await page.getByRole('button', { name: 'Наборы и бюджет' }).click();
  await expect(page.locator('.insight-sets')).toBeVisible();
  const before = page.url();
  for (const [item, back] of [
    ['Правила', 'К плану'],
    ['Калькулятор бюджета', 'В кабинет'],
  ]) {
    await page.getByRole('button', { name: 'Меню' }).click();
    await dialog.getByRole('link', { name: new RegExp(item) }).click();
    await page
      .getByRole('link', { name: new RegExp(back) })
      .first()
      .click();
    await expect(page).toHaveURL(before);
    await expect(page.locator('.insight-sets')).toBeVisible();
    await expect(page.locator('.ng-account b')).toHaveText('Минфин');
  }
});
