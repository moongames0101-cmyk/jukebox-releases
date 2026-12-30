@echo off
rem Puts the website (the site folder) on the NAS. It does not build or release Gel.
title Update the Gel website
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js isn't on this PC yet. Get it from nodejs.org, then run this again. & pause & exit /b 1)
set "HOMEDIR=\\truenas\gel_app"
if not exist "%HOMEDIR%\" (echo The Gel folder on the NAS isn't there. Is the NAS on? & pause & exit /b 1)
node scripts\build-gel.js "%HOMEDIR%" --website
pause
