import { approve, card, confirmGuarantee, expect, numberOf, open, startPlan, test } from './seat';

/** Сценарий защиты из раздела 22 ТЗ. Каждая проверка создаёт свой план. */

test('обмен: новый факт меняет выбор, второй сеанс видит только сводку', async ({ enter }) => {
  const finance = await enter('minfin');
  const process = await startPlan(finance);
  // Без подтверждения лидирует А, утверждать нельзя.
  const runs = card(finance, 'Как менялся выбор');
  await expect(runs).toContainText('Предварительно, не для утверждения');
  await expect(runs.locator('.exchange-choice').first()).toHaveText('A');

  const health = await enter('minzdrav', `/exchange?process=${process}`);
  await expect(card(health, 'Журнал обмена').locator('.story-row').filter({hasText:'Минздрав → Миннауки'})).toContainText('запрос гарантии');
  await expect(health.getByText('Как менялся выбор')).toHaveCount(0);

  await confirmGuarantee(await enter('minnauki'), process);
  await expect(runs.locator('.exchange-choice').first()).toHaveText('B + D');
  await expect(runs).toContainText('Худший эффект +17,5 млн');
  await expect(card(health, 'Журнал обмена')).toContainText('правило H03');
  // Миннауки не узнаёт ни сметы, ни набора.
  await runs.getByRole('button', { name: 'Все наборы и причины' }).first().click();
  await expect(runs).toContainText('допустимых наборов 4 из 16');
  await expect(runs).toContainText('нужно 109,2 млн, есть 109 млн, не хватает 0,2 млн');
});

test('стратегия: удорожание Г снижает занятость с 252 до 240', async ({ enter }) => {
  const finance = await enter('minfin');
  const science = await enter('minnauki');
  await confirmGuarantee(science, await startPlan(finance));
  await expect(finance.getByText('Готово к проверке', { exact: true })).toBeVisible();

  await finance.getByRole('button', { name: /Подготовка/ }).click();
  await finance.getByRole('button', { name: 'Заём и кредит', exact: true }).click();
  const loan = card(finance, 'Заём и кредит подрядчика');
  await loan.getByRole('button', { name: 'Изменить условия займа' }).click();
  await loan.getByLabel('Процент по кредиту сейчас').fill('16');
  await loan.getByRole('button', { name: 'Сохранить новую версию плана' }).click();
  await finance.getByRole('button', { name: 'Согласовать новую версию плана' }).click();
  await expect(finance.getByText('Версия плана 2,', { exact: false })).toBeVisible();
  await confirmGuarantee(science, `p${numberOf(finance)}`);

  await finance.getByRole('navigation', { name: 'Этапы плана' }).getByRole('button', { name: /Расчёт/ }).click();
  const compared = card(finance, 'Сравнение версий');
  await expect(compared).toContainText('Выбор сменился: был B + D, стал B + C');
  const jobs = compared.getByRole('row', { name: /Работающие 90 дней/ });
  await expect(jobs).toContainText('252');
  await expect(jobs).toContainText('240');
  await expect(jobs).toContainText('96,92 %, стало 92,31 %');

  const stable = card(finance, 'Насколько устойчив выбор');
  await stable.getByRole('button', { name: 'Найти пороги' }).click();
  await expect(stable.getByRole('row', { name: /Процент по кредиту подрядчика/ })).toContainText('14,82: B + D');
});

test('факт: 8 900 вместо 9 600 запускает запрос причин, протокол готов', async ({ enter }) => {
  const finance = await enter('minfin');
  const process = await startPlan(finance);
  await confirmGuarantee(await enter('minnauki'), process);
  await expect(finance.getByText('Готово к проверке', { exact: true })).toBeVisible();
  await approve(enter, process);

  const health = await enter('minzdrav', `/exchange?process=${process}`);
  const plan = card(health, 'План и факт');
  await plan.getByLabel('Факт', { exact: false }).last().fill('8900');
  await plan.getByLabel('Документ').fill('Отчёт 12');
  await plan.getByRole('button', { name: 'Внести факт' }).click();
  const asked = card(health, 'Отклонения');
  await expect(asked).toContainText('на 700');
  await expect(asked).toContainText('на 100');
  await asked.getByLabel('Причина').fill('Сбой системы наблюдения');
  await asked.getByLabel('Что сделаете').fill('Подключить резервные бригады');
  await asked.getByLabel('Ответственный').fill('Главный врач');
  await asked.getByLabel('Срок').fill('2028-02-01');
  await asked.getByRole('button', { name: 'Отправить ответ' }).click();
  await expect(asked).toContainText('Причина названа');

  await open(finance, process);
  await card(finance, 'Утверждение плана').getByRole('link', { name: 'Протокол' }).click();
  await expect(finance.getByRole('heading', { name: /^Протокол решения по плану/ })).toBeVisible();
  await expect(card(finance, 'Решение')).toContainText('Оптимум доказан: проверены все наборы, их 16.');
  await expect(card(finance, 'Отклонения')).toContainText('Сбой системы наблюдения');
  const [file] = await Promise.all([
    finance.waitForEvent('download'), finance.getByRole('button', { name: 'Скачать CSV' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^protocol-plan-\d+-v1-run-\d+\.csv$/);
});
