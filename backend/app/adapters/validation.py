"""Проверка черновика и входных данных для расчёта."""
from datetime import date

from ..utils import fmt_decimal, is_number, parse_decimal
from .plan_adapter import has_funding_source


def _err(path, message, **meta):
    item = {"path": path, "message": message}
    item.update(meta)
    return item


def _date_ok(value):
    if not isinstance(value, str):
        return False
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        return False
    return parsed.isoformat() == value


def _check_money(container, key, path, errors, label, signed=False):
    value = container.get(key) if isinstance(container, dict) else None
    if not is_number(value):
        errors.append(_err(path, f"Заполните поле «{label}» числом.", field=key))
        return False
    if not signed and parse_decimal(value) < 0:
        errors.append(_err(path, f"Поле «{label}» не может быть отрицательным.", field=key))
        return False
    return True


def _check_int(container, key, path, errors, label):
    if not is_number(container.get(key)):
        errors.append(_err(path, f"Заполните поле «{label}» числом.", field=key))
        return False
    value = parse_decimal(container.get(key))
    if value != value.to_integral_value():
        errors.append(_err(path, f"Поле «{label}» должно быть целым числом.", field=key))
        return False
    return True


def validate_plan_structure(plan):
    """Структурная проверка черновика (PUT). Пустой прогноз допустим в черновике."""
    errors = []
    if not isinstance(plan, dict):
        return [_err("plan", "Тело запроса должно быть объектом.")]

    if not is_number(plan.get("year")):
        errors.append(_err("year", "Укажите год плана."))
    if not isinstance(plan.get("name"), str) or not plan.get("name", "").strip():
        errors.append(_err("name", "Укажите название плана."))
    kind = plan.get("kind")
    if kind not in ("budget", "cash"):
        errors.append(_err("kind", "Тип плана должен быть budget или cash."))
    selected = plan.get("selectedScenarios")
    if not isinstance(selected, list) or not all(isinstance(c, str) and c for c in selected):
        errors.append(_err("selectedScenarios", "Укажите список выбранных сценариев."))

    scenarios = plan.get("scenarios")
    if not isinstance(scenarios, list) or not scenarios:
        errors.append(_err("scenarios", "Добавьте хотя бы один сценарий."))
        scenarios = []
    seen_codes = set()
    for i, scenario in enumerate(scenarios):
        prefix = f"scenarios.{i}"
        if not isinstance(scenario, dict):
            errors.append(_err(prefix, "Сценарий должен быть объектом."))
            continue
        code = scenario.get("code")
        if not isinstance(code, str) or not code.strip():
            errors.append(_err(f"{prefix}.code", "Укажите код сценария."))
        elif code in seen_codes:
            errors.append(_err(f"{prefix}.code", f"Код {code} уже используется."))
        else:
            seen_codes.add(code)
        for key, label in (
            ("ratePct", "ставка ЦБ"),
            ("marginPp", "надбавка"),
            ("reserve", "резерв"),
            ("extraAid", "помощь сверх резерва"),
            ("fundTransfer", "перевод из фонда"),
            ("carryover", "свободный остаток"),
            ("newLoans", "новые займы"),
            ("fundContribution", "взнос в фонд"),
            ("withholding", "удержание"),
            ("debt", "сумма займа"),
        ):
            _check_money(scenario, key, f"{prefix}.{key}", errors, label)
        if "previousRatePct" in scenario and scenario.get("previousRatePct") not in (None, ""):
            _check_money(scenario, "previousRatePct", f"{prefix}.previousRatePct", errors,
                         "предыдущая ставка ЦБ")
        if not _date_ok(scenario.get("reviewDate")):
            errors.append(_err(f"{prefix}.reviewDate",
                               "Укажите дату пересмотра в формате ГГГГ-ММ-ДД.",
                               field="reviewDate"))
        incomes = scenario.get("incomes")
        if not isinstance(incomes, list):
            errors.append(_err(f"{prefix}.incomes", "Список доходов должен быть массивом."))
            incomes = []
        seen_income_codes = set()
        for j, item in enumerate(incomes):
            ipath = f"{prefix}.incomes.{j}"
            if not isinstance(item, dict):
                errors.append(_err(ipath, "Статья дохода должна быть объектом."))
                continue
            if not isinstance(item.get("id"), str) or not item.get("id"):
                errors.append(_err(f"{ipath}.id", "Укажите код статьи дохода."))
            elif item["id"] in seen_income_codes:
                errors.append(_err(f"{ipath}.id", f"Код {item['id']} уже используется."))
            else:
                seen_income_codes.add(item["id"])
            if item.get("kind") == "profit_tax":
                _check_money(item, "base", f"{ipath}.base", errors, "налоговая база")
                _check_money(item, "ratePct", f"{ipath}.ratePct", errors, "ставка налога")
                _check_money(item, "collectionPct", f"{ipath}.collectionPct", errors,
                             "собираемость")
            elif item.get("kind") == "fixed":
                _check_money(item, "amount", f"{ipath}.amount", errors, "сумма дохода")
            else:
                errors.append(_err(f"{ipath}.kind", "Тип статьи дохода: fixed или profit_tax."))

    service = plan.get("service")
    if not isinstance(service, dict):
        errors.append(_err("service", "Заполните блок услуги."))
        service = {}
    for key, label in (("base", "база"), ("minimum", "минимум"), ("target", "цель"),
                       ("weight", "вес")):
        _check_money(service, key, f"service.{key}", errors, label)
    if not _date_ok(service.get("date")):
        errors.append(_err("service.date", "Укажите дату оценки услуги."))

    resource = plan.get("resource")
    if not isinstance(resource, dict):
        errors.append(_err("resource", "Заполните блок ресурса."))
        resource = {}
    for key, label in (("total", "всего"), ("committed", "занято"),
                       ("emergencyReserved", "резерв")):
        _check_money(resource, key, f"resource.{key}", errors, label)

    projects = plan.get("projects")
    if not isinstance(projects, list):
        errors.append(_err("projects", "Список проектов должен быть массивом."))
        projects = []
    seen_project_codes = set()
    for i, project in enumerate(projects):
        prefix = f"projects.{i}"
        if not isinstance(project, dict):
            errors.append(_err(prefix, "Проект должен быть объектом."))
            continue
        code = project.get("code")
        if not isinstance(code, str) or not code.strip():
            errors.append(_err(f"{prefix}.code", "Укажите код проекта латинскими буквами."))
            code = f"project-{i}"
        elif code in seen_project_codes:
            errors.append(_err(f"{prefix}.code", f"Код {code} уже используется."))
        else:
            seen_project_codes.add(code)
        _check_money(project, "hours", f"{prefix}.hours", errors, "часы")
        _check_money(project, "serviceIncrement", f"{prefix}.service_increment", errors,
                     "прирост услуги")
        schedule = project.get("schedule")
        if not isinstance(schedule, list) or not schedule:
            errors.append(_err(f"{prefix}.schedule", "Добавьте хотя бы одну долю оплаты по датам."))
        else:
            share_total = 0
            valid_shares = True
            for j, cell in enumerate(schedule):
                cpath = f"{prefix}.schedule.{j}"
                if not isinstance(cell, dict):
                    errors.append(_err(cpath, "Доля оплаты должна быть объектом."))
                    valid_shares = False
                    continue
                if not _date_ok(cell.get("date")):
                    errors.append(_err(f"{cpath}.date", "Укажите дату оплаты в формате ГГГГ-ММ-ДД."))
                if is_number(cell.get("sharePct")):
                    share = parse_decimal(cell.get("sharePct"))
                    share_total += float(share)
                    if share < 0:
                        errors.append(_err(f"{cpath}.sharePct",
                                           f"Доля оплаты проекта {code} не может быть отрицательной.",
                                           projectCode=project.get("code"), field="schedule"))
                else:
                    valid_shares = False
                    errors.append(_err(f"{cpath}.sharePct", "Укажите долю оплаты числом."))
            if valid_shares and abs(share_total - 100) > 0.01:
                errors.append(_err(f"{prefix}.schedule",
                                   f"Сумма долей оплаты должна составлять 100 % (сейчас {round(share_total, 2)} %)."))
        forecasts = project.get("forecasts")
        if not isinstance(forecasts, dict):
            errors.append(_err(f"{prefix}.forecasts", "Заполните прогнозы по сценариям."))
            continue
        for code_scenario, forecast in forecasts.items():
            fpath = f"{prefix}.forecasts.{code_scenario}"
            if not isinstance(forecast, dict):
                errors.append(_err(fpath, "Прогноз должен быть объектом."))
                continue
            if forecast.get("date") not in (None, "") and not _date_ok(forecast.get("date")):
                errors.append(_err(f"{fpath}.date", "Укажите дату прогноза в формате ГГГГ-ММ-ДД."))
            for key, label, signed in (("grossBenefit", "выгода", True), ("cost", "затраты", False)):
                value = forecast.get(key)
                if value is None or (isinstance(value, str) and value.strip() == ""):
                    continue
                if not is_number(value):
                    errors.append(_err(f"{fpath}.{key}",
                                       f"Поле «{label}» должно быть числом.",
                                       projectCode=project.get("code"), scenario=code_scenario))
                elif not signed and parse_decimal(value) < 0:
                    errors.append(_err(f"{fpath}.{key}", "Затраты не могут быть отрицательными."))

    obligations = plan.get("obligations")
    if not isinstance(obligations, list):
        errors.append(_err("obligations", "Список обязательств должен быть массивом."))
        obligations = []
    seen_obligation_codes = set()
    for i, obligation in enumerate(obligations):
        prefix = f"obligations.{i}"
        if not isinstance(obligation, dict):
            errors.append(_err(prefix, "Обязательство должно быть объектом."))
            continue
        code = obligation.get("id")
        if not isinstance(code, str) or not code.strip():
            errors.append(_err(f"{prefix}.id", "Укажите код обязательства."))
        elif code in seen_obligation_codes:
            errors.append(_err(f"{prefix}.id",
                               f"Код {code} уже используется. Проверьте, не внесено ли обязательство дважды."))
        else:
            seen_obligation_codes.add(code)
        for key, label in (("volume", "объём"), ("tariff", "тариф"),
                           ("fixed", "фиксированная часть")):
            _check_money(obligation, key, f"{prefix}.{key}", errors, label)
        if obligation.get("paymentKind") not in ("fixed", "flexible", "interest"):
            errors.append(_err(f"{prefix}.paymentKind", "Неизвестный вид платежа."))
        if obligation.get("category") not in ("current", "debt"):
            errors.append(_err(f"{prefix}.category", "Неизвестная категория обязательства."))
        schedule = obligation.get("schedule")
        if not isinstance(schedule, list):
            errors.append(_err(f"{prefix}.schedule", "График платежей должен быть массивом."))
            schedule = []
        seen_payment_dates = set()
        for j, cell in enumerate(schedule):
            cpath = f"{prefix}.schedule.{j}"
            if not isinstance(cell, dict):
                errors.append(_err(cpath, "Платёж должен быть объектом."))
                continue
            if not _date_ok(cell.get("date")):
                errors.append(_err(f"{cpath}.date", "Укажите дату платежа в формате ГГГГ-ММ-ДД."))
            elif cell["date"] in seen_payment_dates:
                # В базе на дату хранится один платёж, второй затёр бы первый.
                errors.append(_err(f"{cpath}.date",
                                   "Дата платежа повторяется. Объедините суммы в одну строку."))
            else:
                seen_payment_dates.add(cell["date"])
            if not is_number(cell.get("amount")):
                errors.append(_err(f"{cpath}.amount", "Заполните сумму платежа числом."))
        allowed = obligation.get("allowedDates")
        if allowed is not None:
            if not isinstance(allowed, list) or not all(_date_ok(d) for d in allowed):
                errors.append(_err(f"{prefix}.allowedDates",
                                   "Укажите разрешённые даты в формате ГГГГ-ММ-ДД."))
        requested = obligation.get("requested")
        if requested is not None:
            if not isinstance(requested, dict):
                errors.append(_err(f"{prefix}.requested", "Заявка по датам должна быть объектом."))
            else:
                for key, amount in requested.items():
                    if not _date_ok(key):
                        errors.append(_err(f"{prefix}.requested",
                                           f"Дата заявки {key} должна быть в формате ГГГГ-ММ-ДД."))
                    if not is_number(amount):
                        errors.append(_err(f"{prefix}.requested.{key}",
                                           "Заполните запрошенную сумму числом."))

    if kind == "cash":
        cash = plan.get("cash")
        if not isinstance(cash, dict):
            errors.append(_err("cash", "В кассовом примере нет календаря поступлений."))
        else:
            dates = cash.get("dates")
            available = cash.get("cumulativeAvailable")
            if not isinstance(dates, list) or not dates:
                errors.append(_err("cash.dates", "Добавьте хотя бы одну дату кассового плана."))
            elif not all(_date_ok(d) for d in dates):
                errors.append(_err("cash.dates", "Даты кассы должны быть в формате ГГГГ-ММ-ДД."))
            if not isinstance(available, list) or not available:
                errors.append(_err("cash.cumulativeAvailable",
                                   "Для каждой даты укажите накопленную доступную сумму."))
            else:
                if isinstance(dates, list) and len(available) != len(dates):
                    errors.append(_err("cash.cumulativeAvailable",
                                       "Число доступных сумм должно совпадать с числом дат."))
                for i, value in enumerate(available):
                    if not is_number(value):
                        errors.append(_err(f"cash.cumulative_available.{i}",
                                           "Заполните доступную сумму числом."))
    return errors


def _scenario_map(plan):
    return {s.get("code"): s for s in plan.get("scenarios", []) if isinstance(s, dict)}


def _profit_tax_item(scenario):
    for idx, item in enumerate(scenario.get("incomes", [])):
        if isinstance(item, dict) and item.get("kind") == "profit_tax":
            return idx, item
    return None, None


def _fixed_incomes_signature(scenario):
    result = {}
    for item in scenario.get("incomes", []):
        if isinstance(item, dict) and item.get("kind") == "fixed":
            result[item.get("id")] = fmt_decimal(parse_decimal(item.get("amount", "0")))
    return result


def validate_for_run(plan, scenario_codes):
    """Проверка полноты и совместимости данных перед вызовом модели."""
    errors = validate_plan_structure(plan)
    if errors:
        return errors

    if not isinstance(scenario_codes, list) or not scenario_codes:
        errors.append(_err("scenario_codes", "Выберите хотя бы один сценарий для расчёта."))
        return errors
    if any(not isinstance(c, str) or not c for c in scenario_codes):
        errors.append(_err("scenario_codes", "Коды сценариев должны быть непустыми строками."))
        return errors
    if len(set(scenario_codes)) != len(scenario_codes):
        errors.append(_err("scenario_codes", "Коды сценариев не должны повторяться."))
        return errors

    scenarios = plan.get("scenarios", [])
    by_code = _scenario_map(plan)
    index_by_code = {s.get("code"): i for i, s in enumerate(scenarios) if isinstance(s, dict)}
    for code in scenario_codes:
        if code not in by_code:
            errors.append(_err("scenario_codes", f"Сценарий {code} не найден в плане.",
                               scenario=code))
    if errors:
        return errors

    if plan.get("kind") == "cash":
        return _validate_cash_for_run(plan, errors)

    selected = [by_code[c] for c in scenario_codes]

    for code in scenario_codes:
        scenario = by_code[code]
        idx = index_by_code[code]
        review = date.fromisoformat(scenario["reviewDate"])
        if review.day != 1 or review.month not in (1, 7):
            errors.append(_err(f"scenarios.{idx}.reviewDate",
                               "Дата пересмотра должна быть 1 января или 1 июля — это ограничение модели.",
                               scenario=code, field="reviewDate"))
        pt_idx, pt_item = _profit_tax_item(scenario)
        if pt_item is None:
            errors.append(_err(f"scenarios.{idx}.incomes",
                               "Добавьте статью «Налог на прибыль» для расчёта.",
                               scenario=code))
        else:
            for key, label in (("base", "налоговая база"), ("ratePct", "ставка налога"),
                               ("collectionPct", "собираемость")):
                _check_money(pt_item, key, f"scenarios.{idx}.incomes.{pt_idx}.{key}",
                             errors, label)

    first = selected[0]
    first_idx = index_by_code[scenario_codes[0]]
    for key, label in (
        ("carryover", "свободный остаток"),
        ("newLoans", "новые займы"),
        ("fundContribution", "взнос в фонд"),
        ("withholding", "удержание"),
        ("debt", "сумма займа"),
        ("marginPp", "надбавка"),
    ):
        base_value = fmt_decimal(parse_decimal(first.get(key)))
        for code in scenario_codes[1:]:
            scenario = by_code[code]
            if fmt_decimal(parse_decimal(scenario.get(key))) != base_value:
                errors.append(_err(
                    f"scenarios.{index_by_code[code]}.{key}",
                    f"Поле «{label}» должно совпадать во всех выбранных сценариях — это ограничение модели.",
                    scenario=code, field=key))
    base_prev = first.get("previousRatePct")
    if base_prev in (None, ""):
        base_prev = first.get("ratePct")
    for code in scenario_codes:
        scenario = by_code[code]
        prev = scenario.get("previousRatePct")
        if prev in (None, ""):
            prev = scenario.get("ratePct")
        if fmt_decimal(parse_decimal(prev)) != fmt_decimal(parse_decimal(base_prev)):
            errors.append(_err(
                f"scenarios.{index_by_code[code]}.previousRatePct",
                "Предыдущая ставка ЦБ должна совпадать во всех выбранных сценариях.",
                scenario=code, field="previousRatePct"))

    first_fixed = _fixed_incomes_signature(first)
    first_pt_idx, first_pt = _profit_tax_item(first)
    for code in scenario_codes[1:]:
        scenario = by_code[code]
        idx = index_by_code[code]
        if _fixed_incomes_signature(scenario) != first_fixed:
            errors.append(_err(f"scenarios.{idx}.incomes",
                               "Постоянные статьи доходов должны совпадать во всех выбранных сценариях.",
                               scenario=code))
        pt_idx, pt = _profit_tax_item(scenario)
        if pt is not None and first_pt is not None:
            for key, label in (("ratePct", "ставка налога"),
                               ("collectionPct", "собираемость")):
                if fmt_decimal(parse_decimal(pt.get(key))) != fmt_decimal(parse_decimal(first_pt.get(key))):
                    errors.append(_err(
                        f"scenarios.{idx}.incomes.{pt_idx}.{key}",
                        f"Поле «{label}» должно совпадать во всех выбранных сценариях.",
                        scenario=code, field=key))

    service = plan.get("service", {})
    for key, label in (("base", "база услуги"), ("minimum", "минимум услуги"),
                       ("target", "цель услуги")):
        _check_int(service, key, f"service.{key}", errors, label)
    resource = plan.get("resource", {})
    for key, label in (("total", "всего часов"), ("committed", "занято часов"),
                       ("emergencyReserved", "резерв часов")):
        _check_int(resource, key, f"resource.{key}", errors, label)

    for i, project in enumerate(plan.get("projects", [])):
        if not isinstance(project, dict):
            continue
        _check_int(project, "hours", f"projects.{i}.hours", errors, "часы")
        _check_int(project, "serviceIncrement", f"projects.{i}.service_increment",
                   errors, "прирост услуги")
        code = project.get("code", f"project-{i}")
        if not has_funding_source(project):
            errors.append(_err(
                f"projects.{i}.funding_source",
                f"Укажите источник финансирования проекта {code}. Без него заявка не считается разрешённой.",
                projectCode=code, field="fundingSource"))
        forecasts = project.get("forecasts") or {}
        for scenario_code in scenario_codes:
            forecast = forecasts.get(scenario_code)
            if not isinstance(forecast, dict):
                errors.append(_err(
                    f"projects.{i}.gross_benefit.{scenario_code}",
                    f"Введите прогноз по проекту {code} для сценария {scenario_code}. Пустое значение не заменяется нулём.",
                    projectCode=code, scenario=scenario_code, field="gross_benefit"))
                errors.append(_err(
                    f"projects.{i}.cost.{scenario_code}",
                    f"Введите затраты по проекту {code} для сценария {scenario_code}.",
                    projectCode=code, scenario=scenario_code, field="cost"))
                continue
            benefit = forecast.get("grossBenefit")
            if benefit is None or (isinstance(benefit, str) and benefit.strip() == "") or not is_number(benefit):
                errors.append(_err(
                    f"projects.{i}.gross_benefit.{scenario_code}",
                    f"Введите прогноз по проекту {code} для сценария {scenario_code}. Пустое значение не заменяется нулём.",
                    projectCode=code, scenario=scenario_code, field="gross_benefit"))
            cost = forecast.get("cost")
            if cost is None or (isinstance(cost, str) and cost.strip() == "") or not is_number(cost):
                errors.append(_err(
                    f"projects.{i}.cost.{scenario_code}",
                    f"Введите затраты по проекту {code} для сценария {scenario_code}.",
                    projectCode=code, scenario=scenario_code, field="cost"))
    return errors


def validate_plan_for_save(plan):
    """Проверка PUT: структура + полнота прогнозов по выбранным сценариям."""
    errors = validate_plan_structure(plan)
    if errors:
        return errors
    if plan.get("kind") == "cash":
        return errors
    by_code = _scenario_map(plan)
    codes = plan.get("selectedScenarios") or []
    if not codes:
        errors.append(_err("selectedScenarios", "Выберите хотя бы один сценарий."))
        return errors
    for code in codes:
        if code not in by_code:
            errors.append(_err("selectedScenarios", f"Сценарий {code} не найден в плане.",
                               scenario=code))
    if errors:
        return errors
    for i, project in enumerate(plan.get("projects", [])):
        if not isinstance(project, dict):
            continue
        project_code = project.get("code", f"project-{i}")
        forecasts = project.get("forecasts") or {}
        for scenario_code in codes:
            forecast = forecasts.get(scenario_code)
            if not isinstance(forecast, dict):
                errors.append(_err(
                    f"projects.{i}.gross_benefit.{scenario_code}",
                    f"Введите прогноз по проекту {project_code} для сценария {scenario_code}. Пустое значение не заменяется нулём.",
                    projectCode=project_code, scenario=scenario_code, field="gross_benefit"))
                errors.append(_err(
                    f"projects.{i}.cost.{scenario_code}",
                    f"Введите затраты по проекту {project_code} для сценария {scenario_code}.",
                    projectCode=project_code, scenario=scenario_code, field="cost"))
                continue
            benefit = forecast.get("grossBenefit")
            if benefit is None or (isinstance(benefit, str) and benefit.strip() == "") or not is_number(benefit):
                errors.append(_err(
                    f"projects.{i}.gross_benefit.{scenario_code}",
                    f"Введите прогноз по проекту {project_code} для сценария {scenario_code}. Пустое значение не заменяется нулём.",
                    projectCode=project_code, scenario=scenario_code, field="gross_benefit"))
            cost = forecast.get("cost")
            if cost is None or (isinstance(cost, str) and cost.strip() == "") or not is_number(cost):
                errors.append(_err(
                    f"projects.{i}.cost.{scenario_code}",
                    f"Введите затраты по проекту {project_code} для сценария {scenario_code}.",
                    projectCode=project_code, scenario=scenario_code, field="cost"))
    return errors


def _check_payments(obligation, prefix, calendar, errors):
    """Ни один платёж не выпадает из кассы: даты входят в календарь, а сумма
    графика равна обязательству."""
    if obligation["paymentKind"] == "flexible":
        # Даты гибкой заявки сверяются с разрешёнными датами отдельно.
        path = f"{prefix}.requested"
        payments = [(f"{path}.{day}", amount)
                    for day, amount in (obligation.get("requested") or {}).items()]
    else:
        path = f"{prefix}.schedule"
        payments = []
        for j, cell in enumerate(obligation["schedule"]):
            payments.append((f"{path}.{j}.amount", cell["amount"]))
            if cell["date"] not in calendar:
                errors.append(_err(
                    f"{path}.{j}.date",
                    f"Даты платежа {cell['date']} нет в кассовом календаре, "
                    "платёж не попадёт в расчёт. Проверьте дату."))
    for amount_path, amount in payments:
        if parse_decimal(amount) < 0:
            errors.append(_err(amount_path, "Сумма платежа не может быть отрицательной."))

    total = (parse_decimal(obligation["volume"]) * parse_decimal(obligation["tariff"])
             + parse_decimal(obligation["fixed"]))
    scheduled = sum((parse_decimal(amount) for _, amount in payments), parse_decimal("0"))
    if scheduled != total:
        name = obligation.get("basis") or obligation.get("recipient") or obligation["id"]
        errors.append(_err(
            path,
            f"«{name}»: по датам указано {fmt_decimal(scheduled)} млн, "
            f"а обязательство составляет {fmt_decimal(total)} млн. Суммы должны совпадать."))


def _validate_cash_for_run(plan, errors):
    cash = plan["cash"]
    dates = cash["dates"]
    index = {d: i for i, d in enumerate(dates)}
    for i, obligation in enumerate(plan["obligations"]):
        _check_payments(obligation, f"obligations.{i}", index, errors)
    flexible = [o for o in plan.get("obligations", [])
                if isinstance(o, dict) and o.get("paymentKind") == "flexible"]
    if not flexible:
        return errors
    reference_allowed = None
    for i, obligation in enumerate(plan.get("obligations", [])):
        if not isinstance(obligation, dict) or obligation.get("paymentKind") != "flexible":
            continue
        prefix = f"obligations.{i}"
        allowed = obligation.get("allowedDates") or []
        if not allowed:
            errors.append(_err(f"{prefix}.allowedDates", "Укажите разрешённые даты гибкой выплаты."))
            continue
        if any(d not in index for d in allowed):
            errors.append(_err(f"{prefix}.allowedDates",
                               "Разрешённые даты должны входить в кассовый календарь."))
            continue
        allowed_sorted = sorted(set(allowed), key=lambda d: index[d])
        suffixes = dates[index[allowed_sorted[0]]:]
        if allowed_sorted != suffixes:
            errors.append(_err(
                f"{prefix}.allowedDates",
                "Модель поддерживает один гибкий график: разрешённые даты должны быть непрерывным хвостом календаря."))
        if reference_allowed is None:
            reference_allowed = allowed_sorted
        elif allowed_sorted != reference_allowed:
            errors.append(_err(f"{prefix}.allowedDates",
                               "Все гибкие обязательства должны иметь одинаковые разрешённые даты."))
        requested = obligation.get("requested") or {}
        for key in requested:
            if key not in allowed_sorted:
                errors.append(_err(f"{prefix}.requested.{key}",
                                   "Заявка указана на дату, которая не разрешена для этой выплаты."))
    return errors
