"""Проверка или публикация полной редакции через учётную запись владельца миграций."""
import argparse
from pathlib import Path

from .dao.database import connection
from .dao.state_registry import SOURCE, publish, read, validate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--version", type=int, help="Без номера выполняется только проверка файлов")
    args = parser.parse_args()
    data = read(args.source)
    print("Министерств:", len(validate(data)), "Маршрутов:", len(data["routes"]))
    if args.version is not None:
        with connection() as conn, conn.cursor() as cur:
            number = publish(cur, data, args.version)
        print("Действующая версия:", number)


if __name__ == "__main__":
    main()
