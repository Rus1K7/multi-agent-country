-- Этап 4: факты, отклонения, платежи и причина корректировки.

ALTER TABLE plan_revisions ADD COLUMN reason text;

INSERT INTO norms (code, version, title, body, clause, refs, issued_by, effective_from) VALUES
    ('NG-MON-01', 1, 'Мониторинг отклонений',
     'Факт сравнивают с прогнозом утверждённой версии. Если он ниже прогноза или гарантии, ведомство называет причину, меру, ответственного и срок. Прогноз задним числом не меняют.',
     'Раздел 12 ТЗ, строка о мониторинге; формула (20)',
     '[{"title": "172-ФЗ, статья 40", "url": "https://www.consultant.ru/document/cons_doc_LAW_164841/70db3793a37ae0b3d5983e57a82b3306acc704fd/"}]',
     'Правительство Нордгарда', '2026-12-01');
INSERT INTO kg_nodes (id, kind, title) VALUES ('norm:NG-MON-01', 'norm', 'Мониторинг отклонений');

-- Факт относится к прогнозу подписанного расчёта. Ошибку измерения исправляет новая запись.
CREATE TABLE observations (
    id bigserial PRIMARY KEY,
    run_id bigint NOT NULL REFERENCES process_runs(id) ON DELETE RESTRICT,
    goal text NOT NULL,
    period text NOT NULL,
    value bigint NOT NULL CHECK (value >= 0),
    evidence text NOT NULL,
    corrects bigint UNIQUE REFERENCES observations(id),
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX observations_first ON observations (run_id, goal, period) WHERE corrects IS NULL;

CREATE TABLE deviations (
    id bigserial PRIMARY KEY,
    observation_id bigint NOT NULL UNIQUE REFERENCES observations(id),
    agency_code text NOT NULL REFERENCES agencies(code),
    level text NOT NULL CHECK (level IN ('below_guarantee', 'below_forecast')),
    shortage numeric NOT NULL,
    below numeric,
    rule_code text NOT NULL,
    explanation text NOT NULL,
    due_on date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE deviation_answers (
    id bigserial PRIMARY KEY,
    deviation_id bigint NOT NULL REFERENCES deviations(id),
    reason text NOT NULL,
    measure text NOT NULL,
    responsible text NOT NULL,
    due_on date NOT NULL,
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Имя payments занято таблицей первой версии приложения.
-- payment — по строке росписи, flow — движение по счетам для остатка на конец года.
CREATE TABLE treasury_payments (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    allocation_id bigint NOT NULL REFERENCES allocations(id),
    kind text NOT NULL CHECK (kind IN ('payment', 'flow')),
    code text NOT NULL,
    due date NOT NULL,
    amount numeric NOT NULL CHECK (amount >= 0),
    paid_on date NOT NULL,
    evidence text NOT NULL,
    corrects bigint UNIQUE REFERENCES treasury_payments(id),
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX treasury_payments_plan ON treasury_payments (plan_id, code);

CREATE TRIGGER observations_history BEFORE UPDATE OR DELETE ON observations
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
CREATE TRIGGER deviations_history BEFORE UPDATE OR DELETE ON deviations
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
CREATE TRIGGER deviation_answers_history BEFORE UPDATE OR DELETE ON deviation_answers
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
CREATE TRIGGER treasury_payments_history BEFORE UPDATE OR DELETE ON treasury_payments
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
