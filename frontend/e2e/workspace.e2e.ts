import { stage, numberOf, test, expect, startPlan, confirmGuarantee } from './seat';

test('карта, журнал и переход на то же сообщение другого кабинета', async ({ enter }) => {
  const finance = await enter('minfin');
  const id = await startPlan(finance);
  await confirmGuarantee(await enter('minnauki'), id);
  await stage(finance, 'Расчёт');
  await expect(finance.locator('.exchange-choice').first()).toHaveText('B + D');
  await stage(finance, 'Обмен');
  await finance.getByRole('button', { name: 'Проверки', exact: true }).click();
  await finance.getByRole('button', { name: /Источники средств/ }).click();
  const sources = finance.locator('.atlas-lanes a').filter({ hasText: 'Разрешение или отказ' });
  await expect(sources.locator('b')).toHaveText('4');
  await sources.click();
  await expect(finance.locator('.story-row')).toHaveCount(4);
  await expect(finance.locator('.story-list')).not.toContainText('к сроку');
  await finance.getByRole('button', { name: 'Проверки', exact: true }).click();
  await finance
    .locator('.atlas-branches')
    .getByRole('button', { name: /Готовность/ })
    .click();
  await expect(finance.locator('.atlas-explain')).toContainText('C и D');
  await stage(finance, 'Расчёт');
  await expect(finance.locator('.scenario-list button')).toHaveCount(4);
  await expect(finance.locator('.scenario-list button[aria-pressed=true]')).toContainText('S3');
  await finance.locator('.scenario-list button').first().click();
  await expect(finance.locator('.scenario-detail')).toContainText('Базовый');
  await finance.getByRole('button', { name: 'Решения ведомств' }).click();
  await expect(finance.locator('.outcomes')).toContainText('H03');

  const health = await enter('minzdrav', '/exchange?section=atlas&process=' + id);
  await health.locator('.atlas-lanes a').filter({ hasText: 'Гарантия и документ' }).click();
  const log = health.locator('.story-log');
  await expect(log.getByLabel('Участник обмена')).toHaveValue('SCIENCE');
  await expect(log.locator('.flow-letter')).toContainText('H03');
  await log.getByLabel('Проект в журнале').selectOption('B');
  await expect(log.getByLabel('Участник обмена')).toHaveValue('SCIENCE');
  await log.getByLabel('Поиск по журналу').fill('RES-7');
  await expect(log.locator('.flow-letter')).toContainText('RES-7');
  await expect(log.locator('.story-row')).toHaveCount(1);
  const dialog = health.getByRole('dialog');
  async function checkRecord(type: string) {
    await log.getByRole('button', { name: 'Данные JSON' }).click();
    await expect(dialog.locator('pre')).toContainText(type);
    await health.keyboard.press('Escape');
  }
  await checkRecord('guarantee.response');
  await expect(health.locator('.exchange-choice')).toHaveCount(0);
  await log.getByLabel('Поиск по журналу').clear();
  await log.getByRole('button', { name: /^Отправлено/ }).click();
  await checkRecord('guarantee.request');
  await log.getByRole('button', { name: 'Открыть у получателя' }).click();
  await expect(dialog.getByLabel('Логин')).toHaveValue('minnauki');
  await dialog.getByLabel('Пароль').fill(process.env.DEMO_PASSWORD!);
  await dialog.getByRole('button', { name: 'Войти' }).click();
  await expect(health.locator('.ng-account')).toContainText('minnauki');
  await expect(log.locator('.flow-time')).toContainText('Получено');
  await checkRecord('guarantee.request');
  await log.locator('.story-row').filter({ hasText: 'RES-7' }).first().click();
  await log.getByRole('button', { name: 'Открыть у получателя' }).click();
  await dialog.getByRole('button', { name: 'Открыть кабинет' }).click();
  await expect(health.locator('.ng-account')).toContainText('minzdrav');
  await expect(log.locator('.flow-letter')).toContainText('H03');
  await expect(log.locator('.flow-letter')).toContainText('RES-7');
});

test('финконтроль видит сверку сразу, при расхождении доступен возврат с причиной', async ({ enter }) => {
  const finance = await enter('minfin');
  const id = await startPlan(finance);
  await confirmGuarantee(await enter('minnauki'), id);
  const control = await enter('kontrol', '/exchange?process=' + id);
  const approve = control.getByRole('button', { name: 'Подтвердить проверку' });
  await expect(control.locator('.review-checks li')).toHaveCount(18);
  await expect(control.locator('.review-board details')).toHaveCount(0);
  await expect(approve).toBeEnabled();
  await expect(control.locator('.verdict')).toContainText('Правительство');
  // Меняем одну проверку только в ответе для тестового браузера.
  await control.route('**/runs/*/control', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(json.checks.at(-1), { ok: false, note: 'Тестовое расхождение' });
    await route.fulfill({ response, json });
  });
  await control.reload();
  await expect(control.locator('.review-checks li').first()).toContainText('Тестовое расхождение');
  await expect(approve).toBeDisabled();
  await control.getByRole('button', { name: 'Вернуть с причиной' }).click();
  const send = control.getByRole('button', { name: 'Вернуть план' });
  await expect(send).toBeDisabled();
  await control.getByLabel('Причина возврата').fill('Проверьте сумму резерва');
  await send.click();
  await expect(finance.locator('.ng-action').first()).toContainText('Проверьте сумму резерва');
});

test('учебный режим переключает подтверждённые кабинеты и сохраняет согласование', async ({ enter }) => {
  const page = await enter('minfin');
  const id = await startPlan(page);
  await page.getByRole('button', { name: 'Открыть Миннауки' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Логин')).toHaveValue('minnauki');
  await dialog.getByLabel('Пароль').fill(process.env.DEMO_PASSWORD!);
  await dialog.getByRole('button', { name: 'Войти' }).click();
  const task = page.locator('.exchange-task');
  await task.getByLabel('Гарантированный охват').fill('8999');
  await task.getByLabel('Код документа').fill('RES-7');
  await task.getByRole('button', { name: 'Отправить ответ' }).click();
  await page.getByRole('button', { name: 'К результату Минфина' }).click();
  await dialog.getByRole('button', { name: 'Открыть кабинет' }).click();
  await expect.poll(() => numberOf(page)).toBe(Number(id.slice(1)));
  await stage(page, 'Расчёт');
  await expect(page.locator('.exchange-choice').first()).toHaveText('A');
  await stage(page, 'Обмен');
  await page.getByRole('button', { name: 'Журнал', exact: true }).click();
  await page.getByLabel('Участник обмена').selectOption('HEALTH');
  await expect(page.locator('.flow-letter')).toContainText('H04');
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByRole('heading', { name: 'Вход для ведомств' })).toBeVisible();
});

test('создание черновика и переход от заявки к согласованию без другого плана', async ({ enter }) => {
  const page = await enter('minfin');
  await page.getByRole('button', { name: 'Все планы' }).click();
  await page.getByRole('button', { name: 'Создать план', exact: true }).click();
  const name = 'Проверка черновика ' + Date.now();
  await page.getByLabel('Название плана').fill(name);
  await page.getByRole('button', { name: 'Создать черновик' }).click();
  await expect(page.getByRole('heading', { name: 'Заявки на отбор' })).toBeVisible();
  const id = page.url().split('draft=')[1];
  await page.getByRole('button', { name: 'Начать согласование' }).click();
  await expect(page.getByRole('button', { name: 'Открыть Миннауки' })).toBeVisible();
  await expect(page.locator('h1')).toContainText('План № ' + id);
  await expect(page.locator('h1')).toContainText(name);
  await page.getByRole('button', { name: 'Все планы' }).click();
  await expect(page.locator('.ng-plan-row').filter({ hasText: name })).toHaveCount(1);
});
