; Removes what the app's first run set up on this machine, so uninstalling leaves nothing behind.
;
; The agents' commands run as a dedicated Windows user behind a firewall filter, both created by
; srt-win the first time a project session starts (see packages/isolation/src/windows.ts). The
; default uninstaller only deletes the app's files, so this hook asks srt-win to remove the rest.
;
; An update runs the old uninstaller too, and the new version still needs the sandbox, so nothing is
; removed then. Failing here never stops the uninstall: a declined UAC prompt or a missing sandbox
; leaves the app removed and the sandbox in place, and running `srt-win.exe uninstall` finishes it.

!macro customUnInstall
  ${ifNot} ${isUpdated}
    StrCpy $0 "$INSTDIR\resources\server\node_modules\@anthropic-ai\sandbox-runtime\vendor\srt-win\x64\srt-win.exe"
    ${if} ${FileExists} "$0"
      ; Takes back the read access it was given on the user's profile, then removes the account and
      ; the firewall filter, which asks for administrator approval once.
      nsExec::Exec '"$0" --srt-win profile forget --json'
      Pop $1
      nsExec::Exec '"$0" --srt-win uninstall'
      Pop $1
    ${endIf}
  ${endIf}
!macroend
