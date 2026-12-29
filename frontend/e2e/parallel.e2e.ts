import { test, expect, numberOf, stage, startPlan, confirmGuarantee, approve } from './seat';

test('Минфин задаёт шаг D, Миннауки отвечает в своей вкладке, расчёт меняется без перезагрузки', async ({
  enter,
}) => {
  const page = await enter('minfin');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.getByRole('button', { name: 'Сменить роль' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.seat-choice button')).toHaveCount(99);
  await expect(dialog.locator('.seat-choice a[target="_blank"]')).toHaveCount(99);
  await dialog.getByRole('button', { name: /Казначейство/ }).click();
  await expect(dialog.getByLabel('Логин')).toHaveValue('kazna');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Новый план', exact: true }).click();
  await dialog.getByLabel('Название плана').fill('Стажировки ' + Date.now());
  await dialog.getByRole('button', { name: 'Создать черновик' }).click();
  const d = page.getByRole('row').filter({ hasText: 'D. Стажировки' });
  await d.getByRole('button', { name: 'Изменить объём' }).click();
  await dialog.getByLabel('Объём проекта').selectOption('parts');
  await dialog.getByLabel('Наименьший объём').fill('20');
  await dialog.getByLabel('Шаг', { exact: true }).fill('10');
  await expect(dialog.locator('.volume-series span')).toHaveCount(9);
  await dialog.getByRole('button', { name: 'Сохранить новую версию плана' }).click();
  await expect(d).toContainText('шаг 10 %');
  await page.getByRole('button', { name: 'Отправить версию 2' }).click();
  await expect(page.locator('.net-seat')).toHaveCount(16);
  await page.getByRole('button', { name: 'Проверки', exact: true }).click();
  await expect(page.locator('.atlas-branches > button')).toHaveCount(4);
  await expect(page.locator('.atlas-branches')).toContainText('Охват пациентов');
  await expect.poll(async () => (await page.locator('main').boundingBox())?.width).toBeGreaterThan(1700);
  await page.getByRole('button', { name: 'Карта агентов' }).click();
  const number = numberOf(page);
  const action = page.locator('.handoff-links');
  const popup = page.waitForEvent('popup');
  await action.getByRole('link', { name: 'Миннауки в новой вкладке' }).click();
  const science = await popup;
  await expect(science.getByLabel('Логин')).toHaveValue('minnauki');
  await science.getByLabel('Пароль').fill(process.env.DEMO_PASSWORD!);
  await science.getByRole('button', { name: 'Войти' }).click();
  await science.getByRole('button', { name: 'Заполнить пример' }).click();
  expect(numberOf(science)).toBe(number);
  await science.getByRole('button', { name: 'Отправить ответ' }).click();
  await expect(science.locator('.sent-answers')).toContainText('RES-7');
  await page.bringToFront();
  await expect(action.getByRole('button', { name: 'Открыть Финконтроль' })).toBeVisible({ timeout: 20000 });
  expect(numberOf(page)).toBe(number);
  await expect(page.locator('.ng-account b')).toHaveText('Минфин');
  await stage(page, 'Расчёт');
  await expect(page.locator('.run-line')).toHaveCount(2);
  await expect(page.locator('.run-context')).toContainText('допустил проект B');
  await expect(page.locator('.choice-split')).toContainText('80 %');
  await expect(page.locator('.choice-note')).toContainText('156,5 ч');
  await expect(page.locator('.choice-explainer')).toContainText('+22,31 млн');
  await expect(page.locator('.choice-explainer')).toContainText('+17,5 млн');
  await page.getByRole('button', { name: 'Как посчитали эффект' }).click();
  await expect(page.locator('.scenario-detail')).toContainText('12,31');
});

test('из Казначейства можно перейти сразу в создание черновика Минфина', async ({ enter }) => {
  const page = await enter('kazna');
  await page.getByRole('button', { name: 'Новый план в Минфине' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Логин')).toHaveValue('minfin');
  await dialog.getByLabel('Пароль').fill(process.env.DEMO_PASSWORD!);
  await dialog.getByRole('button', { name: 'Войти' }).click();
  await expect(dialog.getByLabel('Название плана')).toBeVisible();
  await expect(page.locator('.ng-account b')).toHaveText('Минфин');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(dialog).toHaveCount(0);
});

test('Казначейство заполняет платёж из графика и видит его в исполнении', async ({ enter }) => {
  const finance = await enter('minfin');
  const id = await startPlan(finance);
  await confirmGuarantee(await enter('minnauki'), id);
  await expect(finance.locator('.plan-meta-line')).toContainText('Готово к проверке');
  await approve(enter, id);
  const page = await enter('kazna', '/exchange?seat=kazna&focus=' + id);
  const payment = page.getByRole('button', {
    name: /Подставить 28,35 млн · Внедрение системы наблюдения · 30.06.2027/,
  });
  await expect(page.getByRole('heading', { name: 'Согласование завершено' })).toBeVisible();
  await payment.click();
  const form = page.locator('.exec-payment');
  await expect(form.getByLabel('Что проводим')).toHaveValue('B');
  await expect(form.getByLabel('Сумма')).toHaveValue('28,35');
  await form.getByLabel('Документ').fill('ПП-15');
  await form.getByRole('button', { name: 'Провести' }).click();
  await expect(page.locator('.exec-receipt')).toContainText('28,35 млн');
  await expect(payment).toHaveCount(0);
  await expect(page.locator('.exec-payments .report-group')).toContainText('ПП-15');
  await page.getByRole('button', { name: 'План и факт' }).click();
  await expect(page.locator('.exec-role').filter({ hasText: 'Минздрав' }).first()).toHaveAttribute(
    'target',
    '_blank',
  );
});
