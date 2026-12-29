"""Проверка и атомарная публикация учебного реестра. Данные не создают бюджетных заявок."""
import csv
import hashlib
import json
from datetime import datetime
from pathlib import Path

from psycopg2.extras import Json, execute_values

SOURCE = Path(__file__).resolve().parents[1] / "data" / "state"
LABELS = {"directed_by": "под руководством", "under_ministry": "в ведении",
          "chamber_of": "палата", "advises": "рекомендует", "supports": "обеспечивает",
          "coordinates_with": "взаимодействует", "reports_to": "отчитывается"}


def read(root=SOURCE):
    data = {}
    for name in ("organizations", "ministries", "structure", "routes"):
        with (root / f"{name}.csv").open(encoding="utf-8-sig", newline="") as stream:
            data[name] = list(csv.DictReader(stream, delimiter=";"))
    data["grants"] = json.loads((root / "grants.json").read_text(encoding="utf-8"))
    return data


def check(items, key):
    rows = {r[key]: r for r in items}
    if not all(rows) or len(rows) != len(items):
        raise ValueError(f"Дубли или пустой код {key}")
    return rows


def validate(data):
    org = check(data["organizations"], "code")
    check(data["organizations"], "demo_login")
    ministry = check(data["ministries"], "owner")
    check(data["ministries"], "kpi_code")
    if set(ministry) != {k for k, v in org.items() if v["kind"] == "ministry"}:
        raise ValueError("Неполный профиль министерства")
    edges = data["structure"]
    heads = check([e for e in edges if e["relation"] in ("directed_by","under_ministry")], "source")
    for e in edges:
        a, b = e["source"], e["target"]
        if a not in org or b not in org or a == b or e["relation"] not in LABELS:
            raise ValueError("Неверная структурная связь")
        if e["relation"] == "under_ministry" and b not in ministry:
            raise ValueError("Указан неверный руководящий орган")
    for code, row in org.items():
        if row["head"] != heads.get(code, {}).get("target",""):
            raise ValueError("Расхождение структуры")
        seen = set()
        while code in heads:
            if code in seen:
                raise ValueError("Цикл подчинения")
            seen.add(code)
            code = heads[code]["target"]
        if seen and code not in ("PRESIDENT", "GOVERNMENT"):
            raise ValueError("Нет руководящего органа")
    routes = check(data["routes"], "id")
    if len(data["grants"]) != 2 * len(routes):
        raise ValueError("Число разрешений")
    for side in ("requester","provider"):
        if {v[side] for v in routes.values()} != set(org):
            raise ValueError("Участник без маршрута")
    for r in routes.values():
        a,b = r["requester"], r["provider"]
        if (a == b or r["topic"] != "STAT-"+b or r["binding"] != "none" or r["purpose"] != "monitor"
                or r["territory"] != "NG" or r["basis"] != "SIM-EXCHANGE-01"
                or datetime.fromisoformat(r["valid_from"]) >= datetime.fromisoformat(r["valid_until"])):
            raise ValueError("Маршрут не соответствует профилю")
        for sender,recipient,kind,extra in ((a,b,"status.request",[]),(b,a,"status.response",["status","as_of"])):
            expected = dict(route_id=r["id"], sender=sender, recipient=recipient, type=kind, purpose="monitor",
                            fields=["territory","topic","period"]+extra, territories=["NG"], basis=r["basis"],
                            valid_from=r["valid_from"], valid_until=r["valid_until"])
            if expected not in data["grants"]:
                raise ValueError("Нет точного разрешения на "+kind)
    for k,m in ministry.items():
        if routes.get(m["monitor_route"],{}).get("requester") != k:
            raise ValueError("Неверный маршрут риска")
    return ministry


def publish(cur, data, version=1):
    ministry = validate(data)
    digest = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    cur.execute("SELECT pg_advisory_xact_lock(20273)")
    cur.execute("SELECT version,checksum FROM org_versions WHERE active FOR UPDATE")
    current = cur.fetchone()
    if current and current[1] == digest:
        return current[0]
    if version < 1 or (current and version <= current[0]):
        raise ValueError("Номер редакции должен быть больше текущего")
    if current:
        # Не оставляем задачи ушедших участников открытыми и не удаляем их историю.
        retained = [o["code"] for o in data["organizations"]]
        cur.execute("""UPDATE status_requests SET state='cancelled',version=version+1,
            history=history||jsonb_build_array(jsonb_build_object('before',state,'after','cancelled',
            'at',now(),'rule','archive','event_id',concat('archive-',id,'-',%s),
            'reply_to',history->0->>'event_id')) WHERE state IN ('queued','waiting')
            AND NOT (requester=ANY(%s) AND provider=ANY(%s))""",(version,retained,retained))
    cur.execute("UPDATE org_versions SET active=false WHERE active")
    cur.execute("INSERT INTO org_versions(version,checksum) VALUES (%s,%s)",(version,digest))
    rows = data["organizations"]
    execute_values(cur,"INSERT INTO agencies(code,name) VALUES %s ON CONFLICT DO NOTHING",
                   [(o["code"],o["title"]) for o in rows])
    execute_values(cur,"INSERT INTO org_profiles(version,code,details,ministry) VALUES %s",
                   [(version,o["code"],Json(o),Json(ministry[o["code"]]) if o["code"] in ministry else None) for o in rows])
    execute_values(cur,"INSERT INTO kg_nodes(id,kind,title,actors,purpose) VALUES %s ON CONFLICT DO NOTHING",
                   [("agency:"+o["code"],"agency",o["title"],["DIRECTORY"],"directory") for o in rows])
    execute_values(cur,"""INSERT INTO kg_relations(relation,from_kind,to_kind,title,reverse_title,acyclic)
                   VALUES %s ON CONFLICT DO NOTHING""",
                   [(k,"agency","agency",name,"орган",k in ("directed_by","under_ministry")) for k,name in LABELS.items()])
    for edge in data["structure"]:
        cur.execute("""INSERT INTO kg_edges(relation,from_id,from_kind,to_id,to_kind,since,actors,purpose,source)
          VALUES (%s,%s,'agency',%s,'agency',1,'{DIRECTORY}','directory','SIM-STRUCTURE')
          ON CONFLICT (relation,from_id,to_id) WHERE until IS NULL DO UPDATE SET relation=EXCLUDED.relation
          RETURNING id""",(edge["relation"],"agency:"+edge["source"],"agency:"+edge["target"]))
        cur.execute("INSERT INTO org_structure VALUES(%s,%s)",(version,cur.fetchone()[0]))
    execute_values(cur,"INSERT INTO exchange_routes(version,id,requester,provider,topic,label,basis) VALUES %s",
                   [(version,*[r[k] for k in ("id","requester","provider","topic","label","basis")]) for r in data["routes"]])
    execute_values(cur,"INSERT INTO exchange_grants(version,route_id,kind,policy) VALUES %s",
                   [(version,g["route_id"],g["type"],Json(g)) for g in data["grants"]])
    return version
