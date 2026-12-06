@echo off
rem Double-click self-check for the truck scale reader. ASCII only (cmd code pages).
rem It frees the COM port first (stops the autostart task), checks, then starts the task again.
chcp 65001 >nul
echo Stopping the running reader so the COM port is free...
schtasks /End /TN RecycleNaviScale >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-scale-agent.ps1" -StopRunning
timeout /t 3 /nobreak >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-scale-agent.ps1" -Check
set RESULT=%ERRORLEVEL%
schtasks /Run /TN RecycleNaviScale >nul 2>&1
echo.
if %RESULT%==0 (echo RESULT: ALL OK) else (echo RESULT: SOMETHING IS NG - read the lines marked NG above)
echo.
pause
