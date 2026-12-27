import { test, expect, startPlan, confirmGuarantee } from './seat';

test('карта воспроизводит журнал своей роли, сохраняет фильтры и раскрывает основание', async ({ enter }) => {
  const finance = await enter('minfin');
  const id = await startPlan(finance);
  await confirmGuarantee(await enter('minnauki'), id);
  const health = await enter('minzdrav', '/exchange?process=' + id);
  const map = health.getByRole('region', { name: 'Карта агентов' });
  await expect(map.getByText('Решение о допуске', { exact: true })).toBeVisible();
  await map.getByLabel('Участник обмена').selectOption('SCIENCE');
  await expect(map.getByText('Правило H03')).toBeVisible();
  await map.getByLabel('Проект на карте').selectOption('B');
  await expect(map.getByLabel('Участник обмена')).toHaveValue('SCIENCE');
  await expect(map.locator('.flow-letter')).toContainText('RES-7');
  await map.getByLabel('Воспроизвести сообщения').click();
  await map.getByLabel('Пауза').click();
  await expect(map.getByLabel('Номер сообщения')).toHaveValue('1');
  await map.getByLabel('Следующее сообщение').click();
  await expect(map.getByLabel('Номер сообщения')).toHaveValue('2');
  await map.getByText('К последнему').click();
  await map.locator('summary').click();
  await expect(map.locator('pre')).toContainText('guarantee.response');
  await expect(health.locator('.exchange-choice')).toHaveCount(0);

  // Между запросом и ответом бывает промежуточное «подтверждения пока нет».
  await map.getByLabel('Перейти к сообщению').selectOption('0');
  await expect(map.locator('pre')).toContainText('guarantee.request');
  await map.getByRole('button', { name: 'Открыть у получателя' }).click();
  const dialog = health.getByRole('dialog');
  await expect(dialog.getByLabel('Логин')).toHaveValue('minnauki');
  await dialog.getByLabel('Пароль').fill(process.env.DEMO_PASSWORD!);
  await dialog.getByRole('button', { name: 'Войти' }).click();
  await expect(health.locator('.ng-account')).toContainText('minnauki');
  await expect(map.locator('.flow-time')).toContainText('Получено');
  await map.locator('summary').click();
  await expect(map.locator('pre')).toContainText('guarantee.request');
  await map.getByText('К последнему').click();
  await map.getByRole('button', { name: 'Открыть у получателя' }).click();
  await dialog.getByRole('button', { name: 'Открыть кабинет' }).click();
  await expect(health.locator('.ng-account')).toContainText('minzdrav');
  await expect(map.getByText('Правило H03')).toBeVisible();
  await expect(map.locator('.flow-letter')).toContainText('RES-7');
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
  await expect(page.getByLabel('Согласование', { exact: true })).toHaveValue(id);
  await expect(page.locator('.exchange-choice').first()).toHaveText('A');
  await expect(page.locator('.flow-letter')).toContainText('H04');
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByRole('heading', { name: 'Вход для ведомств' })).toBeVisible();
});

test('создание черновика и переход от заявки к согласованию без другого плана', async ({ enter }) => {
  const page = await enter('minfin');
  await page.getByRole('link', { name: 'Бюджетные планы' }).click();
  await page.getByRole('button', { name: 'Создать план', exact: true }).click();
  const name = 'Проверка черновика ' + Date.now();
  await page.getByLabel('Название плана').fill(name);
  await page.getByRole('button', { name: 'Создать черновик' }).click();
  await expect(page.getByRole('heading', { name: 'Заявки на отбор' })).toBeVisible();
  const id = page.url().split('draft=')[1];
  await page.getByRole('button', { name: 'Начать согласование' }).click();
  await expect(page.getByRole('button', { name: 'Открыть Миннауки' })).toBeVisible();
  await expect(page.locator('.ng-context option:checked')).toContainText('План № ' + id);
  await page.getByRole('link', { name: 'Бюджетные планы' }).click();
  await expect(page.locator('.ng-plan-row').filter({ hasText: name })).toHaveCount(1);
});
