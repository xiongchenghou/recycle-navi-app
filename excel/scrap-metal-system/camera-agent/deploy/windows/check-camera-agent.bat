@echo off
rem Double-click self-check for the camera agent. ASCII only (cmd code pages).
rem The running agent can stay up: the check uses no port and takes no relay command.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-camera-agent.ps1" -Check
set RESULT=%ERRORLEVEL%
echo.
if %RESULT%==0 (echo RESULT: ALL OK) else (echo RESULT: SOMETHING IS NG - read the lines marked NG above)
echo.
pause
