"""Собственные проверки по примерам PDF. Сравниваются только указанные поля."""
import argparse
import json
from copy import deepcopy
from pathlib import Path
from app.model.nordgard_model import calculate


def compare(actual, expected, path="result"):
    if type(actual) != type(expected):
        raise AssertionError(f"{path} — неверный тип {type(actual)}")
    if isinstance(expected, dict):
        for k, v in expected.items():
            compare(actual[k], v, f"{path}.{k}")
    elif isinstance(expected, list):
        if len(actual) != len(expected):
            raise AssertionError(f"{path} — другая длина списка")
        for i, v in enumerate(expected):
            compare(actual[i], v, f"{path}[{i}]")
    elif actual != expected:
        raise AssertionError(f"{path} — получено {actual!r}, ожидалось {expected!r}")


def main():
    cases = json.loads(Path(__file__).with_name("demo_cases.json").read_text(encoding="utf-8"))["cases"]
    parser = argparse.ArgumentParser()
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--case", choices=[c["id"] for c in cases])
    parser.add_argument("--stage", choices=["alpha", "cash", "beta"])
    args = parser.parse_args()
    passed = 0
    for case in cases:
        name = case["id"]
        if args.case and args.case != name or args.stage and args.stage != case["stage"]:
            continue
        if args.list:
            print(case["stage"], name)
            continue
        original = deepcopy(case)
        def run():
            return calculate(case["snapshot"], case["scenario_codes"])
        result = run()
        compare(result, case["expected"])
        if result != run() or original != case:
            raise AssertionError(name)
        output = json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False)
        print("OK", name, *(f"{k}={result[k]}" for k in
              ("status", "common_limit", "gap", "selected", "worst_effect") if k in result))
        if args.case:
            print(output)
        passed += 1
    if not args.list:
        if not passed:
            parser.error("Нет примеров с такими параметрами")
        print("Пройдено проверок по PDF —", passed)


if __name__ == "__main__":
    main()
