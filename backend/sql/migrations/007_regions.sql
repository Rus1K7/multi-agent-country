-- Этап 2: регионы и суды, приёмка результата, поставки между регионами, субсидии.
-- Прежние версии графа не меняются: всё новое вступает со следующей версии.

INSERT INTO agencies (code, name) VALUES
    ('COURTS', 'Судебный департамент'), ('NORTH', 'Администрация Севера'), ('SOUTH', 'Администрация Юга')
ON CONFLICT DO NOTHING;

INSERT INTO kg_nodes (id, kind, title) VALUES
    ('agency:COURTS', 'agency', 'Судебный департамент'),
    ('agency:NORTH', 'agency', 'Администрация Севера'),
    ('agency:SOUTH', 'agency', 'Администрация Юга')
ON CONFLICT DO NOTHING;

INSERT INTO kg_relations (relation, from_kind, to_kind, title, reverse_title) VALUES
    ('delivers', 'project', 'kpi', 'после приёмки засчитывается в показатель', 'пополнится после приёмки проекта'),
    ('governed_by', 'territory', 'agency', 'управляет администрация', 'управляет территорией'),
    ('observed_by', 'territory', 'agency', 'судебную статистику ведёт', 'ведёт статистику территории'),
    ('regulates', 'norm', 'project', 'регулирует проект', 'действует норма'),
    ('regulates', 'norm', 'territory', 'регулирует территорию', 'действует норма');

INSERT INTO norms (code, version, title, body, clause, refs, issued_by, effective_from) VALUES
    ('NG-SUPPLY-01', 1, 'Проверка срока поставки',
     'Если доля споров о поставках на территории поставщика выше 10 %, поставщика спрашивают о сроке. До ответа проект не штрафуют и смету не меняют.',
     'Проверка M20, локальный порог', '[]', 'Правительство Нордгарда', '2026-12-01'),
    ('NG-ACCEPT-01', 1, 'Приёмка результата',
     'Внедрение увеличивает показатель только после подписанного акта приёмки.',
     'Раздел 10 ТЗ, показатель SCIENCE01', '[]', 'Правительство Нордгарда', '2026-12-01'),
    ('NG-COFIN-01', 1, 'Софинансирование субсидии',
     'Регион оплачивает установленную долю полной стоимости. Без подтверждения субсидия не разрешается. На прямой расход ведомства правило не распространяется.',
     'Раздел 12 ТЗ, строка о субсидии региону',
     '[{"title": "БК РФ, статья 132", "url": "https://www.consultant.ru/document/cons_doc_LAW_19702/0859896f05c16d5719eafdf624507adf8887f0c7/"}]',
     'Правительство Нордгарда', '2026-12-01');
INSERT INTO kg_nodes (id, kind, title)
SELECT 'norm:' || code, 'norm', title FROM norms WHERE code IN ('NG-SUPPLY-01', 'NG-ACCEPT-01', 'NG-COFIN-01');

INSERT INTO kg_versions (number, based_on, basis)
SELECT max(number) + 1, max(number), 'Приёмка, поставки между регионами и субсидии' FROM kg_versions;

-- Связи, которые заменяются более точными.
UPDATE kg_edges SET until = (SELECT max(number) FROM kg_versions)
WHERE until IS NULL AND (relation, from_id, to_id) IN (
    ('changes', 'project:B', 'kpi:SCIENCE01'), ('supplied_from', 'resource:WORKSHOP', 'territory:NORTH'));

INSERT INTO kg_edges (relation, from_id, from_kind, to_id, to_kind, since, actors)
SELECT relation, from_id, split_part(from_id, ':', 1), to_id, split_part(to_id, ':', 1),
       (SELECT max(number) FROM kg_versions), actors::text[]
FROM (VALUES
    ('delivers', 'project:B', 'kpi:SCIENCE01', '{ROUTER,*}'),
    ('supplied_from', 'resource:WORKSHOP', 'territory:NORTH', '{ROUTER,EDU,NORTH,COURTS,FINANCE}'),
    ('governed_by', 'territory:NORTH', 'agency:NORTH', '{ROUTER,*}'),
    ('governed_by', 'territory:SOUTH', 'agency:SOUTH', '{ROUTER,*}'),
    ('observed_by', 'territory:NORTH', 'agency:COURTS', '{ROUTER,*}'),
    ('observed_by', 'territory:SOUTH', 'agency:COURTS', '{ROUTER,*}'),
    ('regulates', 'norm:NG-SUPPLY-01', 'resource:WORKSHOP', '{EDU,NORTH,FINANCE}'),
    ('regulates', 'norm:NG-ACCEPT-01', 'kpi:SCIENCE01', '{*}'),
    ('regulates', 'norm:NG-COFIN-01', 'territory:NORTH', '{*}'),
    ('regulates', 'norm:NG-COFIN-01', 'territory:SOUTH', '{*}')
) AS source (relation, from_id, to_id, actors);

-- Поставщик и суды видят ресурс, о котором их спрашивают.
UPDATE kg_nodes SET actors = '{EDU,FINANCE,NORTH,COURTS}' WHERE id = 'resource:WORKSHOP';
