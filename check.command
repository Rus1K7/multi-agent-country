#!/bin/bash
# Независимый стенд со своим одноразовым томом. Рабочий проект country211 не затрагивается.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/usr/local/bin:/opt/homebrew/bin:$HOME/.docker/bin:$PATH"
project="countrycheck$(date +%Y%m%d%H%M%S)$$"
export FRONTEND_PORT=15173 POSTGRES_PORT=15433 BACKEND_PORT=18000 DEMO_SEATS=1
export DEMO_PASSWORD=nordgard
test_compose() { docker compose -p "$project" "$@"; }
finish_check() { test_compose down --volumes; }
docker compose version
docker info >/dev/null
trap finish_check EXIT
test_compose up -d --build frontend
test_compose ps -a
test_compose exec -T db postgres --version
test_compose run --rm --no-deps tests python -u /repo/tools/check_stand.py | tee "$project.log"
echo "Готово. Журнал измерений сохранён в $project.log."
if [[ "${CHECK_BROWSER:-0}" == 1 ]]; then
  export CHECK_ORIGIN=http://127.0.0.1:15173
  python3 tools/check_screen.py | tee -a "$project.log"
fi
