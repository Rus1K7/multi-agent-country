"""Сверка 155 примеров презентации с текущим расчётом. Запуск из корня проекта."""
import json
from pathlib import Path
import runpy

root = Path(__file__).resolve().parents[1]
html = (root / "frontend/public/defense.html").read_text(encoding="utf-8")
matrix, _ = json.JSONDecoder().raw_decode(html.split("const matrix=", 1)[1])
demo = runpy.run_path(str(root / "defense/run_demo.py"))
assert len(matrix) == len(demo["cases"]) == 5
for (title, options), rows in zip(demo["cases"], matrix):
    assert len(rows) == 31
    for hours, expected in enumerate(rows, start=120):
        process = demo["scenario"](hours=hours, **options)
        run = process.runs[-1]
        legal = [v for v in run["details"]["variants"] if v["feasible"]]
        actual = ["Нет плана", None, None, None, None, None, 0]
        if legal:
            v = next(item for item in legal if item["projects"] == run["chosen"])
            service = v["service"]
            actual = [
                demo["label"](run["chosen"]), str(run["effect"]), str(v["cost"]),
                int(v["required_hours"]), str(service["education"]["forecast"]),
                str(service["jobs"]["forecast"]), len(legal),
            ]
        assert actual == expected, (title, hours, actual, expected)
print("Все 155 расчётов совпали с презентацией.")
