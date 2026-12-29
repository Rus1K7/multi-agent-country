"""MIN01–MIN21. Запускать только на пустой учебной базе. Установка — httpx и playwright с Chromium."""
import os,csv,json,re,uuid,httpx
from tempfile import mkdtemp
from pathlib import Path
from datetime import datetime,timedelta
from playwright.sync_api import sync_playwright,expect
base=Path(__file__).resolve().parents[1]
if os.environ.get("CHECK_EMPTY_DEMO")!="1":
 raise SystemExit("Нужен отдельный чистый стенд. Укажите CHECK_EMPTY_DEMO=1 для тестовой базы.")
R=Path(mkdtemp(prefix="country-min-"))
print("Результаты",R,flush=True)
origin=os.environ.get("CHECK_ORIGIN","http://127.0.0.1:15173").rstrip("/")
password=os.environ.get("DEMO_PASSWORD","nordgard")
def readcsv(p):
 return list(csv.DictReader(p.open(encoding='utf-8-sig'),delimiter=';'))
def load(name):
 return readcsv(base/'backend/app/data/state'/(name+'.csv'))
org={x['code']:x for x in load('organizations')}
routes={x['id']:x for x in load('routes')}
pairs=[re.findall(r'R\d{3}',x['Действие']) for x in readcsv(base/'docs/acceptance/state-21-template.csv') if x['ID'].startswith('MIN')]
assert len(pairs)==21
http=httpx.Client(base_url=os.environ.get('TEST_API',origin+'/api/v2/'),trust_env=False,timeout=10)
auth={}
def headers(code):
 if code not in auth:
  token=http.post('sessions',json=dict(login=org[code]['demo_login'],password=password)).raise_for_status().json()['token']
  auth[code]=dict(Authorization='Bearer '+token)
 return {**auth[code],'Idempotency-Key':uuid.uuid4().hex}
def get(code,path):return http.get(path,headers=headers(code)).raise_for_status().json()
def post(code,path,data):return http.post(path,headers=headers(code),json=data).raise_for_status().json()
def send(id,period):
 r=routes[id];code=r['requester']
 t=datetime.fromisoformat(get(code,'state')['now'])+timedelta(days=1)
 return post(code,'exchange/requests',dict(route_id=id,territory='NG',period=period,profile_version=1,due_at=t.isoformat()))
def answer(id,n):
 r=routes[id];code=r['provider']
 ref='RTEST-'+id
 t=datetime.fromisoformat(get(code,'state')['now'])
 ticket=get(code,'exchange/requests/'+str(n))
 if ticket['state']=='waiting':
  v=post(code,'status-reports',dict(topic=r['topic'],period=ticket['period'],territory='NG',status='ready',as_of=t.isoformat(),valid_until=(t+timedelta(days=30)).isoformat(),evidence_ref=ref,expected_version=0))
  ans=post(code,'exchange/requests/'+str(n)+'/reply',dict(decision='confirm',report_id=v['id'],expected_version=ticket['version']))
  assert ans['state']=='answered'
def tab(name):
 p.locator('.gov-tabs').get_by_text(name,exact=False).first.click()
def click(name):p.get_by_role('button',name=name,exact=True).first.click()
results=[]
expect.set_options(timeout=6500)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--disable-gpu','--disable-dev-shm-usage'])
 for i,(m,(outbound,incoming)) in enumerate(zip(load('ministries'),pairs)):
  code=m['owner'];login=org[code]['demo_login']
  assert m['monitor_route']==outbound and routes[incoming]['provider']==code
  errors=[];viewport=1366 if i%2==0 else 390
  info=dict(id=f'MIN{i+1:02}',code=code,login=login,width=viewport,out=outbound,incoming=incoming)
  p=b.new_page(viewport=dict(width=viewport,height=850))
  p.set_default_timeout(6500)
  p.on('pageerror',lambda e: errors.append(str(e)))
  try:
   task=send(incoming,'2027-02')
   assert task['state']=='waiting',task
   p.goto(origin+'/#/state')
   p.get_by_label('Логин',exact=True).fill(login)
   p.get_by_label('Пароль',exact=True).fill(password)
   click('Войти');tab('Цели и показатели')
   expect(p.locator('.gov-sheet').first).to_contain_text(m['kpi_code'])
   info['periods']=p.get_by_label('Отчётный период').locator('option').count()
   info['decisions']=p.locator('.gov-tabs').get_by_text('Решения').count()
   assert info["decisions"]==1 and info["periods"]==17
   expect(p.get_by_label('Отчётный период')).to_have_value('2027-03')
   for kind,num in [('plan',18),('fact',16)]:
    p.get_by_label('Тип записи').select_option(kind)
    p.get_by_label('Значение').fill(str(num))
    p.get_by_label('Источник').fill('TEST-'+code)
    if p.get_by_label('Код группы').count():p.get_by_label('Код группы').fill('TEST-01')
    click('Сохранить показатель')
    expect(p.locator('.gov-sheet').last).to_contain_text('TEST-'+code)
    expect(p.locator('.gov-sheet').last.locator('p')).to_have_count(1 if kind=='plan' else 2)
   for period in ('2027-Q1','2027'):
    p.get_by_label('Отчётный период').select_option(period)
    expect(p.locator('.gov-sheet').first).to_contain_text('1 из '+('3' if period=='2027-Q1' else '12'))
    expect(p.locator('.gov-sheet').first).to_contain_text('неполный период')
   tab('Риски')
   p.get_by_role('checkbox').check()
   click('Зарегистрировать риск')
   expect(p.locator('.gov-ticket').first).to_contain_text('Отправлен запрос №')
   req=get(code,'state')['tasks'][0]['content']['request_id']
   assert get(code,'exchange/requests/'+str(req))['route_id']==outbound
   answer(outbound,req)
   tab('Запросы')
   ticket=p.locator('.gov-ticket').filter(has_text=incoming).first
   ticket.get_by_role('textbox').fill('PRIVATE-'+code)
   ticket.get_by_role('button',name='Готово').click()
   expect(ticket).to_contain_text('Получен ответ')
   p.reload()
   for rid in (outbound,incoming):
    card=p.locator('.gov-ticket').filter(has_text=rid).first
    expect(card).to_contain_text('Получен ответ')
    card.locator('summary').click()
    expect(card).to_contain_text('без пересчёта')
   other=get(routes[incoming]['requester'],'exchange/requests/'+str(task['request_id']))
   assert other['state']=='answered' and not other['recalculated'] and 'PRIVATE-' not in str(other)
   tab('Решения')
   expect(p.get_by_role('heading',name='Решения министерства')).to_be_visible()
   expect(p.locator('.gov-ticket').first).to_contain_text(m['risk'])
   expect(p.locator('.gov-ticket').first).to_contain_text(outbound)
   assert p.get_by_role('button',name='Одобрить').count()==0
   v=get(code,'state?period=2027-03')['metric']
   assert v['plan']['value']=='18' and v['fact']['value']=='16'
   info['overflow']=p.evaluate('document.documentElement.scrollWidth>window.innerWidth')
   assert not info["overflow"] and not errors,errors
   info['pass']=True
  except Exception as e:
   info['pass']=False;info['err']=str(e)[:280]
   p.screenshot(path=str(R/(code+'.png')))
  results.append(info);print(json.dumps(info,ensure_ascii=False),flush=True)
  (R/'summary.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
  p.close()
 b.close()
print('Passed',sum(x['pass'] for x in results),'of',len(results))
assert len(results)==21 and all(x["pass"] for x in results)
