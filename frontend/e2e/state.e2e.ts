import {test, expect, stage, numberOf, open, confirmGuarantee} from './seat';

test('R061 выполняется двумя кабинетами, ответ переживает перезагрузку',async ({enter})=>{
  const digital=await enter('org_digital','/state');
  await digital.getByRole('button',{name:'Структура',exact:true}).first().click();
  await digital.getByLabel('Группа органов').selectOption('ministry');
  await expect(digital.locator('.org-link')).toHaveCount(21);
  await digital.getByRole('button',{name:/^Запросы/}).click();
  await digital.getByLabel('Маршрут').selectOption('R061');
  await digital.getByRole('button',{name:'Отправить запрос'}).click();
  const ticket=digital.locator('.gov-ticket').first();
  await expect(ticket).toContainText('R061');
  const energy=await enter('org_energy','/state');
  await energy.setViewportSize({width:390,height:844});
  await energy.getByRole('button',{name:/^Запросы/}).click();
  const inbox=energy.locator('.gov-ticket').first();
  if (await ticket.getByText('Ждёт ответа',{exact:true}).isVisible()) {
    await inbox.getByRole('textbox').fill('SOURCE-42');
    await inbox.getByRole('button',{name:'Готово'}).click();
  }
  await expect(inbox).toContainText('Получен ответ');
  await digital.reload();
  await expect(ticket).toContainText('Получен ответ');
  await expect(ticket).not.toContainText('SOURCE-42');
});

test('M41 отклик Севера меняет проект без создания новой заявки',async({enter})=>{
  const page=await enter('minfin','/exchange?new=1');
  await page.getByLabel('Исходные данные').selectOption('transport_v1');
  await page.getByRole('button',{name:'Создать черновик'}).click();
  await page.getByRole('button',{name:'Начать согласование'}).click();
  await stage(page,'Расчёт');
  const entries=page.locator('.story-runs .exchange-choice');
  await expect(entries.first()).toHaveText('A');
  const north=await enter('sever');
  await open(north,'p'+numberOf(page));
  const form=north.locator('.exchange-task').first();
  await form.getByLabel('Всего подтверждено рейсов').fill('10');
  await form.getByLabel('Код документа').fill('TR-10');
  await form.getByRole('button',{name:'Отправить ответ'}).click();
  await expect(entries.first()).toHaveText('B + C');
  await expect(page.locator('.story-runs')).not.toContainText('TR-10');
});

test('обе палаты рассматривают одну редакцию до открытия финансирования',async({enter})=>{
  const page=await enter('minfin','/exchange?new=1');
  await page.getByLabel('Исходные данные').selectOption('state_v1');
  await page.getByRole('button',{name:'Создать черновик'}).click();
  await page.getByRole('button',{name:'Начать согласование'}).click();
  await expect(page.getByRole('button',{name:'Открыть Миннауки'})).toBeVisible();
  const pid='p'+numberOf(page);
  await confirmGuarantee(await enter('minnauki'),pid);
  for (const [login,name] of [['kontrol','Подтвердить проверку'],['pravo','Согласовать план']]){
    const role=await enter(login,'/exchange?process='+pid);
    const button=role.getByRole('button',{name});
    await button.click(); await expect(button).toBeHidden();
  }
  for(const name of ['org_duma','org_senate']){
    const role=await enter(name,'/state');
    const card=role.locator('.gov-ticket').filter({hasText:'Согласование '+pid+' ·'});
    await card.getByRole('button',{name:'Одобрить'}).click();
    await expect(role.getByText('Решение палаты зарегистрировано.')).toBeVisible();
  }
  const minister=await enter('ministr','/exchange?process='+pid);
  const sign=minister.getByRole('button',{name:'Подписать роспись'});
  await sign.click();
  await expect(sign).toBeHidden();
  const treasury=await enter('kazna','/exchange?process='+pid);
  await treasury.getByRole('button',{name:'Открыть финансирование'}).click();
  await expect(treasury.getByRole('heading',{name:'Согласование завершено'})).toBeVisible();
});

test('показ для защиты открывается из кабинета и работает без сервера', async ({enter}) => {
  const page = await enter('org_digital', '/state');
  const opened = page.waitForEvent('popup');
  await page.getByRole('link', {name:'Показ для защиты'}).click();
  const deck = await opened;
  await expect(deck.locator('#page')).toHaveText('1 / 12');
  await deck.context().setOffline(true);
  for (let i=0; i<7; i++) await deck.keyboard.press('ArrowRight');
  await expect(deck.locator('#winner')).toHaveText('B + D');
  await deck.getByRole('button', {name:'144 ч'}).click();
  await expect(deck.locator('#winner')).toHaveText('B + C');
  await deck.locator('#scenario').selectOption({index:2});
  await deck.getByRole('button', {name:'129 ч'}).click();
  await expect(deck.locator('#winner')).toHaveText('Нет плана');
  await deck.context().setOffline(false);
});
