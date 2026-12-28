-- Даже запрос без WHERE не должен возвращать чужие карточки, загрузки или ответы.
-- ng.* задаёт API из проверенного сеанса. Вне его доступ закрыт по умолчанию.
ALTER TABLE risks ENABLE ROW LEVEL SECURITY;
CREATE POLICY agency_risks ON risks
    USING (agency_code = current_setting('ng.agency', true))
    WITH CHECK (agency_code = current_setting('ng.agency', true)
                AND author_id::text = current_setting('ng.user_id', true));
ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance_imports ON imports
    USING (current_setting('ng.agency', true) = 'FINANCE')
    WITH CHECK (current_setting('ng.agency', true) = 'FINANCE');
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY personal_actions ON idempotency_keys
    USING (user_id::text = current_setting('ng.user_id', true));

-- Представление владельца открывает только согласованную сводку. Сначала
-- выбирается последняя версия (удалённая из неё сводка не должна вернуться).
CREATE VIEW shared_risk_summary WITH (security_barrier = true) AS
WITH latest AS (
    SELECT DISTINCT ON (agency_code, code) agency_code, code, risk
    FROM risks ORDER BY agency_code, code, version DESC
), scores AS (
    SELECT agency_code AS agency, code, risk->>'project_code' AS project_code,
           risk->>'shared_summary' AS summary,
           CASE WHEN (risk->>'probability_pct') IS NOT NULL THEN
              (CASE WHEN (risk->>'probability_pct')::numeric <= 10 THEN 1
                    WHEN (risk->>'probability_pct')::numeric <= 30 THEN 2 ELSE 3 END)
              * (risk->>'impact_class')::integer END AS score
    FROM latest
    WHERE current_setting('ng.agency', true) = 'FINANCE'
      AND agency_code <> 'FINANCE' AND coalesce(risk->>'shared_summary', '') <> ''
)
SELECT agency, code, project_code, summary, score,
       CASE WHEN score IS NULL THEN 'not_assessed' WHEN score <= 2 THEN 'observe'
            WHEN score <= 4 THEN 'act' ELSE 'escalate' END AS reaction
FROM scores;

-- Версия меняется и при возврате, и при ответе, и при смене состояния очереди.
ALTER TABLE processes ADD COLUMN state_version bigint NOT NULL DEFAULT 0;
CREATE FUNCTION bump_process_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.state_version := OLD.state_version + 1;
    RETURN NEW;
END $$;
CREATE TRIGGER process_version BEFORE UPDATE ON processes FOR EACH ROW
    EXECUTE FUNCTION bump_process_version();
