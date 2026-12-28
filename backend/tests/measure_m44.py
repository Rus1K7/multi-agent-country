"""M44 (§28): из backend запустить python -m tests.measure_m44 --log m44.jsonl.

Два сеанса через FastAPI TestClient и настоящий фоновый Worker. Тестовая БД
создаётся на том же сервере PostgreSQL и удаляется по окончании. В pytest
замер не входит. Порог 3 с служит ориентиром, итоговый код зависит от ошибок.
"""
import argparse
import ctypes
import json
import math
import os
import platform
import sys
import time
import uuid
from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.dao import knowledge_dao, processes_dao
from app.dao.database import connection
from app.dao.migrations import migrate
from app.main import app
from app.services import auth_service, catalog_service, process_service
from tests.conftest import temporary_database

POLL_SECONDS = 0.06
SCENARIOS = ["S0", "S1", "S2", "S3"]


def _memory_gib():
    if os.name == "nt":
        kb = ctypes.c_ulonglong()
        if ctypes.windll.kernel32.GetPhysicallyInstalledSystemMemory(ctypes.byref(kb)):
            return round(kb.value / 2**20, 1)
    elif "SC_PHYS_PAGES" in os.sysconf_names:
        return round(os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") / 2**30, 1)
    return None


def _require(ok, message):
    if not ok:
        raise RuntimeError(message)


class Session:
    def __init__(self, client, login, password):
        self.client, self.headers = client, {}
        token = self.post("/sessions", {"login": login, "password": password}, 201)["token"]
        self.headers["Authorization"] = f"Bearer {token}"

    def post(self, url, data, expected=202):
        headers = {**self.headers, "Idempotency-Key": uuid.uuid4().hex}
        response = self.client.post("/api/v2" + url, json=data, headers=headers)
        _require(response.status_code == expected, f"POST {url} HTTP {response.status_code}")
        return response.json()

    def get(self, url):
        response = self.client.get("/api/v2" + url, headers=self.headers)
        _require(response.status_code == 200, f"GET {url} HTTP {response.status_code}")
        return response.json()

    def wait(self, url, status):
        until = time.perf_counter() + 30
        while time.perf_counter() < until:
            time.sleep(POLL_SECONDS)
            view = self.get(url)
            if not view["busy"]:
                _require(view["status"] == status, f"{url} expected {status}, got {view['status']}")
                return view["runs"]
        raise RuntimeError(f"{url} timeout")


@contextmanager
def _worker():
    worker = process_service.Worker()
    worker.start()
    try:
        yield
    finally:
        worker.stop()
        _require(not worker.is_alive(), "worker did not stop")


def _interrupt(pid):
    """Взять задание и завершить попытку без записи результата. Ускорить истечение аренды."""
    with connection() as conn:
        lost = processes_dao.take(conn)
    _require(lost and lost["process_id"] == int(pid[1:]) and lost["attempts"] == 1, "wrong delivery")
    _require(not process_service.process_one(), "out-of-order processing")
    with connection() as conn, conn.cursor() as cur:
        cur.execute("UPDATE deliveries SET lease_until = now() - interval '1 second' WHERE id = %s",
                    (lost["id"],))


def _cycle(finance, science, knowledge, *, restart=False):
    plan = finance.post("/plans", {}, 201)["id"]
    start = time.perf_counter()
    pid = finance.post(f"/plans/{plan}/processes", {
        "revision": 1, "profile": "expanded_v2", "scenario_codes": SCENARIOS,
        "knowledge_version": knowledge})["process_id"]
    url = f"/processes/{pid}"
    if restart:
        _interrupt(pid)
        start = time.perf_counter()
    with _worker() if restart else nullcontext():
        first, = finance.wait(url, "waiting")
        initial = time.perf_counter() - start
        _require((first["chosen"], first["effect"], first["preliminary"]) == (["A"], "10.00", True),
                 "incorrect initial selection")
        task, = science.get(url)["tasks"]
        _require(task["type"] == "guarantee.request" and task["minimum"] == 9000, "wrong task")
        start = time.perf_counter()
        science.post(url + "/responses", {
            "revision": 1, "reply_to": task["request_id"],
            "fact": {"guaranteed": 9000, "unit": "patient", "territory": "NG",
                     "valid_until": "2027-12-31T23:59:59Z", "evidence_code": "RES-7"}})
        saved, final = finance.wait(url, "review")
        repeat = time.perf_counter() - start
        _require(first == saved and first["run_id"] != final["run_id"], "lost history")
        _require((final["chosen"], final["effect"], final["preliminary"]) == (["B", "D"], "17.50", False),
                 "incorrect final selection")
        _require(not science.get(url)["tasks"], "answered task still open")
        if restart:
            with connection() as conn, conn.cursor() as cur:
                cur.execute("SELECT status, attempts FROM deliveries WHERE process_id = %s ORDER BY id",
                            (int(pid[1:]),))
                rows = cur.fetchall()
            _require(rows == [("done", 2)] + [("done", 1)] * (len(rows) - 1), "duplicate delivery")
    return {"process": pid, "run_ids": [first["run_id"], final["run_id"]],
            "initial_ms": round(initial * 1000, 3), "response_ms": round(repeat * 1000, 3),
            "total_ms": round((initial + repeat) * 1000, 3)}


def measure(count, log):
    def record(**row):
        print(json.dumps(row, ensure_ascii=False), file=log, flush=True)

    timings, errors = [], 0
    with temporary_database():
        migrate()
        password = uuid.uuid4().hex
        auth_service.ensure_demo_users(password)
        client = TestClient(app)
        try:
            finance = Session(client, "minfin", password)
            science = Session(client, "minnauki", password)
            with connection() as conn, conn.cursor() as cur:
                knowledge = knowledge_dao.latest(conn)
                cur.execute("SHOW server_version")
                pg = cur.fetchone()[0]
            indicators = len(catalog_service.PASSPORTS)
            _require(indicators == 80, "incorrect catalog size")
            record(kind="configuration", utc=datetime.now(timezone.utc).isoformat(),
                   os=platform.platform(), cpu=platform.processor(), cores=os.cpu_count(),
                   ram_gib=_memory_gib(), python=platform.python_version(), postgres=pg,
                   sessions=["FINANCE", "SCIENCE"], projects=4, scenarios=SCENARIOS,
                   indicators=indicators, knowledge=knowledge, cycles=count, poll_ms=POLL_SECONDS * 1000,
                   method="TestClient POST to visible GET, one background worker, nearest-rank p95")

            def cycle(index, restart=False):
                nonlocal errors
                try:
                    row = _cycle(finance, science, knowledge, restart=restart)
                    record(kind="restart" if restart else "cycle", index=index, **row)
                    if not restart:
                        timings.append(row)
                except Exception as exc:
                    errors += 1
                    record(kind="error", index=index, restart=restart, error=type(exc).__name__,
                           detail=str(exc) if type(exc) is RuntimeError else None)

            with _worker():
                for i in range(1, count + 1):
                    cycle(i)
            cycle(count + 1, restart=True)
        finally:
            client.close()

    p95 = {key: sorted(t[key] for t in timings)[math.ceil(len(timings) * 0.95) - 1]
           for key in ("initial_ms", "response_ms", "total_ms")} if timings else {}
    record(kind="summary", completed=len(timings), errors=errors,
           p95=p95, total_within_3s=sum(t["total_ms"] <= 3000 for t in timings))
    return int(bool(errors))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=30)
    parser.add_argument("--log", type=Path, help="Новый файл JSONL. По умолчанию вывод в терминал.")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs должно быть положительным")
    with args.log.open("x", encoding="utf-8") if args.log else nullcontext(sys.stdout) as log:
        return measure(args.runs, log)


if __name__ == "__main__":
    raise SystemExit(main())
