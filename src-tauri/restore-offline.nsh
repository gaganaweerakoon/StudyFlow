; The updater may replace the executable without removing older resources.
; Only remove the three files packaged with 2.1.4. Leave other files alone.
!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\studyflow-relay\relay.cjs"
  Delete "$INSTDIR\studyflow-relay\node.exe"
  Delete "$INSTDIR\studyflow-relay\NOTICES.txt"
  RMDir "$INSTDIR\studyflow-relay"
  ClearErrors
!macroend
