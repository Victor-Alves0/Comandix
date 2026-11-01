#!/usr/bin/env bash
# Roda a bateria de testes. Nunca toca nos dados reais: cada teste usa um banco temporário.
#   ./testar.sh           tudo (API, front-end e navegador)
#   ./testar.sh rapido    só API e front-end (uns 15 segundos)
#   ./testar.sh api | web | e2e | corridas
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p api/static && touch api/static/.gitkeep
[ -d web/node_modules ] || (cd web && npm ci)

api() { echo "== API"; (cd api && go vet ./... && go test -cover ./...); }
web() { echo "== Front-end"; (cd web && npx tsc -b && npx vitest run); }
e2e() {
  echo "== Navegador"
  (cd web && npx playwright install --only-shell chromium && npx playwright test)
  touch api/static/.gitkeep
}
corridas() { echo "== API com detector de corridas"; (cd api && go test -race -count=2 -timeout 10m ./...); }

case "${1:-tudo}" in
  api) api ;;
  web) web ;;
  e2e) e2e ;;
  corridas) corridas ;;
  rapido) api; web ;;
  tudo) api; web; e2e ;;
  *) echo "uso: $0 [tudo|rapido|api|web|e2e|corridas]"; exit 2 ;;
esac
echo "Tudo certo."
