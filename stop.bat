@echo off
chcp 65001 >nul
title Assistant Stopper
cd /d "%~dp0"

echo Stopping models and app...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-all.ps1"

echo.
echo Done.
ping -n 4 127.0.0.1 >nul
exit /b 0
