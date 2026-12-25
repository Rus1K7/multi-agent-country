-- Нордгард. Схема БД (PostgreSQL). Идемпотентный запуск: CREATE TABLE IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS plans (
    id bigserial PRIMARY KEY,
    year integer NOT NULL,
    name text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('budget', 'cash')),
    revision integer NOT NULL DEFAULT 1,
    selected_scenarios jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scenarios (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    code text NOT NULL,
    label text,
    description text,
    rate_pct numeric(20, 6),
    previous_rate_pct numeric(20, 6),
    margin_pp numeric(20, 6),
    review_date date,
    fund_transfer numeric(20, 6),
    carryover numeric(20, 6),
    new_loans numeric(20, 6),
    fund_contribution numeric(20, 6),
    withholding numeric(20, 6),
    reserve numeric(20, 6),
    extra_aid numeric(20, 6),
    debt numeric(20, 6),
    sort_order integer NOT NULL DEFAULT 0,
    UNIQUE (plan_id, code),
    UNIQUE (plan_id, id)
);

CREATE TABLE IF NOT EXISTS scenario_incomes (
    id bigserial PRIMARY KEY,
    scenario_id bigint NOT NULL REFERENCES scenarios(id) ON DELETE CASCADE,
    code text NOT NULL,
    name text,
    kind text NOT NULL CHECK (kind IN ('fixed', 'profit_tax')),
    amount numeric(20, 6),
    base numeric(20, 6),
    rate_pct numeric(20, 6),
    collection_pct numeric(20, 6),
    note text,
    sort_order integer NOT NULL DEFAULT 0,
    UNIQUE (scenario_id, code)
);

CREATE TABLE IF NOT EXISTS obligations (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    code text NOT NULL,
    recipient text,
    agency text,
    territory text,
    basis text,
    volume numeric(20, 6),
    tariff numeric(20, 6),
    fixed numeric(20, 6),
    category text NOT NULL DEFAULT 'current' CHECK (category IN ('current', 'debt')),
    payment_kind text NOT NULL DEFAULT 'fixed' CHECK (payment_kind IN ('fixed', 'flexible', 'interest')),
    allowed_dates jsonb NOT NULL DEFAULT '[]'::jsonb,
    note text,
    sort_order integer NOT NULL DEFAULT 0,
    UNIQUE (plan_id, code)
);

CREATE TABLE IF NOT EXISTS payments (
    id bigserial PRIMARY KEY,
    obligation_id bigint NOT NULL REFERENCES obligations(id) ON DELETE CASCADE,
    date date NOT NULL,
    amount numeric(20, 6),
    role text NOT NULL CHECK (role IN ('scheduled', 'requested')),
    UNIQUE (obligation_id, date, role)
);

CREATE TABLE IF NOT EXISTS cash (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    scenario_id bigint REFERENCES scenarios(id) ON DELETE CASCADE,
    date date NOT NULL,
    territory text NOT NULL DEFAULT 'Все территории',
    cumulative_available numeric(20, 6),
    UNIQUE (plan_id, scenario_id, date, territory)
);

CREATE TABLE IF NOT EXISTS resources (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    scenario_id bigint REFERENCES scenarios(id) ON DELETE CASCADE,
    name text,
    unit text,
    territory text,
    period text,
    total numeric(20, 6),
    committed numeric(20, 6),
    emergency_reserved numeric(20, 6)
);

CREATE TABLE IF NOT EXISTS targets (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    scenario_id bigint REFERENCES scenarios(id) ON DELETE CASCADE,
    name text,
    unit text,
    territory text,
    date date,
    base numeric(20, 6),
    minimum numeric(20, 6),
    target numeric(20, 6),
    weight numeric(20, 6)
);

CREATE TABLE IF NOT EXISTS projects (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    code text NOT NULL,
    name text,
    agency text,
    program text,
    territory text,
    executor text,
    budget_article text,
    funding_source text,
    hours numeric(20, 6),
    service_increment numeric(20, 6),
    sort_order integer NOT NULL DEFAULT 0,
    UNIQUE (plan_id, code),
    UNIQUE (plan_id, id)
);

CREATE TABLE IF NOT EXISTS project_schedules (
    id bigserial PRIMARY KEY,
    project_id bigint NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    date date NOT NULL,
    share_pct numeric(20, 6)
);

CREATE TABLE IF NOT EXISTS forecasts (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL,
    project_id bigint NOT NULL,
    scenario_id bigint NOT NULL,
    date date,
    cost numeric(20, 6),
    gross_benefit numeric(20, 6),
    source text,
    assumptions text,
    UNIQUE (project_id, scenario_id),
    FOREIGN KEY (plan_id, project_id) REFERENCES projects(plan_id, id) ON DELETE CASCADE,
    FOREIGN KEY (plan_id, scenario_id) REFERENCES scenarios(plan_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS runs (
    id bigserial PRIMARY KEY,
    plan_id bigint REFERENCES plans(id) ON DELETE SET NULL,
    revision integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    algorithm_version text NOT NULL,
    scenario_codes jsonb NOT NULL,
    status text NOT NULL CHECK (status IN ('ok', 'budget_gap', 'cash_gap', 'resource_gap', 'no_feasible_plan')),
    snapshot jsonb NOT NULL,
    result jsonb NOT NULL,
    common_limit numeric(20, 6),
    selected jsonb NOT NULL DEFAULT '[]'::jsonb,
    worst_effect numeric(20, 6),
    worst_scenario text
);

CREATE INDEX IF NOT EXISTS idx_runs_plan_created ON runs (plan_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_scenarios_plan ON scenarios (plan_id);
CREATE INDEX IF NOT EXISTS idx_projects_plan ON projects (plan_id);

CREATE TABLE IF NOT EXISTS facts (
    id bigserial PRIMARY KEY,
    run_id bigint NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    indicator text NOT NULL CHECK (indicator IN ('service', 'effect')),
    indicator_label text,
    scenario text NOT NULL,
    territory text NOT NULL,
    date date NOT NULL,
    value numeric(20, 6),
    forecast numeric(20, 6) NOT NULL,
    deviation numeric(20, 6),
    unit text,
    source text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_facts_run ON facts (run_id);

CREATE TABLE IF NOT EXISTS rules (
    code text PRIMARY KEY,
    title text NOT NULL,
    wording text NOT NULL,
    source text,
    model_ref text,
    status text NOT NULL DEFAULT 'draft'
);
