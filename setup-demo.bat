@echo off
setlocal
rem Excel demo setup for a tester: no Google account needed.
rem Checks Node and Claude Code, installs the skill and packages, builds the demo workbook, runs the check.
cd /d "%~dp0"
title Sheet-to-Article Runner - Excel demo setup
echo.
echo === Sheet-to-Article Runner: Excel demo setup ===
echo.

where node >nul 2>nul
if errorlevel 1 ( echo Install Node.js LTS from nodejs.org, then run this again. & start "" https://nodejs.org/ & pause & exit /b 1 )
node -e "process.exit(+process.versions.node.split('.')[0] >= 18 ? 0 : 1)"
if errorlevel 1 ( echo Node.js must be 18 or newer. Install the LTS version from nodejs.org. & pause & exit /b 1 )
echo [1/5] Node.js OK

where claude >nul 2>nul
if errorlevel 1 (
  echo [2/5] Installing Claude Code...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"
  set "PATH=%USERPROFILE%\.local\bin;%PATH%"
)
where claude >nul 2>nul
if errorlevel 1 ( echo Claude Code could not be installed. Open a new window and run this again. & pause & exit /b 1 )
call claude update
echo.
echo [2/5] Claude Code opens now. Sign in with your Claude account if asked, then type /exit and press Enter.
pause
call claude

xcopy /E /I /Y /Q "%~dp0skill\article-pipeline" "%USERPROFILE%\.claude\skills\article-pipeline" >nul
echo [3/5] Skill installed to %USERPROFILE%\.claude\skills\article-pipeline

echo [4/5] Installing packages...
call npm install --no-audit --no-fund --omit=dev
if errorlevel 1 ( echo npm install failed. & pause & exit /b 1 )

echo [5/5] Building the demo workbook and checking everything...
cd demo
if not exist ".env" copy demo.env .env >nul
if not exist "Content-Requests-DEMO.xlsx" node make-demo-workbook.js
set "RUNNER_HOME=%~dp0demo\"
node "%~dp0runner.js" --check
if errorlevel 1 ( echo Check failed: see the FAIL lines above. & pause & exit /b 1 )
echo.
echo Ready. Next: run demo\run-demo.bat  (writes one real article, about 20-40 minutes)
pause
