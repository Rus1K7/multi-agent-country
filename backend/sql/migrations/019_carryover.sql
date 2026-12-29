-- Одна серия версий проекта следующего бюджета на план-источник.
-- У неё собственный год. Она не попадает в очередь согласования за 2027 год.
CREATE TABLE carryover_versions (
    source_plan_id bigint NOT NULL REFERENCES plans(id),
    version integer NOT NULL CHECK (version > 0),
    budget_year integer NOT NULL,
    source_run_id bigint NOT NULL REFERENCES allocations(run_id),
    source_revision integer NOT NULL,
    inputs jsonb NOT NULL,
    balance jsonb NOT NULL,
    preview_id text NOT NULL,
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (source_plan_id, version),
    FOREIGN KEY (source_plan_id, source_revision) REFERENCES plan_revisions(plan_id, revision),
    CHECK (inputs->'projects' = '{}'::jsonb AND jsonb_typeof(inputs->'obligations') = 'object')
);

CREATE TRIGGER carryover_history BEFORE UPDATE OR DELETE ON carryover_versions
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
