import { card, confirmGuarantee, expect, numberOf, stage, startPlan, test } from './seat';

test('дефицит по OB-1 можно исправить из утверждения и повторно отправить план', async ({ enter }) => {
  const finance = await enter('minfin');
  await startPlan(finance);
  await stage(finance, 'Подготовка');
  await finance.getByRole('button', { name: 'Обязательства', exact: true }).click();
  const register = card(finance, 'Реестр обязательств');
  await register
    .getByRole('row', { name: /OB-1\b/ })
    .getByRole('button', { name: 'Изменить', exact: true })
    .click();
  const quantity = register.getByLabel('Количество', { exact: true });
  const save = register.getByRole('button', { name: 'Сохранить новую версию плана' });
  await expect(quantity).toHaveValue('12');
  await quantity.fill('123');
  await save.click();
  await finance.getByRole('button', { name: 'Отправить версию 2', exact: true }).click();

  const status = finance.locator('.plan-meta-line');
  await expect(status).toContainText('Версия плана 2');
  const second = numberOf(finance);
  const stop = finance.getByRole('region', { name: 'Что мешает утверждению' });
  const fix = stop.getByRole('button', { name: 'Исправить OB-1' });
  await expect(stop).toContainText('277,5 млн');
  await expect(fix).toBeVisible();
  await stage(finance, 'Утверждение');
  await expect(stop).toContainText('277,5 млн');
  await fix.click();

  // Переход из предупреждения должен сразу открыть нужный договор.
  await expect(register.getByLabel('Код')).toHaveValue('OB-1');
  await expect(quantity).toHaveValue('123');
  await expect(register.getByRole('button', { name: 'Подставить 12' })).toBeVisible();
  await register.getByRole('button', { name: 'Отмена' }).click();
  await register
    .getByRole('row', { name: /OB-1\b/ })
    .getByRole('button', { name: 'Изменить', exact: true })
    .click();
  await register.getByRole('button', { name: 'Подставить 12', exact: true }).click();
  await expect(quantity).toHaveValue('12');
  await expect(register).toContainText('Денег к сроку хватает');
  await save.click();
  await finance.getByRole('button', { name: 'Отправить версию 3', exact: true }).click();
  await expect(status).toContainText('Версия плана 3');
  const third = numberOf(finance);
  expect(third).toBeGreaterThan(second);
  await confirmGuarantee(await enter('minnauki'), 'p' + third);
  await expect(status).toContainText('Готово к проверке');
  await expect(stop).toHaveCount(0);
  await stage(finance, 'Расчёт');
  await expect(finance.locator('.exchange-choice').first()).toHaveText('B + D');
});
