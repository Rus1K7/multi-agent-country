"""Измеряет открытие 60 новых результатов в Chromium после проверки через API."""
import os,json,time,statistics
from tempfile import mkdtemp
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
dest=Path(mkdtemp(prefix="country-screen-"))
print("Результаты экрана",dest,flush=True)
base=os.environ.get("CHECK_ORIGIN","http://127.0.0.1:15173").rstrip("/")+"/#/exchange?stage=result&process=p"
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--disable-gpu','--disable-dev-shm-usage'])
 p=b.new_page(viewport={"width":1366,"height":850})
 p.goto(base+'1')
 p.get_by_label('Логин',exact=True).fill('minfin')
 p.get_by_label('Пароль',exact=True).fill(os.environ.get('DEMO_PASSWORD','nordgard'))
 p.get_by_role('button',name='Войти',exact=True).click()
 p.locator('.plan-steps').wait_for(timeout=20000)
 for mode,first,selection in (('state_v1',1,'B + D'),('transport_v1',31,'B + C')):
  times=[]
  for i in range(first,first+30):
   url=base+str(i)
   p.goto(url)
   # Измеряем обновление уже рассчитанного плана, включая запрос к API и вывод в браузере.
   begin=time.perf_counter()
   p.reload(wait_until='domcontentloaded')
   p.locator('.story-runs .exchange-choice').first.wait_for(timeout=12000)
   assert p.locator('.story-runs .exchange-choice').first.inner_text().strip()==selection
   p.evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))')
   times.append(round(time.perf_counter()-begin,3))
   if i==first:p.screenshot(path=str(dest/(mode+'.png')))
  print(mode,len(times),'Обновление страницы, медиана и P95 в секундах',statistics.median(times),sorted(times)[int(len(times)*.95)],flush=True)
  print(json.dumps({"profile":mode,"screen_seconds":times}))
  (dest/(mode+'.json')).write_text(json.dumps(times))
 b.close()
