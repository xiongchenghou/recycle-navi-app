@echo off
rem Re-launches elevated, then enables the logon task. All logic lives in enable-autostart.ps1.
powershell.exe -NoProfile -Command "Start-Process powershell.exe -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File \"%~dp0enable-autostart.ps1\"'"
