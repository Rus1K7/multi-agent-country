-- Этап 3: реестр обязательств и касса по срокам. Прежние версии графа не меняются.

INSERT INTO kg_nodes (id, kind, title, actors) VALUES
    ('source:CONTRACTS', 'source', 'Целевые деньги на договоры', '{TREASURY,FINANCE}');

INSERT INTO norms (code, version, title, body, clause, refs, issued_by, effective_from) VALUES
    ('NG-CASH-01', 1, 'Деньги к сроку платежа',
     'К каждому сроку накопленных денег источника должно хватать на обязательные платежи. Поступление, ожидаемое позже, раннюю выплату не обеспечивает. При нехватке отбор проектов останавливается, а обязательство и его срок сохраняются.',
     'Раздел 14 ТЗ, α3; формулы (К1), (3), (14)',
     '[{"title": "БК РФ, статья 33", "url": "https://www.consultant.ru/document/cons_doc_LAW_19702/bfe84bef16378ca35200b610fe85a50ee121673c/"}]',
     'Правительство Нордгарда', '2026-12-01');
INSERT INTO kg_nodes (id, kind, title) VALUES ('norm:NG-CASH-01', 'norm', 'Деньги к сроку платежа');

INSERT INTO kg_versions (number, based_on, basis)
SELECT max(number) + 1, max(number), 'Целевые деньги на договоры' FROM kg_versions;

INSERT INTO kg_edges (relation, from_id, from_kind, to_id, to_kind, since, actors)
SELECT relation, from_id, split_part(from_id, ':', 1), to_id, split_part(to_id, ':', 1),
       (SELECT max(number) FROM kg_versions), actors::text[]
FROM (VALUES
    ('controlled_by', 'source:CONTRACTS', 'agency:TREASURY', '{ROUTER,TREASURY,FINANCE}'),
    ('regulates', 'norm:NG-CASH-01', 'source:CONTRACTS', '{TREASURY,FINANCE}')
) AS source (relation, from_id, to_id, actors);
