@echo off
cd /d "%~dp0"
start "3Lines Trainer Runner" /min node trainer-runner.js
start "" chrome --new-window --start-fullscreen "%~dp0three-lines-trainer.html"
