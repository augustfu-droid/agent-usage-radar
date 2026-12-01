@echo off
rem Double-click to open the Agent Usage Radar graphical dashboard.
cd /d "%~dp0"
node bin\agent-radar.mjs ui
pause
