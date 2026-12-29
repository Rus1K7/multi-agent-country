-- База знаний: типизированный граф с версиями и основания правил.

-- Какие типы объектов может соединять связь. Остальное база не примет.
CREATE TABLE kg_relations (
    relation text NOT NULL,
    from_kind text NOT NULL,
    to_kind text NOT NULL,
    title text NOT NULL,
    reverse_title text NOT NULL,
    -- Цикл обязательного предшествования запрещён, цикл обмена сведениями допустим.
    acyclic boolean NOT NULL DEFAULT false,
    PRIMARY KEY (relation, from_kind, to_kind)
);
INSERT INTO kg_relations (relation, from_kind, to_kind, title, reverse_title, acyclic) VALUES
    ('pursued_by', 'goal', 'program', 'достигается программой', 'служит цели', false),
    ('includes', 'program', 'project', 'включает проект', 'входит в программу', false),
    ('affects', 'risk', 'project', 'угрожает проекту', 'под угрозой риска', false),
    ('changes', 'project', 'kpi', 'меняет показатель', 'зависит от проекта', false),
    ('owned_by', 'kpi', 'agency', 'за показатель отвечает', 'отвечает за показатель', false),
    ('measured_in', 'kpi', 'territory', 'измеряется на территории', 'территория показателя', false),
    ('proposed_by', 'project', 'agency', 'предложен ведомством', 'предлагает проект', false),
    ('requires', 'project', 'resource', 'требует ресурс', 'нужен проекту', false),
    ('managed_by', 'resource', 'agency', 'ресурсом распоряжается', 'распоряжается ресурсом', false),
    ('located_in', 'resource', 'territory', 'нужен на территории', 'получает ресурс', false),
    ('supplied_from', 'resource', 'territory', 'поставляется с территории', 'поставляет ресурс', false),
    ('recruits', 'project', 'group', 'набирает группу', 'участвует в проекте', false),
    ('funded_by', 'project', 'source', 'финансируется из источника', 'финансирует проект', false),
    ('controlled_by', 'source', 'agency', 'источник проверяет', 'проверяет источник', false),
    ('regulates', 'norm', 'goal', 'регулирует цель', 'действует норма', false),
    ('regulates', 'norm', 'kpi', 'регулирует показатель', 'действует норма', false),
    ('regulates', 'norm', 'source', 'регулирует источник', 'действует норма', false),
    ('regulates', 'norm', 'group', 'регулирует учёт группы', 'действует норма', false),
    ('regulates', 'norm', 'resource', 'регулирует ресурс', 'действует норма', false),
    ('regulates', 'norm', 'agency', 'регулирует обмен ведомства', 'действует норма', false),
    ('depends_on', 'project', 'project', 'запускается после проекта', 'должен быть готов до проекта', true),
    ('informs', 'project', 'project', 'передаёт сведения проекту', 'получает сведения от проекта', false);

CREATE TABLE kg_versions (
    number integer PRIMARY KEY CHECK (number > 0),
    based_on integer REFERENCES kg_versions(number),
    basis text NOT NULL,
    author_id bigint REFERENCES users(id),
    published_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((number = 1) = (based_on IS NULL))
);
INSERT INTO kg_versions (number, basis) VALUES (1, 'Учебный граф из ТЗ, разделы 10, 24 и 25');

-- actors: кто видит объект. '*' — любое ведомство, пустой список — никто.
CREATE TABLE kg_nodes (
    id text PRIMARY KEY,
    kind text NOT NULL,
    title text NOT NULL,
    attrs jsonb NOT NULL DEFAULT '{}'::jsonb,
    actors text[] NOT NULL DEFAULT '{*}',
    CHECK (id = kind || ':' || split_part(id, ':', 2) AND split_part(id, ':', 2) <> ''),
    UNIQUE (id, kind)
);

-- Правая граница версии исключается: связь действует при since <= v < until.
CREATE TABLE kg_edges (
    id bigserial PRIMARY KEY,
    relation text NOT NULL,
    from_id text NOT NULL,
    from_kind text NOT NULL,
    to_id text NOT NULL,
    to_kind text NOT NULL,
    since integer NOT NULL REFERENCES kg_versions(number),
    until integer REFERENCES kg_versions(number),
    -- ROUTER — по этой связи диспетчер ищет, кого спросить.
    actors text[] NOT NULL,
    note text,
    FOREIGN KEY (relation, from_kind, to_kind) REFERENCES kg_relations(relation, from_kind, to_kind),
    FOREIGN KEY (from_id, from_kind) REFERENCES kg_nodes(id, kind),
    FOREIGN KEY (to_id, to_kind) REFERENCES kg_nodes(id, kind),
    CHECK (from_id <> to_id),
    CHECK (until > since)
);
CREATE UNIQUE INDEX kg_edges_one_active ON kg_edges (relation, from_id, to_id) WHERE until IS NULL;
CREATE INDEX kg_edges_from ON kg_edges (from_id, relation, since);
CREATE INDEX kg_edges_to ON kg_edges (to_id, relation, since);

CREATE TABLE kg_drafts (
    id bigserial PRIMARY KEY,
    based_on integer NOT NULL REFERENCES kg_versions(number),
    basis text NOT NULL,
    changes jsonb NOT NULL,
    author_id bigint REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    published_as integer UNIQUE REFERENCES kg_versions(number)
);

-- Основание правила. Новая редакция вступает в силу с даты и не заменяет прежнюю.
CREATE TABLE norms (
    code text NOT NULL,
    version integer NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    clause text NOT NULL,
    refs jsonb NOT NULL,        -- российские ориентиры: [{"title", "url"}]
    issued_by text NOT NULL,
    effective_from date NOT NULL,
    author_id bigint REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (code, version)
);

INSERT INTO norms (code, version, title, body, clause, refs, issued_by, effective_from) VALUES
    ('NG-GOAL-01', 1, 'Связь целей с программами',
     'Национальная цель раскрывается через программы, проекты и измеримые показатели со сроком и владельцем.',
     'Раздел 12 ТЗ, строка 1',
     '[{"title": "Указ Президента РФ № 309", "url": "https://www.consultant.ru/law/hotdocs/84648.html"},
       {"title": "172-ФЗ, статья 28", "url": "https://www.consultant.ru/document/cons_doc_LAW_164841/27c8434dc2f8aac1b5c545fc533aa52d20b221ee/"}]',
     'Правительство Нордгарда', '2026-12-01'),
    ('NG-HEALTH-01', 1, 'Гарантированный охват наблюдением',
     'Под наблюдением остаётся не меньше 9 000 пациентов. Проект, от которого зависит минимум, допускается только с подтверждённой гарантией.',
     'Раздел 10 ТЗ, показатель HEALTH01',
     '[{"title": "БК РФ, статья 34", "url": "https://www.consultant.ru/document/cons_doc_LAW_19702/9d0dc5bffbe52f6f95e97813e0ef420708952b4e/"},
       {"title": "БК РФ, статья 179", "url": "https://www.consultant.ru/document/cons_doc_LAW_19702/71ca40dc63d9a84157b4afc7189f705a813d8a56/"}]',
     'Правительство Нордгарда', '2026-12-01'),
    ('NG-SRC-01', 1, 'Целевой источник',
     'Источник расходуется только на цели из утверждённого закрытого перечня. Если перечня нет, его запрашивают у владельца.',
     'Раздел 12 ТЗ, пример NG-SRC-01',
     '[{"title": "БК РФ, статья 38", "url": "https://www.consultant.ru/document/cons_doc_LAW_19702/9a0e8abcbe24837343cdcc599bccf0f09413968a/"}]',
     'Казначейство Нордгарда', '2026-12-01'),
    ('NG-DATA-01', 1, 'Минимум сведений в обмене',
     'Ведомство передаёт только то, что нужно для решения: итоговое число, срок и код документа. Первичные записи остаются у владельца.',
     'Раздел 9 ТЗ',
     '[{"title": "152-ФЗ, статья 5", "url": "https://www.consultant.ru/document/cons_doc_LAW_61801/96fbc469f91f57235cc842a85e0516a99f23dc85/"},
       {"title": "323-ФЗ, статья 13", "url": "https://www.consultant.ru/document/cons_doc_LAW_121895/9f906d460f9454a8a0d290738d9fc2798c1e865a/"}]',
     'Правительство Нордгарда', '2026-12-01'),
    ('NG-UNIQ-01', 1, 'Один получатель учитывается один раз',
     'Если два проекта набирают одних и тех же людей, вместе их выбирать нельзя. По отдельности оба остаются кандидатами.',
     'Инвестиционные заявки, раздел «Обучение и занятость»', '[]',
     'Минтруд Нордгарда', '2026-12-01'),
    ('NG-CAP-01', 1, 'Подтверждённая мощность',
     'Проект запускается, только если подтверждено всё необходимое количество ресурса.',
     'Раздел 14 ТЗ, α5', '[]',
     'Правительство Нордгарда', '2026-12-01'),
    ('NG-SELECT-01', 1, 'Выбор набора проектов',
     'Из допустимых наборов выбирается набор с лучшим результатом в худшем сценарии. Расходы не превышают предела выплат.',
     'Раздел 15 ТЗ, формулы (10) и (11)',
     '[{"title": "БК РФ, статья 33", "url": "https://www.consultant.ru/document/cons_doc_LAW_19702/bfe84bef16378ca35200b610fe85a50ee121673c/"},
       {"title": "БК РФ, статья 34", "url": "https://www.consultant.ru/document/cons_doc_LAW_19702/9d0dc5bffbe52f6f95e97813e0ef420708952b4e/"},
       {"title": "БК РФ, статья 179", "url": "https://www.consultant.ru/document/cons_doc_LAW_19702/71ca40dc63d9a84157b4afc7189f705a813d8a56/"}]',
     'Правительство Нордгарда', '2026-12-01');

INSERT INTO kg_nodes (id, kind, title) SELECT 'agency:' || code, 'agency', name FROM agencies;
INSERT INTO kg_nodes (id, kind, title) SELECT 'norm:' || code, 'norm', title FROM norms;
INSERT INTO kg_nodes (id, kind, title, attrs, actors) VALUES
    ('goal:HEALTH', 'goal', 'Здоровье населения', '{}', '{*}'),
    ('goal:SCIENCE', 'goal', 'Технологическое развитие', '{}', '{*}'),
    ('goal:EDU', 'goal', 'Образование и кадры', '{}', '{*}'),
    ('goal:LABOUR', 'goal', 'Устойчивая занятость', '{}', '{*}'),
    ('program:OBSERVE', 'program', 'Наблюдение после выписки', '{}', '{*}'),
    ('program:SYSTEMS', 'program', 'Внедрение разработок', '{}', '{*}'),
    ('program:SKILLS', 'program', 'Подготовка по заявкам предприятий', '{}', '{*}'),
    ('program:JOBS', 'program', 'Стажировки и трудоустройство', '{}', '{*}'),
    ('project:A', 'project', 'Наблюдение после выписки', '{"label": "А"}', '{*}'),
    ('project:B', 'project', 'Внедрение системы наблюдения', '{"label": "Б"}', '{*}'),
    ('project:C', 'project', 'Подготовка по заявкам предприятий', '{"label": "В"}', '{*}'),
    ('project:D', 'project', 'Стажировки с трудоустройством', '{"label": "Г"}', '{*}'),
    ('kpi:HEALTH01', 'kpi', 'Пациенты с подтверждённым контактом за 7 дней',
     '{"unit": "чел.", "base": 8000, "minimum": 9000, "target": 10000, "ceiling": 12000, "deadline": "2027-12-31"}', '{*}'),
    ('kpi:SCIENCE01', 'kpi', 'Действующие принятые внедрения',
     '{"unit": "ед.", "base": 4, "minimum": 4, "target": 5, "ceiling": 6, "deadline": "2027-12-31"}', '{*}'),
    ('kpi:EDU01', 'kpi', 'Сдавшие экзамен',
     '{"unit": "чел.", "base": 300, "minimum": 300, "target": 400, "ceiling": 420, "deadline": "2027-12-31"}', '{*}'),
    ('kpi:LABOUR01', 'kpi', 'Трудоустроенные на 90 дней и более',
     '{"unit": "чел.", "base": 180, "minimum": 180, "target": 260, "ceiling": 276, "deadline": "2027-12-31"}', '{*}'),
    ('kpi:PRIVATE', 'kpi', 'Закрытый показатель', '{}', '{}'),
    ('risk:OUTAGE', 'risk', 'Отказ системы наблюдения', '{}', '{HEALTH,SCIENCE,FINANCE}'),
    ('resource:WORKSHOP', 'resource', 'Материал для мастерской', '{"unit": "ед."}', '{EDU,FINANCE}'),
    ('resource:PLACES', 'resource', 'Места стажировок', '{"unit": "мест"}', '{LABOUR,FINANCE}'),
    ('group:GRP-7', 'group', 'Зарегистрированные соискатели', '{}', '{EDU,LABOUR,FINANCE}'),
    ('source:S-HEALTH', 'source', 'Источник здравоохранения', '{}', '{HEALTH,TREASURY,FINANCE}'),
    ('source:S-SCIENCE', 'source', 'Источник разработок', '{}', '{SCIENCE,TREASURY,FINANCE}'),
    ('source:S-EDU', 'source', 'Источник обучения', '{}', '{EDU,LABOUR,TREASURY,FINANCE}'),
    ('territory:NG', 'territory', 'Нордгард', '{}', '{*}'),
    ('territory:NORTH', 'territory', 'Север', '{}', '{*}'),
    ('territory:SOUTH', 'territory', 'Юг', '{}', '{*}');

INSERT INTO kg_edges (relation, from_id, from_kind, to_id, to_kind, since, actors, note)
SELECT relation, from_id, split_part(from_id, ':', 1), to_id, split_part(to_id, ':', 1), 1,
       actors::text[], note
FROM (VALUES
    ('pursued_by', 'goal:HEALTH', 'program:OBSERVE', '{*}', NULL),
    ('pursued_by', 'goal:SCIENCE', 'program:SYSTEMS', '{*}', NULL),
    ('pursued_by', 'goal:EDU', 'program:SKILLS', '{*}', NULL),
    ('pursued_by', 'goal:LABOUR', 'program:JOBS', '{*}', NULL),
    ('includes', 'program:OBSERVE', 'project:A', '{*}', NULL),
    ('includes', 'program:OBSERVE', 'project:B', '{*}', NULL),
    ('includes', 'program:SYSTEMS', 'project:B', '{*}', NULL),
    ('includes', 'program:SKILLS', 'project:C', '{*}', NULL),
    ('includes', 'program:JOBS', 'project:D', '{*}', NULL),
    ('affects', 'risk:OUTAGE', 'project:B', '{ROUTER,LIMITED,HEALTH,SCIENCE,FINANCE}', NULL),
    ('changes', 'project:A', 'kpi:HEALTH01', '{ROUTER,LIMITED,*}', NULL),
    ('changes', 'project:B', 'kpi:HEALTH01', '{ROUTER,LIMITED,*}', NULL),
    ('changes', 'project:B', 'kpi:SCIENCE01', '{*}', 'Учитывается только после приёмки, поэтому на допуск не влияет'),
    ('changes', 'project:B', 'kpi:PRIVATE', '{}', NULL),
    ('changes', 'project:C', 'kpi:EDU01', '{ROUTER,LIMITED,*}', NULL),
    ('changes', 'project:C', 'kpi:LABOUR01', '{ROUTER,LIMITED,*}', NULL),
    ('changes', 'project:D', 'kpi:LABOUR01', '{ROUTER,LIMITED,*}', NULL),
    ('owned_by', 'kpi:HEALTH01', 'agency:HEALTH', '{ROUTER,LIMITED,*}', NULL),
    ('owned_by', 'kpi:SCIENCE01', 'agency:SCIENCE', '{ROUTER,LIMITED,*}', NULL),
    ('owned_by', 'kpi:EDU01', 'agency:EDU', '{ROUTER,*}', NULL),
    ('owned_by', 'kpi:LABOUR01', 'agency:LABOUR', '{ROUTER,LIMITED,*}', NULL),
    ('owned_by', 'kpi:PRIVATE', 'agency:LABOUR', '{}', NULL),
    ('measured_in', 'kpi:HEALTH01', 'territory:NG', '{*}', NULL),
    ('measured_in', 'kpi:SCIENCE01', 'territory:NG', '{*}', NULL),
    ('measured_in', 'kpi:EDU01', 'territory:NG', '{*}', NULL),
    ('measured_in', 'kpi:LABOUR01', 'territory:NG', '{*}', NULL),
    ('proposed_by', 'project:A', 'agency:HEALTH', '{ROUTER,*}', NULL),
    ('proposed_by', 'project:B', 'agency:SCIENCE', '{ROUTER,*}', NULL),
    ('proposed_by', 'project:C', 'agency:EDU', '{ROUTER,*}', NULL),
    ('proposed_by', 'project:D', 'agency:LABOUR', '{ROUTER,*}', NULL),
    ('requires', 'project:C', 'resource:WORKSHOP', '{ROUTER,EDU,FINANCE}', NULL),
    ('requires', 'project:D', 'resource:PLACES', '{ROUTER,LABOUR,FINANCE}', NULL),
    ('managed_by', 'resource:WORKSHOP', 'agency:EDU', '{ROUTER,EDU,FINANCE}', NULL),
    ('managed_by', 'resource:PLACES', 'agency:LABOUR', '{ROUTER,LABOUR,FINANCE}', NULL),
    ('located_in', 'resource:WORKSHOP', 'territory:SOUTH', '{EDU,FINANCE}', NULL),
    ('supplied_from', 'resource:WORKSHOP', 'territory:NORTH', '{EDU,FINANCE}', NULL),
    ('located_in', 'resource:PLACES', 'territory:NG', '{LABOUR,FINANCE}', NULL),
    ('recruits', 'project:C', 'group:GRP-7', '{ROUTER,EDU,LABOUR,FINANCE}', NULL),
    ('recruits', 'project:D', 'group:GRP-7', '{ROUTER,EDU,LABOUR,FINANCE}', NULL),
    ('funded_by', 'project:A', 'source:S-HEALTH', '{ROUTER,HEALTH,TREASURY,FINANCE}', NULL),
    ('funded_by', 'project:B', 'source:S-SCIENCE', '{ROUTER,SCIENCE,TREASURY,FINANCE}', NULL),
    ('funded_by', 'project:C', 'source:S-EDU', '{ROUTER,EDU,TREASURY,FINANCE}', NULL),
    ('funded_by', 'project:D', 'source:S-EDU', '{ROUTER,LABOUR,TREASURY,FINANCE}', NULL),
    ('controlled_by', 'source:S-HEALTH', 'agency:TREASURY', '{ROUTER,HEALTH,TREASURY,FINANCE}', NULL),
    ('controlled_by', 'source:S-SCIENCE', 'agency:TREASURY', '{ROUTER,SCIENCE,TREASURY,FINANCE}', NULL),
    ('controlled_by', 'source:S-EDU', 'agency:TREASURY', '{ROUTER,EDU,LABOUR,TREASURY,FINANCE}', NULL),
    ('regulates', 'norm:NG-GOAL-01', 'goal:HEALTH', '{*}', NULL),
    ('regulates', 'norm:NG-GOAL-01', 'goal:SCIENCE', '{*}', NULL),
    ('regulates', 'norm:NG-GOAL-01', 'goal:EDU', '{*}', NULL),
    ('regulates', 'norm:NG-GOAL-01', 'goal:LABOUR', '{*}', NULL),
    ('regulates', 'norm:NG-HEALTH-01', 'kpi:HEALTH01', '{*}', NULL),
    ('regulates', 'norm:NG-DATA-01', 'agency:SCIENCE', '{*}', NULL),
    ('regulates', 'norm:NG-DATA-01', 'agency:HEALTH', '{*}', NULL),
    ('regulates', 'norm:NG-SRC-01', 'source:S-HEALTH', '{HEALTH,TREASURY,FINANCE}', NULL),
    ('regulates', 'norm:NG-SRC-01', 'source:S-SCIENCE', '{SCIENCE,TREASURY,FINANCE}', NULL),
    ('regulates', 'norm:NG-SRC-01', 'source:S-EDU', '{EDU,LABOUR,TREASURY,FINANCE}', NULL),
    ('regulates', 'norm:NG-UNIQ-01', 'group:GRP-7', '{EDU,LABOUR,FINANCE}', NULL),
    ('regulates', 'norm:NG-CAP-01', 'resource:WORKSHOP', '{EDU,FINANCE}', NULL),
    ('regulates', 'norm:NG-CAP-01', 'resource:PLACES', '{LABOUR,FINANCE}', NULL),
    ('regulates', 'norm:NG-SELECT-01', 'agency:FINANCE', '{*}', NULL)
) AS source (relation, from_id, to_id, actors, note);
