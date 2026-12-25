"""Переносит доходы из учебной книги в копию примера budget. Сеть и база не используются."""
import argparse
from decimal import Decimal as D
from pathlib import Path
import json
from openpyxl import load_workbook

def require(test, issue):
    if not test:
        raise ValueError(issue)

def num(sheet, addr):
    val=sheet[addr].value
    require(type(val) in (float,int), f"{sheet.title}!{addr} — нужно число. Пересчитайте и сохраните книгу в Excel.")
    return D(str(val))

def fmt(v):
    return format(v.normalize(),'f')

def plan_from_book(book,template):
    plan=json.loads(Path(template).read_text(encoding="utf-8"))
    require(plan["kind"]=="budget" and str(plan['year'])=="2027", "Ожидается исходный учебный budget_plan.json на 2027 год")
    excel=load_workbook(book, data_only=True)
    data, calendar, control, totals=(excel[n] for n in ('Реестр Д1','Календарь','Контроль','Итог'))
    rows={}
    names=['T01','T02','T03','T04','T05','T06','T07','T08','C01','P01','P02','DIV01','N01','S01','F01','O01','G01']
    for i,code in enumerate(names,6):
        require(code==data[f'B{i}'].value==calendar[f'B{i}'].value, f'Проверьте код {code} в строке {i}')
        base, rate, paid, other=(num(data,c+str(i)) for c in "FHIJ")
        require(base>=0 and 0<=paid<=1 and rate>=0 and (data[f'G{i}'].value!='доля' or rate<=1),code+' — проверьте единицы')
        if code=='T02':
            require(base==num(data,'F14')*(1+num(data,'H14'))+num(data,'F26'),'Проверьте базу импорта T02')
        total=base*rate*paid+other
        require(total>=0 and total==num(data,'K'+str(i)),code+' — расхождение в сумме')
        flows=[num(calendar,c+str(i)) for c in 'FGH']
        require(min(flows)>=0 and sum(flows)==total,code+' — ошибка календаря')
        entry={'id':code, 'name':data[f'D{i}'].value, 'note':f"Доходы.xlsx · Реестр Д1 · {code} · {data[f'L{i}'].value}"}
        if code=='T04':
            require(other==0 and base==num(control,'C7') and not any(flows[:2]),'Для T04 нужна оплата во II полугодии без добавок')
            entry.update(kind='profit_tax',ratePct=fmt(rate*100),collectionPct=fmt(paid*100))
        else:
            entry.update(kind='fixed',amount=fmt(total))
        rows[code]=entry
    require(len(plan['scenarios'])==4,"Нужны четыре сценария")
    for j,(s,column) in enumerate(zip(plan["scenarios"],"CDEF")):
        old=f'S{j}'
        require(control[column+'5'].value==old and s['code']==f'S{j+1}', 'Проверьте порядок сценариев')
        s['incomes']=[r.copy() for r in rows.values()]
        prof=s['incomes'][3]
        prof['base']=fmt(num(control,column+'7'))
        income=sum(D(r['amount']) for r in s['incomes'] if r['kind']=='fixed')
        income+=D(prof['base'])*D(prof['ratePct'])*D(prof['collectionPct'])/10000
        require(income==num(control,column+'11'),old+' — доходы не сходятся с контролем')
        s['ratePct']=fmt(num(control,column+'6')*100)
        s['fundTransfer']=fmt(num(control,column+'8'))
        s['reserve']=fmt(num(control,column+'14'))
        s['marginPp']=fmt(num(control,'C29')*100)
        s['debt']=fmt(num(control,'C28'))
        s['carryover']=fmt(num(totals,'C26'))
        s['newLoans']=fmt(num(totals,'C27'))
        require(D(s['fundContribution'])+D(s['withholding'])==num(totals,'C28'),'Проверьте разделение взноса и удержания')
        s['description']=f"Доходы.xlsx · {old} · ставка {s['ratePct']} % · база T04 {prof['base']} · фонд {s['fundTransfer']}"
        cap=income+D(s['fundTransfer'])+D(s['carryover'])+D(s['newLoans'])-num(totals,'C28')
        require(s['reviewDate']=='2027-01-01' and D(s['extraAid'])==0,'Проверьте дату пересмотра и расходы на помощь')
        def subtotal(kind):
            return sum(D(r['volume'])*D(r['tariff'])+D(r['fixed']) for r in plan['obligations'] if r['category']==kind)
        require(subtotal('current')==num(control,'C27') and subtotal('debt')==num(control,'C30'),'Изменились обязательства, согласуйте реестр')
        obligations=subtotal('current')+subtotal('debt')+D(s['debt'])*(D(s['ratePct'])+D(s['marginPp']))/100
        limit=cap-obligations-D(s['reserve'])
        require((cap,obligations,limit)==tuple(num(control,column+str(n)) for n in (12,13,15)), old+' — расхождение по лимиту')
        print(f"{old} -> {s['code']} | поступления {fmt(income)} | предел {fmt(cap)} | обязательства {fmt(obligations)} | лимит {fmt(limit)}")
    plan['name']='Доходы из Д1 · две исходные заявки из ТЗ'
    return plan

if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('book',type=Path)
    cli.add_argument('template',type=Path)
    cli.add_argument('output',type=Path)
    args=cli.parse_args()
    result=plan_from_book(args.book,args.template)
    with args.output.open('x',encoding='utf-8') as stream:
        json.dump(result,stream,ensure_ascii=False,indent=2)
