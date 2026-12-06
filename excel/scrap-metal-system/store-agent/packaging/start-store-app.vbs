' Start the store app without a window (called from the Startup folder at sign-in).
' A second start exits by itself because the local page port is already taken.
Option Explicit
Dim fso, shell, appDir, node, main
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
node = fso.BuildPath(appDir, "node\node.exe")
main = fso.BuildPath(appDir, "store-agent\dist\main.js")
shell.CurrentDirectory = appDir
shell.Run """" & node & """ """ & main & """", 0, False
