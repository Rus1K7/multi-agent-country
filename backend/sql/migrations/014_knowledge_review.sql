-- Версию графа готовит Минфин, а утверждает Правительство (ТЗ, разделы 7 и 26).
ALTER TABLE kg_drafts
    ADD COLUMN submitted_at timestamptz,
    ADD COLUMN decided_by bigint REFERENCES users(id),
    ADD COLUMN decided_at timestamptz,
    ADD COLUMN returned_reason text;
-- Раньше автор публиковал сам. У таких версий решение и авторство совпадают, это видно по истории.
UPDATE kg_drafts d SET submitted_at = v.published_at, decided_by = v.author_id, decided_at = v.published_at
    FROM kg_versions v WHERE v.number = d.published_as;
