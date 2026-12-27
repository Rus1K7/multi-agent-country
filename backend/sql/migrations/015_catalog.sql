-- Каталог показателей: паспорт уточняет владелец, план и факт хранятся по периодам (M02).
-- Исходные 80 строк лежат в app/data/indicators_80.csv, здесь только уточнения и ряды.
CREATE TABLE indicator_passports (
    id bigserial PRIMARY KEY,
    code text NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    status text NOT NULL CHECK (status IN ('training', 'confirmed', 'excluded')),
    base numeric,
    minimum numeric,
    target numeric,
    ceiling numeric,
    source text,
    reason text,
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (code, version),
    -- Исключить строку можно только с обоснованием, а числа без источника не принимаются.
    CHECK (CASE WHEN status = 'excluded' THEN length(trim(reason)) > 0 ELSE length(trim(source)) > 0 END)
);

-- parts — из чего сложилось значение: группы людей, числитель и знаменатель, наблюдения.
CREATE TABLE indicator_values (
    id bigserial PRIMARY KEY,
    code text NOT NULL,
    period text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('plan', 'fact')),
    parts jsonb NOT NULL,
    evidence text NOT NULL,
    corrects bigint UNIQUE REFERENCES indicator_values(id),
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX indicator_values_first ON indicator_values (code, period, kind) WHERE corrects IS NULL;

CREATE TRIGGER indicator_passports_history BEFORE UPDATE OR DELETE ON indicator_passports
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
CREATE TRIGGER indicator_values_history BEFORE UPDATE OR DELETE ON indicator_values
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
