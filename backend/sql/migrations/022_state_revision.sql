-- Редакции различаются номером. Возврат прежнего содержимого тоже является публикацией.
ALTER TABLE org_versions DROP CONSTRAINT IF EXISTS org_versions_checksum_key;
CREATE INDEX org_version_digest ON org_versions(checksum);

-- При отзыве маршрута ни одна сторона не читает прежний ответ через рабочую роль.
-- Владелец миграций и обработчик могут завершить снятые с публикации запросы.
ALTER POLICY involved ON status_requests USING (
 current_setting('ng.status_worker',true)='on' OR (
 current_setting('ng.agency',true) IN (requester,provider)
 AND EXISTS (SELECT FROM exchange_routes r JOIN org_versions v USING(version)
 WHERE v.active AND r.active AND r.id=status_requests.route_id
 AND r.requester=status_requests.requester AND r.provider=status_requests.provider
 AND 2=(SELECT count(*) FROM exchange_grants g WHERE g.version=r.version AND g.route_id=r.id AND g.active)
 AND 2=(SELECT count(*) FROM exchange_grants g WHERE g.version=status_requests.policy_version
        AND g.route_id=r.id AND g.active))));
-- После снятия ведомства доступна только квитанция, без сводки или исходных данных.
CREATE VIEW archived_receipts WITH (security_barrier=true) AS
 SELECT q.id,q.policy_version,q.route_id,q.requester,q.provider,q.period,q.due_at,q.state,q.version,
        q.created_at,q.reminded,q.escalated,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('event_id',e->'event_id','at',e->'at',
         'before',e->'before','after',e->'after','rule','archive','reply_to',e->'reply_to')
          ORDER BY seq),'[]'::jsonb) FROM jsonb_array_elements(q.history) WITH ORDINALITY h(e,seq)) history
 FROM status_requests q JOIN org_versions v ON v.active
 WHERE q.policy_version<v.version AND current_setting('ng.agency',true) IN (q.requester,q.provider)
 AND 1=(SELECT count(*) FROM org_profiles p WHERE p.version=v.version AND p.active
        AND p.code IN (q.requester,q.provider) AND p.code=current_setting('ng.agency',true))
 AND 1=(SELECT count(*) FROM org_profiles p WHERE p.version=v.version AND p.active
        AND p.code IN (q.requester,q.provider))
 AND 2=(SELECT count(*) FROM exchange_grants g WHERE g.route_id=q.route_id AND g.version=q.policy_version AND g.active);
ALTER POLICY chamber_read ON chamber_reviews USING (
 current_setting('ng.agency',true) IN ('DUMA','GOVERNMENT','PARLIAMENT','FINANCE','CONTROL','TREASURY')
 OR (current_setting('ng.agency',true)='SENATE' AND (chamber='SENATE' OR verdict='approved')));

-- Журнал неизменяем со стороны рабочих кабинетов. Оперативная таблица содержит текущую задачу.
CREATE TABLE monitor_history (
 id bigserial PRIMARY KEY, task_id bigint NOT NULL REFERENCES agency_monitor, agency text NOT NULL,
 kind text NOT NULL, period text NOT NULL, content jsonb NOT NULL, previous_status text,
 author bigint REFERENCES users, recorded_at timestamptz NOT NULL
);
CREATE INDEX monitor_history_by_agency ON monitor_history(agency,id DESC);
ALTER TABLE monitor_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY monitor_history_owner ON monitor_history FOR SELECT
 USING (agency=current_setting('ng.agency',true));
INSERT INTO monitor_history(task_id,agency,kind,period,content,author,recorded_at)
 SELECT id,agency,kind,period,content,author,updated_at FROM agency_monitor;
CREATE FUNCTION append_monitor_history() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.content=OLD.content THEN RETURN NEW; END IF;
 INSERT INTO public.monitor_history(task_id,agency,kind,period,content,previous_status,author,recorded_at)
 VALUES (NEW.id,NEW.agency,NEW.kind,NEW.period,NEW.content,OLD.content->>'status',NEW.author,NEW.updated_at);
 RETURN NEW;
END $$;
CREATE TRIGGER monitor_audit AFTER INSERT OR UPDATE ON agency_monitor
 FOR EACH ROW EXECUTE FUNCTION append_monitor_history();
