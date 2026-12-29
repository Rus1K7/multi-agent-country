-- Публикация реестра выполняется в той же транзакции, что и эта миграция.
CREATE TABLE org_versions (
 version int PRIMARY KEY, checksum text UNIQUE NOT NULL, published_at timestamptz NOT NULL DEFAULT now(),
 author_name text NOT NULL DEFAULT current_user, active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX one_org_version ON org_versions(active) WHERE active;
CREATE TABLE org_profiles (
 version int REFERENCES org_versions, code text REFERENCES agencies, details jsonb NOT NULL,
 ministry jsonb, active boolean NOT NULL DEFAULT true, PRIMARY KEY(version,code)
);
CREATE TABLE org_structure (
 version int REFERENCES org_versions, edge_id bigint REFERENCES kg_edges, PRIMARY KEY(version,edge_id)
);
CREATE TABLE exchange_routes (
 version int REFERENCES org_versions, id text, requester text REFERENCES agencies, provider text REFERENCES agencies,
 topic text NOT NULL, label text NOT NULL, basis text NOT NULL, active boolean NOT NULL DEFAULT true,
 PRIMARY KEY(version,id), UNIQUE(version, requester,provider,topic), CHECK (requester<>provider)
);
CREATE TABLE exchange_grants (
 version int, route_id text, kind text CHECK(kind IN ('status.request','status.response')),
 policy jsonb NOT NULL, active boolean NOT NULL DEFAULT true, PRIMARY KEY(version,route_id,kind),
 FOREIGN KEY (version,route_id) REFERENCES exchange_routes
);
CREATE TABLE status_reports (
 id bigserial PRIMARY KEY, agency text NOT NULL REFERENCES agencies, topic text NOT NULL, period text NOT NULL,
 status text NOT NULL CHECK(status IN ('ready','needs_review','no_data')), as_of timestamptz NOT NULL,
 valid_until timestamptz NOT NULL CHECK(valid_until>as_of), evidence_ref text NOT NULL, author bigint REFERENCES users,
 version int NOT NULL, UNIQUE(agency,topic,period,version)
);
-- Агент читает только результат проверки. Ссылка на документ остаётся у владельца.
CREATE VIEW current_summaries WITH (security_barrier=true) AS
 SELECT * FROM (SELECT DISTINCT ON (agency,topic,period) id,agency,topic,period,status,as_of,valid_until,version
 FROM status_reports ORDER BY agency,topic,period,version DESC) f
 WHERE agency=current_setting('ng.agency',true) OR EXISTS (
 SELECT FROM exchange_routes r JOIN org_versions v USING(version)
 WHERE v.active AND r.active AND r.requester=current_setting('ng.agency',true) AND r.provider=f.agency AND r.topic=f.topic
 AND 2=(SELECT count(*) FROM exchange_grants g WHERE g.version=r.version AND g.route_id=r.id AND g.active));
CREATE TABLE status_requests (
 id bigserial PRIMARY KEY, policy_version int NOT NULL, route_id text NOT NULL, requester text REFERENCES agencies,
 provider text REFERENCES agencies, author bigint REFERENCES users, period text NOT NULL, due_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL, version int NOT NULL DEFAULT 1,
 state text NOT NULL CHECK(state IN ('queued','delivered','waiting','answered','denied','expired','cancelled')),
 answer jsonb, history jsonb NOT NULL DEFAULT '[]', reminded boolean NOT NULL DEFAULT false,
 escalated boolean NOT NULL DEFAULT false, FOREIGN KEY(policy_version,route_id) REFERENCES exchange_routes
);
CREATE INDEX waiting_status ON status_requests(provider,due_at) WHERE state IN ('queued','waiting');
CREATE INDEX sent_status ON status_requests(requester,id);
CREATE TABLE agency_monitor (
 id bigserial PRIMARY KEY, agency text REFERENCES agencies, period text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('risk','deviation')), content jsonb NOT NULL,
 author bigint REFERENCES users, updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(agency,kind,period)
);
CREATE TABLE country_priorities (
 id bigserial PRIMARY KEY, author bigint REFERENCES users, title text NOT NULL, effective date NOT NULL,
 created_at timestamptz DEFAULT now()
);
CREATE TABLE chamber_reviews (
 run_id bigint REFERENCES process_runs, process_id bigint REFERENCES processes, revision int NOT NULL,
 chamber text CHECK(chamber IN ('DUMA','SENATE')), verdict text CHECK(verdict IN ('approved','returned')),
 reason text, author bigint REFERENCES users, created_at timestamptz DEFAULT now(), PRIMARY KEY(run_id,chamber)
);
ALTER TABLE agency_monitor ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_monitor ON agency_monitor USING (agency=current_setting('ng.agency',true))
 WITH CHECK(agency=current_setting('ng.agency',true) AND author::text=current_setting('ng.user_id',true));
ALTER TABLE status_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_reports ON status_reports USING(agency=current_setting('ng.agency',true))
 WITH CHECK(agency=current_setting('ng.agency',true) AND author::text=current_setting('ng.user_id',true));
ALTER TABLE status_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY involved ON status_requests USING(current_setting('ng.agency',true) IN (requester,provider)
 OR current_setting('ng.status_worker',true)='on');
ALTER TABLE chamber_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY chamber_read ON chamber_reviews FOR SELECT USING (current_setting('ng.agency',true)
 IN ('DUMA','SENATE','GOVERNMENT','PARLIAMENT','FINANCE','CONTROL','TREASURY'));
CREATE POLICY chamber_write ON chamber_reviews FOR INSERT WITH CHECK(chamber=current_setting('ng.agency',true)
 AND author::text=current_setting('ng.user_id',true));
