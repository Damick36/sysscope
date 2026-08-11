@echo off
title Build SYS-SCOPE
cd /d "%~dp0"
echo Building SYS///SCOPE locally...
echo Needs Node.js LTS from https://nodejs.org
echo.
call npm.cmd install
if errorlevel 1 goto error
call npm.cmd run build:win
if errorlevel 1 goto error
echo.
echo Done. See the "dist" folder for the installer + portable exe.
start "" "%~dp0dist"
pause
exit /b 0
:error
echo Build failed. Make sure Node.js LTS is installed, then run again.
pause
exit /b 1
