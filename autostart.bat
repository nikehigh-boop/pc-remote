@echo off
setlocal
cd /d "%~dp0"
set "VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PC Remote.vbs"
set "OLD_VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PCRemoteNgrok.vbs"

if /i "%~1"=="off" (
  del "%VBS%" 2>nul
  del "%OLD_VBS%" 2>nul
  echo PC Remote will no longer start automatically.
  pause
  exit /b 0
)

if not exist ".venv\Scripts\pythonw.exe" (
  echo Run start.bat once first, then run this again.
  pause
  exit /b 1
)

rem Write startup VBS — starts server.py and agent.py silently (no terminal window)
> "%VBS%" echo Set sh = CreateObject("WScript.Shell")
>> "%VBS%" echo sh.CurrentDirectory = "%~dp0"
>> "%VBS%" echo sh.Run """%~dp0.venv\Scripts\pythonw.exe"" ""%~dp0server.py"" --no-browser", 0, False
>> "%VBS%" echo sh.Run """%~dp0.venv\Scripts\pythonw.exe"" ""%~dp0agent.py""", 0, False

rem Remove the old standalone ngrok startup entry
if exist "%OLD_VBS%" del "%OLD_VBS%"

echo.
echo  Registered: PC Remote will start silently at every Windows sign-in.
echo  Starting now...

rem Run the VBS immediately — starts everything in the background right now
cscript //NoLogo "%VBS%"

echo.
echo  PC Remote is running. No terminal needed.
echo  To stop it:            stop.bat
echo  To remove auto-start:  autostart.bat off
echo.
pause
