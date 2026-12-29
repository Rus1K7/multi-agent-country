-- Этап 3: Центральный банк и ключевая ставка. Прежние версии графа не меняются.

INSERT INTO agencies (code, name) VALUES ('BANK', 'Центральный банк') ON CONFLICT DO NOTHING;
INSERT INTO kg_nodes (id, kind, title) VALUES ('agency:BANK', 'agency', 'Центральный банк')
ON CONFLICT DO NOTHING;
INSERT INTO kg_nodes (id, kind, title, attrs) VALUES
    ('kpi:RATE', 'kpi', 'Ключевая ставка Центрального банка', '{"unit": "% годовых"}');

INSERT INTO norms (code, version, title, body, clause, refs, issued_by, effective_from) VALUES
    ('NG-RATE-01', 1, 'Пересмотр процентов по займу',
     'Купон займа с плавающей ставкой меняется только в дату пересмотра по договору. Решение ЦБ, вступившее в силу позже этой даты, ждёт следующей. Налоговые доходы от ставки автоматически не меняются.',
     'Раздел 14 ТЗ, строка о ЦБ и долге; формулы (ЦБ2), (ДГ1)–(ДГ3)', '[]',
     'Правительство Нордгарда', '2026-12-01');
INSERT INTO kg_nodes (id, kind, title) VALUES ('norm:NG-RATE-01', 'norm', 'Пересмотр процентов по займу');

INSERT INTO kg_versions (number, based_on, basis)
SELECT max(number) + 1, max(number), 'Ключевая ставка и Центральный банк' FROM kg_versions;

INSERT INTO kg_edges (relation, from_id, from_kind, to_id, to_kind, since, actors)
SELECT relation, from_id, split_part(from_id, ':', 1), to_id, split_part(to_id, ':', 1),
       (SELECT max(number) FROM kg_versions), actors::text[]
FROM (VALUES
    ('owned_by', 'kpi:RATE', 'agency:BANK', '{ROUTER,*}'),
    ('regulates', 'norm:NG-RATE-01', 'kpi:RATE', '{*}')
) AS source (relation, from_id, to_id, actors);
