-- Загрузка таблиц: партия проверяется, показывается и только потом публикуется.
CREATE TABLE imports (
    id bigserial PRIMARY KEY,
    plan_id bigint NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    file_name text NOT NULL,
    file_sha256 text NOT NULL,
    -- Ключ по содержанию: пересохранённая книга не создаёт вторую партию. NULL — есть ошибки.
    content_hash text,
    status text NOT NULL CHECK (status IN ('rejected', 'checked', 'published')),
    errors jsonb NOT NULL,
    warnings jsonb NOT NULL,
    data jsonb,
    author_id bigint REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    published_revision integer,
    published_at timestamptz,
    UNIQUE (plan_id, file_sha256),
    UNIQUE (plan_id, content_hash),
    CHECK ((status = 'rejected') = (data IS NULL)),
    CHECK ((status = 'published') = (published_revision IS NOT NULL))
);
