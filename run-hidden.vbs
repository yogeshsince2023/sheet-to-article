' Starts start-runner.bat without a console window and waits for it (so the task shows as Running).
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run """" & dir & "\start-runner.bat""", 0, True
