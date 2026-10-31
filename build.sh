#!/usr/bin/env bash
# Gera o executável final com o frontend embutido: ./api/comandix-api (Linux) e, se pedir, comandix-api.exe (Windows).
set -e
cd "$(dirname "$0")"
# Clone novo: instala as dependências do frontend na primeira vez.
[ -d web/node_modules ] || (cd web && npm ci)
(cd web && npm run build)
touch api/static/.gitkeep
cd api
CGO_ENABLED=0 go build -ldflags="-s -w" -o comandix-api .
echo "pronto: api/comandix-api"
if [ "$1" = "windows" ]; then
  CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -ldflags="-s -w -H=windowsgui" -o comandix-api.exe .
  echo "pronto: api/comandix-api.exe"
fi
