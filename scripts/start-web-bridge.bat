@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-web-bridge.ps1" %*
pause
