import { test, expect, stage, numberOf, confirmGuarantee } from './seat';

test('отчётный профиль учитывает только выбранные сценарии вплоть до росписи', async ({ enter }) => {
  const page = await enter('minfin', '/exchange?new=1');
  await page.getByLabel('Исходные данные').selectOption('report_v2');
  await page.getByLabel('Рост ставки').uncheck();
  await page.getByLabel('Дефицит капитала фонда').uncheck();
  await page.getByRole('button', { name: 'Создать черновик' }).click();
  await expect(page.getByText(/Сценарии S0, S2/)).toBeVisible();
  await page.getByRole('button', { name: 'Начать согласование' }).click();
  await expect(page.getByRole('button', { name: 'Открыть Миннауки' })).toBeVisible();
  await confirmGuarantee(await enter('minnauki'), 'p' + numberOf(page));
  await expect(page.getByRole('button', { name: 'Открыть Финконтроль' })).toBeVisible();
  await stage(page, 'Расчёт');
  await page.getByRole('button', { name: 'Сценарии', exact: true }).click();
  const scenarios = page.locator('.scenario-list');
  await expect(scenarios).toContainText('S0');
  await expect(scenarios).toContainText('S2');
  await expect(scenarios).not.toContainText(/S1|S3/);
  await page.getByRole('button', {name: 'Сводка', exact: true}).click();
  const summary = page.locator('.summary-body');
  await expect(summary).toContainText('Отчёт по здоровью');
  await expect(summary.getByLabel('Сценарий').locator('option')).toHaveCount(2);
  await expect(summary.getByLabel('Цель').locator('option')).toHaveCount(1);
});

test('правительство утверждает веса, Минфин выбирает их при создании плана', async ({ enter }) => {
  const gov = await enter('pravo', '/knowledge?section=weights');
  const create = gov.getByRole('button', { name: 'Новая редакция' });
  await expect(gov.locator('.terms-goals fieldset')).toHaveCount(4);
  if (await create.isVisible()) await create.click();
  const data = { importance: 3, consequence: 2, days_left: 20, horizon_days: 365, demand: 100, unmet: 50 };
  for (const [field, value] of Object.entries(data)) {
    for (const input of await gov.locator('input[name$=".' + field + '"]').all()) {
      await input.fill(String(value));
    }
  }
  await gov.getByRole('button', { name: 'Рассчитать веса' }).click();
  await expect(gov.locator('.terms-goals strong')).toHaveCount(4);
  const reason = 'Протокол ' + Date.now();
  await gov.getByLabel('Основание решения').fill(reason);
  await gov.getByRole('button', { name: 'Утвердить веса' }).click();
  await expect(gov.getByText(/доступна Минфину/)).toBeVisible();
  const page = await enter('minfin', '/exchange?new=1');
  const choices = page.getByLabel('Веса целей');
  const version = await choices.locator('option').filter({ hasText: reason }).getAttribute('value');
  await choices.selectOption(version!);
  await page.getByRole('button', { name: 'Создать черновик' }).click();
  await expect(page.getByText('Веса целей № ' + version + '.', {exact:false})).toBeVisible();
});

test('редакция правила проходит Финконтроль и возвращается автору с причиной', async ({ enter }) => {
  const path = '/knowledge?section=editions';
  const page = await enter('minfin', path);
  await page.getByLabel('Действующее правило').selectOption('E05');
  await page.getByLabel('Порог споров').fill('12');
  const basis = 'Сверка поставок ' + Date.now();
  await page.getByLabel('Основание изменения').fill(basis);
  await page.getByLabel('Коды проверок').fill('M20');
  await page.getByRole('button', { name: 'Отправить в Финконтроль' }).click();
  await expect(page.locator('.terms-body')).toContainText('Ждёт Финконтроль');
  const controller = await enter('kontrol', path);
  await expect(controller.locator('.terms-body')).toContainText(basis);
  await controller.getByRole('button', { name: 'Передать Правительству' }).click();
  await expect(controller.locator('.terms-body')).toContainText('Ждёт Правительство');
  const gov = await enter('pravo', path);
  await expect(gov.locator('.terms-body')).toContainText('12 %');
  await gov.getByLabel('Причина возврата').fill('Сверить порог с нормой');
  await gov.getByRole('button', { name: 'Вернуть Минфину' }).click();
  await expect(gov.locator('.terms-body')).toContainText('Возвращено Минфину');
  await page.getByRole('button', { name: 'Обновить', exact: true }).click();
  await expect(page.locator('.terms-body')).toContainText('Сверить порог с нормой');
});
