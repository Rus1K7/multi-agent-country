-- Нордгард. Изолированная проверка представления зависимостей.
-- Загрузка через psql в тестовую базу в новой сессии. Работает на временных
-- объектах, завершается ROLLBACK. Это демонстрация выбора адресатов, не миграция.
-- Упрощённая проверка видимости не заменяет авторизацию сервера и RLS.
BEGIN;
SET LOCAL search_path = pg_temp, pg_catalog;
CREATE TEMP TABLE agency(id text PRIMARY KEY);
CREATE TEMP TABLE risk(id text PRIMARY KEY);
CREATE TEMP TABLE project(id text PRIMARY KEY);
CREATE TEMP TABLE kpi(id text PRIMARY KEY, owner text NOT NULL REFERENCES agency);
CREATE TEMP TABLE risk_link(r text REFERENCES risk, p text REFERENCES project, PRIMARY KEY(r,p));
CREATE TEMP TABLE impact(p text REFERENCES project, k text REFERENCES kpi,
  since_version integer NOT NULL CHECK(since_version>0), until_version integer,
  PRIMARY KEY(p,k,since_version), CHECK(until_version IS NULL OR since_version<until_version));
INSERT INTO agency VALUES ('HEALTH'),('EDU'),('LABOUR');
INSERT INTO risk VALUES ('OUTAGE');
INSERT INTO project VALUES ('B');
INSERT INTO kpi VALUES ('HEALTH01','HEALTH'),('EDU01','EDU'),('PRIVATE','LABOUR');
INSERT INTO risk_link VALUES ('OUTAGE','B');
-- В версии 2 появляется связь Б с обучением. Закрытое ребро к PRIVATE существует в обеих.
INSERT INTO impact VALUES ('B','HEALTH01',1,NULL),('B','EDU01',2,NULL),('B','PRIVATE',1,NULL);
CREATE TEMP VIEW kg_edges AS
 SELECT 'risk:'||r AS src,'affects'::text AS rel,'project:'||p AS dst,1 AS v0,NULL::int AS v1 FROM risk_link
 UNION ALL SELECT 'project:'||p,'changes','kpi:'||k,since_version,until_version FROM impact
 UNION ALL SELECT 'kpi:'||id,'owned_by','agency:'||owner,1,NULL FROM kpi;
CREATE TEMP TABLE visible_node(actor text, node text,PRIMARY KEY(actor,node));
CREATE TEMP TABLE allowed_edge(actor text,src text,rel text,dst text,PRIMARY KEY(actor,src,rel,dst));
-- Для демонстрации один контекст использования — маршрутизация агрегированных уведомлений.
INSERT INTO visible_node
 SELECT a.id, n.node FROM (VALUES ('ROUTER'),('LIMITED')) a(id)
 CROSS JOIN (SELECT src FROM kg_edges UNION SELECT dst FROM kg_edges) n(node)
 WHERE a.id='ROUTER' OR n.node<>'kpi:EDU01';
INSERT INTO allowed_edge SELECT a.id,e.src,e.rel,e.dst FROM
 (VALUES ('ROUTER'),('LIMITED')) a(id) CROSS JOIN kg_edges e WHERE e.dst<>'kpi:PRIVATE';
CREATE TEMP VIEW paths AS
 WITH RECURSIVE visible AS (
    SELECT n.actor,e.* FROM kg_edges e
    JOIN visible_node n ON n.node=e.src
    JOIN visible_node d ON d.actor=n.actor AND d.node=e.dst
    JOIN allowed_edge a ON (a.actor,a.src,a.rel,a.dst)=(n.actor,e.src,e.rel,e.dst)
 ), walk(actor,ver,node,path,depth) AS (
    SELECT n.actor,v.ver,n.node,ARRAY[n.node],0
    FROM visible_node n CROSS JOIN (VALUES (1),(2)) v(ver) WHERE n.node='risk:OUTAGE'
    UNION ALL
    SELECT w.actor,w.ver,e.dst,array_append(w.path,e.dst),w.depth+1
    FROM walk w JOIN visible e ON e.actor=w.actor AND e.src=w.node
    WHERE w.ver>=e.v0 AND (e.v1 IS NULL OR w.ver<e.v1)
      AND e.rel=(ARRAY['affects','changes','owned_by'])[w.depth+1]
      AND w.depth<3 AND NOT e.dst=ANY(w.path)
 ) SELECT * FROM walk;
CREATE TEMP VIEW recipients AS
 SELECT actor,ver,array_agg(DISTINCT node ORDER BY node) AS addresses FROM paths
 WHERE depth=3 GROUP BY actor,ver;
SELECT * FROM recipients ORDER BY actor,ver;
DO $$
BEGIN
 IF (SELECT addresses FROM recipients WHERE actor='ROUTER' AND ver=1) IS DISTINCT FROM ARRAY['agency:HEALTH']
 OR (SELECT addresses FROM recipients WHERE actor='ROUTER' AND ver=2) IS DISTINCT FROM ARRAY['agency:EDU','agency:HEALTH']
 OR (SELECT addresses FROM recipients WHERE actor='LIMITED' AND ver=2) IS DISTINCT FROM ARRAY['agency:HEALTH']
 OR EXISTS (SELECT 1 FROM paths WHERE 'kpi:PRIVATE'=ANY(path) OR (actor='LIMITED' AND 'kpi:EDU01'=ANY(path)))
 THEN RAISE EXCEPTION 'Ошибка проверки графа'; END IF;
END $$;
ROLLBACK;
