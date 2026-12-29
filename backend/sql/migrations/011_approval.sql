-- Этап 4: финконтроль, правительство, парламент, подпись и роспись.

INSERT INTO agencies (code, name) VALUES
    ('CONTROL', 'Финансовый контроль'), ('GOVERNMENT', 'Правительство'), ('PARLIAMENT', 'Парламент')
ON CONFLICT DO NOTHING;
INSERT INTO kg_nodes (id, kind, title) VALUES
    ('agency:CONTROL', 'agency', 'Финансовый контроль'),
    ('agency:GOVERNMENT', 'agency', 'Правительство'),
    ('agency:PARLIAMENT', 'agency', 'Парламент')
ON CONFLICT DO NOTHING;

-- officer готовит и проверяет, signatory утверждает.
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('officer', 'signatory'));

ALTER TABLE processes DROP CONSTRAINT processes_status_check;
ALTER TABLE processes ADD CONSTRAINT processes_status_check CHECK (status IN
    ('created', 'collecting', 'waiting', 'calculating', 'review', 'government_approved', 'limits_approved',
     'signed', 'execution', 'returned', 'superseded', 'failed'));
-- По одной версии плана согласование одно. После возврата нужна новая версия.
DROP INDEX processes_one_active;
CREATE UNIQUE INDEX processes_one_active ON processes (plan_id, revision)
    WHERE status NOT IN ('superseded', 'failed');

CREATE TABLE decisions (
    id bigserial PRIMARY KEY,
    process_id bigint NOT NULL REFERENCES processes(id) ON DELETE RESTRICT,
    run_id bigint NOT NULL REFERENCES process_runs(id) ON DELETE RESTRICT,
    step text NOT NULL CHECK (step IN ('control', 'government', 'parliament', 'signature', 'financing')),
    verdict text NOT NULL CHECK (verdict IN ('approved', 'returned')),
    reason text,
    -- Что именно проверил финконтроль.
    checks jsonb NOT NULL DEFAULT '[]'::jsonb,
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (verdict = 'approved' OR length(trim(reason)) > 0)
);
CREATE UNIQUE INDEX decisions_once ON decisions (run_id, step);

CREATE TABLE allocations (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    revision integer NOT NULL,
    process_id bigint NOT NULL REFERENCES processes(id) ON DELETE RESTRICT,
    run_id bigint NOT NULL UNIQUE REFERENCES process_runs(id) ON DELETE RESTRICT,
    content jsonb NOT NULL,
    signed_by bigint NOT NULL REFERENCES users(id),
    signed_at timestamptz NOT NULL DEFAULT now(),
    opened_by bigint REFERENCES users(id),
    opened_at timestamptz,
    replaced_at timestamptz
);
-- Действует одна роспись плана, прежние сохраняются.
CREATE UNIQUE INDEX allocations_one_active ON allocations (plan_id) WHERE replaced_at IS NULL;

-- Утверждённое задним числом не меняется, даже прямым запросом к базе.
CREATE FUNCTION forbid_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Утверждённую запись нельзя изменить или удалить';
END $$;
CREATE TRIGGER decisions_history BEFORE UPDATE OR DELETE ON decisions
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
-- Расчёт, на который ссылаются решения, тоже неизменен.
CREATE TRIGGER runs_history BEFORE UPDATE ON process_runs
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
CREATE TRIGGER allocations_kept BEFORE DELETE ON allocations
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();

-- У росписи можно один раз отметить открытие финансирования и один раз — замену.
CREATE FUNCTION allocation_marks_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (to_jsonb(NEW) - 'opened_by' - 'opened_at' - 'replaced_at')
           <> (to_jsonb(OLD) - 'opened_by' - 'opened_at' - 'replaced_at')
       OR (OLD.opened_at IS NOT NULL AND (NEW.opened_at, NEW.opened_by)
           IS DISTINCT FROM (OLD.opened_at, OLD.opened_by))
       OR (OLD.replaced_at IS NOT NULL AND NEW.replaced_at IS DISTINCT FROM OLD.replaced_at) THEN
        RAISE EXCEPTION 'Утверждённую запись нельзя изменить или удалить';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER allocations_history BEFORE UPDATE ON allocations
    FOR EACH ROW EXECUTE FUNCTION allocation_marks_only();
