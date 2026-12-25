@echo off
rem Starts the Datastream bot on Windows and keeps it running until this window is closed.
rem The first time it fetches Node (nodejs.org) into this folder and signs the bot in.
setlocal
chcp 65001 >nul
title Netrunner bot
cd /d "%~dp0"
set NODE=v22.24.0
set "BOT_DIR=%~dp0data"

if exist "node\node.exe" goto ready
echo Getting Node, about 35 MB. This happens only once...
if exist node.zip del node.zip
curl.exe -fL -o node.zip "https://nodejs.org/dist/%NODE%/node-%NODE%-win-x64.zip"
if errorlevel 1 goto failed
"%SystemRoot%\System32\tar.exe" -xf node.zip
if errorlevel 1 goto failed
ren "node-%NODE%-win-x64" node
if errorlevel 1 goto failed
del node.zip

:ready
if exist "data\sign-in.json" goto run
set APP=
if exist app-id.txt set /p APP=<app-id.txt
if not defined APP set /p APP=Your app id from the site (app_...): 
"node\node.exe" bot.mjs sign-in "%APP%"
if errorlevel 1 goto failed

:run
"node\node.exe" bot.mjs run
echo The bot stopped. It starts again in 10 seconds. Close this window to end it.
timeout /t 10 /nobreak >nul
goto run

:failed
echo.
echo That did not work. Send Claude the lines above, then close this window.
pause
