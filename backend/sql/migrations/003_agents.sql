-- Этап 1: вход по ролям, версии планов expanded_v2 и процессы согласования.
-- Старые планы, запуски и факты не меняются.

ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_kind_check;
ALTER TABLE plans ADD CONSTRAINT plans_kind_check CHECK (kind IN ('budget', 'cash', 'portfolio'));

CREATE TABLE agencies (
    code text PRIMARY KEY,
    name text NOT NULL
);
INSERT INTO agencies (code, name) VALUES
    ('HEALTH', 'Минздрав'), ('SCIENCE', 'Миннауки'), ('FINANCE', 'Минфин'),
    ('EDU', 'Минобр'), ('LABOUR', 'Минтруд'), ('TREASURY', 'Казначейство');

CREATE TABLE users (
    id bigserial PRIMARY KEY,
    login text NOT NULL UNIQUE,
    name text NOT NULL,
    agency_code text NOT NULL REFERENCES agencies(code),
    role text NOT NULL DEFAULT 'officer' CHECK (role IN ('officer')),
    password_hash text NOT NULL,
    active boolean NOT NULL DEFAULT true
);

-- Хранится только хеш: по копии базы войти чужой сессией нельзя.
CREATE TABLE sessions (
    token_hash text PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);

CREATE TABLE plan_revisions (
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    revision integer NOT NULL,
    profile text NOT NULL,
    inputs jsonb NOT NULL,
    changes jsonb NOT NULL DEFAULT '[]'::jsonb,
    author_id bigint REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (plan_id, revision)
);

CREATE TABLE processes (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL,
    revision integer NOT NULL,
    scenario_codes jsonb NOT NULL,
    knowledge_version integer NOT NULL,
    -- Правила, права и граф на момент запуска: старый расчёт остаётся воспроизводимым.
    config jsonb NOT NULL,
    status text NOT NULL CHECK (status IN
        ('created', 'collecting', 'waiting', 'calculating', 'review', 'superseded', 'failed')),
    reason text,
    -- Служебные счётчики исполнителя.
    cursor jsonb NOT NULL,
    author_id bigint REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (plan_id, revision) REFERENCES plan_revisions(plan_id, revision)
);
-- Двойной щелчок с разными ключами тоже не создаст второй процесс по той же версии.
CREATE UNIQUE INDEX processes_one_active ON processes (plan_id, revision)
    WHERE status IN ('created', 'collecting', 'waiting', 'calculating', 'review');

CREATE TABLE agent_states (
    process_id bigint NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
    agency_code text NOT NULL REFERENCES agencies(code),
    step integer NOT NULL,
    state jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (process_id, agency_code)
);

-- Факты только добавляются: исправление — новая версия.
CREATE TABLE process_facts (
    process_id bigint NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
    seq integer NOT NULL,
    owner_code text NOT NULL REFERENCES agencies(code),
    fact jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (process_id, seq)
);

-- Обработанные сообщения. Одна пара «адресат, событие» обрабатывается один раз.
CREATE TABLE process_events (
    process_id bigint NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
    seq integer NOT NULL,
    event_id text NOT NULL,
    sender text NOT NULL,
    recipient text NOT NULL,
    event jsonb NOT NULL,
    PRIMARY KEY (process_id, seq),
    UNIQUE (process_id, recipient, event_id)
);
CREATE INDEX process_events_parties ON process_events (sender, recipient, process_id);

-- Очередь. После сбоя исполнителя задание возвращается, когда истекает lease_until.
CREATE TABLE deliveries (
    id bigserial PRIMARY KEY,
    process_id bigint NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
    event jsonb NOT NULL,
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'processing', 'done', 'cancelled')),
    attempts integer NOT NULL DEFAULT 0,
    lease_until timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
);
CREATE INDEX deliveries_open ON deliveries (process_id, id) WHERE status IN ('queued', 'processing');

CREATE TABLE process_waits (
    process_id bigint NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
    request_id text NOT NULL,
    deadline timestamptz NOT NULL,
    attempt integer NOT NULL,
    escalated boolean NOT NULL,
    PRIMARY KEY (process_id, request_id)
);

-- cursor непрозрачен: по номеру строки было бы видно, сколько записей скрыто.
CREATE TABLE process_journal (
    process_id bigint NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
    seq integer NOT NULL,
    cursor uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    entry jsonb NOT NULL,
    PRIMARY KEY (process_id, seq)
);

CREATE TABLE process_runs (
    id bigserial PRIMARY KEY,
    process_id bigint NOT NULL REFERENCES processes(id) ON DELETE CASCADE,
    number integer NOT NULL,
    run jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (process_id, number)
);

CREATE TABLE idempotency_keys (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key text NOT NULL,
    request_hash text NOT NULL,
    status integer,
    response jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);
