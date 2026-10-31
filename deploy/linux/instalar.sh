#!/usr/bin/env bash
# Instala (ou atualiza) o Comandix para o usuário atual, sem sudo:
#   programa em ~/.local/share/comandix, comando em ~/.local/bin/comandix e atalho no menu.
# Os dados (~/.local/share/comandix/dados) nunca são apagados por aqui.
set -euo pipefail
cd "$(dirname "$0")"

if [ "$(id -u)" = 0 ]; then
	echo "Rode sem sudo, com o usuário que vai usar o Comandix: ./instalar.sh" >&2
	exit 1
fi

D="${XDG_DATA_HOME:-$HOME/.local/share}"
APP="$D/comandix"
BIN="$HOME/.local/bin"
CMD="$BIN/comandix"

mkdir -p "$APP/dados" "$BIN" "$D/applications" "$D/icons/hicolor/scalable/apps" "$D/icons/hicolor/512x512/apps"

# Atualização: desliga o que está rodando e liga de novo no fim.
estava=0
if [ -x "$CMD" ] && "$CMD" ligado 2>/dev/null; then
	estava=1
	"$CMD" parar >/dev/null
fi

# Copia ao lado e renomeia: troca o arquivo de uma vez.
install -m 755 comandix-api "$APP/comandix-api.novo" && mv -f "$APP/comandix-api.novo" "$APP/comandix-api"
install -m 755 comandix "$CMD.novo" && mv -f "$CMD.novo" "$CMD"
install -m 644 VERSAO "$APP/VERSAO"
install -m 644 comandix.svg "$D/icons/hicolor/scalable/apps/comandix.svg"
install -m 644 comandix.png "$D/icons/hicolor/512x512/apps/comandix.png"
sed "s|@COMANDIX@|$CMD|g" comandix.desktop >"$D/applications/comandix.desktop"
command -v update-desktop-database >/dev/null && update-desktop-database -q "$D/applications" 2>/dev/null || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t "$D/icons/hicolor" 2>/dev/null || true

# Serviço criado por versão antiga religava mesmo desligado pelo sistema.
UNIDADE="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/comandix.service"
if [ -f "$UNIDADE" ] && grep -q '^Restart=always' "$UNIDADE"; then
	sed -i 's/^Restart=always/Restart=on-failure/' "$UNIDADE"
	systemctl --user daemon-reload 2>/dev/null
fi
[ $estava = 1 ] && "$CMD" iniciar >/dev/null

echo
echo "Comandix $(cat VERSAO) instalado."
echo "  • Abra pelo menu de aplicativos (Comandix) ou rode: comandix"
echo "  • Login inicial: admin / admin123 (troque a senha em Equipe)"
echo "  • Outros comandos: comandix ajuda"
echo "  • Para ligar junto com o computador (opcional): comandix iniciar-sozinho ligar"
case ":$PATH:" in
*":$BIN:"*) ;;
*) echo "  • O terminal ainda não conhece $BIN: saia e entre de novo na sessão (ou use $CMD)." ;;
esac
# Celulares acessam pela porta 8080; se o firewall estiver ativo, ele precisa liberar.
if command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
	echo "  • Firewall ativo: para os celulares acessarem, libere a porta com"
	echo "      sudo firewall-cmd --permanent --add-port=8080/tcp && sudo firewall-cmd --reload"
elif command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
	echo "  • Firewall ativo: para os celulares acessarem, libere a porta com"
	echo "      sudo ufw allow 8080/tcp"
fi
