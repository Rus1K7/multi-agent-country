-- Этап 2: сведения ведомств внутри версии плана и реестр рисков.

-- NULL — план создан до этапа 2, для него действуют сведения учебного профиля.
ALTER TABLE plan_revisions ADD COLUMN facts jsonb;

-- Риск не меняется задним числом: каждая правка — новая версия.
CREATE TABLE risks (
    agency_code text NOT NULL REFERENCES agencies(code),
    code text NOT NULL,
    version integer NOT NULL,
    risk jsonb NOT NULL,
    author_id bigint REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (agency_code, code, version)
);

-- События и меры из раздела 11 ТЗ. Вероятности в источнике нет, поэтому риски «не оценены».
INSERT INTO risks (agency_code, code, version, risk)
SELECT agency, code, 1, jsonb_build_object(
    'code', code, 'event', event, 'category', category, 'cause', NULL, 'consequence', consequence,
    'project_code', project, 'territory', 'NG', 'probability_pct', NULL, 'probability_basis', NULL,
    'impact_class', NULL, 'threatens_guarantee', guarantee, 'stress_damages', '[]'::jsonb,
    'owner_name', NULL, 'measure', measure, 'review_date', NULL, 'residual', NULL,
    'shared_summary', NULL)
FROM (VALUES
    ('HEALTH', 'SHIFTS', 'Нехватка дежурств', 'кадровый', 'A', true,
     'Уменьшится гарантированный охват', 'Подтвердить резерв смен'),
    ('SCIENCE', 'OUTAGE', 'Отказ системы наблюдения', 'технологический', 'B', true,
     'Останется только ручной обзвон', 'Проверить ручной маршрут'),
    ('EDU', 'WORKSHOP', 'Не готова мастерская', 'инфраструктурный', 'C', false,
     'Снизятся выпуск и связанные трудоустройства', 'Ограничить набор мощностью площадки'),
    ('LABOUR', 'EMPLOYER', 'Предприятие отменило места', 'спрос', 'D', false,
     'Снизятся занятость и прогноз доходов', 'Уточнить число мест и достижимую занятость'),
    ('TREASURY', 'DELAY', 'Поступление задержано', 'ликвидность', NULL, false,
     'Возможен кассовый разрыв', 'Повторно проверить все сроки'),
    ('FINANCE', 'RATE', 'Изменение ставки или доходов', 'финансовый', NULL, false,
     'Изменится предел на проекты', 'Запустить подтверждённый сценарий')
) AS source (agency, code, event, category, project, guarantee, consequence, measure);
