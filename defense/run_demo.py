# -*- coding: utf-8 -*-
# Ячейки Country_demo.ipynb без Jupyter. Запустите из корня комплекта.

from pathlib import Path
from datetime import datetime, timezone
import sys
from decimal import Decimal

base = next((p for folder in (Path.cwd(), *Path.cwd().parents)
             for p in (folder / 'multi-agent-country', folder)
             if (p / 'backend/app/agents/process.py').is_file()), None)
if base is None:
    raise RuntimeError('Распакуйте весь комплект и запустите блокнот из папки defense.')
sys.path.insert(0, str(base / 'backend'))
from app.agents.process import Process, load
from app.agents.knowledge import Knowledge
from app.adapters.portfolio_adapter import plan_inputs, apply_changes
from app.agents.rules import infer
from app.model.execution import forecast_errors
from app.agents.transport import profile

def start(**opts):
    p = Process('p1', 1, 1, clock=lambda: datetime(2027, 1, 3, 10, tzinfo=timezone.utc), **opts)
    p.start()
    return p

def label(keys):
    return ' + '.join(dict(A='А', B='Б', C='В', D='Г')[k] for k in keys) or '∅'

def summary(p):
    r = p.runs[-1]
    return f"{p.status}  |  {label(r['chosen'])}  |  эффект {r['effect']} млн"

print('Модуль проекта', Process.__module__, '· правил в базовом профиле', len(start().rules['rules']))


plan = start()
for k, v in plan.inputs['projects'].items():
    print(label([k]), v['name'])
h = plan.inputs['hours']
free = h['total'] - h['committed'] - h['emergency_used'] - h['emergency_reserved']
d0 = plan.runs[-1]['details']
print('Лимиты по сценариям, млн', d0['limits'])
print('Общий лимит, млн', d0['common_limit'], '· доступно часов', free)
print('До ответа', summary(plan))
assert (plan.status, plan.runs[-1]['chosen'], free) == ('waiting', ['A'], 150)


graph = Knowledge(load('expanded_v2')['edges'])
for path in graph.affected('OUTAGE', 1, 'ROUTER'):
    print(' → '.join(path))
def dialogue(p):
    for e in p.events:
        if e['type'].startswith(('guarantee.', 'admission.')):
            print(e['sender'], '→', e['recipient'], '·', e['type'])
dialogue(plan)
print('Открытых заданий у Миннауки', len(plan.view('SCIENCE')['tasks']))


def answer(p, patients=9000):
    p.respond('SCIENCE', {
        'revision': 1, 'reply_to': p.view('SCIENCE')['tasks'][0],
        'fact': {'evidence_code': 'RES-7', 'guaranteed': patients,
                 'unit': 'patient', 'territory': 'NG',
                 'valid_until': '2027-12-31T23:59:59Z'}})
    return p

low, ok = answer(start(), 8999), answer(start())
for p in (low, ok):
    print(summary(p))
    for e in p.journal:
        if e.get('rule') in ('H03','H04'):
            print(e['rule'], e['explanation'])
dialogue(ok)
assert low.runs[-1]['chosen'] == ['A']
assert ok.runs[0]['chosen'] == ['A'] and ok.runs[-1]['chosen'] == ['B','D']
assert ok.status == 'review' and 'RES-7' not in str(ok.view('FINANCE'))
print('У Минфина есть решение о допуске. Код подтверждения RES-7 в его представлении отсутствует.')


r = ok.runs[-1]
d = r['details']
valid = [v for v in d['variants'] if v['feasible']]
print('Всего', len(d['variants']), '· допустимо', len(valid))
print('План     Затраты, млн   Часы   Сдали экзамен   Работают 90 дней   Гарант. эффект, млн')
for v in valid:
    s = v['service']
    print(f"{label(v['projects']):<8} {v['cost']:>11} {v['required_hours']:>7}"
          f" {s['education']['forecast']:>14} {s['jobs']['forecast']:>18} {v['worst_effect']:>20}")
ac = next(v for v in d['variants'] if v['projects']==['A','C'])
print('А + В отклонён', next(a for a in ac['violations'] if a['code']=='project_limit'))
winner = max(valid, key=lambda v: Decimal(v['worst_effect']))
print('Эффект победителя по сценариям', winner['effects'])
assert len(valid) == 4 and len(d['variants']) == 16 and winner['projects'] == r['chosen']


def scenario(hours=150, patients=9000, minimum=300, internships=True, rate=8):
    data, cfg = plan_inputs(), load('expanded_v2')
    h = data['hours']
    h['total'] = hours + h['committed'] + h['emergency_used'] + h['emergency_reserved']
    data['services']['education']['minimum'] = minimum
    if not internships:
        source = next(f for f in cfg['facts'] if f.get('key') == 'S-EDU')
        source['values']['allowed_purposes'] = ['обучение']
    if rate != 8:
        data = apply_changes(data, [{'object':'credit:D','field':'index_pct','value':str(rate)}])
    return answer(start(inputs=data, setup=cfg), patients)

cases = [('База', {}), ('8 999 пациентов', {'patients':8999}),
         ('Минимум 400 сдавших', {'minimum':400}),
         ('S-EDU только на обучение', {'internships':False}),
         ('Условие договора 16%', {'rate':16})]
for title, params in cases:
    print(f'{title:<27}', summary(scenario(**params)))
for hours in (129,130,144,145,150):
    print(hours, 'часов', summary(scenario(hours=hours)))
assert scenario(hours=144).runs[-1]['chosen']==['B','C']
assert scenario(hours=145).runs[-1]['chosen']==['B','D']


print('При 145 часах и минимуме 400', summary(scenario(hours=145, minimum=400)))
assert scenario(hours=145, minimum=400).runs[-1]['chosen'] == ['B','C']
blocked = scenario(hours=129, minimum=400).runs[-1]
assert blocked['result'] == 'no_feasible_plan' and blocked['effect'] is None
print('При 129 часах и минимуме 400 нет допустимого плана. Нужен ещё хотя бы час.')
assert scenario(hours=130, minimum=400).runs[-1]['chosen'] == ['B','C']


info = load('expanded_v2')['indicators']['health']
service = d['service']['health']
forecast, guaranteed = [int(Decimal(service[k])*info['scale']) for k in ('forecast','guaranteed')]
actual = 8900
event = {'type':'fact.recorded', 'recipient':info['owner'], 'payload':{
    'indicator_code':info['code'], 'unit':info['unit'], 'period':'2027',
    'value':actual, 'forecast':forecast, 'guaranteed':guaranteed,
    'minimum':ok.inputs['services']['health']['minimum']*info['scale']}}
derived, trace, _, _ = infer(ok.rules['rules'], event, None, {}, ok.clock())
print('Отклонение от прогноза', forecast_errors([(forecast, actual)])['mean'])
print('Отклонение от гарантии', actual - guaranteed)
print(derived['level']['rule'], trace[-1]['explanation'])
assert (forecast, guaranteed, derived['level']['rule']) == (9600, 9000, 'D01')


transport = start(**profile())
before = transport.runs[-1]['chosen']
print('8 рейсов', summary(transport))
request = next(e for e in transport.events if e['type']=='capacity.request')
print('Адресат запроса', request['recipient'])
transport.respond('NORTH', {'revision':1, 'reply_to':request['event_id'],
    'fact':{'unit':'trip', 'confirmed_total':10, 'territory':'NG',
            'valid_until':'2027-04-01T00:00:00Z', 'evidence_code':'TR-10'}})
print('10 рейсов', summary(transport))
assert before == ['A'] and transport.runs[-1]['chosen']==['B','C']
