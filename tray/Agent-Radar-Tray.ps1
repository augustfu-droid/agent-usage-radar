# Agent Usage Radar — Zero-Dependency Windows System Tray Host
# Runs `node bin/agent-radar.mjs ui --port 7788 --no-open` silently and provides
# a native bottom-right system tray icon with left-click open & right-click menu.
param(
  [int]$Port = 7788
)

$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Single-instance guard
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, "Global\KestrelAgentUsageRadarTray_$Port", [ref]$createdNew)
if (-not $createdNew) {
  Start-Process "http://127.0.0.1:$Port/"
  exit 0
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $scriptDir
$cliPath = Join-Path $repoRoot 'bin\agent-radar.mjs'
$url = "http://127.0.0.1:$Port/"
$themesDir = Join-Path $env:USERPROFILE '.agent-radar\themes'
$startupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Agent Usage Radar.lnk'
$vbsLauncher = Join-Path $repoRoot 'Agent-Radar-Tray.vbs'

function New-RadarIcon {
  $bmp = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 11, 15, 25))
  $g.FillEllipse($bgBrush, 1, 1, 30, 30)
  $ringPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 56, 189, 248)), 2.2
  $g.DrawEllipse($ringPen, 3, 3, 26, 26)
  $innerPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(180, 168, 85, 247)), 1.6
  $g.DrawEllipse($innerPen, 9, 9, 14, 14)
  $sweepPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 34, 197, 94)), 2.2
  $g.DrawLine($sweepPen, 16, 16, 25, 9)
  $dotBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 56, 189, 248))
  $g.FillEllipse($dotBrush, 13, 13, 6, 6)
  $g.Dispose()
  $hIcon = $bmp.GetHicon()
  return [System.Drawing.Icon]::FromHandle($hIcon)
}

$script:nodeProc = $null
function Start-RadarServer {
  Stop-RadarServer
  $nodeCmd = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $nodeCmd) { $nodeCmd = 'node' }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $nodeCmd
  $psi.Arguments = "`"$cliPath`" ui --port $Port --no-open"
  $psi.WorkingDirectory = $repoRoot
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
  try {
    $script:nodeProc = [System.Diagnostics.Process]::Start($psi)
  } catch {}
}

function Stop-RadarServer {
  if ($script:nodeProc -and -not $script:nodeProc.HasExited) {
    try { $script:nodeProc.Kill() } catch {}
  }
  $script:nodeProc = $null
}

function Set-AutoStart([bool]$enable) {
  if ($enable) {
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($startupLnk)
    $sc.TargetPath = 'wscript.exe'
    $sc.Arguments = "`"$vbsLauncher`""
    $sc.WorkingDirectory = $repoRoot
    $sc.Description = 'Agent Usage Radar (Local AI Token & Credit FinOps)'
    $sc.Save()
  } else {
    if (Test-Path $startupLnk) { Remove-Item -Force $startupLnk }
  }
}

Start-RadarServer

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = New-RadarIcon
$tray.Text = "Agent Usage Radar ($url)"
$tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$miOpen = New-Object System.Windows.Forms.ToolStripMenuItem '打开仪表盘 / Open Dashboard'
$miOpen.Font = New-Object System.Drawing.Font($miOpen.Font, [System.Drawing.FontStyle]::Bold)
$miOpen.Add_Click({ Start-Process $url })
[void]$menu.Items.Add($miOpen)

$miRescan = New-Object System.Windows.Forms.ToolStripMenuItem '重新扫描 / Rescan Now'
$miRescan.Add_Click({
  Start-RadarServer
  $tray.ShowBalloonTip(2500, 'Agent Usage Radar', '正在后台重新扫描本地 AI 用量...', [System.Windows.Forms.ToolTipIcon]::Info)
})
[void]$menu.Items.Add($miRescan)

$miThemes = New-Object System.Windows.Forms.ToolStripMenuItem '打开皮肤包目录 / Themes Folder'
$miThemes.Add_Click({
  if (-not (Test-Path $themesDir)) { New-Item -ItemType Directory -Force -Path $themesDir | Out-Null }
  Start-Process 'explorer.exe' $themesDir
})
[void]$menu.Items.Add($miThemes)

[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$miStartup = New-Object System.Windows.Forms.ToolStripMenuItem '开机自启 / Start with Windows'
$miStartup.CheckOnClick = $true
$miStartup.Checked = Test-Path $startupLnk
$miStartup.Add_Click({ Set-AutoStart $miStartup.Checked })
[void]$menu.Items.Add($miStartup)

[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$miExit = New-Object System.Windows.Forms.ToolStripMenuItem '退出 / Exit'
$miExit.Add_Click({
  $tray.Visible = $false
  $tray.Dispose()
  Stop-RadarServer
  [System.Windows.Forms.Application]::Exit()
})
[void]$menu.Items.Add($miExit)

$tray.ContextMenuStrip = $menu
$tray.Add_MouseClick({
  param($s, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
    Start-Process $url
  }
})

$tray.ShowBalloonTip(3000, 'Agent Usage Radar 已就绪', "左键点击托盘图标打开仪表盘 ($url)", [System.Windows.Forms.ToolTipIcon]::Info)

[System.Windows.Forms.Application]::Run()
Stop-RadarServer
$mutex.ReleaseMutex()
$mutex.Dispose()
