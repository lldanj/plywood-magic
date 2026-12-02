@echo off
REM Double-click to start Plywood Magic on Windows and open it in your browser.
cd /d "%~dp0"
if not exist logs mkdir logs
start "Plywood Magic server" /min python server.py
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8765/
