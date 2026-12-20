@echo off
rem Double-click this file to start PowerPay. Close the window to stop it.
title PowerPay
cd /d "%~dp0"

if not exist .env (
  echo The .env file is missing. Copy .env.example to .env and put the eb_app password in it.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing packages ^(first time only^)...
  call npm install
  if errorlevel 1 ( pause ^& exit /b 1 )
)

sc query MySQL80 | "%SystemRoot%\System32\find.exe" "RUNNING" >nul || echo Warning: the MySQL80 service is not running. Start it from Services first.

echo Starting PowerPay at http://localhost:3000
echo Keep this window open during the demo. Close it to stop the app.
echo.
rem Open the browser after 2 seconds, once the server is up
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3000"
call npm start
pause
