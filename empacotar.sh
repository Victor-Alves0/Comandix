#!/usr/bin/env bash
# Gera os instaladores do Comandix: dist/Comandix-instalar-linux-<arquitetura>.run e dist/Comandix-instalar-windows.exe
# É um arquivo só. No outro computador: sh Comandix-instalar-linux-amd64.run
#   ./empacotar.sh            → Linux amd64 (PC comum), Linux arm64 (Raspberry Pi e afins) e Windows
#   ./empacotar.sh windows    → só o Windows (precisa do makensis: apt install nsis)
#   ./empacotar.sh amd64      → só uma arquitetura
set -euo pipefail
cd "$(dirname "$0")"

ARQS=("${@:-amd64 arm64 windows}")
read -ra ARQS <<<"${ARQS[*]}"
# O GitHub Actions informa a versão da release; aqui, usa a data e o commit.
if [ -z "${VERSAO:-}" ]; then
	VERSAO="$(date +%Y.%m.%d)-$(git rev-parse --short HEAD)"
	git diff --quiet HEAD -- api web deploy || VERSAO="$VERSAO+alterado"
fi

[ -d web/node_modules ] || (cd web && npm ci)
(cd web && npm run build)
touch api/static/.gitkeep

rm -rf dist && mkdir -p dist
for arq in "${ARQS[@]}"; do
	if [ "$arq" = windows ]; then
		pasta="dist/montagem-windows"
		mkdir -p "$pasta"
		(cd api && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w -H=windowsgui" -o "../$pasta/comandix.exe" .)
		cp deploy/windows/comandix.nsi deploy/windows/comandix.ico "$pasta/"
		echo "$VERSAO" >"$pasta/VERSAO.txt"
		(cd "$pasta" && makensis -V2 -DVERSAO="$VERSAO" -DSAIDA="../Comandix-instalar-windows.exe" comandix.nsi)
		rm -rf "$pasta"
		continue
	fi
	pasta="dist/montagem-$arq/comandix"
	mkdir -p "$pasta"
	(cd api && CGO_ENABLED=0 GOOS=linux GOARCH="$arq" go build -trimpath -ldflags="-s -w" -o "../$pasta/comandix-api" .)
	cp deploy/linux/comandix deploy/linux/instalar.sh deploy/linux/comandix.desktop "$pasta/"
	cp web/public/icons/icon.svg "$pasta/comandix.svg"
	cp web/public/icons/icon-512.png "$pasta/comandix.png"
	echo "$VERSAO" >"$pasta/VERSAO"

	saida="dist/Comandix-instalar-linux-$arq.run"
	case "$arq" in amd64) maquina="x86_64" ;; arm64) maquina="aarch64" ;; *) maquina="$arq" ;; esac
	cat >"$saida" <<CAB
#!/bin/sh
# Instalador do Comandix $VERSAO (Linux $arq). Rode com: sh $(basename "$saida")
# Para só extrair os arquivos: sh $(basename "$saida") --extrair PASTA
set -e
if [ "\$(uname -m)" != "$maquina" ]; then
	echo "Este instalador é para $maquina, e este computador é \$(uname -m). Use o instalador certo." >&2
	exit 1
fi
LINHA=\$(awk '/^__PACOTE__\$/ { print NR + 1; exit }' "\$0")
if [ "\${1:-}" = "--extrair" ]; then
	mkdir -p "\${2:-.}" && tail -n +"\$LINHA" "\$0" | tar xz -C "\${2:-.}"
	echo "Arquivos em \${2:-.}/comandix"
	exit 0
fi
TMP=\$(mktemp -d)
trap 'rm -rf "\$TMP"' EXIT
tail -n +"\$LINHA" "\$0" | tar xz -C "\$TMP"
bash "\$TMP/comandix/instalar.sh"
exit 0
__PACOTE__
CAB
	tar czf - -C "dist/montagem-$arq" comandix >>"$saida"
	chmod +x "$saida"
	rm -rf "dist/montagem-$arq"
	echo "pronto: $saida ($(du -h "$saida" | cut -f1))"
done
