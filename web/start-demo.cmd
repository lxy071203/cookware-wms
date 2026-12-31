@echo off
setlocal
cd /d "%~dp0"
if defined WMS_NODE_DIR set "PATH=%WMS_NODE_DIR%;%PATH%"
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)" >nul 2>&1
if errorlevel 1 if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "PATH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin;%PATH%"
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)" >nul 2>&1
if errorlevel 1 (
  echo Node.js 24 or newer is required. Set WMS_NODE_DIR to the Node.js folder and try again.
  goto failed
)
set "WMS_ORIGIN="
set "WMS_PORT=5186"
set "WMS_DATA_DIR=%CD%\.data"
if not exist "node_modules\vite\bin\vite.js" (
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto failed
)
if not exist "dist\licenses\THIRD_PARTY_NOTICES.txt" (
  node node_modules\vue-tsc\bin\vue-tsc.js --noEmit
  if errorlevel 1 goto failed
  node node_modules\vite\bin\vite.js build
  if errorlevel 1 goto failed
  node scripts\notices.mjs
  if errorlevel 1 goto failed
)
echo Open http://127.0.0.1:5186/ in a desktop browser. Press Ctrl+C to stop.
node server\index.mjs --demo
if errorlevel 1 goto failed
exit /b 0
:failed
echo Could not start the demo. Check the errors above and whether the demo is already running.
pause
exit /b 1
