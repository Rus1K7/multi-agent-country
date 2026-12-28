import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';

type Enter = (login: string, path?: string) => Promise<Page>;

/**
 * enter открывает рабочее место в отдельном сеансе браузера.
 * Ошибка скрипта или предупреждение React на любой из страниц проваливает проверку.
 */
export const test = base.extend<{ enter: Enter }>({
  enter: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    const problems: string[] = [];
    await use(async (login, path = '/exchange') => {
      const context = await browser.newContext();
      contexts.push(context);
      const page = await context.newPage();
      page.on('pageerror', (error) => problems.push(`${login}: ${error.message}`));
      page.on('console', (message) => {
        // Отказы 4xx браузер тоже пишет в консоль, но это проверяемое поведение, а не ошибка экрана.
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
          problems.push(`${login}: ${message.text().slice(0, 300)}`);
        }
      });
      await page.goto(`/#${path}`);
      await page.getByLabel('Логин').fill(login);
      await page.getByLabel('Пароль').fill(process.env.DEMO_PASSWORD!);
      await page.getByRole('button', { name: 'Войти' }).click();
      await expect(page.getByRole('button', { name: 'Выйти' })).toBeVisible();
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
    expect(problems).toEqual([]);
  },
});

export { expect };

export function card(page: Page, title: string) {
  return page.locator('.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
}

/** Минфин начинает согласование нового учебного плана. Возвращает номер процесса. */
export async function startPlan(finance: Page): Promise<string> {
  // Страница сама открывает последнее согласование: дожидаемся его, чтобы не принять за новое.
  const empty = finance.getByRole('heading', { name: 'Согласований пока нет' });
  await expect(empty.or(finance.getByText(/^Версия плана \d+/))).toBeVisible();
  const before = numberOf(finance);
  if (before) {
    await finance.getByRole('button', { name: 'Все планы' }).click();
    await finance.getByRole('button', { name: 'Запустить учебный план' }).click();
  } else await finance.getByRole('button', { name: 'Начать согласование' }).click();
  await expect.poll(() => numberOf(finance)).toBeGreaterThan(before);
  return `p${numberOf(finance)}`;
}

/** Номер открытого согласования, 0 — ни одно не открыто. */
export function numberOf(page: Page): number {
  return Number(/process=p(\d+)/.exec(page.url())?.[1] ?? 0);
}

export async function open(page: Page, process: string): Promise<void> {
  await page.goto(`/#/exchange?process=${process}`);
  await expect(page.locator('.plan-steps')).toBeVisible();
  await expect.poll(() => numberOf(page)).toBe(Number(process.slice(1)));
}

/** Миннауки подтверждает резервный порядок на 9 000 пациентов. */
export async function confirmGuarantee(science: Page, process: string): Promise<void> {
  await open(science, process);
  const task = science.locator('.exchange-task');
  await task.getByLabel('Гарантированный охват').fill('9000');
  await task.getByLabel('Код документа').fill('RES-7');
  await task.getByRole('button', { name: 'Отправить ответ' }).click();
  await expect(card(science, 'Ваши ответы')).toBeVisible();
  await expect(card(science, 'Ваши ответы')).toContainText(/9\s?000 пациентов по документу RES-7/);
}

const STEPS = [
  ['kontrol', 'Подтвердить проверку'],
  ['pravo', 'Согласовать план'],
  ['parlament', 'Утвердить пределы'],
  ['ministr', 'Подписать роспись'],
  ['kazna', 'Открыть финансирование'],
];

/** Четыре решения и открытие финансирования, каждое из своего кабинета. */
export async function approve(enter: Enter, process: string): Promise<void> {
  for (const [login, button] of STEPS) {
    const page = await enter(login, `/exchange?process=${process}`);
    await page.getByRole('button', { name: button }).click();
    await expect(page.getByRole('button', { name: button })).toBeHidden();
    if (login === 'kontrol')
      await expect(page.locator('.plan-meta-line')).toContainText('На согласовании у Правительства');
  }
}
export async function stage(page: Page, name: string) {
  const button = page
    .getByRole('navigation', { name: 'Этапы плана' })
    .getByRole('button', { name: new RegExp(name) });
  await button.click();
  await expect(button).toHaveAttribute('aria-current', 'page');
}
