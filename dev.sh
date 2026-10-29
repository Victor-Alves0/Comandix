#!/usr/bin/env bash
# Sobe a API Go (:8080) e o Next em modo dev (:3000). Ctrl+C encerra os dois.
set -e
cd "$(dirname "$0")"
trap 'kill 0' EXIT
(cd api && go run .) &
(cd web && npm run dev -- -H 0.0.0.0) &
wait
