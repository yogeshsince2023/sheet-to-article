@echo off
setlocal
rem Sheet-to-Article: one-click install on the client PC.
rem Run from the unzipped folder, ideally C:\SheetToArticle
cd /d "%~dp0"
title Sheet-to-Article Runner setup
echo.
echo === Sheet-to-Article setup ===
echo.

rem 1. Node 18+
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from nodejs.org, then run setup.bat again.
  start "" https://nodejs.org/
  pause
  exit /b 1
)
node -e "process.exit(+process.versions.node.split('.')[0] >= 18 ? 0 : 1)"
if errorlevel 1 (
  echo Node.js is older than 18. Install the LTS version from nodejs.org, then run setup.bat again.
  start "" https://nodejs.org/
  pause
  exit /b 1
)
echo [1/8] Node.js OK

rem 2. Claude Code, signed in
where claude >nul 2>nul
if errorlevel 1 (
  echo [2/8] Installing Claude Code...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"
  set "PATH=%USERPROFILE%\.local\bin;%PATH%"
)
where claude >nul 2>nul
if errorlevel 1 (
  echo Claude Code could not be installed. Close this window, open a new one and run setup.bat again.
  pause
  exit /b 1
)
rem Newer models need a recent Claude Code.
call claude update
echo.
echo [2/8] Claude Code will open now. Sign in with the Claude account if asked,
echo       then type /exit and press Enter to come back here.
pause
call claude
echo [2/8] Claude Code OK

rem 3. The skill (with the HEADLESS rule)
if exist "%~dp0skill\SKILL.md" (
  xcopy /E /I /Y /Q "%~dp0skill" "%USERPROFILE%\.claude\skills\article-pipeline" >nul
  echo [3/8] Skill copied to %USERPROFILE%\.claude\skills\article-pipeline
) else (
  echo [3/8] No skill folder in this package; keeping the installed skill.
)

rem 4. npm install
echo [4/8] Installing runner packages...
call npm install --no-audit --no-fund --omit=dev
if errorlevel 1 ( echo npm install failed. & pause & exit /b 1 )

rem 5. .env
if not exist ".env" (
  node setup-env.js
  if errorlevel 1 ( pause & exit /b 1 )
) else (
  echo [5/8] .env already exists; keeping it. Delete it and rerun setup.bat to enter new values.
)

rem 6. Google sign-in
if not exist "credentials.json" (
  echo.
  echo [6/8] credentials.json is missing. Put the OAuth "Desktop app" client file from
  echo       Google Cloud into %~dp0 as credentials.json, then press a key.
  pause
)
if not exist "credentials.json" ( echo credentials.json still missing. & pause & exit /b 1 )
echo [6/8] Google sign-in: a browser opens. Sign in with the Google account that owns the sheet.
node runner.js --login
if errorlevel 1 ( echo Google sign-in failed. & pause & exit /b 1 )

rem 7. Task Scheduler job + no sleep on power
echo [7/8] Creating the Task Scheduler job "Sheet-to-Article Runner"...
node install-task.js
if errorlevel 1 ( pause & exit /b 1 )
powercfg /change standby-timeout-ac 0 >nul 2>nul
echo       Sleep on mains power turned off.

rem 8. Check
echo [8/8] Checking the sheet, Drive folder and Claude...
node runner.js --check
if errorlevel 1 (
  echo.
  echo Check failed. Fix the FAIL lines, then run:  node runner.js --check
  pause
  exit /b 1
)
schtasks /Run /TN "Sheet-to-Article Runner" >nul
echo.
echo Setup done. The runner is running and starts at every log on.
echo Fill a row, set Status to Queued. Log: %~dp0logs\runner.log
pause
