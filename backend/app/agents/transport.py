"""Отдельный учебный профиль §27. Запуск из backend: python -m app.agents.transport."""
from datetime import datetime, timezone

from .knowledge import Knowledge
from .process import Process, load


def profile(trips=8, *, exchange=True, base_edges=None, base_rules=None, graph_version=1):
    """Снимок данных M41 для штатного Process. Недоступный агрегат задаётся None."""
    if trips is not None and (type(trips) is not int or trips < 0):
        raise ValueError("Число рейсов должно быть неотрицательным целым.")
    setup, data = load("expanded_v2"), load("transport")
    if base_edges is not None:
        setup["edges"] = list(base_edges)
    indicator = data["indicator"]
    setup.update(profile=data["profile"], note=data["note"])
    setup["agencies"].append(indicator["owner"])
    # Итог по мастерской уже объединяет рейсы и готовность материалов (MT01–MT06).
    setup.setdefault("confirmation_roles", []).append(dict(kind="readiness",subject="C",
        resource="TRIPS",owner=indicator["owner"],mode="delegated"))
    setup["indicators"]["access"] = indicator
    setup["edges"].extend({"from": start, "relation": relation, "to": end,
                           "since": 1, "actors": ["ROUTER"]}
                          for start, relation, end in data["edges"])
    # Адресат запроса о дополнительных рейсах — поставщик мастерской из графа.
    path, manager, _ = next(row for row in Knowledge(setup["edges"]).supplies(graph_version)
                            if row[0][:2] == ["project:C", "resource:WORKSHOP"])
    supplier = path[-1].split(":", 1)[1]
    facts = setup["facts"]
    for fact in facts:
        if fact["name"] in ("workshop", "places"):
            fact["values"]["report_to"] = setup["coordinator"]
        if fact["name"] == "workshop":
            fact["values"].update(transport_required=True, workshop_resource="WORKSHOP")
        if fact.get("key") == "S-EDU":
            # Как в M21, убираем более выгодную альтернативу D только в этом опыте.
            fact["values"]["allowed_purposes"] = ["обучение"]
    facts.extend([
        {"owner": "SCIENCE", "name": "reserve", "project_code": "B", "version": 1,
         "source": "RES-7", "values": {"confirmation": "confirmed", "guaranteed": 9000,
                                       "evidence_code": "RES-7"}},
        {"owner": indicator["owner"], "name": "trips", "project_code": "C", "version": 1,
         "source": indicator["source"], "values": {
             "resource_name": "рейсы Север — Юг", "territory": "NG", "unit": indicator["unit"],
             "required": indicator["minimum"], "confirmed": trips, "needed_by": indicator["period"],
             "supplier": supplier, "report_to": manager}},
    ])

    policies = load("policies")
    policies["version"] += 1 if exchange else 2
    if exchange:
        policies["grants"].extend({
            "purpose": "check_resource", "territories": ["NG"],
            "valid_from": "2026-12-01T00:00:00Z", "valid_until": "2028-01-01T00:00:00Z",
            "basis": "Учебный профиль, §27. Поставка в мастерскую проекта В.", **grant,
        } for grant in data["grants"])
    return {"setup": setup, "rules": _rules(data, base_rules), "policies": policies}


def _rules(data, base_rules=None, graph_version=1):
    from copy import deepcopy
    rules = deepcopy(base_rules) if base_rules else load("rules")
    rules["version"] += 1
    for rule in rules["rules"]:
        # C01–C03 проверяют и материал, и рейсы. Итог по мастерской выдаёт Минобр:
        # одно положительное решение не может отменить нехватку второго ресурса.
        if rule["code"] in ("C01", "C02", "C03"):
            rule["version"] += 1
            for action in rule["then"]:
                if action["action"] == "emit":
                    del action["recipient"]
                    action["recipient_from"] = "report_to"
            if rule["code"] == "C01":
                rule["all"].append({"op": "missing", "field": "transport_required"})
        if rule["code"] == "G01":
            # Сведения о сроке материала и числе рейсов приходят одному региону.
            rule["version"] += 1
            rule["all"].append({"op": "eq", "field": "resource_code", "value": "WORKSHOP"})
    rules["rules"].extend({
        "version": 1, "level": "obligation", "applies_to": "check_resource",
        "basis_code": "NG-CAP-01", "basis": "Мастерской нужны материал и подтверждённые рейсы.",
        "math_ref": "α5 (5)", "tests": ["M41"], **rule,
    } for rule in data["rules"])
    return rules


def main():
    def show(process):
        run = process.runs[-1]
        decision = process.states["FINANCE"]["projects"]["C"]["readiness"]["value"]
        state = {"allowed": "проект В допущен", "denied": "дефицит рейсов",
                 "unknown": "нужно разрешённое подтверждение"}[decision]
        print(f"Расчёт {process.id}/{run['run_id']} — {state}. "
              f"Выбрано {' + '.join(run['chosen'])}, эффект {run['effect']}.")

    for index, (trips, exchange) in enumerate(((8, True), (None, True), (10, False)), 1):
        process = Process(f"tr{index}", index, 1, **profile(trips, exchange=exchange),
                          clock=lambda: datetime(2027, 1, 3, 10, tzinfo=timezone.utc))
        process.start()
        show(process)
        for event in process.view("NORTH")["events"]:
            if event["type"] == "capacity.request":
                print("Минтранс → Север. Запрошено дополнительных рейсов —",
                      event["payload"]["shortage"])
                process.respond("NORTH", {
                    "revision": 1, "reply_to": event["event_id"],
                    "fact": {"confirmed_total": 10, "territory": "NG", "unit": "trip",
                             "valid_until": process.setup["valid_until"], "evidence_code": "TR-10"}})
                show(process)


if __name__ == "__main__":
    main()
