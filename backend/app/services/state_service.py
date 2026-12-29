"""Справочный обмен. Не вызывает Process и не записывает финансовые факты."""
import os
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from psycopg2.extras import Json

from ..dao.database import connection, cursor
from ..errors import ApiError

LAW = {"INTERIOR","GUARD","FSB","BAILIFFS","PENITENTIARY","PROSECUTION","INVESTIGATE"}
OPEN = ("queued", "waiting")
CLOCK = datetime(2027, 3, 31, 12, tzinfo=timezone.utc)
PUBLIC_FIELDS = ["territory","topic","period"]


def require(ok, status=403, message="Действие недоступно для этой роли."):
    if not ok:
        raise ApiError(status, {403:"forbidden",404:"not_found",409:"revision_conflict",
                                422:"invalid_request"}[status], None, message)


def context(cur):
    # Учебная шкала с реальным ходом часов. Перезапуск сервера её не сбрасывает.
    cur.execute("SELECT version,now()-(SELECT min(published_at) FROM org_versions) AS elapsed FROM org_versions WHERE active")
    r = cur.fetchone()
    return r["version"], CLOCK + r["elapsed"]


def parse(value):
    try:
        dt = datetime.fromisoformat(value)
        if dt.utcoffset() == timedelta(0):
            return dt
    except (ValueError,TypeError):
        pass
    raise ApiError(422,"invalid_request",None,"Укажите время в UTC.")


def seats():
    if os.getenv("DEMO_SEATS", "1" if os.getenv("DEMO_PASSWORD") else "0") != "1":
        return {"items":[]}
    with connection() as conn, cursor(conn) as cur:
        cur.execute("""SELECT u.login, u.agency_code agency, u.role,
          CASE WHEN u.login='ministr' THEN u.name ELSE p.details->>'title' END title,
          p.details->>'alias' alias,p.details->>'kind' kind,p.details->>'topic' topic
          FROM org_profiles p JOIN org_versions v USING(version) JOIN users u ON u.agency_code=p.code
          WHERE v.active AND p.active AND u.active AND (u.login=p.details->>'demo_login'
            OR (p.code='FINANCE' AND u.login='ministr')) ORDER BY u.id""")
        return {"items":cur.fetchall()}


PROCESS_ROLES = {
    "selection": {"HEALTH","SCIENCE","EDU","LABOUR","FINANCE"},
    "approval": {"CONTROL","PARLIAMENT","DUMA","SENATE","GOVERNMENT"},
    "check": {"BANK","TREASURY","TRANSPORT","NORTH","SOUTH","EMERGENCY","COURTS","FUND"},
}


def public_profile(row, obligations):
    details = row["details"]
    code = details["code"]
    region = code.split("_")[0] if details["kind"] in ("region","regional_legislature","local") else "NG"
    role = next((role for role, agencies in PROCESS_ROLES.items() if code in agencies),"monitor")
    # Справочная ссылка на демонстрационный пример, без доступа к суммам рабочих планов.
    examples = [item["id"] for item in obligations if item["agency"]==details["title"]]
    return {**{k:v for k,v in details.items() if k not in ("demo_login","requester")},
            "law":code in LAW, "focus":(row["ministry"] or {}).get("focus"),
            "process_role":role,"territory":region,"examples":examples}


def roster(cur, version):
    from ..adapters.fixtures import budget_plan
    cur.execute("""SELECT details, ministry FROM org_profiles WHERE version=%s AND active ORDER BY code""",(version,))
    obligations=budget_plan()["obligations"]
    return [public_profile(row,obligations) for row in cur.fetchall()]


def connections(cur, version):
    cur.execute("""SELECT split_part(e.from_id,':',2) source,split_part(e.to_id,':',2) target,e.relation
        FROM org_structure s JOIN kg_edges e ON s.edge_id=e.id WHERE s.version=%s ORDER BY e.id""",(version,))
    return cur.fetchall()


def profile(cur, code, version):
    cur.execute("SELECT * FROM org_profiles WHERE code=%s AND version=%s AND active",(code,version))
    row=cur.fetchone()
    require(row,404,"Орган недоступен.")
    return row


def allowed(cur, rid, version, now):
    cur.execute("""SELECT r.*,g.kind,g.policy FROM exchange_routes r
      JOIN exchange_grants g ON g.route_id=r.id AND g.version=r.version
      JOIN org_profiles a ON a.code=r.requester AND a.version=r.version
      JOIN org_profiles b ON b.code=r.provider AND b.version=r.version
      WHERE r.version=%s AND r.id=%s AND r.active AND g.active AND a.active AND b.active""",(version,rid))
    rows=cur.fetchall()
    if len(rows)!=2:
        return None
    for r in rows:
        g=r["policy"]
        a,b=r["requester"],r["provider"]
        back=r["kind"]=="status.response"
        if (g["sender"],g["recipient"]) != ((b,a) if back else (a,b)):
            return None
        if not (g["purpose"]=="monitor" and r["topic"]=="STAT-"+b and
                g["fields"]==PUBLIC_FIELDS+(["status","as_of"] if back else []) and
                g["territories"]==["NG"] and g["type"]==r["kind"] and g["route_id"]==rid
                and g["basis"]==r["basis"] and parse(g["valid_from"])<=now<parse(g["valid_until"])):
            return None
    return {k:v for k,v in rows[0].items() if k not in ("kind","policy")}


def routes(cur, user, version, now):
    cur.execute("""SELECT id FROM exchange_routes WHERE version=%s AND %s IN (requester,provider)
                  ORDER BY id""",(version,user["agency"]))
    return [r for x in cur.fetchall() if (r:=allowed(cur,x["id"],version,now))]


def directory(user, code=None, q="", kind="", section="", territory="", offset=0, limit=100, process_role=""):
    with connection(user) as conn, cursor(conn) as cur:
        version,now=context(cur)
        items=roster(cur,version)
        if code:
            row=profile(cur,code,version)
            out=next(x for x in items if x["code"]==code)
            out["links"]=[e for e in connections(cur,version) if code in (e["source"],e["target"])]
            if code==user["agency"]:
                out.update(ministry=row["ministry"],routes=routes(cur,user,version,now))
            return {**out,"version":version}
        if q.strip():
            items=[o for o in items if any(q.strip().casefold() in o[k].casefold()
                      for k in ("code","title","alias","reference_name"))]
        if kind:
            items=[o for o in items if o["kind"]==kind or (kind=="law" and o["law"])]
        if section:
            items=[o for o in items if o["section"]==section]
        if territory:
            items=[o for o in items if o["territory"]==territory]
        if process_role:
            items=[o for o in items if o["process_role"]==process_role]
        stop=offset+limit
        return dict(version=version,items=items[offset:stop],total=len(items),next_cursor=stop if stop<len(items) else None)


def graph(user,mode,root,depth,version,direction):
    with connection(user) as conn, cursor(conn) as cur:
        current,now=context(cur)
        version=version or current
        require(current==version or mode=="structure",403)
        items=roster(cur,version)
        require(items,404,"Редакция не найдена.")
        nodes={o["code"]:o["title"] for o in items}
        if mode=="structure":
            edges=connections(cur,version)
        elif mode=="exchange":
            edges=[dict(source=r["requester"],target=r["provider"],relation=r["label"],route=r["id"])
                   for r in routes(cur,user,version,now)]
        else:
            from ..dao import knowledge_dao
            v=knowledge_dao.latest(conn)
            nodes={n["id"]:n["title"] for n in knowledge_dao.nodes(conn,user["agency"])}
            edges=[dict(source=e["from"],target=e["to"],relation=e["relation"])
                   for e in knowledge_dao.edges(conn,v,agency=user["agency"])]
        edges=[e for e in edges if e["source"] in nodes and e["target"] in nodes]
        if root:
            require(root in nodes,404,"Узел не найден.")
            scope={root}
            for _ in range(depth):
                more=set()
                for e in edges:
                    if e["source"] in scope and direction!="in": more.add(e["target"])
                    if e["target"] in scope and direction!="out": more.add(e["source"])
                scope.update(more)
            nodes={k:v for k,v in nodes.items() if k in scope}
            edges=[e for e in edges if e["source"] in nodes and e["target"] in nodes]
        return dict(nodes=[dict(id=k,title=v) for k,v in nodes.items()],edges=edges,version=version)


def officer(user):
    require(not (user["agency"]=="FINANCE" and user["role"]!="officer"))


def reports(user):
    with connection(user) as conn,cursor(conn) as cur:
        cur.execute("SELECT * FROM status_reports WHERE agency=%s ORDER BY id DESC",(user["agency"],))
        return {"items":cur.fetchall()}


def report(conn,user,b):
    officer(user)
    with cursor(conn) as cur:
        version,now=context(cur)
        agency=user["agency"]
        profile(cur,agency,version)
        require(b["topic"]=="STAT-"+agency)
        start,end=parse(b["as_of"]),parse(b["valid_until"])
        require(start<=now<end,422,"Сводка ещё не действует или устарела.")
        cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))",(agency+b["period"],))
        cur.execute("SELECT coalesce(max(version),0) AS v FROM status_reports WHERE agency=%s AND period=%s",
                    (agency,b["period"]))
        n=cur.fetchone()["v"]
        require(n==b["expected_version"],409,"Появилась другая версия сводки.")
        cur.execute("""INSERT INTO status_reports(agency,topic,period,status,as_of,valid_until,evidence_ref,author,version)
                   VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                   (agency,b["topic"],b["period"],b["status"],start,end,b["evidence_ref"],user["id"],n+1))
        return 201,dict(id=cur.fetchone()["id"],version=n+1)


def transition(cur,row,now,state,rule,answer=None):
    before=row["state"]
    reply = state in ("answered", "denied")
    sender, recipient = row["requester"], row["provider"]
    if reply:
        sender, recipient = recipient, sender
    first = row["history"][0]["event_id"] if row["history"] else None
    row["history"].append(dict(
        event_id=uuid4().hex, at=now.isoformat(), created_at=now.isoformat(), rule=rule, before=before, after=state,
        request_id=row["id"], route_id=row["route_id"], purpose="monitor",
        type="status.response" if reply else ("status.request" if not first else "status.progress"),
        reply_to=first, sender=sender, recipient=recipient, profile_version=row["policy_version"],
        payload=answer if reply else ({} if first else dict(territory="NG",
            topic="STAT-"+row["provider"], period=row["period"])),
        policy_version=row["policy_version"], due_at=row["due_at"].isoformat()))
    row.update(state=state,version=row["version"]+1,answer=answer)
    cur.execute("""UPDATE status_requests SET state=%s,history=%s,version=%s,answer=%s,reminded=%s,escalated=%s
                   WHERE id=%s""",(state,Json(row["history"]),row["version"],Json(answer) if answer else None,
                                    row["reminded"],row["escalated"],row["id"]))


def policy(cur,row,v,now):
    r=allowed(cur,row["route_id"],v,now)
    if r and (r["requester"],r["provider"])==(row["requester"],row["provider"]):
        if row["policy_version"]==v or allowed(cur,row["route_id"],row["policy_version"],now):
            return r
    return None


def current(cur,row,now):
    cur.execute("""SELECT * FROM current_summaries WHERE agency=%s AND period=%s AND as_of<=%s AND valid_until>%s""",
                (row["provider"],row["period"],now,now))
    return cur.fetchone()


def answer(cur,row,now,summary,rule):
    transition(cur,row,now,"answered",rule,{"status":summary["status"],"as_of":summary["as_of"].isoformat(),
                                           "topic":"STAT-"+row["provider"],"territory":"NG","period":row["period"]})


def deliver(cur,row,v,now):
    if row["state"] not in OPEN: return
    if row["due_at"]<=now:
        return transition(cur,row,now,"expired","deadline")
    if not policy(cur,row,v,now):
        return transition(cur,row,now,"denied","G03-S")
    if row["state"]=="queued":
        transition(cur,row,now,"delivered","dispatch")
        summary=current(cur,row,now)
        if summary:
            return answer(cur,row,now,summary,"G01-S")
        transition(cur,row,now,"waiting","G02-S")
    seconds=(now-row["created_at"]).total_seconds()
    for flag,delay in (("reminded",30),("escalated",60)):
        if seconds>=delay and not row[flag]:
            row[flag]=True
            transition(cur,row,now,"waiting",flag)


def tick(moment=None):
    """Фоновый обработчик. Каждая незакрытая запись одновременно является заданием."""
    with connection() as conn,cursor(conn) as cur:
        v,now=context(cur)
        now=moment or now
        cur.execute("SELECT set_config('ng.status_worker','on',true)")
        cur.execute("""SELECT * FROM status_requests WHERE state='queued' OR (state='waiting' AND
            (due_at<=%s OR (NOT reminded AND created_at<=%s) OR (NOT escalated AND created_at<=%s)))
            ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED""",(now,now-timedelta(seconds=30),now-timedelta(seconds=60)))
        for row in cur.fetchall():
            cur.execute("SELECT set_config('ng.agency',%s,true)",(row["requester"],))
            deliver(cur,row,v,now)


def receipt(row):
    return dict(request_id=row["id"],version=row["version"],state=row["state"],due_at=row["due_at"].isoformat())


def request_status(conn,user,b):
    officer(user)
    with cursor(conn) as cur:
        v,now=context(cur)
        require(v==b["profile_version"],409,"Обновите справочник.")
        r=allowed(cur,b["route_id"],v,now)
        require(r and r["requester"]==user["agency"])
        due=parse(b["due_at"])
        require(due>now,422,"Срок должен быть позже текущего учебного времени.")
        cur.execute("""INSERT INTO status_requests(policy_version,route_id,requester,provider,author,period,
                     due_at,created_at,state) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,'queued') RETURNING *""",
                    (v,r["id"],r["requester"],r["provider"],user["id"],b["period"],due,now))
        row=cur.fetchone()
        deliver(cur,row,v,now)
        return 202,receipt(row)


def respond(conn,user,rid,b):
    officer(user)
    with cursor(conn) as cur:
        cur.execute("SELECT * FROM status_requests WHERE id=%s AND provider=%s FOR UPDATE",(rid,user["agency"]))
        row=cur.fetchone()
        require(row,404,"Запрос не найден.")
        v,now=context(cur)
        require(row["state"]=="waiting" and row["version"]==b["expected_version"] and row["due_at"]>now,
                409,"Запрос уже изменён или срок прошёл.")
        require(policy(cur,row,v,now))
        if b["decision"]=="refuse":
            require(b["reason_code"] and not b["report_id"],422,"Выберите причину отказа.")
            transition(cur,row,now,"denied",b["reason_code"])
        else:
            s=current(cur,row,now)
            require(s and s["id"]==b["report_id"] and not b["reason_code"],409,"Укажите свежую сводку за тот же период.")
            answer(cur,row,now,s,"G05-S")
        return 202,receipt(row)


def requests(user,box,state,offset=0,rid=None):
    with connection(user) as conn,cursor(conn) as cur:
        v,now=context(cur)
        agency=user["agency"]
        where=["%s IN (requester,provider)"]
        args=[agency]
        if box!="all":
            where.append(("provider" if box=="in" else "requester")+"=%s")
            args.append(agency)
        if state: where.append("state=%s");args.append(state)
        if rid: where.append("id=%s");args.append(rid)
        # Выборка активных данных и архивных квитанций с общей пагинацией.
        columns = "id,policy_version,route_id,requester,provider,period,due_at,state,version,created_at,reminded,escalated,history"
        cur.execute(f"""SELECT * FROM (
            SELECT {columns},answer,false AS archived FROM status_requests q WHERE NOT EXISTS (
                SELECT 1 FROM archived_receipts a WHERE a.id=q.id)
            UNION ALL SELECT {columns},NULL::jsonb,true AS archived FROM archived_receipts
            ) r WHERE """+" AND ".join(where)+" ORDER BY id DESC LIMIT 101 OFFSET %s", (*args,offset))
        items=[]
        records=cur.fetchall()
        for row in records[:100]:
            r=(allowed(cur,row["route_id"],row["policy_version"],now) if row["archived"]
               else policy(cur,row,v,now))
            if not r: continue
            for event in row["history"]:
                event.setdefault("created_at",event["at"])
                if event["after"] in ("answered","denied") and len(row["history"])>1:
                    event.setdefault("reply_to",row["history"][0]["event_id"])
            items.append(dict(**receipt(row),route_id=r["id"],label=r["label"],basis=r["basis"],
                              provider=r["provider"],requester=r["requester"],period=row["period"],territory="NG",
                              policy_version=row["policy_version"],answer=row["answer"],history=row["history"],
                              escalated=row["escalated"],reminded=row["reminded"],archived=row["archived"],recalculated=False))
        if rid:
            require(items,404,"Запрос не найден.")
            return items[0]
        return dict(items=items,next_cursor=offset+100 if len(records)>100 else None)


def ministry_metric(m):
    from .catalog_service import PASSPORTS
    if m["binding"]=="existing":
        return {**PASSPORTS[m["kpi_code"]],"supports_month":True}
    return dict(code=m["kpi_code"],owner=m["owner"],title=m["kpi"],unit=m["unit"],size="month",
                method="stock" if m["rollup"]=="last" else "sum",source=m["source"],direction="more",
                shared=False,in_plan=False,status="training",version=0,area=m["focus"],
                minimum=None,base=None,target=None,ceiling=None,reason=None)


def extra_metric(user):
    if user["role"]!="officer":
        return None
    with connection(user) as conn,cursor(conn) as cur:
        version,_=context(cur)
        m=profile(cur,user["agency"],version)["ministry"]
        if m and m["binding"]!="existing":
            return ministry_metric(m)


def monitor_data(conn,m,period):
    from .catalog_service import _series, _merged
    from ..dao import catalog_dao
    metric=_merged(ministry_metric(m),catalog_dao.passports(conn).get(m["kpi_code"]))
    entries={}
    for row in catalog_dao.values(conn,[metric["code"]]):
        entries.setdefault((metric["code"],row["kind"]),{})[row["period"]]=row
    result=_series(metric,period,entries)
    if metric["code"]=="TR01":
        # Состояние из последней доступной сводки, даже в неполном квартале.
        for kind in ("plan","fact"):
            values=[e for e in result["entries"] if e["kind"]==kind]
            if values:
                result[kind]["value"]=max(values,key=lambda e:e["period"])["parts"]["value"]
    return {**metric,**result,"period":period}


def dashboard(user,period):
    from ..model.periods import size_of
    require(period is None or size_of(period),422,"Выберите период 2027 года.")
    with connection(user) as conn,cursor(conn) as cur:
        v,now=context(cur)
        agency=user["agency"]
        me=profile(cur,agency,v)
        m=me["ministry"] if user["role"]=="officer" else None
        cur.execute("""SELECT p.id,p.title,p.effective,u.name AS author,p.created_at
            FROM country_priorities p JOIN users u ON p.author=u.id ORDER BY effective DESC,p.id DESC LIMIT 20""")
        priorities=cur.fetchall()
        cur.execute("SELECT id,kind,period,content,updated_at FROM agency_monitor WHERE agency=%s ORDER BY updated_at DESC",
                    (agency,))
        tasks=cur.fetchall() if m else []
        return dict(now=now,version=v,agency=agency,ministry=m,metric=monitor_data(conn,m,period or ("2027" if m["binding"]=="existing" else "2027-03")) if m else None,
                    routes=routes(cur,user,v,now) if user["login"]!="ministr" else [],
                    tasks=tasks,priorities=priorities,topic="STAT-"+agency,can_write=user["login"]!="ministr")


def decisions(user,offset=0):
    """Только собственные факты, основания и действия. Права подписи проверяет отдельный сервис."""
    officer(user)
    with connection(user) as conn,cursor(conn) as cur:
        version,_=context(cur)
        m=profile(cur,user["agency"],version)["ministry"]
        require(m and user["role"]=="officer")
        cur.execute("""SELECT h.id,h.task_id,h.kind,h.period,h.content,h.previous_status,
                              h.recorded_at,u.name AS author
                       FROM monitor_history h JOIN users u ON h.author=u.id
                       WHERE h.agency=%s ORDER BY h.id DESC LIMIT 101 OFFSET %s""",(user["agency"],offset))
        rows=cur.fetchall()
        return dict(items=rows[:100],next_cursor=offset+100 if len(rows)>100 else None)


def deviation(conn,user,code,period):
    from ..model.periods import QUARTERS, size_of
    if size_of(period)!="month":
        return
    with cursor(conn) as cur:
        v,now=context(cur)
        m=profile(cur,user["agency"],v)["ministry"]
        if not m or m["kpi_code"]!=code:
            return
        quarter=QUARTERS[(int(period[-2:])-1)//3]
        metrics=monitor_data(conn,m,quarter)
        if metrics["met"] is None: return
        content=dict(assignee=user["agency"],due=(now+timedelta(days=10)).date().isoformat(),
                     status="open",rule="G04-S",plan=metrics["plan"]["value"],fact=metrics["fact"]["value"],
                     response=m["response"],route=m["monitor_route"])
        if metrics["met"]:
            cur.execute("""UPDATE agency_monitor SET content=content||%s,
                 author=%s,updated_at=now() WHERE kind='deviation' AND period=%s AND agency=%s""",
                        (Json({**content,"status":"resolved"}),user["id"],quarter,user["agency"]))
        else:
            cur.execute("""INSERT INTO agency_monitor(agency,kind,period,content,author)
               VALUES(%s,'deviation',%s,%s,%s) ON CONFLICT(agency,kind,period) DO UPDATE SET
               updated_at=now(),content=agency_monitor.content || excluded.content,author=excluded.author""",
                        (user["agency"],quarter,Json(content),user["id"]))


def risk(conn,user,b):
    officer(user)
    with cursor(conn) as cur:
        v,now=context(cur)
        m=profile(cur,user["agency"],v)["ministry"]
        require(m and user["role"]=="officer")
        suggestion=m["monitor_route"] if b["action"] in ("act","escalate") else None
        info=dict(rule="G04-S",risk=m["risk"],response=m["response"],action=b["action"],route=suggestion,
                  status="open",assignee=user["agency"],due=(now+timedelta(days=3)).date().isoformat())
        cur.execute("""INSERT INTO agency_monitor(agency,kind,period,content,author) VALUES(%s,'risk',%s,%s,%s)
           ON CONFLICT DO NOTHING RETURNING id""",(user["agency"],b["period"],Json(info),user["id"]))
        saved=cur.fetchone()
        require(saved,409,"Риск за этот месяц уже зарегистрирован.")
        if suggestion and (b["auto_request"] or m["auto_request"]=="True"):
            _,sent=request_status(conn,user,dict(profile_version=v,period=b["period"],route_id=suggestion,
                                                  due_at=(now+timedelta(days=2)).isoformat()))
            info["request_id"]=sent["request_id"]
            cur.execute("UPDATE agency_monitor SET content=%s WHERE id=%s",(Json(info),saved["id"]))
        return 201,dict(id=saved["id"],**info)


def explain(conn,user,number,b):
    officer(user)
    with cursor(conn) as cur:
        cur.execute("""UPDATE agency_monitor SET content=content||%s,author=%s,updated_at=now()
           WHERE agency=%s AND id=%s AND content->>'status'='open' RETURNING id""",
           (Json(dict(status="explained",explanation=b["explanation"])),user["id"],user["agency"],number))
        require(cur.fetchone(),409,"Задача недоступна или уже выполнена.")
        return 201,dict(id=number)


def priority(conn,user,b):
    require((user["agency"],user["role"])==("PRESIDENT","signatory"))
    with cursor(conn) as cur:
        cur.execute("INSERT INTO country_priorities(title,effective,author) VALUES(%s,%s,%s) RETURNING id",
                    (b["title"],b["effective"],user["id"]))
        return 201,dict(id=cur.fetchone()["id"])
