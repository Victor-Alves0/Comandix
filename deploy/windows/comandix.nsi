; Instalador do Comandix para Windows. Instala só para o usuário atual: não precisa de administrador.
; Gerado pelo empacotar.sh: makensis -DVERSAO=... -DSAIDA=... comandix.nsi
Unicode true
!include "MUI2.nsh"

Name "Comandix"
OutFile "${SAIDA}"
InstallDir "$LOCALAPPDATA\Programs\Comandix"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\Comandix"
!define MUI_ICON "comandix.ico"
!define MUI_UNICON "comandix.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\comandix.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o Comandix"

!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Section "Comandix" SecApp
  SectionIn RO
  ; Atualizando: desliga o que está rodando para poder trocar o programa. Os dados não são tocados.
  IfFileExists "$INSTDIR\comandix.exe" 0 +2
    ExecWait '"$INSTDIR\comandix.exe" --parar'
  SetOutPath "$INSTDIR"
  File "comandix.exe"
  File "VERSAO.txt"
  WriteUninstaller "$INSTDIR\desinstalar.exe"
  CreateDirectory "$SMPROGRAMS\Comandix"
  CreateShortCut "$SMPROGRAMS\Comandix\Comandix.lnk" "$INSTDIR\comandix.exe"
  CreateShortCut "$SMPROGRAMS\Comandix\Parar Comandix.lnk" "$INSTDIR\comandix.exe" "--parar"
  CreateShortCut "$SMPROGRAMS\Comandix\Endereço para os celulares.lnk" "$INSTDIR\comandix.exe" "--enderecos"
  WriteRegStr HKCU "${UNINST}" "DisplayName" "Comandix"
  WriteRegStr HKCU "${UNINST}" "DisplayVersion" "${VERSAO}"
  WriteRegStr HKCU "${UNINST}" "DisplayIcon" "$INSTDIR\comandix.exe"
  WriteRegStr HKCU "${UNINST}" "Publisher" "Comandix"
  WriteRegStr HKCU "${UNINST}" "UninstallString" '"$INSTDIR\desinstalar.exe"'
  WriteRegDWORD HKCU "${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST}" "NoRepair" 1
SectionEnd

Section /o "Atalho na área de trabalho" SecDesktop
  CreateShortCut "$DESKTOP\Comandix.lnk" "$INSTDIR\comandix.exe"
SectionEnd

Section /o "Ligar junto com o Windows" SecStartup
  CreateShortCut "$SMSTARTUP\Comandix.lnk" "$INSTDIR\comandix.exe" "--servidor"
SectionEnd

Section "Uninstall"
  ExecWait '"$INSTDIR\comandix.exe" --parar'
  Delete "$INSTDIR\comandix.exe"
  Delete "$INSTDIR\VERSAO.txt"
  Delete "$INSTDIR\desinstalar.exe"
  RMDir "$INSTDIR"
  Delete "$SMSTARTUP\Comandix.lnk"
  Delete "$DESKTOP\Comandix.lnk"
  RMDir /r "$SMPROGRAMS\Comandix"
  DeleteRegKey HKCU "${UNINST}"
  ; Os dados (%LOCALAPPDATA%\Comandix\dados) ficam: restaurantes não perdem nada por desinstalar.
SectionEnd
