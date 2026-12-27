# Контракт API для фронтенда

Этот файл описывает контракт, который реализует `src/api/serverClient.ts`. Образцы payload —
в [frontend_examples.json](../frontend_examples.json). Исходный `frontend_examples.json` из
комплекта ТЗ не был передан, поэтому это восстановленный и согласованный с интерфейсом вариант.

Базовый URL задаётся через `VITE_API_URL` (например `http://localhost:8000`) или в окне «Режим
работы». Все пути начинаются с `/api`; завершающий `/api` добавляется адаптером автоматически.
В Docker интерфейс собран с `VITE_API_URL=/api`: запросы идут на тот же адрес, nginx передаёт их серверу.
Формат — JSON. Все маршруты ниже требуют входа Минфина: заголовок `Authorization: Bearer …` с токеном из
`POST /api/v2/sessions`. Без него сервер отвечает 401, чужому ведомству — 403.

## Маршруты

| Метод | Маршрут | Что принять / вернуть |
|---|---|---|
| `GET` | `/api/plans` | `{ "items": PlanSummary[] }` или `{ "plans": PlanSummary[] }` |
| `POST` | `/api/plans` | `{ "year": "2027", "name"?: "...", "example"?: "budget" \| "cash" }` → `Plan` или `{ "id", "revision" }` |
| `GET` | `/api/plans/{id}` | `Plan` целиком |
| `PUT` | `/api/plans/{id}` | Полный черновик без `id` + `revision` → `{ "revision": N }` |
| `POST` | `/api/plans/{id}/runs` | `{ "revision": N, "scenario_codes": ["S1", ...] }` → результат запуска с `run_id` |
| `GET` | `/api/plans/{id}/runs` | `{ "items": RunSummary[] }` или `{ "runs": RunSummary[] }` |
| `GET` | `/api/runs/{run_id}` | `{ "run_id", "snapshot", "facts", ...RunResult }` |
| `POST` | `/api/runs/{run_id}/copy` | Создать новый черновик из снимка → `Plan` или `{ "id", "revision" }` |
| `POST` | `/api/runs/{run_id}/facts` | `{ "indicator", "scenario", "territory", "date", "value", "source" }` → `{ "forecast", "fact", "deviation", "fact" }` |

Адаптер после `POST /runs` запрашивает `GET /runs/{run_id}`, чтобы получить снимок входных
данных, варианты, распределение и факты. Если сервер не отдаёт снимок в `GET /runs/{run_id}`,
он может прислать его в ответе `POST /runs` или адаптер возьмёт план из `GET /plans/{id}`.

## `Plan` — входные данные черновика

Структура соответствует `src/types.ts`. Полный пример — любой `inputs` в
`frontend_examples.json`.

```json
{
  "year": "2027",
  "name": "Бюджет 2027",
  "kind": "budget",
  "selectedScenarios": ["S1", "S2", "S3", "S4"],
  "scenarios": [
    {
      "code": "S1",
      "label": "Базовые условия",
      "description": "Ставка ЦБ 8 %, прибыль 1 000, перевод из фонда 20.",
      "ratePct": "8",
      "previousRatePct": "8",
      "marginPp": "2",
      "reviewDate": "2027-01-01",
      "incomes": [
        {
          "id": "profit-tax",
          "name": "Налог на прибыль",
          "kind": "profit_tax",
          "base": "1000",
          "ratePct": "20",
          "collectionPct": "95"
        }
      ],
      "fundTransfer": "20",
      "carryover": "100",
      "newLoans": "80",
      "fundContribution": "30",
      "withholding": "20",
      "reserve": "50",
      "extraAid": "0",
      "debt": "100"
    }
  ],
  "service": {
    "name": "Наблюдение после выписки",
    "unit": "пациентов",
    "territory": "Северная провинция",
    "date": "2028-12-31",
    "base": "90",
    "minimum": "100",
    "target": "112",
    "weight": "1"
  },
  "resource": {
    "name": "Часы профильных специалистов",
    "unit": "ч",
    "territory": "Северная провинция",
    "period": "2027",
    "total": "8",
    "committed": "0",
    "emergencyReserved": "0"
  },
  "projects": [
    {
      "id": "project-a",
      "code": "A",
      "name": "Наблюдение после выписки",
      "agency": "Минздрав",
      "program": "Национальная программа наблюдения",
      "territory": "Северная провинция",
      "executor": "Городская клиническая больница № 1",
      "budgetArticle": "Здравоохранение / профилактика повторных госпитализаций",
      "fundingSource": "Фонд развития здравоохранения",
      "schedule": [{ "date": "2027-01-15", "sharePct": "100" }],
      "hours": "6",
      "serviceIncrement": "12",
      "forecasts": {
        "S1": {
          "date": "2028-12-31",
          "grossBenefit": "84",
          "cost": "70",
          "source": "Пилот Минздрава, 2026",
          "assumptions": "Ставка дисконтирования 0 %."
        }
      }
    }
  ],
  "obligations": [
    {
      "id": "obl-debt",
      "recipient": "Держатели облигаций",
      "agency": "Минфин",
      "territory": "Все территории",
      "basis": "График погашения государственного займа",
      "volume": "1",
      "tariff": "0",
      "fixed": "80",
      "category": "debt",
      "paymentKind": "fixed",
      "schedule": [{ "date": "2027-12-31", "amount": "80" }],
      "allowedDates": [],
      "requested": {}
    }
  ],
  "cash": {
    "dates": ["2027-03-31", "2027-06-30", "2027-12-31"],
    "cumulativeAvailable": ["30", "90", "190"]
  }
}
```

Денежные поля — десятичные строки в млн. Даты — `ГГГГ-ММ-ДД`. Проценты — строки в процентах
(`"8"`), надбавка — в процентных пунктах (`"2"`). Ноль и пустая строка различаются: пустой
прогноз нельзя трактовать как 0.

### Совместимость с коротким форматом ТЗ

В общем ТЗ упомянуты верхнеуровневые `minimum`, `base`, `hours`, `dates`, `cumulative_cash`.
Адаптер читает часть таких алиасов:

- `minimum`, `base`, `target`, `weight` → `service`;
- `hours` → `resource.total`;
- `dates`, `cumulative_cash` → `cash`;
- `rate_pct`, `margin_pp`, `review_date`, `fund_transfer`, `fund_contribution`, `extra_aid`,
  `new_loans`, `budget_article`, `funding_source`, `service_increment`, `allowed_dates`,
  `payment_kind` — snake_case-алиасы внутри `scenarios`/`projects`/`obligations`.

Канонический payload для этого фронтенда — camelCase, как в `frontend_examples.json`. Перед
реальной интеграцией согласуйте имена и вложенность с backend-разработчиком; при необходимости
добавьте преобразование на стороне API.

## Результат запуска

`GET /api/runs/{run_id}` должен вернуть:

```json
{
  "run_id": "41",
  "plan_id": "7",
  "revision": 2,
  "created_at": "2026-12-21T21:00:00Z",
  "scenario_codes": ["S1"],
  "status": "ok",
  "snapshot": { "...": "Plan на момент запуска" },
  "facts": [],
  "limits": { "S1": "148" },
  "common_limit": "148",
  "alpha": {
    "S1": {
      "income": "9850",
      "paymentCap": "10000",
      "interest": "12",
      "currentObligations": "9710",
      "debtRepayment": "80",
      "obligations": "9802",
      "reserve": "50",
      "extraAid": "0",
      "limit": "148",
      "ratePct": "10",
      "marginPp": "2",
      "reviewDate": "2027-01-01",
      "incomeLines": [],
      "paymentCapLines": [],
      "obligationLines": []
    }
  },
  "selected": ["A"],
  "effectByScenario": { "S1": "14" },
  "worstEffect": "14",
  "worstScenario": "S1",
  "balances": { "S1": "78" },
  "variants": [],
  "distribution": [],
  "cash": null,
  "gap": null
}
```

`status` — `ok`, `budget_gap`, `cash_gap`, `resource_gap` или `no_feasible_plan`.
`common_limit` — минимум лимитов выбранных сценариев. `selected` — коды проектов. Для
кассового примера `alpha`, `limits`, `commonLimit` пустые, а `cash` содержит даты, доступные
суммы, гибкие выплаты и накопленные платежи.

`RunSummary` для `GET /plans/{id}/runs`:

```json
{
  "run_id": "41",
  "plan_id": "7",
  "revision": 2,
  "created_at": "2026-12-21T21:00:00Z",
  "status": "ok",
  "scenario_codes": ["S1"],
  "common_limit": "148",
  "selected": ["A"],
  "worst_effect": "14",
  "worst_scenario": "S1",
  "facts_count": 0
}
```

## Факты

Запрос:

```json
{
  "indicator": "service",
  "scenario": "S1",
  "territory": "Северная провинция",
  "date": "2028-06-30",
  "value": "99",
  "source": "Реестр медицинских наблюдений"
}
```

Ответ:

```json
{
  "forecast": "102",
  "fact": "99",
  "deviation": "-3",
  "fact_record": {
    "id": "fact-1",
    "indicator": "service",
    "indicatorLabel": "Пациенты, получившие услугу",
    "scenario": "S1",
    "territory": "Северная провинция",
    "date": "2028-06-30",
    "value": "99",
    "forecast": "102",
    "deviation": "-3",
    "unit": "пациентов",
    "source": "Реестр медицинских наблюдений"
  }
}
```

Фронтенд после добавления факта заново запрашивает `GET /runs/{run_id}`, чтобы получить
актуальный список фактов. Исходный прогноз хранится в записи о факте отдельно от значения.

## Ошибки

| Код | Когда | Формат |
|---|---|---|
| `200/201` | Успешный расчёт, в том числе `budget_gap`, `cash_gap`, `resource_gap`, `no_feasible_plan` | `RunResult` |
| `409` | `revision` устарела при `PUT` или `POST /runs` | `{ "detail": "..." }` |
| `422` | Нет обязательного поля, пустой прогноз, неверный формат | `{ "detail": [...] }` или `{ "errors": [{ "path", "message" }] }` |
| `404` | План или запуск не найден | `{ "detail": "..." }` |
| `500` | Ошибка сервера | `{ "detail": "..." }` |

Пример 422 для пустого прогноза A в S4:

```json
{
  "detail": [
    {
      "loc": ["body", "projects", "0", "gross_benefit", "S4"],
      "msg": "Введите прогноз по проекту A для сценария S4. Пустое значение не заменяется нулём.",
      "type": "missing"
    }
  ]
}
```

Адаптер приводит такой путь к `projects.0.gross_benefit.S4` и подсвечивает поле. `PUT` не
должен принимать отсутствующий прогноз как 0: проверка полноты и допустимости выполняется на
сервере в одном шаге с расчётом. Если сервер всё же отклоняет `PUT`, интерфейс сохраняет
введённые данные и показывает баннер с ошибкой и кнопкой повтора.

## Что должен гарантировать сервер

- Деньги — `NUMERIC`/`Decimal`; округление только для отображения и итоговой росписи.
- Снимок входов и результатов запуска неизменяем и хранится отдельно от черновика.
- `revision` увеличивается после каждого сохранения; параллельная правка получает 409.
- `POST /runs` проверяет версию под блокировкой строки плана.
- Никаких скрытых ответов из `frontend_examples.json` в серверном режиме.
- `GET /runs/{run_id}` содержит все поля, нужные для экранов «Результат» и «История»:
  `snapshot`, `facts`, `limits`, `common_limit`, `alpha`, `selected`, `effectByScenario`,
  `worstEffect`, `worstScenario`, `balances`, `variants`, `distribution`, `cash`, `gap`.

## Открытый вопрос

FastAPI-приложение и PostgreSQL-миграции в комплект не входили. Серверный режим фронтенда
готов к подключению, но проверка на реальных запросах не выполнялась. Перед приёмкой нужно
согласовать:

1. канонический регистр и вложенность полей (`camelCase` в `frontend_examples.json` или
   `snake_case` из backend-ТЗ);
2. представление верхнеуровневых `fixed`, `flexible_requested`, `interest` для кассового
   примера (сейчас используется массив `obligations`);
3. формат `variants` и `alpha` в `GET /runs/{run_id}`);
4. CORS и адрес API для локального запуска.
