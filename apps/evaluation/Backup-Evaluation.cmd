@echo off
setlocal
cd /d "%~dp0..\.." || exit /b 1
set "PY=apps\evaluation\.venv\Scripts\python.exe"
if not exist "%PY%" goto missing
echo Backing up the local demo and testing recovery in a separate folder...
"%PY%" -m apps.evaluation.backup backup --drill
if errorlevel 1 goto failed
echo Backup and recovery test passed. Folder: %USERPROFILE%\AI_EDU-backups
pause
exit /b 0
:missing
echo Python environment not found. See apps\evaluation\README.md.
:failed
echo Backup or recovery test failed. Check the messages above.
pause
exit /b 1
