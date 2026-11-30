@echo off
rem Stops a PC Remote that is running silently in the background.
taskkill /F /IM pythonw.exe >nul 2>&1
echo PC Remote stopped.
timeout /t 2 >nul
