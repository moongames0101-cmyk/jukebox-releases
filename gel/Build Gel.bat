@echo off
rem Builds a new version of Gel and puts it on the NAS. It goes out to everyone who uses Gel.
title Build Gel
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js isn't on this PC yet. Get it from nodejs.org, then run this again. & pause & exit /b 1)
set "HOMEDIR=\\192.168.4.60\gel_app"
if not exist "%HOMEDIR%\" (echo The Gel folder on the NAS isn't there. Is the NAS on? & pause & exit /b 1)
echo This builds the Gel code in this folder and gives it to EVERYONE who uses Gel.
echo People with early updates get it now, everyone else in a day.
set /p "SURE=Type YES to carry on: "
if /i not "%SURE%"=="YES" (echo Stopped. Nothing changed. & pause & exit /b 0)
node scripts\build-gel.js "%HOMEDIR%"
pause
