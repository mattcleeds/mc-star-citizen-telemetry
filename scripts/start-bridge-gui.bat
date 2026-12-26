@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-bridge-gui.ps1" %*
