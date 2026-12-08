@echo off
rem Started by Task Scheduler (through run-hidden.vbs). Restarts the runner 5 minutes after it stops.
cd /d "%~dp0"
if not exist logs mkdir logs
:loop
node runner.js >> logs\console.log 2>&1
timeout /t 300 /nobreak >nul
goto loop
