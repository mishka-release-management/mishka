#!/usr/bin/env bash
# Runs the built image as a user would, with throwaway values only: it serves /healthz within
# 10 seconds, stops cleanly on SIGTERM, and refuses to start without a secret.
#   scripts/smoke-container.sh <image>
set -euo pipefail

image=${1:?usage: smoke-container.sh <image>}
name="mishka-smoke-$$"
trap 'docker rm --force "$name" "$name-missing" >/dev/null 2>&1 || true' EXIT

fail() {
  echo "$1" >&2
  docker logs "$name" >&2 || true
  exit 1
}

# A key made for this run. The App ID is of no App, and GitHub is pointed at the container
# itself, so that nothing leaves it.
MISHKA_PRIVATE_KEY=$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 2>/dev/null)
export MISHKA_PRIVATE_KEY
args=(--add-host api.github.com:127.0.0.1 -e MISHKA_APP_ID=1 -e MISHKA_PRIVATE_KEY)

deadline=$((SECONDS + 10))
docker run --detach --name "$name" "${args[@]}" -e MISHKA_WEBHOOK_SECRET=throwaway-value \
  --health-interval=1s --publish 127.0.0.1::3000 "$image" >/dev/null
address=$(docker port "$name" 3000/tcp | head -n 1)
until curl --silent --fail --max-time 2 "http://$address/healthz" >/dev/null; do
  ((SECONDS < deadline)) || fail '/healthz did not return 200 within 10 seconds'
  sleep 0.5
done
echo 'ok: /healthz returned 200 within 10 seconds'

deadline=$((SECONDS + 15))
until [[ $(docker inspect --format '{{.State.Health.Status}}' "$name") == healthy ]]; do
  ((SECONDS < deadline)) || fail 'the HEALTHCHECK did not pass'
  sleep 0.5
done
echo 'ok: the HEALTHCHECK passed'

# With the 10 seconds Docker waits by default, which the default drain time fits in.
docker stop "$name" >/dev/null
status=$(docker inspect --format '{{.State.ExitCode}}' "$name")
[[ $status == 0 ]] || fail "SIGTERM: expected exit 0, got $status"
echo 'ok: SIGTERM ended it with exit 0'

status=0
output=$(timeout 30 docker run --name "$name-missing" "${args[@]}" "$image" 2>&1) || status=$?
[[ $status == 1 ]] || fail "without MISHKA_WEBHOOK_SECRET: expected exit 1, got $status: $output"
[[ $output == *MISHKA_WEBHOOK_SECRET* ]] || fail "the error does not name the variable: $output"
echo 'ok: without MISHKA_WEBHOOK_SECRET it exits 1 and names it'
