import { approve, card, confirmGuarantee, expect, numberOf, stage, startPlan, test } from './seat';

test('после возврата Миннауки получает новую версию в открытом окне и план доходит до исполнения', async ({
  enter,
}) => {
  test.setTimeout(90_000);
  const finance = await enter('minfin');
  const first = await startPlan(finance);
  const science = await enter('minnauki');
  await confirmGuarantee(science, first);
  const openedAt = await science.evaluate(() => performance.timeOrigin);
  const status = finance.locator('.plan-meta-line');
  await expect(status).toContainText('Готово к проверке');

  const control = await enter('kontrol', '/exchange?process=' + first);
  await control.getByRole('button', { name: 'Вернуть с причиной' }).click();
  await control.getByLabel('Причина возврата').fill('ASD');
  await control.getByRole('button', { name: 'Вернуть план' }).click();
  await expect(finance.locator('.ng-action').first()).toContainText('ASD');
  // В этот момент кабинет Миннауки прекращал обновлять завершённое согласование.
  await expect(science.locator('.plan-meta-line')).toContainText('Возвращён');

  await stage(finance, 'Подготовка');
  await finance.getByRole('button', { name: 'Заём и кредит', exact: true }).click();
  const loan = card(finance, 'Заём и кредит подрядчика');
  await loan.getByRole('button', { name: 'Изменить условия займа' }).click();
  await loan.getByLabel('Процент по кредиту сейчас').fill('16');
  await loan.getByRole('button', { name: 'Сохранить новую версию плана' }).click();
  await finance.getByRole('button', { name: 'Отправить версию 2', exact: true }).click();
  await expect(status).toContainText('Версия плана 2');
  const second = numberOf(finance);
  expect(second).toBeGreaterThan(Number(first.slice(1)));

  // confirmGuarantee открывает URL явно, а здесь запрос должен найтись в прежнем окне.
  const next = science.getByRole('button', { name: 'Открыть версию 2' });
  const task = science.locator('.exchange-task');
  const coverage = task.getByLabel('Гарантированный охват');
  await expect(next.or(coverage).first()).toBeVisible();
  if (await next.isVisible()) await next.click();
  await expect.poll(() => numberOf(science)).toBe(second);
  await expect(science.locator('.plan-meta-line')).toContainText('Версия плана 2');
  await expect(coverage).toBeVisible();
  expect(await science.evaluate(() => performance.timeOrigin)).toBe(openedAt);
  await coverage.fill('9000');
  await task.getByLabel('Код документа').fill('RES-7');
  await task.getByRole('button', { name: 'Отправить ответ' }).click();
  await expect(card(science, 'Ваши ответы')).toContainText(/9\s?000 пациентов по документу RES-7/);

  await expect(status).toContainText('Готово к проверке');
  await stage(finance, 'Расчёт');
  await expect(finance.locator('.exchange-choice').first()).toHaveText('B + C');
  await approve(enter, 'p' + second);
  await expect(status).toContainText('Исполняется');
});
