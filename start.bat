@echo off
setlocal
cd /d "%~dp0"
title PC Remote
if not exist ".venv\Scripts\python.exe" (
  echo Setting up PC Remote for first use - this takes about a minute...
  where py >nul 2>nul && py -3 -m venv .venv
  if not exist ".venv\Scripts\python.exe" python -m venv .venv
  if not exist ".venv\Scripts\python.exe" (
    echo.
    echo  Python 3 was not found.
    echo  Install it from https://www.python.org/downloads/
    echo  ^(tick "Add python.exe to PATH" in the installer^), then run start.bat again.
    echo.
    pause
    exit /b 1
  )
)
".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt
".venv\Scripts\python.exe" server.py %*
pause
