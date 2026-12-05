' Launch a PowerShell script with no console window at all.
' Used by the scheduled task: powershell.exe is a console app, so even with
' -WindowStyle Hidden a task launch flashes a black frame. wscript is a GUI
' subsystem host, so nothing appears.
'
' Usage: wscript.exe //nologo run-hidden.vbs "E:\path\to\script.ps1"

Set shell = CreateObject("WScript.Shell")

If WScript.Arguments.Count < 1 Then
  WScript.Quit 1
End If

scriptPath = WScript.Arguments(0)
command = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File """ & scriptPath & """"

' 0 = hidden window, False = do not wait
shell.Run command, 0, False
