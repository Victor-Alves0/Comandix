#!/usr/bin/env bash
# Modo desenvolvimento: API Go (:8080) + Vite com recarga instantânea (:5173). Ctrl+C encerra os dois.
set -e
cd "$(dirname "$0")"
mkdir -p api/static && touch api/static/.gitkeep
trap 'kill 0' EXIT
(cd api && go run .) &
(cd web && npm run dev) &
wait
