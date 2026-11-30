!macro NSIS_HOOK_PREINSTALL
  nsExec::ExecToStack 'taskkill /F /IM aria2c.exe /T'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'taskkill /F /IM aria2c-x86_64-pc-windows-msvc.exe /T'
  Pop $0
  Pop $1
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::ExecToStack 'taskkill /F /IM aria2c.exe /T'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'taskkill /F /IM aria2c-x86_64-pc-windows-msvc.exe /T'
  Pop $0
  Pop $1
!macroend
