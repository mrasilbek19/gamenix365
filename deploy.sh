#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

docker compose config --quiet
docker compose up -d --no-deps --force-recreate "$@"
