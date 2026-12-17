@echo off
rem Lucia launcher: installs Electron on first run, then starts Lucia in the tray.
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo First run: installing Lucia's desktop shell...
  call npm.cmd install --no-audit --no-fund
  if errorlevel 1 ( echo npm install failed & pause & exit /b 1 )
  node node_modules\electron\install.js
)
if not exist ".venv\Scripts\python.exe" (
  echo Lucia's voice is not set up yet. Run setup.ps1 for her own voice and free speech commands.
)
set ELECTRON_RUN_AS_NODE=
start "" "node_modules\electron\dist\electron.exe" .
