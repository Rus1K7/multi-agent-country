"""Две палаты рассматривают одну редакцию. Сводное решение формируется один раз."""
from ..dao import processes_dao as dao
from ..dao.database import cursor, snapshot
from . import approval_service as approval
from .state_service import require

CHAMBERS = ("DUMA", "SENATE")
PROFILES = ("state_v1","transport_v1")


def reviews(conn, run_id):
    with cursor(conn) as cur:
        cur.execute("""SELECT chamber,revision,verdict,reason,created_at FROM chamber_reviews
                     WHERE run_id=%s ORDER BY created_at,chamber""",(run_id,))
        return cur.fetchall()


def get(user, run_id=None):
    require(user["agency"] in CHAMBERS+approval.READERS)
    with snapshot(user) as conn,cursor(conn) as cur:
        cur.execute("""SELECT r.id run_id,p.id,p.revision,p.status,r.run->'chosen' chosen,r.run->>'effect' effect
           FROM processes p JOIN process_runs r ON r.process_id=p.id
           WHERE p.config->'setup'->>'profile'=ANY(%s) AND
             (p.status='government_approved' OR EXISTS(SELECT FROM chamber_reviews cr WHERE cr.run_id=r.id))
             AND (%s <> 'SENATE' OR EXISTS (
                 SELECT FROM chamber_reviews d WHERE d.run_id=r.id AND d.revision=p.revision
                 AND d.chamber='DUMA' AND d.verdict='approved'))
             AND r.number=(SELECT max(number) FROM process_runs WHERE process_id=p.id)
             AND (%s::bigint IS NULL OR r.id=%s) ORDER BY r.id DESC""",(list(PROFILES),user["agency"],run_id,run_id))
        result=[]
        for row in cur.fetchall():
            done=reviews(conn,row["run_id"])
            wanted=CHAMBERS[len(done)] if row["status"]=="government_approved" and len(done)<2 else None
            result.append({**row,"process_id":dao.public_id(row["id"]),"reviews":done,"next":wanted,
                           "can_decide":user["agency"]==wanted and user["role"]=="signatory"})
        if run_id is not None:
            require(result,404,"Рассмотрение не найдено.")
            return result[0]
        return {"items":result}


def decide(conn,user,run_id,body):
    agency=user["agency"]
    require(agency in CHAMBERS and user["role"]=="signatory")
    number=approval._process_of(conn,run_id)
    process=dao.load(conn,number,lock=True)
    require(process.setup["profile"] in PROFILES and process.revision==body["revision"],409,"Другая редакция.")
    approval._check_turn(conn,approval.STEPS[2],process,number,run_id,approval.decisions(conn,number))
    done=reviews(conn,run_id)
    require(len(done)<2 and CHAMBERS[len(done)]==agency,409,"Нарушена очередь палат.")
    verdict=body["verdict"]
    reason=(body.get("reason") or "").strip()
    require(verdict=="approved" or len(reason)>=3,422,"Укажите причину возврата.")
    with conn.cursor() as cur:
        cur.execute("INSERT INTO chamber_reviews(run_id,process_id,revision,chamber,verdict,reason,author) "
                    "VALUES(%s,%s,%s,%s,%s,%s,%s)",(run_id,number,process.revision,agency,verdict,reason or None,user["id"]))
        final = verdict=="returned" or agency=="SENATE"
        if final:
            cur.execute("""INSERT INTO decisions(process_id,run_id,step,verdict,reason,checks,author_id)
                           VALUES(%s,%s,'parliament',%s,%s,'[]',%s)""",(number,run_id,verdict,reason or None,user["id"]))
        status=("returned" if verdict=="returned" else "limits_approved") if final else "government_approved"
        process.decide(status,reason or None,agency=agency,step=agency.lower(),verdict=verdict,
                       run_id=process.runs[-1]["run_id"])
        dao.save(conn,process)
    return 201,dict(chamber=agency,status=status,verdict=verdict)
