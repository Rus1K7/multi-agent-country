"""Показ первого диалога в терминале: python -m app.agents.demo [guaranteed]."""
import sys
from datetime import datetime, timezone

from .process import Process

NOTES = {
    "delivered": lambda r: f"{r['sender']} → {r['recipient']}: {r['type']}",
    "rule": lambda r: f"  {r['agency']}, правило {r['rule']}: {r['explanation']}",
    "run": lambda r: (f"  РАСЧЁТ № {r['run_id']}: {' + '.join(r['chosen']) or 'нет набора'}, "
                      f"эффект {r['effect']}"
                      + (" — предварительно, не для утверждения" if r["preliminary"] else "")),
}


def main():
    guaranteed = int(sys.argv[1]) if len(sys.argv) > 1 else 9000
    process = Process("p17", 17, 7, clock=lambda: datetime(2027, 1, 3, 10, tzinfo=timezone.utc))
    shown = 0

    def show(title):
        nonlocal shown
        print(f"\n{title}")
        for row in process.journal[shown:]:
            print(NOTES[row["kind"]](row) if row["kind"] in NOTES else f"  {row['kind']}")
        shown = len(process.journal)
        print(f"  Состояние процесса: {process.status}")

    process.start()
    show("1. Процесс запущен, подтверждения резерва Б нет")
    process.respond("SCIENCE", {
        "revision": 7, "reply_to": process.view("SCIENCE")["tasks"][0],
        "fact": {"evidence_code": "RES-7", "guaranteed": guaranteed, "unit": "patient",
                 "territory": "NG", "valid_until": "2027-12-31T23:59:59Z"}})
    show(f"2. Миннауки вносит подтверждение: {guaranteed}")


if __name__ == "__main__":
    main()
