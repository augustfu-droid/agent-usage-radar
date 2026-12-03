@echo off
setlocal
cd /d "%~dp0"
echo Installing Agent Usage Radar Windows System Tray shortcut...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $vbs = Join-Path '%~dp0' 'Agent-Radar-Tray.vbs'; foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Startup'))) { $sc = $ws.CreateShortcut((Join-Path $dir 'Agent Usage Radar.lnk')); $sc.TargetPath = 'wscript.exe'; $sc.Arguments = '\"' + $vbs + '\"'; $sc.WorkingDirectory = '%~dp0'; $sc.Description = 'Agent Usage Radar — Local AI Token & Credit FinOps'; $sc.Save() }"
start "" wscript.exe "%~dp0Agent-Radar-Tray.vbs"
echo Done! Look for the Agent Usage Radar icon in your bottom-right Windows system tray.
endlocal
