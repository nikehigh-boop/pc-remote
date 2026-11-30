@echo off
setlocal
cd /d "%~dp0"
set "VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PC Remote.vbs"
if /i "%~1"=="off" (
  del "%VBS%" 2>nul
  echo PC Remote will no longer start automatically.
  pause
  exit /b 0
)
if not exist ".venv\Scripts\pythonw.exe" (
  echo Run start.bat once first, then run this again.
  pause
  exit /b 1
)
> "%VBS%" echo Set sh = CreateObject("WScript.Shell")
>> "%VBS%" echo sh.CurrentDirectory = "%~dp0"
>> "%VBS%" echo sh.Run """%~dp0.venv\Scripts\pythonw.exe"" ""%~dp0server.py"" --no-browser", 0, False
echo.
echo  Done. PC Remote will now start silently every time you sign in to Windows.
echo  To turn this off later, run:  autostart.bat off
echo.
pause
