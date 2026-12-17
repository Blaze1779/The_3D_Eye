@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  where py >nul 2>nul
  if not errorlevel 1 (
    py -3 -m venv .venv
  ) else (
    python -m venv .venv
  )
  if errorlevel 1 goto setup_failed
)

".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto setup_failed

".venv\Scripts\python.exe" main.py
if errorlevel 1 pause
goto end

:setup_failed
echo Could not prepare The 3rd Eye environment. Check Python and internet access.
pause

:end
endlocal
