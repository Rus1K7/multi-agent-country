-- Бета, п. 6. Утверждённый расчёт фиксируется до открытия конкурса.
CREATE TABLE goal_weight_versions (
    version bigserial PRIMARY KEY,
    content jsonb NOT NULL,
    reason text NOT NULL CHECK (btrim(reason) <> ''),
    author_id bigint NOT NULL REFERENCES users(id),
    approved_at timestamptz NOT NULL DEFAULT now()
);
