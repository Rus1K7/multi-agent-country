-- Условие видимости проверяется у каждого конца связи и у самого ребра.
-- Даты независимы от номера редакции, правая граница исключена.
INSERT INTO kg_relations (relation, from_kind, to_kind, title, reverse_title)
VALUES ('conflicts_with', 'project', 'project', 'несовместим с проектом', 'несовместим с проектом');

ALTER TABLE kg_nodes
    ADD COLUMN valid_from date,
    ADD COLUMN valid_until date,
    ADD COLUMN territory text NOT NULL DEFAULT '*',
    ADD COLUMN purpose text NOT NULL DEFAULT '*',
    ADD CHECK (valid_until > valid_from);

ALTER TABLE kg_edges
    ADD COLUMN valid_from date,
    ADD COLUMN valid_until date,
    ADD COLUMN territory text NOT NULL DEFAULT '*',
    ADD COLUMN purpose text NOT NULL DEFAULT '*',
    ADD COLUMN owner_code text NOT NULL DEFAULT 'FINANCE' REFERENCES agencies(code),
    ADD COLUMN source text NOT NULL DEFAULT 'Исходный граф Нордгарда',
    ADD CHECK (relation <> 'conflicts_with' OR from_id COLLATE "C" < to_id COLLATE "C"),
    ADD CHECK (valid_until > valid_from);

-- На закрытых для пользователей объектах маршрутизатору нужны только идентификаторы.
-- Не расширяем видимость полностью закрытых объектов с пустым списком ролей.
UPDATE kg_nodes n SET actors = array_append(actors, 'ROUTER')
WHERE cardinality(actors) > 0 AND NOT actors && ARRAY['*','ROUTER']
  AND EXISTS (SELECT 1 FROM kg_edges e WHERE 'ROUTER' = ANY(e.actors) AND n.id IN (e.from_id,e.to_id));

-- Одобрено и действует с указанной даты. Состояния «действует» и «выведено»
-- вычисляются по календарю, без фонового изменения подписанных редакций.
CREATE TABLE rule_editions (
    id bigserial PRIMARY KEY,
    code text NOT NULL,
    based_on integer NOT NULL CHECK (based_on > 0),
    changes jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'array' AND jsonb_array_length(changes) > 0),
    state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','checked','approved','returned')),
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    checked_by bigint REFERENCES users(id),
    checked_at timestamptz,
    decided_by bigint REFERENCES users(id),
    decided_at timestamptz,
    effective_from date,
    reason text,
    CHECK (author_id <> checked_by AND author_id <> decided_by AND checked_by <> decided_by),
    CHECK ((state = 'approved') = (effective_from IS NOT NULL)),
    CHECK ((state = 'returned') = (reason IS NOT NULL)),
    CHECK ((state IN ('approved','returned')) = (decided_by IS NOT NULL)),
    CHECK (state NOT IN ('checked','approved') OR checked_by IS NOT NULL)
);
CREATE UNIQUE INDEX rule_editions_approved ON rule_editions (code, based_on) WHERE state = 'approved';
CREATE INDEX rule_editions_effect ON rule_editions (effective_from, id) WHERE state = 'approved';
