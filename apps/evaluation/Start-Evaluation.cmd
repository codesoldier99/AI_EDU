@echo off
setlocal
cd /d "%~dp0..\.."
if not exist "apps\evaluation\.venv\Scripts\python.exe" goto missing
if not exist "apps\evaluation\web\dist-v06\index.html" goto missing
echo AI_EDU Project Evaluation - http://127.0.0.1:8917/evaluation/
echo Press Ctrl+C here to stop the local service.
"apps\evaluation\.venv\Scripts\python.exe" -m apps.evaluation.run --demo
if errorlevel 1 pause
exit /b
:missing
echo Follow the setup instructions in apps\evaluation\README.md first.
pause
