#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/usr/local/bin:/opt/homebrew/bin:$HOME/.docker/bin:$PATH"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  echo 'Для запуска нужен Docker Desktop с Compose v2.' >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  if [[ "$(uname -s)" == Darwin ]]; then
    echo 'Запускаю Docker Desktop. Ожидаю готовности до двух минут.'
    open -a Docker
    for i in {1..60}; do docker info >/dev/null 2>&1 && break; sleep 2; done
  fi
  docker info >/dev/null 2>&1 || { echo 'Запустите Docker и повторите команду.' >&2; exit 1; }
fi
country_compose() { docker compose -p country211 "$@"; }
country_compose up -d --build frontend
mapping="$(country_compose port frontend 80)"
port="${mapping##*:}"
[[ "$port" =~ ^[0-9]+$ ]] || { echo 'Не удалось определить порт интерфейса.' >&2; exit 1; }
url="http://127.0.0.1:$port"
for i in {1..40}; do
  if curl -fsS --max-time 3 "$url/api/health" 2>/dev/null | grep -Eq '"db"[[:space:]]*:[[:space:]]*"ok"' &&
     curl -fsS --max-time 3 "$url/" >/dev/null &&
     curl -fsS --max-time 3 "$url/api/v2/seats" >/dev/null; then
    echo "Государство работает. Откройте $url/#/state"
    echo 'Учебные логины для показа — org_digital, org_energy и minfin. Пароль по умолчанию — nordgard.'
    if [[ "$(uname -s)" == Darwin ]]; then open "$url/#/state"; fi
    exit 0
  fi
  sleep 2
done
country_compose ps -a
echo 'Стенд не прошёл проверку. Для диагностики выполните docker compose -p country211 logs --tail=80' >&2
exit 1
