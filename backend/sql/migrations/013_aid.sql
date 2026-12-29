-- Этап 4: требования о помощи, разрешения Правительства и выплаты из резерва ЧС (A07).

-- number — номер требования в плане. 0 занят прежними требованиями: они приходят из отчёта Службы ЧС.
-- Исправление (страховщик заплатил сам, ущерб уточнён) — новая запись с тем же номером.
CREATE TABLE aid_claims (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    number integer NOT NULL CHECK (number > 0),
    allocation_id bigint NOT NULL REFERENCES allocations(id),
    source text NOT NULL CHECK (source IN ('RESERVE', 'AID')),
    event text NOT NULL,
    amount numeric NOT NULL CHECK (amount >= 0),
    due date NOT NULL,
    evidence text NOT NULL,
    corrects bigint UNIQUE REFERENCES aid_claims(id),
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX aid_claims_first ON aid_claims (plan_id, number) WHERE corrects IS NULL;

-- Разрешение накопленное: сколько всего можно выплатить по требованию. Действует последнее.
CREATE TABLE aid_authorities (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    number integer NOT NULL CHECK (number > 0),
    amount numeric NOT NULL CHECK (amount >= 0),
    basis text NOT NULL,
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX aid_authorities_plan ON aid_authorities (plan_id, number);

-- cash — свободный остаток на счёте по выписке в день платежа.
CREATE TABLE aid_payments (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    number integer NOT NULL CHECK (number >= 0),
    allocation_id bigint NOT NULL REFERENCES allocations(id),
    amount numeric NOT NULL CHECK (amount >= 0),
    cash numeric NOT NULL CHECK (cash >= 0),
    paid_on date NOT NULL,
    evidence text NOT NULL,
    corrects bigint UNIQUE REFERENCES aid_payments(id),
    author_id bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX aid_payments_plan ON aid_payments (plan_id, number);

CREATE TRIGGER aid_claims_history BEFORE UPDATE OR DELETE ON aid_claims
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
CREATE TRIGGER aid_authorities_history BEFORE UPDATE OR DELETE ON aid_authorities
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
CREATE TRIGGER aid_payments_history BEFORE UPDATE OR DELETE ON aid_payments
    FOR EACH ROW EXECUTE FUNCTION forbid_history_change();
