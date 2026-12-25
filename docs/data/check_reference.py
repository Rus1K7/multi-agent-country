"""Числовая сверка ТЗ для четырёх неделимых заявок. Python 3.10+ без пакетов.
Изолированный эталон, а не реализация агентов или тест сервера.
"""
from fractions import Fraction as F
import json
from itertools import combinations
from pathlib import Path
src=json.loads(Path(__file__).with_name('expanded_inputs.json').read_text(encoding='utf-8'))
p=src['projects']
cases=src['scenarios']
def solve(codes='ABCD', hours=150, cap='109', june='75', g_extra='0', skip='', b_income=None):
    rows=[]
    for n in range(len(codes)+1):
        for subset in combinations(codes,n):
            def price(k,s):
                return F(p[k]['nominal_cost'][s])+(F(g_extra) if k=='D' else 0)
            def effect(k,s):
                income=F(b_income if k=='B' and s=='S3' and b_income is not None else p[k]['additional_income'][s])
                return (income+F(p[k]['savings'])-price(k,s)/F(src['price_index']))/(1+F(src['discount_rate']))
            cost=sum((max(price(k,s) for s in cases) for k in subset),F(0))
            use=sum(p[k]['hours'] for k in subset)
            if set(subset)&set(skip) or use>hours or cost>F(cap) or cost*F(src['june_share'])>F(june):continue
            if any(set(pair)<=set(subset) for pair in src['incompatible']):continue
            def inc(k,s):
                return p[k]['health_increment_if_failure'] if k=='B' and s=='health' else p[k]['service_increment'].get(s,0)
            if any(a['base']+sum(inc(k,s) for k in subset)<a['minimum'] for s,a in src['services'].items()):continue
            val=min(sum(effect(k,s) for k in subset) for s in cases)
            # Только для T02 с одной медицинской целью. У расширенных проверяемых кейсов победитель один.
            q=min(F(1),sum(F(p[k]['service_increment'].get('health',0),20) for k in subset))
            rows.append((val,q,''.join(subset),cost,use))
    rows.sort(reverse=True)
    if len(rows)>1 and rows[0][0]==rows[1][0] and codes!='AB':raise ValueError('Нужны утверждённые веса целей')
    return rows
def check(label,code,value,**kwargs):
    rows=solve(**kwargs)
    if not rows:
        assert code is None
        print(label,'нет допустимого набора')
        return
    v,_,k,c,h=rows[0]
    assert k==code and v==F(value),(label,k,v)
    print(label,k,'эффект',v,'год',float(c),'часы',h)
if __name__=='__main__':
    rows=solve()
    assert {q[2] for q in rows}=={'A','B','BC','BD'}
    assert rows[0][3:]==(F('102.9'),145)
    assert rows[0][3]*F(src['june_share'])==F('51.45')
    check('M15','BD','17.5')
    check('M04, временно и M06','A',10,skip='B')
    check('M10','BC',15,skip='D')
    check('M14','BC',15,hours=144)
    check('M17','AC',F(280,13),cap='109.20')
    check('M18','BC',15,g_extra='3.2')
    assert solve(g_extra='3.2')[1][:3]==(F('17.5')-F('3.2')/F('1.05')/F('1.04'),F('0.8'),'BD')
    check('M21, нехватка','A',10,skip='CD')
    for i,expected,value,params in [(1,'A',10,{}),(2,'B',10,dict(b_income='24.40')),(3,'A',10,dict(b_income='24.399896')),(4,'B',5,dict(hours=70)),(5,None,None,dict(hours=59)),(6,'B',5,dict(june='30')),(7,'A',10,dict(cap='67.20')),(8,'B',5,dict(cap='67.19'))]:
        check('T%02d'%i,expected,value,codes='AB',**params)
    print('Все числовые проверки эталона пройдены.')

