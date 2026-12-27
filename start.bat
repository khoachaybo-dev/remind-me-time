@echo off
title Remind Me Time Server
cd /d "%~dp0"
echo Starting Remind Me Time at http://127.0.0.1:8765 ...
start "" "http://127.0.0.1:8765"
python server.py
pause
