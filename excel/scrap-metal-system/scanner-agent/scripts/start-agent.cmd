@echo off
rem Desktop double-click starter for the print/scan agent. All logic lives in start-agent.ps1.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-agent.ps1"
