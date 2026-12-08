@echo off
rem Excel demo: the real runner against demo\Content-Requests-DEMO.xlsx.
rem Outputs go to demo\output, runs to demo\runs, log to demo\logs\runner.log.
rem   run-demo.bat          process Queued rows, then exit
rem   run-demo.bat loop     keep watching the workbook (Ctrl+C to stop)
rem   run-demo.bat reset    rebuild a fresh demo workbook first
cd /d "%~dp0"
set "RUNNER_HOME=%~dp0"
if not exist ".env" copy demo.env .env >nul
if /i "%1"=="reset" (
  node make-demo-workbook.js
  if exist runs rmdir /s /q runs
  if exist output rmdir /s /q output
)
if not exist "Content-Requests-DEMO.xlsx" node make-demo-workbook.js
echo Close the workbook in Excel while the runner writes to it (Excel locks open files).
if /i "%1"=="loop" ( node "%~dp0..\runner.js" ) else ( node "%~dp0..\runner.js" --once )
pause
