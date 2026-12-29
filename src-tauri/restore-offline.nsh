; Register the unpackaged desktop app even on silent installs without a
; Start menu shortcut. This must match tauri.offline.conf.json and the notifier.
!define STUDYFLOW_TOAST_KEY "Software\Classes\AppUserModelId\io.github.gaganaweerakoon.studyflowoffline"

; The updater may replace the executable without removing older resources.
; Only remove the three files packaged with 2.1.4. Leave other files alone.
!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\studyflow-relay\relay.cjs"
  Delete "$INSTDIR\studyflow-relay\node.exe"
  Delete "$INSTDIR\studyflow-relay\NOTICES.txt"
  RMDir "$INSTDIR\studyflow-relay"
  WriteRegStr HKCU "${STUDYFLOW_TOAST_KEY}" "DisplayName" "StudyFlow Offline"
  WriteRegDWORD HKCU "${STUDYFLOW_TOAST_KEY}" "ShowInSettings" 1
  ClearErrors
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "${STUDYFLOW_TOAST_KEY}" "DisplayName"
  DeleteRegValue HKCU "${STUDYFLOW_TOAST_KEY}" "ShowInSettings"
  DeleteRegKey /ifempty HKCU "${STUDYFLOW_TOAST_KEY}"
!macroend
