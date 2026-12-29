"""Данные для G07. Создаёт новую временную папку, не меняет БД и действующий реестр."""
import csv
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"backend"))
from app.dao.state_registry import read, validate


def example():
    data=read()
    org=next(r for r in data["organizations"] if r["code"]=="DIGITAL")
    data["organizations"].append({**org,"code":"NEW_TEST","title":"Тестовое министерство",
        "reference_name":"Дополнительное учебное министерство","topic":"Готовность учебной сети",
        "requester":"DIGITAL","demo_login":"org_newtest"})
    m=next(r for r in data["ministries"] if r["owner"]=="DIGITAL")
    data["ministries"].append({**m,"owner":"NEW_TEST","goal":"G-NEW_TEST","program":"P-NEW_TEST",
        "kpi_code":"GOV22","monitor_route":"R199","source":"Тестовый журнал учебной сети"})
    data["structure"].append(dict(source="NEW_TEST",target=org["head"],relation="directed_by"))
    rules=[g for g in data["grants"] if g["route_id"]=="R001"]
    for rid,a,b in [("R198","DIGITAL","NEW_TEST"),("R199","NEW_TEST","ENERGY")]:
        title=next(r["topic"] for r in data["organizations"] if r["code"]==b)
        data["routes"].append(dict(data["routes"][0],id=rid,requester=a,provider=b,topic="STAT-"+b,label=title))
        for rule in rules:
            src,dst=(a,b) if rule["type"]=="status.request" else (b,a)
            data["grants"].append(dict(rule,route_id=rid,sender=src,recipient=dst))
    validate(data)
    return data


if __name__=="__main__":
    data=example()
    dest=Path(tempfile.mkdtemp(prefix="country-22-"))
    for name in ("organizations","ministries","structure","routes"):
        with (dest/(name+".csv")).open("w",encoding="utf-8-sig",newline="") as stream:
            out=csv.DictWriter(stream,fieldnames=list(data[name][0]),delimiter=";")
            out.writeheader()
            out.writerows(data[name])
    (dest/"grants.json").write_text(json.dumps(data["grants"],ensure_ascii=False,indent=2),encoding="utf-8")
    assert read(dest)==data
    print(dest)
