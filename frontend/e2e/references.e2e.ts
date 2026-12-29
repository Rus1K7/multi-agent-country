import { expect, test } from './seat';

test('Учебный пример нельзя подтвердить без источника ведомства', async ({ enter }) => {
  const page = await enter('minzdrav', '/indicators');
  await page.locator('#indicator-HEALTH06').click();
  await expect(page.getByLabel('Исходный уровень')).toHaveValue('15');
  await expect(page.getByLabel('Допустимый максимум')).toHaveValue('12');
  await expect(page.getByLabel('Источник')).toHaveValue(/^Учебный пример/);
  await page.getByLabel('Состояние').selectOption('confirmed');
  const save = page.getByRole('button', { name: 'Сохранить паспорт' });
  await expect(save).toBeDisabled();
  await expect(page.getByText('Для подтверждения нужен источник ведомства')).toBeVisible();
  await page.getByLabel('Источник').fill('Отчёт ведомства за год');
  await expect(save).toBeEnabled();
});

test('У нормы есть ссылки на обе редакции и объяснение местного правила', async ({ enter }) => {
  const page = await enter('minfin', '/knowledge?topic=NG-UNIQ-01');
  await page.getByRole('button', { name: 'Документ', exact: true }).click();
  const sources = page.locator('.kb-references');
  const links = sources.getByRole('link');
  await expect(links).toHaveCount(2);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('href', /^https:\/\//);
  }
  await expect(sources).toContainText('местное условие');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
