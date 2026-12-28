import { card, confirmGuarantee, expect, open, startPlan, test } from './seat';

test('чужая роль не видит сметы, протокол и старые планы', async ({ enter, page, request }) => {
  const finance = await enter('minfin');
  const processId = await startPlan(finance);
  await confirmGuarantee(await enter('minnauki'), processId);
  await expect(finance.getByText('Готово к проверке', { exact: true })).toBeVisible();
  await card(finance, 'Утверждение плана').getByRole('link', { name: 'Протокол' }).click();
  await finance.getByRole('button', { name: 'Все наборы', exact: true }).click();
  await expect(finance.getByRole('heading', { name: 'Все наборы' })).toBeVisible();
  const link = finance.url().split('#')[1];

  const health = await enter('minzdrav', link);
  await expect(health.getByText('Протокол доступен участникам бюджетного процесса.')).toBeVisible();
  const government = await enter('pravo', link);
  await government.getByRole('button', { name: 'Основания', exact: true }).click();
  await expect(government.getByRole('heading', { name: 'Основания' })).toBeVisible();
  await expect(government.getByRole('button', { name: 'Все наборы' })).toHaveCount(0);
  await expect(government.getByRole('heading', { name: 'Все наборы', includeHidden: true })).toHaveCount(0);

  // Старое рабочее место: планы сервера — только Минфину, примеры открыты всем.
  const api = process.env.E2E_API_URL ?? 'http://localhost:8000/api';
  expect((await request.get(api + '/plans')).status()).toBe(401);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Вход для ведомств' })).toBeVisible();
  await page.getByRole('link', { name: 'Калькулятор бюджета без согласования' }).click();
  const dialog = page.getByRole('dialog', { name: 'Режим работы' });
  await expect(dialog.getByLabel('Логин Минфина')).toBeVisible();
  await dialog.getByText('Локальные примеры', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Применить' }).click();
  await expect(page.getByText('Локально', { exact: true })).toBeVisible();
});

test('правительство утверждает изменение графа, Минфин сам не публикует', async ({ enter }) => {
  const finance = await enter('minfin', '/knowledge');
  await finance.getByRole('button', { name: 'Изменить связи', exact: true }).click();
  const draft = card(finance, 'Изменить связи');
  // Черновик будет возвращён, поэтому граф для других проверок не изменится.
  await draft.getByLabel('Связь').selectOption('depends_on');
  await draft.getByLabel('Откуда').selectOption('project:A');
  await draft.getByLabel('Куда', { exact: true }).selectOption('project:C');
  await draft.getByLabel('Где применяется').selectOption('NG');
  await draft.getByLabel('Назначение').selectOption('process');
  await draft.getByLabel('Первый день действия').fill('2027-01-01');
  await draft.getByLabel('Первый день без связи').fill('2027-01-01');
  await expect(draft.getByRole('button', { name: 'Добавить связь' })).toBeDisabled();
  await draft.getByLabel('Первый день без связи').fill('2028-01-01');
  await draft.getByRole('button', { name: 'Добавить связь' }).click();
  await expect(draft.getByText(/Только расчёт.*01.01.2027.*01.01.2028/)).toBeVisible();
  const basis = `Проверка в браузере ${Date.now()}`;
  await draft.getByLabel('Основание изменения').fill(basis);
  await draft.getByRole('button', { name: 'Проверить' }).click();
  await expect(draft.getByText('Проверка пройдена')).toBeVisible();
  await expect(draft.getByRole('button', { name: /Опубликовать/ })).toHaveCount(0);
  await draft.getByRole('button', { name: 'Передать Правительству' }).click();

  const government = await enter('pravo', '/knowledge');
  const row = card(government, 'Изменения на утверждении').locator('section').filter({ hasText: basis });
  await row.getByRole('button', { name: 'Вернуть с причиной' }).click();
  await row.getByLabel('Причина возврата').fill('Учебная проверка');
  await row.getByRole('button', { name: 'Вернуть черновик' }).click();
  await expect(row).toContainText('Возвращён');
  await expect(
    card(finance, 'Изменения на утверждении').locator('section').filter({ hasText: basis }),
  ).toContainText('Причина возврата: Учебная проверка');
});

test('на экране защиты 1366 × 768 страницы не шире окна', async ({ enter }) => {
  const finance = await enter('minfin');
  const process = await startPlan(finance);
  await confirmGuarantee(await enter('minnauki'), process);
  await expect(finance.getByText('Готово к проверке', { exact: true })).toBeVisible();
  for (const path of [
    `/exchange?process=${process}`,
    '/knowledge',
    '/indicators',
    '/overview',
    '/budget',
    '/history',
  ]) {
    await finance.goto(`/#${path}`);
    await expect(finance.locator('main h1').first()).toBeVisible();
    const extra = await finance.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(extra, path).toBeLessThanOrEqual(0);
  }
  await open(finance, process);
});
