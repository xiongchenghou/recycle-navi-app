@echo off
rem Re-launches elevated, then hides the agent console window. All logic lives in hide-agent-window.ps1.
powershell.exe -NoProfile -Command "Start-Process powershell.exe -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File \"%~dp0hide-agent-window.ps1\"'"
