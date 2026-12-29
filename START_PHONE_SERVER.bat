@echo off
title Sanctuary Entertainment Hub - Phone LAN Server
echo.
echo  Starting Sanctuary local server for PC + Phone on the same Wi-Fi...
echo  (Also live 24/7 at https://syaheem.github.io/sanctuary-entertainment-hub/)
echo.
cd /d "%~dp0apps\web"
npm run dev -- --host
pause
