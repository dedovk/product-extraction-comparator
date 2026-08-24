@echo off
setlocal
title CRM installation

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-crm-autostart.ps1"

if errorlevel 1 (
    echo.
    echo CRM installation failed. Read the error above.
    echo If Node.js is missing, install Node.js LTS and run this file again.
    pause
    exit /b 1
)

echo.
echo You can close this window. CRM will start automatically with Windows.
pause
