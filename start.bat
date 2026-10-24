@echo off
chcp 65001 >nul
title Assistant Launcher
cd /d "%~dp0"

echo ==========================================
echo   XiaoZhu - local assistant
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Install Node 18+ first.
  echo.
  pause
  exit /b 1
)

echo Starting models and app. First launch may take 30-60 seconds...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-all.ps1" -Lan
set "RC=%ERRORLEVEL%"

echo.
if not "%RC%"=="0" (
  echo [ERROR] Startup failed, exit code %RC%.
  echo Check logs\*.err.log for details.
  echo.
  pause
  exit /b %RC%
)

start "" http://127.0.0.1:8787
echo Opening http://127.0.0.1:8787 ...
echo.
echo Services are running in the background. You can close this window.
echo To stop them later, run stop.bat
echo.
ping -n 8 127.0.0.1 >nul
exit /b 0
