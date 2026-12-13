@echo off
REM UBUNTU agent: loop with automatic restart, logs in agent.log.
REM Started at boot by the "UbuntuAgent" scheduled task (schtasks).
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
REM Local ffmpeg (independent of the SYSTEM account's PATH)
if exist "%~dp0..\tools\ffmpeg.exe" set PATH=%~dp0..\tools;%PATH%
set PYTHON=python
if exist venv\Scripts\python.exe set PYTHON=venv\Scripts\python.exe
:loop
echo [%date% %time%] starting the agent >> agent.log
%PYTHON% main.py >> agent.log 2>&1
echo [%date% %time%] agent stopped (code %errorlevel%), restarting in 5 s >> agent.log
timeout /t 5 /nobreak >nul
goto loop
