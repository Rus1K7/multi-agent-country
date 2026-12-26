-- Этап 3: управляющий фондом и служба ЧС. Прежние версии графа не меняются.

INSERT INTO agencies (code, name) VALUES
    ('FUND', 'Инвестиционный фонд'), ('EMERGENCY', 'Служба ЧС')
ON CONFLICT DO NOTHING;

INSERT INTO kg_nodes (id, kind, title) VALUES
    ('agency:FUND', 'agency', 'Инвестиционный фонд'),
    ('agency:EMERGENCY', 'agency', 'Служба ЧС')
ON CONFLICT DO NOTHING;
INSERT INTO kg_nodes (id, kind, title, actors) VALUES
    ('source:FUND', 'source', 'Перевод из инвестиционного фонда', '{FUND,FINANCE,TREASURY}'),
    ('source:RESERVE', 'source', 'Чрезвычайный резерв', '{EMERGENCY,FINANCE,TREASURY}');

INSERT INTO norms (code, version, title, body, clause, refs, issued_by, effective_from) VALUES
    ('NG-FUND-01', 1, 'Сохранность капитала фонда',
     'Фонд перечисляет в казну не больше половины ожидаемого дохода и не больше разрешения парламента. При дефиците защищённого капитала новые переводы останавливаются, прежние не возвращаются.',
     'Раздел 14 ТЗ, строка о фонде; формулы (ИФ1)–(ИФ3)',
     '[{"title": "Сингапур, NIRC (для сравнения)", "url": "https://www.mof.gov.sg/policies/reserves/net-investment-returns-contribution/"}]',
     'Правительство Нордгарда', '2026-12-01'),
    ('NG-RESERVE-01', 1, 'Чрезвычайный резерв',
     'Резерв равен старым непогашенным требованиям и годовой потере, которая покрывает установленную долю прошлых лет. Годы без потерь входят в ряд. Без истории сумму утверждают отдельно.',
     'Раздел 14 ТЗ, α4; формула (4)', '[]', 'Правительство Нордгарда', '2026-12-01');
INSERT INTO kg_nodes (id, kind, title)
SELECT 'norm:' || code, 'norm', title FROM norms WHERE code IN ('NG-FUND-01', 'NG-RESERVE-01');

INSERT INTO kg_versions (number, based_on, basis)
SELECT max(number) + 1, max(number), 'Инвестиционный фонд и чрезвычайный резерв' FROM kg_versions;

INSERT INTO kg_edges (relation, from_id, from_kind, to_id, to_kind, since, actors)
SELECT relation, from_id, split_part(from_id, ':', 1), to_id, split_part(to_id, ':', 1),
       (SELECT max(number) FROM kg_versions), actors::text[]
FROM (VALUES
    ('controlled_by', 'source:FUND', 'agency:FUND', '{ROUTER,FUND,FINANCE,TREASURY}'),
    ('controlled_by', 'source:RESERVE', 'agency:EMERGENCY', '{ROUTER,EMERGENCY,FINANCE,TREASURY}'),
    ('regulates', 'norm:NG-FUND-01', 'source:FUND', '{FUND,FINANCE,TREASURY}'),
    ('regulates', 'norm:NG-RESERVE-01', 'source:RESERVE', '{EMERGENCY,FINANCE,TREASURY}')
) AS source (relation, from_id, to_id, actors);
