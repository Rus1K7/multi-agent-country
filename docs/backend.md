# Нордгард — серверная часть

FastAPI + PostgreSQL. Сервер принимает черновики бюджета в формате `Plan`, вызывает расчётный
модуль `nordgard_model.calculate(snapshot, scenario_codes)`, сохраняет неизменяемые снимки
запусков и историю фактов.

## Состав

```text
backend/
  app/
    main.py                 FastAPI-приложение, CORS, обработчик ошибок
    config.py               DATABASE_URL и CORS_ORIGINS из окружения
    schemas.py              Pydantic-схемы запросов
    errors.py               AppError -> HTTP 404/409/422/500
    utils.py                Decimal, строки денег, даты
    model/nordgard_model.py расчётный модуль «Альфа»/«Бета», старый профиль
    model/portfolio.py      отбор в профилях report_v2 и expanded_v2 (точные дроби)
    data/                   учебные планы budget и cash, входы expanded_v2
    agents/                 агенты ведомств и обмен сообщениями, см. ниже
    adapters/
      validation.py         проверка черновика и данных перед расчётом (422)
      plan_adapter.py       Plan -> snapshot модели
      result_adapter.py     результат модели -> RunResult для React
      portfolio_adapter.py  входы expanded_v2 и допуски ведомств -> snapshot portfolio
      fixtures.py           загрузка примеров budget/cash
    dao/                    SQL-доступ к PostgreSQL (psycopg2, без ORM)
      plans_dao.py          сохранение/чтение плана по нормализованным таблицам
      runs_dao.py           запуски и история, проверка revision под FOR UPDATE
      facts_dao.py          факты
    services/               бизнес-логика: plan_service, run_service, fact_service
    routers/                контроллеры: plans, runs, health
  sql/
    schema.sql              таблицы, ключи, индексы (идемпотентно)
    seed.sql                справочник правил
  tests/                    unit-тесты адаптеров и интеграционные тесты API
  requirements.txt
  Dockerfile
docker-compose.yml          db (postgres:15) + backend
Nordgard_API.postman_collection.json  27 запросов для проверки API
.env.example
```

## Запуск через Docker Compose

```bash
cp .env.example .env
docker compose up -d --build
```

- Swagger UI: <http://localhost:8000/docs>
- Проверка: <http://localhost:8000/api/health> → `{"status":"ok","db":"ok"}`
- PostgreSQL с хоста: `localhost:5433`, база `nordgard`, пользователь `nordgard` / `nordgard`
  (переопределяется в `.env`).

При первой инициализации пустого тома PostgreSQL автоматически выполняет
`backend/sql/schema.sql` и `backend/sql/seed.sql` (монтируются в
`/docker-entrypoint-initdb.d/`). Данные планов и история сохраняются в томе `pgdata`.

Ручная инициализация/применение схемы на существующую БД:

```bash
docker compose exec -T db psql -U nordgard -d nordgard -v ON_ERROR_STOP=1 < backend/sql/schema.sql
docker compose exec -T db psql -U nordgard -d nordgard -v ON_ERROR_STOP=1 < backend/sql/seed.sql
```

## Коллекция Postman

Импортируйте `Nordgard_API.postman_collection.json` в Postman. Переменная коллекции
`base_url` по умолчанию равна `http://localhost:8000/api` (без завершающего слеша).
Запускайте папки по порядку — запросы передают `plan_id`, `revision` и `run_id` между
собой через переменные коллекции и создают учебные записи в базе.

| Папка | Запросы | Что проверяет |
|---|---|---|
| `01–08. Ставка и история` | 01–08 | Создание бюджета, расчёт S1 при 8 % (150/10/9800), сохранение ставки 10 %, расчёт 148/12/9802, история из двух запусков, неизменный первый снимок, 409 при устаревшей revision |
| `09–16. Проекты и факт` | 09–16 | Четыре сценария (150/148/129/109, выбран A, +8, остатки 80/39), копия запуска, прогноз B в S4 = 70 → выбран B (+10), исходный запуск всё ещё A, факт 99 при прогнозе 102 → −3 |
| `17–22. Данные` | 17–22 | PUT с пустым прогнозом A в S4 → 422 `projects.0.gross_benefit.S4`, отклонённая правка не меняет план, минимум 103 → `no_feasible_plan` |
| `23–27. Календарь` | 23–27 | Гибкий график 0/30/30, касса 30/90/190, сокращение кассы к июню до 55 → `cash_gap` 60/55/5 на 30.06.2027, результат сохранён |

Все 53 проверки находятся в скриптах Tests. Запуск из командной строки (Newman в Docker,
сеть compose, где сервис доступен как `backend`):

```bash
docker run --rm --network norgard_default -v "$PWD":/etc/newman postman/newman:alpine \
  run Nordgard_API.postman_collection.json \
  --env-var base_url=http://backend:8000/api --reporters cli
```

Ожидаемый итог: `requests 27, failed 0, assertions 53`.

## Локальный запуск backend (без Docker для Python)

```bash
docker compose up -d db
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
DATABASE_URL=postgresql://nordgard:nordgard@localhost:5433/nordgard \
  .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```

## Тесты

Нужна запущенная БД (`docker compose up -d db`). Интеграционные тесты создают учебные
планы в тестовой базе.

```bash
cd backend
.venv/bin/python -m pytest -q
```

112 тестов: адаптеры и контрольные примеры модели (16 кейсов `demo_cases.json`), сценарии
ставки 8→10 %, выбор проектов, копия и `switch_b`, минимум 103, часы 5, касса 30/90/190 и
разрыв 5 млн, 422 с путём к полю, 404, факт 102/99 → −3, конкурентная правка 409 и откат при
исключении в модели. `test_regressions.py` прогоняет 12 случаев из
`docs/acceptance/legacy_cases.json`, в том числе дефекты R01–R06. `test_portfolio.py` сверяет
числа T01–T08 и M14–M18, `test_agents.py` — первый диалог ведомств. Этим трём файлам база не нужна.

## Агенты (этап 1)

Первый диалог из ТЗ работает без браузера и базы. Показать его в терминале:

```bash
docker compose build backend
docker compose run --rm --no-deps backend python -m app.agents.demo
docker compose run --rm --no-deps backend python -m app.agents.demo 8999
```

| Файл в `app/agents` | За что отвечает |
|---|---|
| `contract.py` | Состав сообщений, совпадает с `docs/contracts/event.schema.json` |
| `policy.py`, `data/policies.json` | Кому, с какой целью и какие поля можно передать |
| `knowledge.py` | Граф в памяти: какой проект и какое ведомство затрагивает риск |
| `rules.py`, `data/rules.json` | Правила H01–H06, S01–S02, F00–F01 и прямой вывод |
| `handler.py` | `handle(state, event, permitted_facts, rules)`, один на все ведомства |
| `process.py` | Доставка, ожидание, повторы, версии, запуски расчёта |

Новое ведомство добавляется данными: правилами, фактами, связями графа и разрешениями.
Код диспетчера и обработчика при этом не меняется.

Что нужно для подключения к API и PostgreSQL:

- `Process` хранит всё в памяти. Методы `start`, `respond`, `tick`, `supersede` и `view`
  соответствуют маршрутам `/api/v2/processes`, `ProcessError` содержит `code`, `field`, `message`.
- Состояние агента, событие и исходящие сообщения надо записывать одной транзакцией.
  Повтор безопасен: `handle` на тех же входах даёт те же `event_id`.
- `respond(agency, ...)` и `view(agency)` получают ведомство от сервера по сессии, а не из тела запроса.

Пока не сделано: Минобр, Минтруд и Казначейство, утверждение плана людьми. Запрет пары В + Г
задан во входных данных, а не получен от Минтруда. Источник Г тоже задан во входных данных.

## API (префикс `/api`)

| Метод | Маршрут | Назначение |
|---|---|---|
| `GET` | `/health` | Доступность сервера и БД |
| `GET` | `/plans` | Список черновиков |
| `POST` | `/plans` | `{year, name?, example?: "budget"|"cash"}` → `Plan` (201) |
| `GET` | `/plans/{id}` | Черновик целиком |
| `PUT` | `/plans/{id}` | Полный `Plan` без `id` + `revision` → `{revision}`; 409 при устаревшей версии |
| `POST` | `/plans/{id}/runs` | `{revision, scenario_codes}` → запуск (201); 409/422/404 |
| `GET` | `/plans/{id}/runs` | История запусков `{items: [...]}` |
| `GET` | `/runs/{run_id}` | Снимок входа, результат, факты |
| `POST` | `/runs/{run_id}/copy` | Новый черновик из снимка запуска |
| `POST` | `/runs/{run_id}/facts` | Факт: `{indicator, scenario, territory, date, value, source}` |

Формат обмена — `Plan` и `RunResult` в camelCase, как ожидает React-клиент
(`nordgard-frontend/docs/API.md`). Деньги — десятичные строки в млн, даты `ГГГГ-ММ-ДД`.
Ошибки: 422 — `{"errors":[{path,message}]}` (например `projects.0.gross_benefit.S4`),
404/409 — `{"detail": "..."}`.

## Как связаны форматы

- `Plan` (camelCase, `scenarios[]`, `obligations[]`, `service`, `resource`) при запуске
  переводится в `snapshot` модели: `income_items`, `tax_pct`, `current_payments`, `repayment`,
  `projects[].gross_benefit`, `first_flexible_index` и т. д.
- Ограничения модели проверяются до вызова и дают 422: `reviewDate` — только 1 января/1 июля,
  общие для сценариев поля (`carryover`, `newLoans`, `debt`, `marginPp`, ставки налогов)
  должны совпадать, даты гибкого графика — непрерывный хвост календаря.
- `PUT /plans/{id}` проверяет структуру и полноту прогнозов по выбранным сценариям: пустой
  `grossBenefit`/`cost` даёт 422 с путём `projects.0.gross_benefit.S4`, черновик и `revision`
  не меняются. Та же проверка выполняется перед расчётом. Отрицательная доля оплаты, повторный
  код обязательства или статьи дохода и две выплаты одного обязательства на одну дату тоже дают 422.
- Перед расчётом у каждой заявки должен быть источник финансирования
  (`projects.0.funding_source`). В кассовом плане даты платежей входят в календарь, а сумма
  графика равна обязательству (объём × тариф + фиксированная часть). Черновик с такими
  пропусками сохранить можно, запустить расчёт нельзя.
- План без заявок проходит ту же проверку минимума услуги, что и пустой набор:
  при нарушении возвращается `no_feasible_plan`.
- В `runs.snapshot` сохраняется полный `Plan` на момент расчёта (с `selectedScenarios`,
  равными `scenario_codes`), поэтому копия и сравнение не зависят от правок черновика.
- Результат модели дополняется до `RunResult`: `alpha` с расшифровками, `variants` с
  русскими пояснениями нарушений, `distribution`, `cash`, `gap`, `message`.
