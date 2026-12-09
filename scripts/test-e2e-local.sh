#!/usr/bin/env bash
# Run the Playwright E2E suite locally against a throwaway PostgreSQL 16
# container, mirroring the CI `e2e` job.
#
#   pnpm test:e2e:local                         # build, migrate, run everything
#   pnpm test:e2e:local e2e/offline-routines.spec.ts   # extra args go to Playwright
#   SKIP_BUILD=1 pnpm test:e2e:local            # reuse existing dist/ output
#   E2E_PG_PORT=55433 pnpm test:e2e:local       # pick another host port
#
# The database lives in tmpfs and the container is removed on exit.
set -euo pipefail

cd "$(dirname "$0")/.."

PORT="${E2E_PG_PORT:-55432}"
CONTAINER="workouts-e2e-pg-$$"
export DATABASE_URL="postgres://workouts:workouts@127.0.0.1:${PORT}/workouts_test"

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

echo "▸ Starting PostgreSQL 16 on 127.0.0.1:${PORT}"
# apparmor=unconfined: some hosts' AppArmor profiles block signals inside
# containers, which hangs the postgres image's entrypoint (gosu / pg_ctl).
docker run -d --rm --name "$CONTAINER" \
  --security-opt apparmor=unconfined \
  --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=workouts \
  -e POSTGRES_PASSWORD=workouts \
  -e POSTGRES_DB=workouts_test \
  -p "127.0.0.1:${PORT}:5432" \
  postgres:16-alpine >/dev/null

for _ in $(seq 1 60); do
  # The entrypoint restarts the server after init, so require the TCP socket.
  if docker exec "$CONTAINER" pg_isready -h 127.0.0.1 -U workouts -d workouts_test >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done
docker exec "$CONTAINER" pg_isready -h 127.0.0.1 -U workouts -d workouts_test >/dev/null

if [[ "${SKIP_BUILD:-}" != "1" ]]; then
  echo "▸ Building"
  pnpm build
fi

echo "▸ Applying migrations"
pnpm db:migrate

echo "▸ Running Playwright"
pnpm exec playwright test "$@"
