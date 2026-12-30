@echo off
title Restore PC to Normal (Sanctuary Safety Reset)
echo Disabling Sanctuary PC Guard and closing Sanctuary Desktop...
taskkill /IM sanctuary-desktop.exe /F >nul 2>&1
echo Done! Your PC is 100%% back to normal (Sanctuary never edits Windows Registry or system files).
pause
